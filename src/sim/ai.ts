import { CAR, FUEL } from './params';
import { boxS, inPitWindow, locate, pitLineD, type Track } from './track';
import { NEUTRAL_INPUT, type CarInput, type CarState, type Compound, type PitPlan, type WorldState } from './types';

/**
 * AI opponents. Each driver follows a precomputed racing line at a speed
 * profile scaled by its skill, makes room for and overtakes other cars
 * (pulling out of the slipstream on the straights), and plans its own pit
 * stops for fuel and tires. Pure apart from a little memory per driver
 * (passing offset, fuel per lap), so a race replays the same way.
 */

const G = 9.81;
/** Keep the car center this far inside the track edge. */
const EDGE_MARGIN = 1.4;

export interface RacingLine {
  /** Lateral offset of the line from the center line at each track sample, m (+ = right). */
  d: Float64Array;
  /** Signed curvature of the line at each sample, 1/m. */
  curvature: Float64Array;
}

const lines = new WeakMap<Track, RacingLine>();

/**
 * Minimum-curvature line: repeatedly pull each point toward the midpoint of
 * its neighbours (an elastic band), within the track edges, at coarse then
 * fine spacing.
 */
export function racingLine(track: Track): RacingLine {
  const cached = lines.get(track);
  if (cached) return cached;
  const n = track.n;
  const lim = track.width / 2 - EDGE_MARGIN;
  const d = new Float64Array(n);
  for (const [k, iters] of [
    [24, 300],
    [12, 300],
    [6, 300],
    [3, 200],
  ] as const) {
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) {
        const a = (i - k + n) % n;
        const b = (i + k) % n;
        const mx = (track.px[a] + track.nx[a] * d[a] + track.px[b] + track.nx[b] * d[b]) / 2;
        const my = (track.py[a] + track.ny[a] * d[a] + track.py[b] + track.ny[b] * d[b]) / 2;
        const want = (mx - track.px[i]) * track.nx[i] + (my - track.py[i]) * track.ny[i];
        d[i] = Math.max(-lim, Math.min(lim, d[i] + 0.6 * (want - d[i])));
      }
    }
  }
  const curvature = new Float64Array(n);
  const k = 4;
  for (let i = 0; i < n; i++) {
    const a = (i - k + n) % n;
    const b = (i + k) % n;
    const ax = track.px[a] + track.nx[a] * d[a];
    const ay = track.py[a] + track.ny[a] * d[a];
    const px = track.px[i] + track.nx[i] * d[i];
    const py = track.py[i] + track.ny[i] * d[i];
    const bx = track.px[b] + track.nx[b] * d[b];
    const by = track.py[b] + track.ny[b] * d[b];
    // Curvature of the circle through three points.
    const cross = (px - ax) * (by - ay) - (py - ay) * (bx - ax);
    const la = Math.hypot(px - ax, py - ay);
    const lb = Math.hypot(bx - px, by - py);
    const lc = Math.hypot(bx - ax, by - ay);
    curvature[i] = (2 * cross) / Math.max(1e-6, la * lb * lc);
  }
  const line = { d, curvature };
  lines.set(track, line);
  return line;
}

/** Speed profile for a grip fraction: cornering limit (with downforce), then braking back from each corner. */
export function speedProfile(track: Track, line: RacingLine, pace: number): Float64Array {
  const n = track.n;
  const v = new Float64Array(n);
  const mu = CAR.mu * pace;
  // Downforce per v^2 as a share of the car's weight.
  const kdf = (0.5 * CAR.airDensity * CAR.downforceArea) / ((CAR.mass + 40 * FUEL.kgPerLiter) * G);
  for (let i = 0; i < n; i++) {
    const kappa = Math.abs(line.curvature[i]);
    const denom = kappa - mu * G * kdf;
    v[i] = denom > 1e-5 ? Math.min(95, Math.sqrt((mu * G) / denom)) : 95;
  }
  const decel = 10.5 * pace;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = v[(i + 1) % n];
      v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * decel * track.step));
    }
  }
  return v;
}

