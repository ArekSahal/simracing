import { CAR, racingLine, speedProfile, wheelPositions, type CarState, type Track } from '../sim';
import type { Pose } from './laps';
import { buildShapes, drawTrack, type TrackShapes } from './trackdraw';

const GRID = 10;
const TIRE_LEN = 0.66;
const TIRE_WIDTH = 0.26;
const SKID_MAX = 4000;
/** How far ahead the driving line is drawn (m), and the grip share its target speeds assume. */
const LINE_AHEAD = 300;
const LINE_PACE = 0.85;

/** Fixed scatter of cones (seeded) so motion and rotation are easy to read on the empty test pad. */
const CONES: [number, number][] = (() => {
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: 400 }, () => [(rnd() - 0.5) * 1200, (rnd() - 0.5) * 1200] as [number, number]);
})();

export function lerpCar(a: CarState, b: CarState, t: number): CarState {
  const lerp = (x: number, y: number) => x + (y - x) * t;
  return { ...b, x: lerp(a.x, b.x), y: lerp(a.y, b.y), heading: lerp(a.heading, b.heading) };
}

/** Tire color by how hard it works: white gripping, amber at the limit, red sliding. */
function tireColor(slip: number): string {
  if (slip < 0.7) return '#d8d8d8';
  if (slip < 1.0) return '#f5b642';
  return '#ff4a3d';
}

function worldWheel(car: CarState, i: number): [number, number] {
  const [px, py] = wheelPositions()[i];
  const c = Math.cos(car.heading);
  const s = Math.sin(car.heading);
  return [car.x + px * c - py * s, car.y + px * s + py * c];
}

/** Another car on track: its state and body color. */
export interface Rival {
  car: CarState;
  color: string;
}

export interface DrawOptions {
  camera: 'chase' | 'fixed';
  /** Show the driving line ahead of the car. */
  racingLine?: boolean;
  /** Opponents to draw, and to show on the minimap. */
  rivals?: Rival[];
  telemetry: boolean;
  ghost?: Pose | null;
  /** Leave room at the top right for the paddles. */
  paddles?: boolean;
}

