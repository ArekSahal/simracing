import type { TrackDef } from '../track';

/**
 * "Lakeside Ring": a made-up ~3 km circuit. Long start straight into a
 * hairpin, fast esses, a long back straight, a chicane, and a flowing run back.
 * Coordinates in meters, x right, y down, clockwise.
 */
export const LAKESIDE: TrackDef = {
  name: 'Lakeside Ring',
  width: 12,
  wallOffset: 24,
  points: [
    [0, 0], [300, 0], [520, 0], [580, 30], [592, 90], [552, 128], [480, 118],
    [400, 150], [340, 220], [360, 300], [430, 350], [520, 380], [560, 450],
    [520, 520], [400, 540], [150, 540], [60, 520], [30, 480], [-30, 470],
    [-90, 430], [-110, 330], [-90, 230], [-130, 150], [-110, 60], [-60, 10],
  ],
  startFraction: 0.04,
  pit: { entryBefore: 120, exitAfter: 250, box: 40 },
};