export interface AiSkill {
  /** Share of the tire grip used in corners (0.75 = cautious, 0.95 = on the limit). */
  pace: number;
}

export const AI_LEVELS = {
  easy: 0.64,
  medium: 0.76,
  hard: 0.88,
} as const;
export type AiLevel = keyof typeof AI_LEVELS;

/**
 * Skills for a field of `count` drivers at a level: spread a little either
 * side of the level so the field strings out, fastest first.
 */
export function fieldSkills(level: AiLevel, count: number): AiSkill[] {
  const base = AI_LEVELS[level];
  return Array.from({ length: count }, (_, i) => ({ pace: base + 0.03 - (count > 1 ? (0.06 * i) / (count - 1) : 0.03) }));
}

/** Fuel the AI expects to burn per lap at 1x before it has measured its own. */
const FUEL_PER_LAP_GUESS = 2.7;

export class AiDriver {
  private readonly profile: Float64Array;
  private readonly line: RacingLine;
  /** Extra lateral offset from the racing line, for passing and making room. */
  private bias = 0;
  private fuelPerLap = -1;
  private fuelAtLap = -1;
  private lapsSeen = -1;
  private stuckTime = 0;
  private planned: PitPlan | null = null;
  private slot = 0;
  private stopsAtPlan = 0;
  private lapsAtTireChange = 0;
  private passing: { car: number; side: -1 | 1; time: number } | null = null;
  private passCooldown = 0;

  private readonly kdf = (0.5 * CAR.airDensity * CAR.downforceArea) / ((CAR.mass + 40 * FUEL.kgPerLiter) * G);

  constructor(
    private readonly track: Track,
    readonly index: number,
    readonly skill: AiSkill,
  ) {
    this.line = racingLine(track);
    this.profile = speedProfile(track, this.line, skill.pace);
  }

  input(world: WorldState, dt: number): CarInput {
    const track = this.track;
    const car = world.cars[this.index];
    this.slot = car.slot;
    const session = world.session;
    const pos = locate(track, car.x, car.y, car.trackIdx);
    const n = track.n;
    const v = Math.max(car.speed, 1);

    this.learnFuel(car);
    const pitPlan = this.pitDecision(car, world);
    const pit = track.pit;
    // Once in the lane, stay in it to the exit line, served or not.
    const pitting = !!pit && !!this.planned && (car.pit.inLane || (!car.pit.served && this.approachingPit(pos.s)));

    // --- Lateral target: racing line, or the pit lane --------------------------
    const lim = track.width / 2 - EDGE_MARGIN;
    const blockers = this.traffic(world, pos.s, pos.d, v, dt);
    const wantBias = pitting ? 0 : blockers.bias;
    const rate = 4 * dt;
    this.bias += Math.max(-rate, Math.min(rate, wantBias - this.bias));

    const look = Math.round((7 + v * 0.45) / track.step);
    const j = (pos.idx + look) % n;
    const lineD = Math.max(-lim, Math.min(lim, this.line.d[j] + this.bias));
    // In the pit window, blend from the racing line onto the lane line.
    const laneD = pitting ? pitLineD(track, track.s[j], car.pit.served ? null : boxS(track, car.slot)) : null;
    const off = laneD === null ? lineD : laneD + (lineD - laneD) * Math.max(0, 1 - Math.abs(laneD) / 4);
    const dx = track.px[j] + track.nx[j] * off - car.x;
    const dy = track.py[j] + track.ny[j] * off - car.y;
    const angle = Math.atan2(dy, dx) - car.heading;
    const err = Math.atan2(Math.sin(angle), Math.cos(angle));
    // Counter a slide: steer against the yaw rate beyond what the path needs.
    const steer = Math.max(-1, Math.min(1, err * 3 - car.yawRate * 0.05));

    // --- Speed target --------------------------------------------------------
    const ahead = Math.round((v * 0.25) / track.step);
    let target = this.profile[(pos.idx + ahead) % n];
    // Off the line (passing, making room) the path's radius differs: limit speed to what that path allows.
    if (Math.abs(this.bias) > 0.3) target = Math.min(target, this.offsetPathSpeed(pos.idx, ahead));
    // Off the track: slow down and rejoin rather than plough on.
    if (Math.abs(pos.d) > track.width / 2 + track.kerbWidth && !car.pit.inLane && !pitting) target = Math.min(target, 25);
    target = Math.min(target, blockers.follow);
    if (pitting && pit) {
      for (let k = 0; k * track.step < 120; k += 2) {
        const i = (pos.idx + k) % n;
        if (inPitWindow(pit, track.length, track.s[i])) target = Math.min(target, Math.sqrt((pit.limit - 1) ** 2 + 2 * 8 * k * track.step));
      }
      let toBox = boxS(track, car.slot) - pos.s;
      if (toBox < -track.length / 2) toBox += track.length;
      if (car.pit.inLane && !car.pit.served && toBox > -2) target = Math.min(target, Math.sqrt(2 * 4 * Math.max(0, toBox - 1)));
    }

    const diff = target - car.speed;
    const input: CarInput = {
      ...NEUTRAL_INPUT,
      steer,
      throttle: diff > 0 ? Math.min(1, diff / 2) * Math.max(0.3, 1 - Math.abs(car.accelLat) / 14) : 0,
      brake: diff < -0.8 || (target < 0.5 && car.speed < 2) ? Math.min(1, Math.max(-diff / 4, 0.3)) : 0,
      autoShift: true,
      aids: true,
      pitPlan,
    };

    // --- Recovery: facing the wrong way or stuck ----------------------------------
    const tangent = Math.atan2(track.ty[pos.idx], track.tx[pos.idx]);
    const wrongWay = Math.cos(car.heading - tangent) < 0;
    const started = world.tick > (session.startTick ?? 0) && car.pit.service <= 0;
    const canMove = car.fuel > 0 && !car.pit.inLane && !car.finished;
    this.stuckTime = started && canMove && (Math.abs(car.speed) < 1.5 || wrongWay) ? this.stuckTime + dt : 0;
    if (this.stuckTime > 2.5) {
      this.stuckTime = 0;
      this.bias = 0;
      return { ...input, reset: true };
    }
    return input;
  }

