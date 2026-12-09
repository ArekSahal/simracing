import { CAR } from './params';
import { inPitWindow, locate, type Track } from './track';
import { NEUTRAL_INPUT, type CarInput, type CarState } from './types';

export interface BotOptions {
  /** Fraction of the grip limit to corner at. */
  caution?: number;
  /** Drive into the pit lane and stop in the box on this visit. */
  pit?: boolean;
}

/**
 * A simple driver that follows the center line (pure pursuit) and picks a
 * speed from the curvature ahead. It can also take the pit lane and stop in
 * the box. Used by tests and later as a base for AI.
 */
export function botInput(car: CarState, track: Track, opts: BotOptions = {}): CarInput {
  const caution = opts.caution ?? 0.7;
  const pos = locate(track, car.x, car.y, car.trackIdx);
  const v = Math.max(car.speed, 1);
  const pit = track.pit;
  // Commit to the pits only when approaching the entry, then follow the lane until the exit.
  let approaching = false;
  if (opts.pit && pit && !car.pit.served) {
    let toEntry = pit.entry - pos.s;
    if (toEntry < -track.length / 2) toEntry += track.length;
    approaching = toEntry < 250 && toEntry > -20;
  }
  const pitting = approaching || car.pit.inLane;

  // Lateral target: the pit lane line while pitting, else the center line.
  // Ramp in after the entry line and back out before the exit line, staying on the paved apron.
  const offsetAt = (s: number) => {
    if (!pitting || !pit || !inPitWindow(pit, track.length, s)) return 0;
    const wrap = (x: number) => (x < 0 ? x + track.length : x);
    const fromEntry = wrap(s - pit.entry);
    const toExit = wrap(pit.exit - s);
    return pit.boxD * Math.min(1, fromEntry / 40, toExit / 80);
  };

  const look = Math.round((8 + v * 0.6) / track.step);
  const j = (pos.idx + look) % track.n;
  const off = offsetAt(track.s[j]);
  const dx = track.px[j] + track.nx[j] * off - car.x;
  const dy = track.py[j] + track.ny[j] * off - car.y;
  const angle = Math.atan2(dy, dx) - car.heading;
  const err = Math.atan2(Math.sin(angle), Math.cos(angle));
  const steer = Math.max(-1, Math.min(1, err * 3));

  // Target speed: the slowest corner ahead, allowing for braking to it.
  let target = 90;
  const decel = 9;
  for (let k = 1; k * track.step < 220; k += 2) {
    const i = (pos.idx + k) % track.n;
    const kappa = Math.abs(track.curvature[i]);
    let corner = kappa > 1e-4 ? Math.sqrt((caution * CAR.mu * 9.81) / kappa) : 90;
    if (pitting && pit && inPitWindow(pit, track.length, track.s[i])) corner = Math.min(corner, pit.limit - 1);
    target = Math.min(target, Math.sqrt(corner * corner + 2 * decel * k * track.step));
  }
  if (pitting && pit && !car.pit.served) {
    // Stop at the box.
    let toBox = pit.boxS - pos.s;
    if (toBox < -track.length / 2) toBox += track.length;
    if (toBox > -2) target = Math.min(target, Math.sqrt(2 * 4 * Math.max(0, toBox - 1)));
  }
  const diff = target - car.speed;
  return {
    ...NEUTRAL_INPUT,
    steer,
    // Ease the throttle in while cornering hard.
    throttle: diff > 0 ? Math.min(1, diff / 3) * Math.max(0.2, 1 - Math.abs(car.accelLat) / 12) : 0,
    brake: diff < -1 || (target < 0.5 && car.speed < 2) ? Math.min(1, Math.max(-diff / 6, 0.3)) : 0,
    autoShift: true,
    aids: true,
  };
}
