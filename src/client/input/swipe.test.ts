import { describe, expect, it } from 'vitest';
import { SwipeDetector } from './swipe';

/** Feed a straight stroke from (x0,y0) to (x1,y1) over `ms`, sampled every 16 ms. Returns all non-zero results. */
function stroke(d: SwipeDetector, t0: number, ms: number, x0: number, y0: number, x1: number, y1: number) {
  const out: number[] = [];
  for (let t = 0; t <= ms; t += 16) {
    const k = Math.min(1, t / ms);
    const r = d.add(t0 + t, x0 + (x1 - x0) * k, y0 + (y1 - y0) * k);
    if (r !== 0) out.push(r);
  }
  return out;
}

describe('SwipeDetector', () => {
  const fresh = (home = 500) => {
    const d = new SwipeDetector();
    d.reset(home);
    return d;
  };

  it('quick flick right shifts up, left shifts down, once each', () => {
    expect(stroke(fresh(), 0, 80, 500, 300, 560, 305)).toEqual([1]);
    expect(stroke(fresh(), 0, 80, 500, 300, 440, 295)).toEqual([-1]);
  });

  it('ignores vertical pedal travel, even fast', () => {
    expect(stroke(fresh(), 0, 80, 500, 300, 510, 200)).toEqual([]);
    expect(stroke(fresh(), 0, 80, 500, 300, 490, 400)).toEqual([]);
  });

  it('ignores slow sideways drift', () => {
    expect(stroke(fresh(), 0, 1500, 500, 300, 600, 300)).toEqual([]);
  });

  it('bringing the thumb back home after a shift does not shift back', () => {
    const d = fresh();
    expect(stroke(d, 0, 80, 500, 300, 560, 300)).toEqual([1]);
    expect(stroke(d, 400, 80, 560, 300, 500, 300)).toEqual([]);
    // ...and a second flick from home shifts again.
    expect(stroke(d, 800, 80, 500, 300, 560, 300)).toEqual([1]);
  });

  it('diagonal moves fire only when mostly sideways', () => {
    expect(stroke(fresh(), 0, 80, 500, 300, 560, 330)).toEqual([1]);
    expect(stroke(fresh(), 0, 80, 500, 300, 540, 260)).toEqual([]);
  });
});
