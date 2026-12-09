/**
 * Track geometry: a closed center-line spline with a width, plus kerbs,
 * run-off (grass or gravel) and walls, all precomputed per sample.
 * Queries are local searches around a hint index, so they cost the same on
 * any length of track. Pure data and math: no DOM.
 */

export type Surface = 'asphalt' | 'kerb' | 'grass' | 'gravel';

export interface SurfaceProps {
  /** Grip multiplier on the tire's friction. */
  grip: number;
  /** Extra rolling resistance coefficient (fraction of load). */
  drag: number;
}

export const SURFACES: Record<Surface, SurfaceProps> = {
  asphalt: { grip: 1, drag: 0 },
  kerb: { grip: 0.92, drag: 0.01 },
  grass: { grip: 0.55, drag: 0.06 },
  gravel: { grip: 0.45, drag: 0.35 },
};

export interface TrackDef {
  name: string;
  /** Control points of the closed center line, meters, in driving order. */
  points: [number, number][];
  width: number;
  /** Max distance from the center line to the walls. */
  wallOffset: number;
  /** Where the start/finish line is, as a fraction of lap distance. */
  startFraction?: number;
  /** Pit lane beside the start straight, on the right: entry and exit as meters before/after the line, box position after the line. */
  pit?: { entryBefore: number; exitAfter: number; box: number };
}

export interface PitLane {
  /** Lap distances of the pit entry and exit lines (the lane wraps across s = 0). */
  entry: number;
  exit: number;
  /** Lane spans this range of lateral offset (right of the track). */
  inner: number;
  outer: number;
  /** First pit box: lap distance and lateral offset of its center (the boxes line the outer side). */
  boxS: number;
  boxD: number;
  /** Lateral offset of the fast lane that runs past the boxes. */
  laneD: number;
  /** Speed limit, m/s. */
  limit: number;
}

export interface Track {
  name: string;
  width: number;
  kerbWidth: number;
  /** Lap length in meters. */
  length: number;
  /** Sample spacing in meters. */
  step: number;
  n: number;
  /** Per sample: position, unit tangent, unit right normal, distance along lap, signed curvature (+ = turning right). */
  px: Float64Array;
  py: Float64Array;
  tx: Float64Array;
  ty: Float64Array;
  nx: Float64Array;
  ny: Float64Array;
  s: Float64Array;
  curvature: Float64Array;
  /** Per sample and side (0 = left, 1 = right): has kerb, has gravel, wall distance from center. */
  kerb: Uint8Array;
  gravel: Uint8Array;
  wall: Float64Array;
  /** Lap distances of the two sector boundaries. */
  sectors: [number, number];
  pit: PitLane | null;
}

export interface TrackPos {
  idx: number;
  /** Distance along the lap, 0..length. */
  s: number;
  /** Signed lateral offset from the center line, + = right. */
  d: number;
}

const STEP = 2;
const KERB_WIDTH = 1.2;
/** Corners tighter than this radius get kerbs; tighter than GRAVEL_RADIUS get gravel on the outside. */
const KERB_RADIUS = 160;
const GRAVEL_RADIUS = 90;

/** Centripetal Catmull-Rom through closed control points, sampled densely. */
function splineClosed(pts: [number, number][], perSeg = 40): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const t01 = Math.pow(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), 0.5) || 1e-6;
    const t12 = Math.pow(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), 0.5) || 1e-6;
    const t23 = Math.pow(Math.hypot(p3[0] - p2[0], p3[1] - p2[1]), 0.5) || 1e-6;
    for (let k = 0; k < perSeg; k++) {
      const t = k / perSeg;
      const pt: [number, number] = [0, 0];
      for (let c = 0; c < 2; c++) {
        const m1 = (p2[c] - p1[c] + t12 * ((p1[c] - p0[c]) / t01 - (p2[c] - p0[c]) / (t01 + t12))) ;
        const m2 = (p2[c] - p1[c] + t12 * ((p3[c] - p2[c]) / t23 - (p3[c] - p1[c]) / (t12 + t23)));
        const a = 2 * (p1[c] - p2[c]) + m1 + m2;
        const b = -3 * (p1[c] - p2[c]) - m1 - m1 - m2;
        pt[c] = a * t * t * t + b * t * t + m1 * t + p1[c];
      }
      out.push(pt);
    }
  }
  return out;
}

