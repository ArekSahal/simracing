/** Smallest signed difference between two angles, in (-PI, PI]. */
export function angleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Map a thumb offset from where it touched down to -1..1.
 * `range` px reaches full scale; `deadzone` px around the anchor reads as 0;
 * `curve` > 1 gives finer control near the center.
 */
export function sliderAxis(offset: number, range: number, deadzone = 0, curve = 1): number {
  const mag = Math.abs(offset);
  if (mag <= deadzone) return 0;
  const t = Math.min(1, (mag - deadzone) / Math.max(1e-6, range - deadzone));
  return Math.sign(offset) * Math.pow(t, curve);
}

/**
 * Phone roll in the screen plane (like turning a steering wheel), from the
 * accelerometer's gravity vector in device axes and the screen rotation in degrees.
 * Only differences between readings are meaningful (iOS and Android disagree on
 * the gravity sign, which shifts the result by PI); always compare against a
 * calibrated center with angleDelta.
 */
export function tiltRoll(gx: number, gy: number, screenAngleDeg: number): number {
  const a = (screenAngleDeg * Math.PI) / 180;
  const sx = gx * Math.cos(a) - gy * Math.sin(a);
  const sy = gx * Math.sin(a) + gy * Math.cos(a);
  return Math.atan2(sx, -sy);
}
