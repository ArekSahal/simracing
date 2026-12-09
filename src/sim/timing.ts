import type { Track } from './track';
import type { LapTiming } from './types';

/**
 * Advance lap timing given the car's previous and new lap distance.
 * A lap counts only after passing both sector lines in order, so cutting
 * back across the line or reversing over it can't produce a lap.
 */
export function updateTiming(
  t: LapTiming,
  track: Track,
  prevS: number,
  s: number,
  tick: number,
  dt: number,
  offTrack: boolean,
): LapTiming {
  const L = track.length;
  const crossedForward = prevS > L * 0.75 && s < L * 0.25;
  const crossedBackward = prevS < L * 0.25 && s > L * 0.75;
  let next: LapTiming = { ...t, s };
  if (offTrack && next.lapStartTick >= 0 && !next.invalid) next = { ...next, invalid: true };

  if (crossedBackward) {
    // Reversed over the line: back to an out lap.
    return { ...next, lapStartTick: -1, sectorStartTick: -1, sector: 0, sectorTimes: [], invalid: false };
  }

  if (!crossedForward) {
    const boundary = track.sectors[next.sector];
    if (next.sector < 2 && prevS < boundary && s >= boundary && s - prevS < L / 2) {
      const time = next.sectorStartTick >= 0 ? (tick - next.sectorStartTick) * dt : -1;
      return { ...next, sector: next.sector + 1, sectorStartTick: tick, sectorTimes: [...next.sectorTimes, time] };
    }
    return next;
  }

  // Crossed the start/finish line going forward.
  const fresh = { lapStartTick: tick, sectorStartTick: tick, sector: 0, sectorTimes: [] as number[], invalid: false };
  if (next.lapStartTick < 0 || next.sector !== 2) return { ...next, ...fresh };

  const lap = (tick - next.lapStartTick) * dt;
  const sectors = [...next.sectorTimes, (tick - next.sectorStartTick) * dt];
  const valid = !next.invalid;
  const bestLap = valid && (next.bestLap < 0 || lap < next.bestLap) ? lap : next.bestLap;
  const bestSectors = next.bestSectors.map((b, i) => (valid && sectors[i] > 0 && (b < 0 || sectors[i] < b) ? sectors[i] : b));
  return {
    ...next,
    ...fresh,
    laps: next.laps + 1,
    lastLap: lap,
    lastLapValid: valid,
    lastSectors: sectors,
    bestLap,
    bestSectors,
  };
}
