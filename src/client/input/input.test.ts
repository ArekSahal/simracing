import { describe, expect, it } from 'vitest';
import { FlickDetector } from './flick';
import { angleDelta, pedalValue } from './wheel-math';
import { FixedStepper } from '../loop';

describe('FlickDetector', () => {
  it('fires once on a fast swipe', () => {
    const f = new FlickDetector();
    f.add(0, 100, 300);
    expect(f.add(16, 100, 280)).toBe(false);
    expect(f.add(32, 100, 250)).toBe(true);
    expect(f.add(48, 100, 220)).toBe(false); // cooldown
  });

  it('ignores slow pedal travel', () => {
    const f = new FlickDetector();
    let fired = false;
    for (let t = 0; t <= 1000; t += 16) fired ||= f.add(t, 100, 300 - t * 0.1);
    expect(fired).toBe(false);
  });

  it('can fire again after the cooldown', () => {
    const f = new FlickDetector();
    f.add(0, 0, 0);
    expect(f.add(30, 0, 50)).toBe(true);
    f.add(400, 0, 50);
    expect(f.add(430, 0, 100)).toBe(true);
  });
});

describe('wheel and pedal math', () => {
  it('angleDelta unwraps across the -PI/PI seam', () => {
    expect(angleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
    expect(angleDelta(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2);
  });

  it('pedalValue: bottom is light, top zone is full', () => {
    expect(pedalValue(200, 0, 200)).toBeCloseTo(0.15);
    expect(pedalValue(10, 0, 200)).toBe(1);
    const mid = pedalValue(130, 0, 200);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });
});

describe('FixedStepper', () => {
  it('runs whole ticks and carries the remainder as alpha', () => {
    let ticks = 0;
    let alpha = -1;
    const s = new FixedStepper(0.01, { tick: () => ticks++, render: (a) => (alpha = a) });
    s.advance(0.025);
    expect(ticks).toBe(2);
    expect(alpha).toBeCloseTo(0.5);
    s.advance(0.005);
    expect(ticks).toBe(3);
  });

  it('caps catch-up after a long pause', () => {
    let ticks = 0;
    const s = new FixedStepper(1 / 64, { tick: () => ticks++, render: () => {} });
    s.advance(10);
    expect(ticks).toBe(16); // 0.25 s cap
  });
});