/** Resample a closed polyline at even arc-length spacing. */
function resample(poly: [number, number][], step: number): { pts: [number, number][]; length: number } {
  const cum = [0];
  for (let i = 1; i <= poly.length; i++) {
    const a = poly[i - 1];
    const b = poly[i % poly.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[cum.length - 1];
  const n = Math.round(length / step);
  const pts: [number, number][] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = (k * length) / n;
    while (cum[j + 1] < target) j++;
    const a = poly[j];
    const b = poly[(j + 1) % poly.length];
    const f = (target - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return { pts, length };
}

export function buildTrack(def: TrackDef): Track {
  const dense = splineClosed(def.points);
  let { pts, length } = resample(dense, STEP);
  // Rotate so sample 0 sits on the start/finish line.
  const startIdx = Math.round((def.startFraction ?? 0) * pts.length) % pts.length;
  pts = pts.slice(startIdx).concat(pts.slice(0, startIdx));
  const n = pts.length;
  const step = length / n;
  const t = {
    px: new Float64Array(n), py: new Float64Array(n),
    tx: new Float64Array(n), ty: new Float64Array(n),
    nx: new Float64Array(n), ny: new Float64Array(n),
    s: new Float64Array(n), curvature: new Float64Array(n),
  };
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    t.px[i] = pts[i][0];
    t.py[i] = pts[i][1];
    t.tx[i] = dx / l;
    t.ty[i] = dy / l;
    // Right of the driving direction (y points down on screen).
    t.nx[i] = -dy / l;
    t.ny[i] = dx / l;
    t.s[i] = i * step;
  }
  // Curvature from the change in heading, smoothed over a few samples.
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const cross = t.tx[i] * t.ty[j] - t.ty[i] * t.tx[j];
    const dot = t.tx[i] * t.tx[j] + t.ty[i] * t.ty[j];
    raw[i] = Math.atan2(cross, dot) / step;
  }
  const W = 4;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -W; k <= W; k++) sum += raw[(i + k + n) % n];
    t.curvature[i] = sum / (2 * W + 1);
  }

  // Kerbs on both edges through corners (spread a little before and after);
  // gravel on the outside of tight corners.
  const kerb = new Uint8Array(n * 2);
  const gravel = new Uint8Array(n * 2);
  const SPREAD = 10;
  for (let i = 0; i < n; i++) {
    const c = t.curvature[i];
    if (Math.abs(c) > 1 / KERB_RADIUS) {
      for (let k = -SPREAD; k <= SPREAD; k++) {
        const j = (i + k + n) % n;
        kerb[j * 2] = 1;
        kerb[j * 2 + 1] = 1;
      }
    }
    if (Math.abs(c) > 1 / GRAVEL_RADIUS) {
      const outside = c > 0 ? 0 : 1; // turning right: outside is left
      for (let k = -SPREAD; k <= SPREAD * 3; k++) gravel[((i + k + n) % n) * 2 + outside] = 1;
    }
  }

  // Walls: as far out as wallOffset, but never closer than halfway to another part of the track.
  const wall = new Float64Array(n * 2).fill(def.wallOffset);
  const minWall = def.width / 2 + KERB_WIDTH + 4;
  const skip = Math.ceil(80 / step);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const gap = Math.min(Math.abs(i - j), n - Math.abs(i - j));
      if (gap < skip) continue;
      const dx = t.px[j] - t.px[i];
      const dy = t.py[j] - t.py[i];
      const dist = Math.hypot(dx, dy);
      if (dist > def.wallOffset * 2 + def.width) continue;
      const side = dx * t.nx[i] + dy * t.ny[i] > 0 ? 1 : 0;
      const half = Math.max(minWall, dist / 2);
      if (half < wall[i * 2 + side]) wall[i * 2 + side] = half;
    }
  }

  let pit: PitLane | null = null;
  if (def.pit) {
    const half = def.width / 2;
    pit = {
      entry: length - def.pit.entryBefore,
      exit: def.pit.exitAfter,
      inner: half + 3,
      outer: half + 13,
      boxS: def.pit.box,
      boxD: half + 10,
      laneD: half + 5.5,
      limit: 60 / 3.6,
    };
    // Move the right-hand wall out past the pit lane along its length.
    for (let i = 0; i < n; i++) {
      if (inPitWindow(pit, length, i * step)) wall[i * 2 + 1] = Math.max(wall[i * 2 + 1], pit.outer + 3);
    }
  }

  return {
    name: def.name,
    width: def.width,
    kerbWidth: KERB_WIDTH,
    length,
    step,
    n,
    ...t,
    kerb,
    gravel,
    wall,
    sectors: [length / 3, (2 * length) / 3],
    pit,
  };
}

