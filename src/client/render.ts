import { CAR, wheelPositions, type CarState } from '../sim';

const GRID = 10;
const TIRE_LEN = 0.66;
const TIRE_WIDTH = 0.26;
const SKID_MAX = 4000;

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

export interface DrawOptions {
  camera: 'chase' | 'fixed';
  telemetry: boolean;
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

  constructor(private readonly canvas: HTMLCanvasElement) {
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

    ctx.fillStyle = '#2b2f33';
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
    ctx.strokeStyle = '#3a4046';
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

    ctx.fillStyle = '#f28c28';
    for (const [cx, cy] of CONES) {
      if (Math.abs(cx - car.x) > halfW || Math.abs(cy - car.y) > halfH) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // Car body, then tires colored by how hard they work.
    ctx.translate(car.x, car.y);
    ctx.rotate(car.heading);
    const L = CAR.length;
    const W = CAR.width;
    wheelPositions().forEach(([px, py], i) => {
      ctx.save();
      ctx.translate(px, py);
      if (i < 2) ctx.rotate(car.steerAngle);
      ctx.fillStyle = tireColor(car.wheels[i].slip);
      ctx.fillRect(-TIRE_LEN / 2, -TIRE_WIDTH / 2 - 0.02, TIRE_LEN, TIRE_WIDTH);
      ctx.restore();
    });
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(-L / 2 + 0.1, -W / 2 + 0.12, L - 0.2, W - 0.24);
    ctx.fillStyle = '#d33';
    ctx.fillRect(L / 2 - 0.7, -W / 2 + 0.12, 0.6, W - 0.24);
    ctx.fillStyle = '#2a2e33';
    ctx.fillRect(-0.2, -W / 2 + 0.3, 1.1, W - 0.6);
    ctx.restore();

    if (opts.telemetry) this.drawTelemetry(car);
  }

  /** Per-wheel load, slip and grip use, laid out like the car seen from above. */
  private drawTelemetry(car: CarState): void {
    const { ctx, h } = this;
    const box = Math.min(110, h * 0.25);
    // Clear of the notch / rounded corner on the left in landscape.
    const x0 = 56;
    const y0 = h * 0.16;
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
