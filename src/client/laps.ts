import type { CarState, Track } from '../sim';

/** One pose every RECORD_EVERY sim ticks (60 Hz at a 240 Hz sim). */
const RECORD_EVERY = 4;

export interface Pose {
  x: number;
  y: number;
  heading: number;
}

/** A recorded lap: flat arrays of x, y, heading and lap distance per sample. */
interface Recording {
  x: number[];
  y: number[];
  h: number[];
  s: number[];
}

const empty = (): Recording => ({ x: [], y: [], h: [], s: [] });

/**
 * Records the lap in progress, keeps the best valid lap as a ghost, and gives
 * the live time delta to it at the same point on track.
 */
export class LapRecorder {
  private current: Recording = empty();
  private ghost: Recording | null;
  private lapsSeen = 0;
  private lapStart = -1;
  private readonly key: string;

  constructor(
    track: Track,
    private readonly dt: number,
  ) {
    this.key = `simracing.ghost.${track.name}`;
    this.ghost = load(this.key);
  }

  get ghostTime(): number {
    return this.ghost ? (this.ghost.x.length * RECORD_EVERY * this.dt) : -1;
  }

  /** Call once per sim tick with the new car state. */
  onTick(car: CarState, tick: number): void {
    const t = car.timing;
    if (t.laps !== this.lapsSeen) {
      // A lap just finished. Keep it if it is the new best.
      if (t.lastLapValid && t.lastLap === t.bestLap && this.current.x.length > 10) {
        this.ghost = this.current;
        save(this.key, this.ghost);
      }
      this.lapsSeen = t.laps;
    }
    if (t.lapStartTick !== this.lapStart) {
      this.lapStart = t.lapStartTick;
      this.current = empty();
    }
    if (t.lapStartTick >= 0 && (tick - t.lapStartTick) % RECORD_EVERY === 0) {
      this.current.x.push(car.x);
      this.current.y.push(car.y);
      this.current.h.push(car.heading);
      this.current.s.push(t.s);
    }
  }

  /** Ghost pose at this many seconds into the lap, or null. */
  ghostAt(lapSeconds: number): Pose | null {
    const g = this.ghost;
    if (!g || lapSeconds < 0) return null;
    const f = lapSeconds / (RECORD_EVERY * this.dt);
    const i = Math.floor(f);
    if (i >= g.x.length - 1) return null;
    const k = f - i;
    return {
      x: g.x[i] + (g.x[i + 1] - g.x[i]) * k,
      y: g.y[i] + (g.y[i + 1] - g.y[i]) * k,
      heading: g.h[i] + (g.h[i + 1] - g.h[i]) * k,
    };
  }

  /** Current lap time minus the ghost's time at the same lap distance (seconds), or null. */
  delta(s: number, lapSeconds: number): number | null {
    const g = this.ghost;
    if (!g || lapSeconds < 1) return null;
    // Lap distance is increasing through the lap: binary search.
    let lo = 0;
    let hi = g.s.length - 1;
    if (s < g.s[0] || s > g.s[hi]) return null;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (g.s[mid] < s) lo = mid;
      else hi = mid;
    }
    const k = (s - g.s[lo]) / Math.max(1e-6, g.s[hi] - g.s[lo]);
    const ghostTime = (lo + k) * RECORD_EVERY * this.dt;
    return lapSeconds - ghostTime;
  }

  ghostPath(): Recording | null {
    return this.ghost;
  }

  clearGhost(): void {
    this.ghost = null;
    try {
      localStorage.removeItem(this.key);
    } catch {
      // ignore
    }
  }
}

function save(key: string, r: Recording): void {
  try {
    const round = (a: number[], d: number) => a.map((v) => Math.round(v * d) / d);
    localStorage.setItem(key, JSON.stringify({ x: round(r.x, 100), y: round(r.y, 100), h: round(r.h, 1000), s: round(r.s, 100) }));
  } catch {
    // Storage full or unavailable: the ghost lasts for this session.
  }
}

function load(key: string): Recording | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const r = JSON.parse(raw) as Recording;
    return Array.isArray(r.x) && r.x.length > 10 ? r : null;
  } catch {
    return null;
  }
}

export function formatTime(seconds: number): string {
  if (seconds < 0) return '-:--.---';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