/** Is lap distance s between the pit entry and exit (wrapping across the line)? */
export function inPitWindow(pit: PitLane, _length: number, s: number): boolean {
  return pit.entry > pit.exit ? s >= pit.entry || s <= pit.exit : s >= pit.entry && s <= pit.exit;
}

/** Is this position in the pit lane itself (not just beside the track)? */
export function inPitLane(track: Track, pos: TrackPos): boolean {
  const p = track.pit;
  return !!p && pos.d > track.width / 2 + 1.5 && pos.d < p.outer + 1 && inPitWindow(p, track.length, pos.s);
}

/**
 * Nearest center-line position to (x, y), searching `window` samples either
 * side of `hint`. Pass hint < 0 for a full search (spawning, resets).
 */
export function locate(track: Track, x: number, y: number, hint: number, window = 20): TrackPos {
  const { n } = track;
  let best = 0;
  let bestD2 = Infinity;
  const from = hint < 0 ? 0 : hint - window;
  const to = hint < 0 ? n - 1 : hint + window;
  for (let k = from; k <= to; k++) {
    const i = ((k % n) + n) % n;
    const dx = x - track.px[i];
    const dy = y - track.py[i];
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  // Project onto the tangent for a continuous s, and onto the normal for d.
  const dx = x - track.px[best];
  const dy = y - track.py[best];
  const along = dx * track.tx[best] + dy * track.ty[best];
  let s = track.s[best] + along;
  if (s < 0) s += track.length;
  if (s >= track.length) s -= track.length;
  return { idx: best, s, d: dx * track.nx[best] + dy * track.ny[best] };
}

export function surfaceAt(track: Track, pos: TrackPos): Surface {
  const half = track.width / 2;
  const ad = Math.abs(pos.d);
  if (ad <= half) return 'asphalt';
  // The pit lane and the apron between it and the track are paved.
  if (track.pit && pos.d > 0 && pos.d <= track.pit.outer && inPitWindow(track.pit, track.length, pos.s)) return 'asphalt';
  const side = pos.d > 0 ? 1 : 0;
  if (ad <= half + track.kerbWidth && track.kerb[pos.idx * 2 + side]) return 'kerb';
  return track.gravel[pos.idx * 2 + side] ? 'gravel' : 'grass';
}

/** Wall distance on the side of `pos`. */
export function wallAt(track: Track, pos: TrackPos): number {
  return track.wall[pos.idx * 2 + (pos.d > 0 ? 1 : 0)];
}

/** Grid slot: `back` meters behind the start line, on the center line, facing the driving direction. */
export function gridPosition(track: Track, back: number): { x: number; y: number; heading: number; idx: number } {
  const i = (track.n - Math.round(back / track.step)) % track.n;
  return { x: track.px[i], y: track.py[i], heading: Math.atan2(track.ty[i], track.tx[i]), idx: i };
}

/** Pit boxes are this far apart down the lane, one per grid slot. */
export const PIT_BOX_SPACING = 15;
/** Distance over which a car swings from the fast lane into its box. */
const BOX_SWING = 12;

/**
 * Where a car driving through the pit lane should be at lap distance s:
 * in from the track after the entry line, along the fast lane, into its box
 * (`box`, a lap distance; null once served) and back out before the exit.
 * Null outside the pit window.
 */
export function pitLineD(track: Track, s: number, box: number | null): number | null {
  const pit = track.pit;
  if (!pit || !inPitWindow(pit, track.length, s)) return null;
  const wrap = (x: number) => (x < 0 ? x + track.length : x);
  const fromEntry = wrap(s - pit.entry);
  const toExit = wrap(pit.exit - s);
  const ramp = Math.min(1, fromEntry / 40, toExit / 80);
  let d = pit.laneD * ramp;
  if (box !== null) {
    let ahead = box - s;
    if (ahead < -track.length / 2) ahead += track.length;
    if (ahead > track.length / 2) ahead -= track.length;
    if (ahead > -6 && ahead < BOX_SWING) {
      const k = ahead <= 0 ? 1 : 1 - ahead / BOX_SWING;
      d += (pit.boxD - d) * Math.min(1, k * 1.4);
    }
  }
  return d;
}

/** Lap distance of a car's pit box (slot 0 is the first box). */
export function boxS(track: Track, slot: number): number {
  return track.pit ? (track.pit.boxS + slot * PIT_BOX_SPACING) % track.length : 0;
}
