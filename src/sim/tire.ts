import { CAR } from './params';

/**
 * Tire force model.
 *
 * Combined slip uses the "similarity" approach: slip ratio and slip angle are
 * each normalized by their peak values, combined into one slip magnitude s,
 * and a single Pacejka-shaped curve gives the total force, which is then
 * split back along the two directions. This gives a friction ellipse for free:
 * braking hard leaves less grip for cornering.
 *
 * Curve: F(s) = D * sin(C * atan(B * s)), with B chosen so the peak is at s = 1.
 * C = 1.4 means a fully sliding tire keeps ~81% of peak grip.
 */
const C_SHAPE = 1.4;
const B_SHAPE = Math.tan(Math.PI / 2 / C_SHAPE);

export function gripCurve(s: number): number {
  return Math.sin(C_SHAPE * Math.atan(B_SHAPE * s));
}

/** Peak force for a given vertical load, with load sensitivity (more load = less mu). */
export function peakForce(load: number, muScale = 1): number {
  if (load <= 0) return 0;
  const mu = CAR.mu * muScale * (1 - CAR.loadSensitivity * (load / CAR.nominalLoad - 1));
  return Math.max(0, mu) * load;
}

export interface TireForce {
  /** Along the wheel's rolling direction. */
  fx: number;
  /** Across it, positive toward the wheel's right. */
  fy: number;
  /** Combined normalized slip. */
  s: number;
}

/**
 * @param slipRatio (wheel surface speed - ground speed) / ground speed
 * @param slipAngle radians; positive when the wheel slides to its right
 * @param peak peak force from peakForce()
 */
export function tireForce(slipRatio: number, slipAngle: number, peak: number): TireForce {
  const sx = slipRatio / CAR.peakSlipRatio;
  const sy = slipAngle / CAR.peakSlipAngle;
  const s = Math.hypot(sx, sy);
  if (s < 1e-9 || peak <= 0) return { fx: 0, fy: 0, s };
  const f = peak * gripCurve(s);
  return { fx: (f * sx) / s, fy: (-f * sy) / s, s };
}
