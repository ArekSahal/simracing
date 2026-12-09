/**
 * Detects a quick sideways flick of the pedal thumb (gear shift) while the
 * thumb keeps pressing. Vertical movement is pedal travel, so a flick must be
 * fast, mostly horizontal, and long enough.
 *
 * A flick must move away from the thumb's home position (where it touched
 * down), so bringing the thumb back after a shift does not shift the other way.
 * Pure logic, no DOM.
 */
export interface SwipeConfig {
  /** Minimum horizontal travel in CSS px within the window. */
  minDistance: number;
  /** Time window in ms the travel must happen within. */
  windowMs: number;
  /** Horizontal travel must be at least this many times the vertical travel. */
  minRatio: number;
  /** Ignore further flicks for this long after one fires (ms). */
  cooldownMs: number;
  /** A flick may start at most this far (px) on the opposite side of home. */
  homeSlack: number;
}

export const DEFAULT_SWIPE: SwipeConfig = { minDistance: 34, windowMs: 160, minRatio: 1.6, cooldownMs: 200, homeSlack: 12 };

interface Sample {
  t: number;
  x: number;
  y: number;
}

export class SwipeDetector {
  private samples: Sample[] = [];
  private lastFire = -Infinity;
  private homeX = 0;

  constructor(private readonly cfg: SwipeConfig = DEFAULT_SWIPE) {}

  /** Start tracking a new touch; `homeX` is where the thumb came down. */
  reset(homeX: number): void {
    this.samples = [];
    this.homeX = homeX;
  }

  /** Add a thumb position. Returns 1 for a flick right, -1 for a flick left, 0 otherwise. */
  add(t: number, x: number, y: number): -1 | 0 | 1 {
    this.samples.push({ t, x, y });
    while (this.samples.length > 1 && t - this.samples[0].t > this.cfg.windowMs) this.samples.shift();
    if (t - this.lastFire < this.cfg.cooldownMs) return 0;
    const first = this.samples[0];
    const dx = x - first.x;
    const dy = y - first.y;
    if (Math.abs(dx) < this.cfg.minDistance || Math.abs(dx) < this.cfg.minRatio * Math.abs(dy)) return 0;
    const dir = dx > 0 ? 1 : -1;
    const startsFromHome = (first.x - this.homeX) * dir >= -this.cfg.homeSlack;
    const endsAway = (x - this.homeX) * dir >= this.cfg.minDistance * 0.6;
    if (startsFromHome && endsAway) {
      this.lastFire = t;
      this.samples = [{ t, x, y }];
      return dir;
    }
    return 0;
  }
}
