/**
 * Detects a quick swipe on a pedal (used for gear shifts) while letting slow
 * finger movement through as analog pedal travel. Pure logic, no DOM.
 */
export interface FlickConfig {
  /** Minimum finger travel in CSS px within the window. */
  minDistance: number;
  /** Time window in ms that the travel must happen within. */
  windowMs: number;
  /** After a flick fires, ignore further flicks this long (ms). */
  cooldownMs: number;
}

export const DEFAULT_FLICK: FlickConfig = { minDistance: 36, windowMs: 120, cooldownMs: 220 };

interface Sample {
  t: number;
  x: number;
  y: number;
}

export class FlickDetector {
  private samples: Sample[] = [];
  private lastFire = -Infinity;

  constructor(private readonly cfg: FlickConfig = DEFAULT_FLICK) {}

  reset(): void {
    this.samples = [];
  }

  /** Add a finger position; returns true exactly once per detected flick. */
  add(t: number, x: number, y: number): boolean {
    this.samples.push({ t, x, y });
    while (this.samples.length > 0 && t - this.samples[0].t > this.cfg.windowMs) {
      this.samples.shift();
    }
    if (t - this.lastFire < this.cfg.cooldownMs) return false;
    const first = this.samples[0];
    const dist = Math.hypot(x - first.x, y - first.y);
    if (dist >= this.cfg.minDistance) {
      this.lastFire = t;
      this.samples = [{ t, x, y }];
      return true;
    }
    return false;
  }
}
