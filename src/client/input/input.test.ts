import { describe, expect, it } from 'vitest';
import { angleDelta, sliderAxis, tiltRoll } from './math';
import { FixedStepper } from '../loop';

describe('sliderAxis', () => {
  it('is zero inside the deadzone and signed outside it', () => {
    expect(sliderAxis(3, 100, 5)).toBe(0);
    expect(sliderAxis(-3, 100, 5)).toBe(0);
    expect(sliderAxis(52.5, 100, 5)).toBeCloseTo(0.5);
    expect(sliderAxis(-52.5, 100, 5)).toBeCloseTo(-0.5);
  });

  it('saturates at full range', () => {
    expect(sliderAxis(500, 100)).toBe(1);
    expect(sliderAxis(-500, 100)).toBe(-1);
  });

  it('a curve above 1 makes small offsets finer', () => {
    expect(sliderAxis(50, 100, 0, 1.3)).toBeLessThan(0.5);
    expect(sliderAxis(100, 100, 0, 1.3)).toBe(1);
  });
});

describe('tilt', () => {
  it('angleDelta unwraps across the -PI/PI seam', () => {
    expect(angleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2);
    expect(angleDelta(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2);
  });

  // Gravity vector for a phone rolled by `roll` radians in the screen plane, landscape (screen angle 90).
  const gravityLandscape = (roll: number) => {
    // Screen axes: sx = -gy, sy = gx (for 90 degrees). Upright: gravity along -sy.
    const sx = -Math.sin(roll) * 9.81;
    const sy = -Math.cos(roll) * 9.81;
    return { gx: sy, gy: -sx };
  };

  it('reads roll in landscape relative to a calibrated center', () => {
    const c = gravityLandscape(0);
    const r = gravityLandscape(0.3);
    const center = tiltRoll(c.gx, c.gy, 90);
    expect(Math.abs(angleDelta(center, tiltRoll(r.gx, r.gy, 90)))).toBeCloseTo(0.3);
  });

  it('gives the same delta when the platform flips the gravity sign', () => {
    const c = gravityLandscape(0);
    const r = gravityLandscape(0.3);
    const normal = angleDelta(tiltRoll(c.gx, c.gy, 90), tiltRoll(r.gx, r.gy, 90));
    const flipped = angleDelta(tiltRoll(-c.gx, -c.gy, 90), tiltRoll(-r.gx, -r.gy, 90));
    expect(flipped).toBeCloseTo(normal);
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