/** Car body, then tires: the player's colored by how hard they work, rivals' plain. */
function drawCar(ctx: CanvasRenderingContext2D, car: CarState, body: string, detailed: boolean): void {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.heading);
  const L = CAR.length;
  const W = CAR.width;
  wheelPositions().forEach(([px, py], i) => {
    ctx.save();
    ctx.translate(px, py);
    if (i < 2) ctx.rotate(car.steerAngle);
    ctx.fillStyle = detailed ? tireColor(car.wheels[i].slip) : '#1b1b1b';
    ctx.fillRect(-TIRE_LEN / 2, -TIRE_WIDTH / 2 - 0.02, TIRE_LEN, TIRE_WIDTH);
    ctx.restore();
  });
  ctx.fillStyle = body;
  ctx.fillRect(-L / 2 + 0.1, -W / 2 + 0.12, L - 0.2, W - 0.24);
  ctx.fillStyle = detailed ? '#d33' : 'rgba(0,0,0,.35)';
  ctx.fillRect(L / 2 - 0.7, -W / 2 + 0.12, 0.6, W - 0.24);
  ctx.fillStyle = '#2a2e33';
  ctx.fillRect(-0.2, -W / 2 + 0.3, 1.1, W - 0.6);
  ctx.restore();
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  /** Skid marks: segments [x0, y0, x1, y1, intensity] in a ring buffer. */
  private skids = new Float32Array(SKID_MAX * 5);
  private skidHead = 0;
  private skidCount = 0;
  private lastWheel: ([number, number] | null)[] = [null, null, null, null];
  private shapes: TrackShapes | null = null;
  private minimap: Path2D | null = null;
  /** Driving line points and target speeds (m/s) per track sample. */
  private lineX: Float64Array | null = null;
  private lineY: Float64Array | null = null;
  private lineV: Float64Array | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly track: Track | null = null,
  ) {
    if (track) {
      this.shapes = buildShapes(track);
      this.minimap = new Path2D();
      for (let i = 0; i <= track.n; i += 4) {
        const j = i % track.n;
        if (i === 0) this.minimap.moveTo(track.px[j], track.py[j]);
        else this.minimap.lineTo(track.px[j], track.py[j]);
      }
      this.minimap.closePath();
      const line = racingLine(track);
      this.lineX = new Float64Array(track.n);
      this.lineY = new Float64Array(track.n);
      for (let i = 0; i < track.n; i++) {
        this.lineX[i] = track.px[i] + track.nx[i] * line.d[i];
        this.lineY[i] = track.py[i] + track.ny[i] * line.d[i];
      }
      // Targets a quick but not flat-out driver can hold.
      this.lineV = speedProfile(track, line, LINE_PACE);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
  }

  /**
   * Match the canvas pixel buffer to its on-screen size. Checked every frame:
   * iOS fires 'resize' before the rotated layout settles, and a buffer left at
   * the old size gets stretched (distorted) to the new one.
   */
  private fitToScreen(): void {
    const dpr = Math.min(devicePixelRatio || 1, 3);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (w === this.w && h === this.h && this.canvas.width === bw && this.canvas.height === bh) return;
    this.w = w;
    this.h = h;
    this.canvas.width = bw;
    this.canvas.height = bh;
  }

  private recordSkids(car: CarState): void {
    for (let i = 0; i < 4; i++) {
      const p = worldWheel(car, i);
      const prev = this.lastWheel[i];
      const slip = car.wheels[i].slip;
      if (prev && slip > 0.95 && Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.05) {
        const o = this.skidHead * 5;
        this.skids.set([prev[0], prev[1], p[0], p[1], Math.min(1, (slip - 0.95) * 2)], o);
        this.skidHead = (this.skidHead + 1) % SKID_MAX;
        this.skidCount = Math.min(SKID_MAX, this.skidCount + 1);
      }
      this.lastWheel[i] = p;
    }
  }

  draw(car: CarState, opts: DrawOptions): void {
    this.fitToScreen();
    this.recordSkids(car);
    const { ctx, w, h } = this;
    const dpr = this.canvas.width / Math.max(1, w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const chase = opts.camera === 'chase';
    // Zoom out a little with speed so there is more to see ahead.
    const scale = Math.max(4, Math.min(w, h) / 40 - car.speed * 0.04);

    ctx.fillStyle = this.track ? '#3d6b3a' : '#2b2f33';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, chase ? h * 0.68 : h / 2);
    ctx.scale(scale, scale);
    if (chase) ctx.rotate(-car.heading - Math.PI / 2);
    ctx.translate(-car.x, -car.y);

    // Grid (when the view rotates, cover the screen diagonal in every direction)
    const reach = chase ? Math.hypot(w, h) / scale + GRID : 0;
    const halfW = chase ? reach : w / 2 / scale + GRID;
    const halfH = chase ? reach : h / 2 / scale + GRID;
    if (this.track && this.shapes) drawTrack(ctx, this.track, this.shapes, scale);
    if (opts.racingLine) this.drawRacingLine(car);
    ctx.strokeStyle = this.track ? 'rgba(0,0,0,0)' : '#3a4046';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let gx = Math.floor((car.x - halfW) / GRID) * GRID; gx <= car.x + halfW; gx += GRID) {
      ctx.moveTo(gx, car.y - halfH);
      ctx.lineTo(gx, car.y + halfH);
    }
    for (let gy = Math.floor((car.y - halfH) / GRID) * GRID; gy <= car.y + halfH; gy += GRID) {
      ctx.moveTo(car.x - halfW, gy);
      ctx.lineTo(car.x + halfW, gy);
    }
    ctx.stroke();

    // Skid marks
    ctx.lineCap = 'round';
    ctx.lineWidth = TIRE_WIDTH;
    for (let n = 0; n < this.skidCount; n++) {
      const o = n * 5;
      const [x0, y0, x1, y1, k] = this.skids.subarray(o, o + 5);
      if (Math.abs(x0 - car.x) > halfW || Math.abs(y0 - car.y) > halfH) continue;
      ctx.strokeStyle = `rgba(10,10,12,${0.25 + 0.4 * k})`;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    if (opts.ghost) {
      const g = opts.ghost;
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.heading);
      ctx.fillStyle = 'rgba(120,200,255,0.35)';
      ctx.fillRect(-CAR.length / 2, -CAR.width / 2, CAR.length, CAR.width);
      ctx.restore();
    }

    ctx.fillStyle = '#f28c28';
    for (const [cx, cy] of this.track ? [] : CONES) {
      if (Math.abs(cx - car.x) > halfW || Math.abs(cy - car.y) > halfH) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const r of opts.rivals ?? []) {
      if (Math.abs(r.car.x - car.x) > halfW || Math.abs(r.car.y - car.y) > halfH) continue;
      drawCar(ctx, r.car, r.color, false);
    }
    drawCar(ctx, car, '#e8e8e8', true);
    ctx.restore();

    if (opts.telemetry) this.drawTelemetry(car);
    if (this.track) this.drawMinimap(car, opts);
  }

  /**
   * The line ahead, colored like a sim's driving line: green where you can
   * keep accelerating, yellow where your speed is about right (lift or
   * coast), red where you're too fast and must brake. Fades out ahead.
   */
  private drawRacingLine(car: CarState): void {
    const t = this.track;
    if (!t || !this.lineX || !this.lineY || !this.lineV || car.trackIdx < 0) return;
    const { ctx } = this;
    const n = t.n;
    const steps = Math.round(LINE_AHEAD / t.step);
    const back = Math.round(10 / t.step);
    const v = Math.abs(car.speed);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.9;
    for (let k = -back; k < steps; k += 2) {
      const a = (car.trackIdx + k + n) % n;
      const b = (a + 2) % n;
      const target = this.lineV[b];
      const color = target < v - 2 ? '255,70,55' : target < v + 4 ? '245,200,50' : '70,220,110';
      const fade = k < 0 ? 0.3 : 0.85 * (1 - (0.7 * k) / steps);
      ctx.strokeStyle = `rgba(${color},${fade.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(this.lineX[a], this.lineY[a]);
      ctx.lineTo(this.lineX[b], this.lineY[b]);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Small track outline at the top right with the car (and ghost) on it. */
  private drawMinimap(car: CarState, opts: DrawOptions): void {
    if (!this.shapes || !this.minimap) return;
    const { ctx, w, h } = this;
    const b = this.shapes.bounds;
    const size = Math.min(120, h * 0.28);
    const pad = 6;
    const k = (size - pad * 2) / Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const x0 = w - size - 40;
    const y0 = opts.paddles ? h * 0.32 : h * 0.15;
    ctx.save();
    ctx.translate(x0 + pad, y0 + pad);
    ctx.scale(k, k);
    ctx.translate(-b.minX, -b.minY);
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = 3 / k;
    ctx.stroke(this.minimap);
    const dot = (x: number, y: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 4.5 / k, 0, Math.PI * 2);
      ctx.fill();
    };
    if (opts.ghost) dot(opts.ghost.x, opts.ghost.y, 'rgba(120,200,255,.9)');
    for (const r of opts.rivals ?? []) dot(r.car.x, r.car.y, r.color);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5 / k;
    dot(car.x, car.y, '#ff4a3d');
    ctx.stroke();
    ctx.restore();
  }

  /** Per-wheel load, slip and grip use, laid out like the car seen from above. */
  private drawTelemetry(car: CarState): void {
    const { ctx, h } = this;
    const box = Math.min(110, h * 0.25);
    // Clear of the notch / rounded corner on the left in landscape.
    const x0 = 56;
    const y0 = h * 0.36;
    ctx.save();
    ctx.font = `${Math.round(box * 0.12)}px -apple-system, system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    for (let i = 0; i < 4; i++) {
      const wh = car.wheels[i];
      const col = i % 2;
      const row = i < 2 ? 0 : 1;
      const x = x0 + col * (box + 8);
      const y = y0 + row * (box * 0.62 + 8);
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(x, y, box, box * 0.62);
      const use = Math.min(1.5, wh.slip) / 1.5;
      ctx.fillStyle = tireColor(wh.slip);
      ctx.fillRect(x, y + box * 0.62 - 4, box * use, 4);
      ctx.fillStyle = '#eee';
      const lines = [
        `${(wh.load / 1000).toFixed(1)} kN`,
        `slip ${(wh.slipRatio * 100).toFixed(0)}%`,
        `angle ${((wh.slipAngle * 180) / Math.PI).toFixed(1)}°`,
        wh.aid < 0.99 ? (i < 2 ? 'ABS' : 'TC/ABS') : '',
      ];
      lines.forEach((t, k) => ctx.fillText(t, x + 6, y + 5 + k * box * 0.135));
    }
    const gy = y0 + 2 * (box * 0.62 + 8);
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(x0, gy, box * 2 + 8, box * 0.2);
    ctx.fillStyle = '#eee';
    ctx.fillText(
      `lat ${(car.accelLat / 9.81).toFixed(2)} g   long ${(car.accelLong / 9.81).toFixed(2)} g`,
      x0 + 6,
      gy + box * 0.04,
    );
    ctx.restore();
  }
}
