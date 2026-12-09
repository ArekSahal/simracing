import { CLEAN_AIR, createCar, stepCar, wheelWorldPositions, type AirFlow } from './car';
import { CAR, FUEL, TIRE_THERMAL } from './params';
import { updateTiming } from './timing';
import {
  SURFACES,
  boxS,
  gridPosition,
  inPitLane,
  inPitWindow,
  locate,
  surfaceAt,
  wallAt,
  type SurfaceProps,
  type Track,
  type TrackPos,
} from './track';
import { NEUTRAL_INPUT, type CarInput, type CarState, type Compound, type PitPlan, type Session, type WorldState } from './types';

/** Physics rate. Tire forces are stiff, so the sim runs well above display rate. */
export const SIM_HZ = 240;
export const SIM_DT = 1 / SIM_HZ;

/** How far behind the start line the car starts, so its first crossing starts lap 1. */
const GRID_BACK = 40;
/** Speeding in the pit lane by more than this (m/s) costs PIT_SPEEDING_PENALTY seconds. */
const PIT_SPEED_TOLERANCE = 5 / 3.6;
const PIT_SPEEDING_PENALTY = 5;
/** Bounciness and friction of the walls. */
const WALL_RESTITUTION = 0.25;
const WALL_FRICTION = 0.5;

export const PRACTICE: Session = { mode: 'practice', laps: 0, wear: 1, fuelUse: 1 };

export interface CarSetup {
  fuel: number;
  compound: Compound;
}

/** Most cars in a race (grid slots and pit boxes). */
export const MAX_CARS = 8;

/** Grid rows are this far apart; the two cars of a row sit this far either side of the center line. */
const GRID_ROW = 8;
const GRID_SIDE = 2.6;

/**
 * A new world. cars[0] is the player's (`setup`), followed by one car per
 * opponent setup. The player starts from grid slot `playerSlot` (default:
 * the back); the others fill the remaining slots in order. Slot 0 is pole.
 */
export function createWorld(
  track: Track | null = null,
  session: Session = PRACTICE,
  setup: CarSetup = { fuel: 60, compound: 'medium' },
  opponents: readonly CarSetup[] = [],
  playerSlot = opponents.length,
): WorldState {
  if (!track) return { tick: 0, session, cars: [createCar(0, 0, 0, setup.fuel, setup.compound)] };
  const free = [...Array(opponents.length + 1).keys()].filter((k) => k !== playerSlot);
  const cars = [setup, ...opponents].map((cs, i) => gridCar(track, cs, i === 0 ? playerSlot : free[i - 1], opponents.length > 0));
  return { tick: 0, session, cars };
}

function gridCar(track: Track, setup: CarSetup, slot: number, staggered: boolean): CarState {
  const g = gridPosition(track, GRID_BACK + slot * GRID_ROW);
  const side = staggered ? (slot % 2 === 0 ? -GRID_SIDE : GRID_SIDE) : 0;
  const x = g.x + track.nx[g.idx] * side;
  const y = g.y + track.ny[g.idx] * side;
  const car = createCar(x, y, g.heading, setup.fuel, setup.compound, slot);
  return { ...car, trackIdx: g.idx, timing: { ...car.timing, s: track.s[g.idx] } };
}



/**
 * Advance the world one fixed tick. Pure: same state + same inputs = same result.
 * inputs[i] drives cars[i]; a missing input means hands off.
 */
export function stepWorld(world: WorldState, inputs: readonly CarInput[], track: Track | null = null): WorldState {
  const tick = world.tick + 1;
  const leaderDone = world.cars.some((c) => c.finished);
  let cars = world.cars.map((car, i) =>
    stepOne(car, inputs[i] ?? NEUTRAL_INPUT, track, tick, world.session, airFor(world.cars, i), leaderDone),
  );
  if (cars.length > 1) cars = collideCars(cars);
  return { tick, session: world.session, cars };
}

// --- Slipstream ------------------------------------------------------------------

