/**
 * Fixed-timestep driver: the sim advances in whole ticks of `dt`, the renderer
 * runs at display rate and gets `alpha` (0..1) to interpolate between the last
 * two sim states.
 */
export interface FixedLoopCallbacks {
  tick(): void;
  render(alpha: number): void;
}

/** Longest real time we will try to catch up in one frame (e.g. after the tab was hidden). */
const MAX_FRAME = 0.25;

export class FixedStepper {
  private accumulator = 0;

  constructor(
    private readonly dt: number,
    private readonly cb: FixedLoopCallbacks,
  ) {}

  /** Feed real elapsed seconds; runs as many ticks as fit, then renders once. Returns ticks run. */
  advance(elapsed: number): number {
    this.accumulator += Math.min(Math.max(elapsed, 0), MAX_FRAME);
    let ticks = 0;
    while (this.accumulator >= this.dt) {
      this.cb.tick();
      this.accumulator -= this.dt;
      ticks++;
    }
    this.cb.render(this.accumulator / this.dt);
    return ticks;
  }
}

export function startRaf(stepper: FixedStepper): () => void {
  let last = performance.now();
  let handle = 0;
  const frame = (now: number) => {
    stepper.advance((now - last) / 1000);
    last = now;
    handle = requestAnimationFrame(frame);
  };
  handle = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(handle);
}