  /** Is there a real corner (radius under ~150 m) within `dist` meters ahead? */
  private bendWithin(idx: number, dist: number): boolean {
    const n = this.track.n;
    for (let m = 0; m * this.track.step < dist; m += 2) {
      if (Math.abs(this.line.curvature[(idx + m) % n]) > 1 / 150) return true;
    }
    return false;
  }

  /** Speed limit for the racing line shifted by the current bias, including braking for the next 60 m. */
  private offsetPathSpeed(idx: number, from: number): number {
    const track = this.track;
    const n = track.n;
    const lim = track.width / 2 - EDGE_MARGIN;
    const mu = CAR.mu * this.skill.pace;
    const decel = 10.5 * this.skill.pace;
    const at = (i: number): [number, number] => {
      const d = Math.max(-lim, Math.min(lim, this.line.d[i] + this.bias));
      return [track.px[i] + track.nx[i] * d, track.py[i] + track.ny[i] * d];
    };
    let limit = Infinity;
    const k = 4;
    for (let m = from; m * track.step < 60 + from * track.step; m += 3) {
      const i = (idx + m) % n;
      const [ax, ay] = at((i - k + n) % n);
      const [px, py] = at(i);
      const [bx, by] = at((i + k) % n);
      const cross = Math.abs((px - ax) * (by - ay) - (py - ay) * (bx - ax));
      const kappa = (2 * cross) / Math.max(1e-6, Math.hypot(px - ax, py - ay) * Math.hypot(bx - px, by - py) * Math.hypot(bx - ax, by - ay));
      const denom = kappa - mu * G * this.kdf;
      const v = denom > 1e-5 ? Math.sqrt((mu * G) / denom) : 95;
      limit = Math.min(limit, Math.sqrt(v * v + 2 * decel * (m - from) * track.step));
    }
    return limit;
  }

