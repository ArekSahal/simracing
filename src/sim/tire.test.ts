import { describe, expect, it } from 'vitest';
import { CAR, gripCurve, peakForce, tireForce } from '.';

describe('tire model', () => {
  it('grip peaks at normalized slip 1 and keeps ~80% when sliding', () => {
    expect(gripCurve(1)).toBeCloseTo(1, 5);
    expect(gripCurve(0.8)).toBeLessThan(1);
    expect(gripCurve(1.2)).toBeLessThan(1);
    expect(gripCurve(20)).toBeGreaterThan(0.75);
    expect(gripCurve(20)).toBeLessThan(0.9);
  });

  it('more load gives more force but less friction coefficient', () => {
    const a = peakForce(CAR.nominalLoad);
    const b = peakForce(CAR.nominalLoad * 2);
    expect(b).toBeGreaterThan(a);
    expect(b / (CAR.nominalLoad * 2)).toBeLessThan(a / CAR.nominalLoad);
  });

  it('braking at the limit leaves less cornering force (friction ellipse)', () => {
    const peak = peakForce(CAR.nominalLoad);
    const pureCorner = tireForce(0, CAR.peakSlipAngle, peak);
    const combined = tireForce(-CAR.peakSlipRatio, CAR.peakSlipAngle, peak);
    expect(Math.abs(combined.fy)).toBeLessThan(Math.abs(pureCorner.fy) * 0.8);
    expect(Math.hypot(combined.fx, combined.fy)).toBeLessThanOrEqual(peak + 1e-6);
  });

  it('forces oppose the slip', () => {
    const peak = peakForce(CAR.nominalLoad);
    expect(tireForce(0.05, 0, peak).fx).toBeGreaterThan(0);
    expect(tireForce(-0.05, 0, peak).fx).toBeLessThan(0);
    expect(tireForce(0, 0.05, peak).fy).toBeLessThan(0);
  });
});
