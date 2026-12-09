import { createCar, stepCar, wheelWorldPositions } from './car';
import { CAR, FUEL, TIRE_THERMAL } from './params';
import { updateTiming } from './timing';
import {
  SURFACES,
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

export function createWorld(
  track: Track | null = null,
  session: Session = PRACTICE,
  setup: CarSetup = { fuel: 60, compound: 'medium' },
): WorldState {
  if (!track) return { tick: 0, session, cars: [createCar(0, 0, 0, setup.fuel, setup.compound)] };
  const g = gridPosition(track, GRID_BACK);
  const car = createCar(g.x, g.y, g.heading, setup.fuel, setup.compound);
  return { tick: 0, session, cars: [{ ...car, trackIdx: g.idx, timing: { ...car.timing, s: track.s[g.idx] } }] };
}

/**
 * Advance the world one fixed tick. Pure: same state + same inputs = same result.
 * inputs[i] drives cars[i]; a missing input means hands off.
 */
export function stepWorld(world: WorldState, inputs: readonly CarInput[], track: Track | null = null): WorldState {
  const tick = world.tick + 1;
  return {
    tick,
    session: world.session,
    cars: world.cars.map((car, i) => stepOne(car, inputs[i] ?? NEUTRAL_INPUT, track, tick, world.session)),
  };
}

/** Seconds the crew needs for a plan. Refuelling and the tire change overlap. */
export function serviceTime(car: CarState, plan: PitPlan): number {
  const fuel = Math.min(plan.fuel, FUEL.tankLiters - car.fuel);
  const work = Math.max(Math.max(0, fuel) / 3, plan.tires ? 6 : 0);
  return work > 0 ? 2 + work : 1;
}

function stepOne(car: CarState, input: CarInput, track: Track | null, tick: number, session: Session): CarState {
  if (input.pitPlan) car = { ...car, pit: { ...car.pit, plan: input.pitPlan } };
  const use = { wear: session.wear, fuel: session.fuelUse };
  if (!track) return stepCar(car, input, SIM_DT, undefined, use);
  if (car.pit.service > 0) return serviceTick(car, tick, track);
  if (input.reset) return resetCar(car, track);

  const pos = locate(track, car.x, car.y, car.trackIdx);
  const inLane = inPitLane(track, pos);
  const surfaces: SurfaceProps[] = wheelWorldPositions(car).map(([x, y]) => SURFACES[surfaceAt(track, locate(track, x, y, pos.idx, 8))]);
  let next = stepCar(car, input, SIM_DT, surfaces, use, inLane && track.pit ? track.pit.limit : 0);
  next = collideWalls(next, track, pos.idx);
  const np = locate(track, next.x, next.y, pos.idx);
  const onApron = !!track.pit && np.d > 0 && inPitWindow(track.pit, track.length, np.s);
  const offTrack = Math.abs(np.d) > track.width / 2 + track.kerbWidth + 0.8 && !onApron;
  let timing = updateTiming(next.timing, track, car.timing.s, np.s, tick, SIM_DT, offTrack);
  if (timing.raceStartTick < 0 && timing.lapStartTick >= 0) timing = { ...timing, raceStartTick: timing.lapStartTick };

  let finished = next.finished;
  if (session.mode === 'race' && !finished && timing.laps >= session.laps) {
    finished = true;
    timing = { ...timing, finishTick: tick };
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
  if (nowInLane && !pit.served && atBox(track, np) && Math.abs(next.speed) < 0.5) {
    pit = { ...pit, service: serviceTime(next, pit.plan) };
    next = { ...next, vx: 0, vy: 0, yawRate: 0, speed: 0 };
  }
  return { ...next, trackIdx: np.idx, timing, finished, pit };
}

function atBox(track: Track, pos: TrackPos): boolean {
  const p = track.pit;
  if (!p) return false;
  let ds = Math.abs(pos.s - p.boxS);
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
  const fresh = createCar(track.px[i], track.py[i], Math.atan2(track.ty[i], track.tx[i]), car.fuel, car.compound);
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