  /** Cars around us: a passing offset, and the speed to hold if we can't get by. */
  private traffic(world: WorldState, s: number, d: number, v: number, dt: number): { bias: number; follow: number } {
    const track = this.track;
    const lim = track.width / 2 - EDGE_MARGIN;
    const me = world.cars[this.index];
    const myIdx = me.trackIdx < 0 ? 0 : me.trackIdx;
    const lineHere = this.line.d[myIdx];
    const range = 10 + v * 1.3;
    let follow = Infinity;
    let push = 0;
    // On a straight, sit right in the tow to build a run; in corners, leave more room.
    const onStraight = !this.bendWithin(myIdx, 12 + v * 0.8);
    let target: { k: number; ds: number; d: number } | null = null;
    let passed: { ds: number; d: number } | null = null;
    this.passCooldown = Math.max(0, this.passCooldown - dt);

    for (let k = 0; k < world.cars.length; k++) {
      if (k === this.index) continue;
      const o = world.cars[k];
      // Cars in their box are out of the way; in the lane, only other cars in the lane matter.
      if (o.pit.service > 0 || o.pit.inLane !== me.pit.inLane) continue;
      const op = locate(track, o.x, o.y, o.trackIdx);
      let ds = op.s - s;
      if (ds > track.length / 2) ds -= track.length;
      if (ds < -track.length / 2) ds += track.length;
      const lat = op.d - d;
      if (this.passing?.car === k) passed = { ds, d: op.d };
      // Don't drive into the car ahead: hold a gap that grows with speed.
      if (ds > 0 && ds < range && Math.abs(lat) < CAR.width + 0.5) {
        const gap = ds - CAR.length - 1 - me.speed * (onStraight ? 0.03 : 0.1);
        follow = Math.min(follow, Math.max(0, o.speed + gap * 0.8));
      }
      const myLine = me.pit.inLane ? d : lineHere;
      // The nearest car close ahead on our line is the one to pass.
      // Close up in the tow first, then pull out.
      const passRange = CAR.length + 2.5 + v * 0.06;
      if (ds > 0 && ds < passRange && Math.abs(op.d - myLine) < CAR.width + 1 && (!target || ds < target.ds)) target = { k, ds, d: op.d };
      // Alongside a car we aren't passing: keep a car's width of room.
      // A car overlapping us gets racing room: the one alongside has a right to its line.
      if (this.passing?.car !== k && Math.abs(ds) < CAR.length + 1 && Math.abs(lat) < CAR.width + 1.2) {
        push += (lat > 0 ? -1 : 1) * (CAR.width + 1.2 - Math.abs(lat)) * 1.5;
      }
    }

    if (me.pit.inLane) {
      this.passing = null;
      return { bias: 0, follow };
    }
    // Keep a pass going until we're clear ahead, it drops back out of range, or it takes too long.
    if (this.passing) {
      this.passing.time += dt;
      if (!passed || passed.ds < -CAR.length * 1.3 || passed.ds > CAR.length + 12 + v * 0.5 || this.passing.time > 10) {
        if (passed && passed.ds > 0) this.passCooldown = 3;
        this.passing = null;
      }
    }
    // Corner coming up and not yet alongside: tuck back in behind rather than go round off line.
    if (this.passing && passed && passed.ds > CAR.length + 4 && this.bendWithin(myIdx, 12 + v * 0.8)) {
      this.passing = null;
      this.passCooldown = 1;
    }
    // Pull out of the tow only on a straight.
    if (!this.passing && target && onStraight && this.passCooldown <= 0 && me.speed > world.cars[target.k].speed - 2) {
      // Go round on the side with more room, preferring the side our line is already on.
      const room = CAR.width + 1.3;
      const canLeft = target.d - room > -lim;
      const canRight = target.d + room < lim;
      const prefer: -1 | 1 = lineHere < target.d ? -1 : 1;
      const side = (prefer < 0 ? canLeft : canRight) ? prefer : prefer < 0 ? (canRight ? 1 : 0) : canLeft ? -1 : 0;
      if (side !== 0) {
        this.passing = { car: target.k, side, time: 0 };
        passed = { ds: target.ds, d: target.d };
      }
    }
    let bias = push;
    if (this.passing && passed) {
      const want = Math.max(-lim, Math.min(lim, passed.d + this.passing.side * (CAR.width + 1.3)));
      // Squeezed against the edge before getting alongside: give up and tuck in behind.
      if (Math.abs(want - passed.d) < CAR.width + 0.3 && passed.ds > CAR.length * 0.8) {
        this.passing = null;
        this.passCooldown = 3;
      } else bias += want - lineHere;
    }
    return { bias: Math.max(-2 * lim, Math.min(2 * lim, bias)), follow };
  }