/** Most drag a car can lose right behind another, and how fast the tow fades with the gap (m). */
const DRAFT_MAX = 0.4;
const DRAFT_DECAY = 18;
const DRAFT_RANGE = 60;
/** Share of the draft lost as downforce (dirty air), which makes following through corners harder. */
const DIRTY_AIR = 0.5;

/**
 * The air a car drives into: a car ahead within DRAFT_RANGE and roughly in
 * line punches a hole in the air. The wake is about a car wide and widens with
 * distance; the tow fades exponentially with the gap.
 */
export function airFor(cars: readonly CarState[], i: number): AirFlow {
  const me = cars[i];
  if (me.speed < 10) return CLEAN_AIR;
  const c = Math.cos(me.heading);
  const s = Math.sin(me.heading);
  let best = 0;
  for (let j = 0; j < cars.length; j++) {
    if (j === i) continue;
    const o = cars[j];
    const dx = o.x - me.x;
    const dy = o.y - me.y;
    const fwd = dx * c + dy * s;
    if (fwd < CAR.length * 0.9 || fwd > DRAFT_RANGE) continue;
    // Only a car going the same way at speed makes a useful wake.
    if (Math.cos(o.heading - me.heading) < 0.8 || o.speed < 10) continue;
    const lat = Math.abs(-dx * s + dy * c);
    const halfWake = CAR.width * 0.6 + fwd * 0.03;
    if (lat > halfWake * 1.6) continue;
    const side = lat < halfWake ? 1 : 1 - (lat - halfWake) / (halfWake * 0.6);
    const gap = fwd - CAR.length;
    best = Math.max(best, DRAFT_MAX * Math.exp(-gap / DRAFT_DECAY) * side);
  }
  return best > 0 ? { drag: 1 - best, downforce: 1 - DIRTY_AIR * best } : CLEAN_AIR;
}

// --- Car-to-car contact --------------------------------------------------------

const CAR_RESTITUTION = 0.2;
const CAR_FRICTION = 0.3;

/**
 * Each body is two circles (front and rear) a car wide. Overlapping circles
 * are pushed apart and get an impulse at the contact point, which also sets
 * the cars spinning. A car being serviced in its box doesn't move.
 */
function collideCars(cars: CarState[]): CarState[] {
  const r = CAR.width / 2;
  const off = CAR.length / 2 - r;
  const out = cars.slice();
  for (let a = 0; a < out.length; a++) {
    for (let b = a + 1; b < out.length; b++) {
      const A = out[a];
      const B = out[b];
      if (Math.abs(A.x - B.x) > CAR.length + 1 || Math.abs(A.y - B.y) > CAR.length + 1) continue;
      for (const ka of [off, -off]) {
        for (const kb of [off, -off]) {
          const [na, nb] = contact(out[a], out[b], ka, kb, r);
          out[a] = na;
          out[b] = nb;
        }
      }
    }
  }
  return out;
}

