import { CAR } from './params';
import { locate, type Track } from './track';
import { NEUTRAL_INPUT, type CarInput, type CarState } from './types';

/**
 * A simple driver that follows the center line (pure pursuit) and picks a
 * speed from the curvature ahead. Used by tests and later as a base for AI.
 */
export function botInput(car: CarState, track: Track, caution = 0.7): CarInput {
  const pos = locate(track, car.x, car.y, car.trackIdx);
  const v = Math.max(car.speed, 1);
  const look = Math.round((8 + v * 0.6) / track.step);
  const j = (pos.idx + look) % track.n;
  const dx = track.px[j] - car.x;
  const dy = track.py[j] - car.y;
  const angle = Math.atan2(dy, dx) - car.heading;
  const err = Math.atan2(Math.sin(angle), Math.cos(angle));
  const steer = Math.max(-1, Math.min(1, err * 3));

  // Target speed: the slowest corner ahead, allowing for braking to it.
  let target = 90;
  const decel = 9;
  for (let k = 1; k * track.step < 220; k += 2) {
    const i = (pos.idx + k) % track.n;
    const kappa = Math.abs(track.curvature[i]);
    const corner = kappa > 1e-4 ? Math.sqrt((caution * CAR.mu * 9.81) / kappa) : 90;
    const allowed = Math.sqrt(corner * corner + 2 * decel * k * track.step);
    target = Math.min(target, allowed);
  }
  const diff = target - car.speed;
  return {
    ...NEUTRAL_INPUT,
    steer,
    // Ease the throttle in while cornering hard.
    throttle: diff > 0 ? Math.min(1, diff / 3) * Math.max(0.2, 1 - Math.abs(car.accelLat) / 12) : 0,
    brake: diff < -1 ? Math.min(1, -diff / 6) : 0,
    autoShift: true,
    aids: true,
  };
}
