/** Smallest signed difference between two angles, in (-PI, PI]. */
export function angleDelta(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Map an on-screen pedal touch to 0..1: higher on the button presses harder; the top part is full. */
export function pedalValue(y: number, top: number, height: number, fullZone = 0.35, min = 0.15): number {
  const fromBottom = (top + height - y) / (height * (1 - fullZone));
  return Math.min(1, Math.max(min, fromBottom));
}