function contact(A: CarState, B: CarState, ka: number, kb: number, r: number): [CarState, CarState] {
  const ax = A.x + Math.cos(A.heading) * ka;
  const ay = A.y + Math.sin(A.heading) * ka;
  const bx = B.x + Math.cos(B.heading) * kb;
  const by = B.y + Math.sin(B.heading) * kb;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  const pen = 2 * r - dist;
  if (pen <= 0 || dist < 1e-6) return [A, B];
  const nx = dx / dist;
  const ny = dy / dist;
  const ma = A.pit.service > 0 ? 0 : 1 / (CAR.mass + A.fuel * FUEL.kgPerLiter);
  const mb = B.pit.service > 0 ? 0 : 1 / (CAR.mass + B.fuel * FUEL.kgPerLiter);
  if (ma + mb === 0) return [A, B];
  const ia = ma > 0 ? 1 / CAR.inertiaYaw : 0;
  const ib = mb > 0 ? 1 / CAR.inertiaYaw : 0;
  // Contact point midway between the circles, as arms from each center of mass.
  const px = (ax + bx) / 2;
  const py = (ay + by) / 2;
  const rax = px - A.x;
  const ray = py - A.y;
  const rbx = px - B.x;
  const rby = py - B.y;
  // Push apart by mass share.
  const share = ma / (ma + mb);
  let a = { ...A, x: A.x - nx * pen * share, y: A.y - ny * pen * share };
  let b = { ...B, x: B.x + nx * pen * (1 - share), y: B.y + ny * pen * (1 - share) };
  const vax = A.vx - A.yawRate * ray;
  const vay = A.vy + A.yawRate * rax;
  const vbx = B.vx - B.yawRate * rby;
  const vby = B.vy + B.yawRate * rbx;
  const rvx = vbx - vax;
  const rvy = vby - vay;
  const vn = rvx * nx + rvy * ny;
  if (vn >= 0) return [a, b];
  const ran = rax * ny - ray * nx;
  const rbn = rbx * ny - rby * nx;
  const kn = ma + mb + ran * ran * ia + rbn * rbn * ib;
  const j = (-(1 + CAR_RESTITUTION) * vn) / kn;
  const tx = -ny;
  const ty = nx;
  const vt = rvx * tx + rvy * ty;
  const rat = rax * ty - ray * tx;
  const rbt = rbx * ty - rby * tx;
  const kt = ma + mb + rat * rat * ia + rbt * rbt * ib;
  const jt = Math.max(-CAR_FRICTION * j, Math.min(CAR_FRICTION * j, -vt / kt));
  const ix = nx * j + tx * jt;
  const iy = ny * j + ty * jt;
  a = applyImpulse(a, -ix, -iy, rax, ray, ma, ia);
  b = applyImpulse(b, ix, iy, rbx, rby, mb, ib);
  return [a, b];
}

function applyImpulse(car: CarState, ix: number, iy: number, rx: number, ry: number, invMass: number, invI: number): CarState {
  if (invMass === 0) return car;
  const vx = car.vx + ix * invMass;
  const vy = car.vy + iy * invMass;
  const yawRate = car.yawRate + (rx * iy - ry * ix) * invI;
  return { ...car, vx, vy, yawRate, speed: vx * Math.cos(car.heading) + vy * Math.sin(car.heading) };
}

// --- Standings -------------------------------------------------------------------

/** Distance raced, m: laps done plus progress round the current one (negative before the first crossing). */
export function raceDistance(car: CarState, track: Track): number {
  const t = car.timing;
  return t.laps * track.length + (t.lapStartTick >= 0 ? t.s : t.s - track.length);
}

/** Total race time in seconds (penalties included), or -1 if not finished. */
export function raceTime(car: CarState): number {
  const t = car.timing;
  return car.finished ? (t.finishTick - t.raceStartTick) * SIM_DT + t.penalty : -1;
}

/**
 * Car indexes in race order. Finished cars by laps then time (penalties
 * included), then the rest by distance raced.
 */
export function standings(world: WorldState, track: Track): number[] {
  const cars = world.cars;
  return cars
    .map((_, i) => i)
    .sort((a, b) => {
      const A = cars[a];
      const B = cars[b];
      if (A.finished !== B.finished) return A.finished ? -1 : 1;
      if (A.finished) return B.timing.finishLaps - A.timing.finishLaps || raceTime(A) - raceTime(B);
      return raceDistance(B, track) - raceDistance(A, track);
    });
}

/** Seconds the crew needs for a plan. Refuelling and the tire change overlap. */
export function serviceTime(car: CarState, plan: PitPlan): number {
  const fuel = Math.min(plan.fuel, FUEL.tankLiters - car.fuel);
  const work = Math.max(Math.max(0, fuel) / 3, plan.tires ? 6 : 0);
  return work > 0 ? 2 + work : 1;
}

