import { describe, expect, it } from 'vitest';
import { LAKESIDE, SIM_DT, SIM_HZ, buildTrack, createWorld, stepWorld } from '../sim';
import { botInput } from '../sim/testbot';
import { LapRecorder, formatTime } from './laps';

describe('LapRecorder', () => {
  it('keeps the best valid lap as a ghost and gives a live delta against it', () => {
    const track = buildTrack(LAKESIDE);
    const rec = new LapRecorder(track, SIM_DT);
    let w = createWorld(track);
    let maxDelta = 0;
    for (let k = 0; k < 280 * SIM_HZ; k++) {
      w = stepWorld(w, [botInput(w.cars[0], track)], track);
      rec.onTick(w.cars[0], w.tick);
      const t = w.cars[0].timing;
      if (t.laps >= 2 && t.lapStartTick >= 0) {
        const d = rec.delta(t.s, (w.tick - t.lapStartTick) * SIM_DT);
        if (d !== null) maxDelta = Math.max(maxDelta, Math.abs(d));
      }
    }
    const t = w.cars[0].timing;
    expect(t.laps).toBeGreaterThanOrEqual(2);
    expect(rec.ghostTime).toBeCloseTo(t.bestLap, 1);
    // The bot drives nearly the same lap every time.
    expect(maxDelta).toBeLessThan(1);
    expect(rec.ghostAt(10)).not.toBeNull();
  });

  it('formats lap times', () => {
    expect(formatTime(83.4567)).toBe('1:23.457');
    expect(formatTime(5)).toBe('0:05.000');
    expect(formatTime(-1)).toBe('-:--.---');
  });
});
