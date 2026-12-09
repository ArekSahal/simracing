import { MAX_CARS, boxS, inPitWindow, type Track } from '../sim';

/** Precomputed Path2D shapes for a track, in world meters. */
export interface TrackShapes {
  asphalt: Path2D;
  edges: Path2D;
  kerbs: Path2D;
  gravel: Path2D;
  walls: Path2D;
  /** Paved pit area, the dashed lane line, and the box outline. */
  pitApron: Path2D;
  pitLine: Path2D;
  pitBox: Path2D;
  start: { x: number; y: number; angle: number };
  /** Bounding box for the minimap. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function offsetPoint(t: Track, i: number, d: number): [number, number] {
  return [t.px[i] + t.nx[i] * d, t.py[i] + t.ny[i] * d];
}

/** Runs of consecutive samples where flag(i) is true (wrapping around the lap). */
function runs(n: number, flag: (i: number) => boolean): number[][] {
  const out: number[][] = [];
  let start = 0;
  while (start < n && flag(start)) start++;
  if (start === n) return [Array.from({ length: n + 1 }, (_, i) => i % n)];
  let cur: number[] = [];
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    if (flag(i)) cur.push(i);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

export function buildShapes(t: Track): TrackShapes {
  const half = t.width / 2;
  const closed = (d: number | ((i: number) => number)) => {
    const p = new Path2D();
    for (let i = 0; i <= t.n; i++) {
      const j = i % t.n;
      const [x, y] = offsetPoint(t, j, typeof d === 'number' ? d : d(j));
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    return p;
  };

  const asphalt = closed(0);
  const edges = closed(half - 0.2);
  edges.addPath(closed(-(half - 0.2)));

  const kerbs = new Path2D();
  const gravel = new Path2D();
  for (const side of [0, 1]) {
    const sign = side === 1 ? 1 : -1;
    for (const run of runs(t.n, (i) => t.kerb[i * 2 + side] === 1)) {
      run.forEach((i, k) => {
        const [x, y] = offsetPoint(t, i, sign * (half + t.kerbWidth / 2));
        if (k === 0) kerbs.moveTo(x, y);
        else kerbs.lineTo(x, y);
      });
    }
    for (const run of runs(t.n, (i) => t.gravel[i * 2 + side] === 1)) {
      const inner = run.map((i) => offsetPoint(t, i, sign * (half + t.kerbWidth)));
      const outer = run.map((i) => offsetPoint(t, i, sign * (t.wall[i * 2 + side] - 0.5)));
      gravel.moveTo(inner[0][0], inner[0][1]);
      for (const [x, y] of inner) gravel.lineTo(x, y);
      for (let k = outer.length - 1; k >= 0; k--) gravel.lineTo(outer[k][0], outer[k][1]);
      gravel.closePath();
    }
  }
  const pitApron = new Path2D();
  const pitLine = new Path2D();
  const pitBox = new Path2D();
  const pit = t.pit;
  if (pit) {
    const lane = runs(t.n, (i) => inPitWindow(pit, t.length, t.s[i]))[0] ?? [];
    const inner = lane.map((i) => offsetPoint(t, i, half - 0.5));
    const outer = lane.map((i) => offsetPoint(t, i, pit.outer));
    if (inner.length) {
      pitApron.moveTo(inner[0][0], inner[0][1]);
      for (const [x, y] of inner) pitApron.lineTo(x, y);
      for (let k = outer.length - 1; k >= 0; k--) pitApron.lineTo(outer[k][0], outer[k][1]);
      pitApron.closePath();
      lane.forEach((i, k) => {
        const [x, y] = offsetPoint(t, i, pit.inner);
        if (k === 0) pitLine.moveTo(x, y);
        else pitLine.lineTo(x, y);
      });
    }
    // One box per grid slot down the lane.
    for (let slot = 0; slot < MAX_CARS; slot++) {
      const bi = Math.round(boxS(t, slot) / t.step) % t.n;
      const c = (ds: number, dd: number) => {
        const i = (bi + Math.round(ds / t.step) + t.n) % t.n;
        return offsetPoint(t, i, pit.boxD + dd);
      };
      const corners = [c(-4, -2), c(4, -2), c(4, 2), c(-4, 2)];
      pitBox.moveTo(corners[0][0], corners[0][1]);
      for (const [x, y] of corners.slice(1)) pitBox.lineTo(x, y);
      pitBox.closePath();
    }
  }

  const walls = closed((i) => -t.wall[i * 2]);
  walls.addPath(closed((i) => t.wall[i * 2 + 1]));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < t.n; i++) {
    minX = Math.min(minX, t.px[i]);
    minY = Math.min(minY, t.py[i]);
    maxX = Math.max(maxX, t.px[i]);
    maxY = Math.max(maxY, t.py[i]);
  }
  return {
    asphalt,
    edges,
    kerbs,
    gravel,
    walls,
    pitApron,
    pitLine,
    pitBox,
    start: { x: t.px[0], y: t.py[0], angle: Math.atan2(t.ty[0], t.tx[0]) },
    bounds: { minX, minY, maxX, maxY },
  };
}

/** Draw the track in world coordinates (the caller has set up the camera transform). */
export function drawTrack(ctx: CanvasRenderingContext2D, t: Track, sh: TrackShapes, scale: number): void {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.fillStyle = '#b8a27a';
  ctx.fill(sh.gravel);

  ctx.fillStyle = '#44484e';
  ctx.fill(sh.pitApron);

  ctx.strokeStyle = '#4a4e54';
  ctx.lineWidth = t.width;
  ctx.stroke(sh.asphalt);

  // Pit lane: dashed line between the track and the lane, and the box.
  ctx.strokeStyle = '#e9e9e9';
  ctx.lineWidth = 0.3;
  ctx.setLineDash([3, 3]);
  ctx.stroke(sh.pitLine);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,210,0,.25)';
  ctx.fill(sh.pitBox);
  ctx.strokeStyle = '#ffd200';
  ctx.lineWidth = 0.3;
  ctx.stroke(sh.pitBox);

  ctx.strokeStyle = '#e9e9e9';
  ctx.lineWidth = 0.25;
  ctx.stroke(sh.edges);

  // Kerbs: white base with red blocks.
  ctx.lineWidth = t.kerbWidth;
  ctx.strokeStyle = '#f2f2f2';
  ctx.stroke(sh.kerbs);
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = '#d63a2f';
  ctx.stroke(sh.kerbs);
  ctx.setLineDash([]);

  // Walls (tire barriers).
  ctx.strokeStyle = '#1d1f22';
  ctx.lineWidth = Math.max(0.8, 2 / scale);
  ctx.stroke(sh.walls);

  // Start/finish: a checkered band across the track.
  const { x, y, angle } = sh.start;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const sq = 1;
  for (let k = 0; k < t.width / sq; k++) {
    for (let r = 0; r < 2; r++) {
      ctx.fillStyle = (k + r) % 2 ? '#111' : '#f5f5f5';
      ctx.fillRect(-sq + r * sq, -t.width / 2 + k * sq, sq, sq);
    }
  }
  ctx.restore();
}