function stepOne(
  car: CarState,
  input: CarInput,
  track: Track | null,
  tick: number,
  session: Session,
  air: AirFlow,
  leaderDone: boolean,
): CarState {
  if (input.pitPlan) car = { ...car, pit: { ...car.pit, plan: input.pitPlan } };
  const use = { wear: session.wear, fuel: session.fuelUse };
  if (!track) return stepCar(car, input, SIM_DT, undefined, use, 0, air);
  if (session.mode === 'race' && tick <= (session.startTick ?? 0)) return gridTick(car, input);
  if (car.pit.service > 0) return serviceTick(car, tick, track);
  if (input.reset) return resetCar(car, track);

  const pos = locate(track, car.x, car.y, car.trackIdx);
  const inLane = inPitLane(track, pos);
  const surfaces: SurfaceProps[] = wheelWorldPositions(car).map(([x, y]) => SURFACES[surfaceAt(track, locate(track, x, y, pos.idx, 8))]);
  let next = stepCar(car, input, SIM_DT, surfaces, use, inLane && track.pit ? track.pit.limit : 0, air);
  next = collideWalls(next, track, pos.idx);
  const np = locate(track, next.x, next.y, pos.idx);
  const onApron = !!track.pit && np.d > 0 && inPitWindow(track.pit, track.length, np.s);
  const offTrack = Math.abs(np.d) > track.width / 2 + track.kerbWidth + 0.8 && !onApron;
  let timing = updateTiming(next.timing, track, car.timing.s, np.s, tick, SIM_DT, offTrack);
  // Practice: the clock starts at the first crossing. Race: at lights out, the same for every car.
  if (timing.raceStartTick < 0 && session.mode === 'race') timing = { ...timing, raceStartTick: session.startTick ?? 0 };
  else if (timing.raceStartTick < 0 && timing.lapStartTick >= 0) timing = { ...timing, raceStartTick: timing.lapStartTick };

  // A car finishes after its last lap, or at its next crossing once the winner is home (lapped cars).
  const crossed = timing.lapStartTick === tick && car.timing.lapStartTick >= 0;
  let finished = next.finished;
  if (session.mode === 'race' && !finished && (timing.laps >= session.laps || (leaderDone && crossed))) {
    finished = true;
    timing = { ...timing, finishTick: tick, finishLaps: timing.laps };
  }

  // Pit stop: stopping in the box starts the service.
  const nowInLane = inPitLane(track, np);
  let pit = {
    ...next.pit,
    inLane: nowInLane,
    served: nowInLane ? next.pit.served : false,
    speeding: nowInLane ? next.pit.speeding : false,
  };
  if (nowInLane && track.pit && !pit.speeding && next.speed > track.pit.limit + PIT_SPEED_TOLERANCE) {
    pit = { ...pit, speeding: true };
    timing = { ...timing, penalty: timing.penalty + PIT_SPEEDING_PENALTY };
  }
  if (nowInLane && !pit.served && atBox(track, np, next.slot) && Math.abs(next.speed) < 0.5) {
    pit = { ...pit, service: serviceTime(next, pit.plan) };
    next = { ...next, vx: 0, vy: 0, yawRate: 0, speed: 0 };
  }
  return { ...next, trackIdx: np.idx, timing, finished, pit };
}

/** Cars on the grid before lights out: held still, engine free to rev. */
function gridTick(car: CarState, input: CarInput): CarState {
  const target = CAR.idleRpm + Math.max(0, Math.min(1, input.throttle)) * (CAR.maxRpm - CAR.idleRpm) * 0.9;
  return {
    ...car,
    vx: 0,
    vy: 0,
    yawRate: 0,
    speed: 0,
    rpm: car.rpm + (target - car.rpm) * 0.05,
    limiter: false,
    wheels: car.wheels.map((w) => ({ ...w, omega: 0 })),
  };
}

function atBox(track: Track, pos: TrackPos, slot: number): boolean {
  const p = track.pit;
  if (!p) return false;
  let ds = Math.abs(pos.s - boxS(track, slot));
  ds = Math.min(ds, track.length - ds);
  return ds < 5 && Math.abs(pos.d - p.boxD) < 3;
}