  private approachingPit(s: number): boolean {
    const pit = this.track.pit;
    if (!pit) return false;
    let toEntry = pit.entry - s;
    if (toEntry < -this.track.length / 2) toEntry += this.track.length;
    // From 250 m before the entry until our box (the car is still swinging into the lane after the line).
    let entryToBox = boxS(this.track, this.slot) - pit.entry;
    if (entryToBox < 0) entryToBox += this.track.length;
    return toEntry < 250 && toEntry > -entryToBox;
  }

  private learnFuel(car: CarState): void {
    const laps = car.timing.laps;
    if (laps === this.lapsSeen) return;
    if (this.lapsSeen >= 0 && this.fuelAtLap > car.fuel) {
      const used = this.fuelAtLap - car.fuel;
      this.fuelPerLap = this.fuelPerLap < 0 ? used : this.fuelPerLap * 0.5 + used * 0.5;
    }
    this.fuelAtLap = car.fuel;
    this.lapsSeen = laps;
  }

  /** Decide on a stop once per visit: fuel to the finish, and tires if they're going off. */
  private pitDecision(car: CarState, world: WorldState): PitPlan | undefined {
    const session = world.session;
    if (this.planned && car.pit.stops > this.stopsAtPlan && !car.pit.inLane) this.planned = null;
    if (this.planned || session.mode !== 'race' || car.finished || car.pit.inLane) return undefined;
    const pit = this.track.pit;
    if (!pit) return undefined;
    // Decide half a lap before the pit entry.
    let toEntry = pit.entry - car.timing.s;
    if (toEntry < 0) toEntry += this.track.length;
    if (toEntry > this.track.length * 0.5 || toEntry < 300) return undefined;

    const perLap = (this.fuelPerLap > 0 ? this.fuelPerLap : FUEL_PER_LAP_GUESS * session.fuelUse) * 1.05;
    // Laps still to start after this one (this lap ends past the pit entry).
    const lapsAfter = session.laps - car.timing.laps - 1;
    if (lapsAfter <= 0) return undefined;
    const fuelAtEntry = car.fuel - perLap * (toEntry / this.track.length);
    const fuelNeeded = perLap * (lapsAfter + 0.6);
    const wear = Math.max(...car.wheels.map((w) => w.wear));
    // Wear per lap so far, to see whether these tires will reach the flag.
    const lapsOnTires = Math.max(0.5, car.timing.laps - this.lapsAtTireChange + car.timing.s / this.track.length);
    const wearPerLap = wear / lapsOnTires;
    const wearAtFlag = wear + wearPerLap * (lapsAfter + 1);
    const lowFuel = fuelAtEntry < perLap * 1.4 && fuelAtEntry < fuelNeeded;
    const wornOut = wear + wearPerLap > 0.8 && wearAtFlag > 0.9 && lapsAfter >= 2;
    if (!lowFuel && !wornOut) return undefined;
    const fuel = Math.max(0, Math.min(FUEL.tankLiters, Math.ceil(fuelNeeded - fuelAtEntry + perLap * 0.5)));
    const tires: Compound | null = wornOut || wearAtFlag > 0.75 ? (lapsAfter <= 3 ? 'soft' : 'medium') : null;
    if (tires) this.lapsAtTireChange = car.timing.laps + 1;
    this.planned = { fuel, tires };
    this.stopsAtPlan = car.pit.stops;
    return this.planned;
  }
}
