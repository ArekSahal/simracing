import type { CarState } from '../sim';

const CAR_LENGTH = 4.6;
const CAR_WIDTH = 1.9;
const GRID = 10;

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

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;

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

  /**
   * chase: camera locked to the car, which always points up the screen and sits
   * below center so more of the road ahead is visible. fixed: north-up world view.
   */
  draw(car: CarState, camera: 'chase' | 'fixed' = 'chase'): void {
    this.fitToScreen();
    const { ctx, w, h } = this;
    const dpr = this.canvas.width / Math.max(1, w);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const chase = camera === 'chase';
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

    ctx.fillStyle = '#f28c28';
    for (const [cx, cy] of CONES) {
      if (Math.abs(cx - car.x) > halfW || Math.abs(cy - car.y) > halfH) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // Car
    ctx.translate(car.x, car.y);
    ctx.rotate(car.heading);
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(-CAR_LENGTH / 2, -CAR_WIDTH / 2, CAR_LENGTH, CAR_WIDTH);
    ctx.fillStyle = '#d33';
    ctx.fillRect(CAR_LENGTH / 2 - 0.6, -CAR_WIDTH / 2, 0.6, CAR_WIDTH);
    ctx.restore();
  }
}