/** One tick of a pit stop: the car is held still; when the crew finishes, the plan is applied. */
function serviceTick(car: CarState, tick: number, track: Track): CarState {
  const service = car.pit.service - SIM_DT;
  const held: CarState = {
    ...car,
    vx: 0,
    vy: 0,
    yawRate: 0,
    speed: 0,
    wheels: car.wheels.map((w) => ({ ...w, omega: 0 })),
    timing: updateTiming(car.timing, track, car.timing.s, car.timing.s, tick, SIM_DT, false),
  };
  if (service > 0) return { ...held, pit: { ...car.pit, service } };
  const plan = car.pit.plan;
  const fuel = Math.min(FUEL.tankLiters, car.fuel + Math.max(0, plan.fuel));
  const wheels = plan.tires
    ? held.wheels.map((w) => ({ ...w, wear: 0, temp: TIRE_THERMAL.freshTemp }))
    : held.wheels;
  return {
    ...held,
    fuel,
    wheels,
    compound: plan.tires ?? car.compound,
    pit: { ...car.pit, service: 0, served: true, stops: car.pit.stops + 1 },
  };
}

/** Back on the center line at the nearest point, stopped, facing the right way. The lap no longer counts. */
export function resetCar(car: CarState, track: Track): CarState {
  const pos = locate(track, car.x, car.y, car.trackIdx < 0 ? -1 : car.trackIdx, 40);
  const i = pos.idx;
  const fresh = createCar(track.px[i], track.py[i], Math.atan2(track.ty[i], track.tx[i]), car.fuel, car.compound, car.slot);
  return {
    ...fresh,
    wheels: fresh.wheels.map((w, k) => ({ ...w, temp: car.wheels[k].temp, wear: car.wheels[k].wear })),
    pit: { ...car.pit, inLane: false, service: 0 },
    finished: car.finished,
    trackIdx: i,
    timing: { ...car.timing, s: track.s[i], invalid: car.timing.lapStartTick >= 0 },
  };
}

/** Body corners against the walls: push out and apply an impulse at each touching corner. */
function collideWalls(car: CarState, track: Track, hint: number): CarState {
  let { x, y, vx, vy, yawRate } = car;
  const hl = CAR.length / 2;
  const hw = CAR.width / 2;
  for (const [cx, cy] of [
    [hl, -hw],
    [hl, hw],
    [-hl, -hw],
    [-hl, hw],
  ]) {
    const c = Math.cos(car.heading);
    const s = Math.sin(car.heading);
    const rx = cx * c - cy * s;
    const ry = cx * s + cy * c;
    const pos = locate(track, x + rx, y + ry, hint, 12);
    const wall = wallAt(track, pos);
    const pen = Math.abs(pos.d) - wall;
    if (pen <= 0) continue;
    // Normal pointing from the wall back toward the track.
    const sign = pos.d > 0 ? -1 : 1;
    const nx = track.nx[pos.idx] * sign;
    const ny = track.ny[pos.idx] * sign;
    x += nx * pen;
    y += ny * pen;
    // Velocity of the corner; only act if it is still moving into the wall.
    const pvx = vx - yawRate * ry;
    const pvy = vy + yawRate * rx;
    const vn = pvx * nx + pvy * ny;
    if (vn >= 0) continue;
    const rn = rx * ny - ry * nx;
    const invMass = 1 / CAR.mass + (rn * rn) / CAR.inertiaYaw;
    const j = (-(1 + WALL_RESTITUTION) * vn) / invMass;
    // Friction along the wall, limited by the normal impulse.
    const tx = -ny;
    const ty = nx;
    const vt = pvx * tx + pvy * ty;
    const rt = rx * ty - ry * tx;
    const invMassT = 1 / CAR.mass + (rt * rt) / CAR.inertiaYaw;
    const jt = Math.max(-WALL_FRICTION * j, Math.min(WALL_FRICTION * j, -vt / invMassT));
    const ix = nx * j + tx * jt;
    const iy = ny * j + ty * jt;
    vx += ix / CAR.mass;
    vy += iy / CAR.mass;
    yawRate += (rx * iy - ry * ix) / CAR.inertiaYaw;
  }
  return { ...car, x, y, vx, vy, yawRate, speed: vx * Math.cos(car.heading) + vy * Math.sin(car.heading) };
}
