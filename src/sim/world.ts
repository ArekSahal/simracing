import { CAR } from './params';
import { createCar, stepCar, wheelWorldPositions } from './car';
import { updateTiming } from './timing';
import { SURFACES, gridPosition, locate, surfaceAt, wallAt, type SurfaceProps, type Track } from './track';
import { NEUTRAL_INPUT, type CarInput, type CarState, type WorldState } from './types';

/** Physics rate. Tire forces are stiff, so the sim runs well above display rate. */
export const SIM_HZ = 240;
export const SIM_DT = 1 / SIM_HZ;

/** How far behind the start line the car starts, so its first crossing starts lap 1. */
const GRID_BACK = 40;
/** Bounciness and friction of the walls. */
const WALL_RESTITUTION = 0.25;
const WALL_FRICTION = 0.5;

export function createWorld(track: Track | null = null): WorldState {
  if (!track) return { tick: 0, cars: [createCar()] };
  const g = gridPosition(track, GRID_BACK);
  const car = createCar(g.x, g.y, g.heading);
  return { tick: 0, cars: [{ ...car, trackIdx: g.idx, timing: { ...car.timing, s: track.s[g.idx] } }] };
}

/**
 * Advance the world one fixed tick. Pure: same state + same inputs = same result.
 * inputs[i] drives cars[i]; a missing input means hands off.
 */
export function stepWorld(world: WorldState, inputs: readonly CarInput[], track: Track | null = null): WorldState {
  const tick = world.tick + 1;
  return {
    tick,
    cars: world.cars.map((car, i) => stepOne(car, inputs[i] ?? NEUTRAL_INPUT, track, tick)),
  };
}

function stepOne(car: CarState, input: CarInput, track: Track | null, tick: number): CarState {
  if (!track) return stepCar(car, input, SIM_DT);
  if (input.reset) return resetCar(car, track);

  const pos = locate(track, car.x, car.y, car.trackIdx);
  const surfaces: SurfaceProps[] = wheelWorldPositions(car).map(([x, y]) => SURFACES[surfaceAt(track, locate(track, x, y, pos.idx, 8))]);
  let next = stepCar(car, input, SIM_DT, surfaces);
  next = collideWalls(next, track, pos.idx);
  const np = locate(track, next.x, next.y, pos.idx);
  const offTrack = Math.abs(np.d) > track.width / 2 + track.kerbWidth + 0.8;
  const timing = updateTiming(next.timing, track, car.timing.s, np.s, tick, SIM_DT, offTrack);
  return { ...next, trackIdx: np.idx, timing };
}

/** Back on the center line at the nearest point, stopped, facing the right way. The lap no longer counts. */
export function resetCar(car: CarState, track: Track): CarState {
  const pos = locate(track, car.x, car.y, car.trackIdx < 0 ? -1 : car.trackIdx, 40);
  const i = pos.idx;
  const fresh = createCar(track.px[i], track.py[i], Math.atan2(track.ty[i], track.tx[i]));
  return {
    ...fresh,
    gear: 1,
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
