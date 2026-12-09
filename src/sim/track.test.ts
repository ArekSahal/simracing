import { describe, expect, it } from 'vitest';
import {
  LAKESIDE,
  NEUTRAL_INPUT,
  SIM_DT,
  SIM_HZ,
  SURFACES,
  buildTrack,
  createCar,
  createWorld,
  locate,
  stepWorld,
  surfaceAt,
  type CarInput,
  type WorldState,
} from '.';
import { stepCar } from './car';
import { botInput } from './testbot';
import { updateTiming } from './timing';

const track = buildTrack(LAKESIDE);

describe('track geometry', () => {
  it('builds a closed ~2.6 km lap with even samples', () => {
    expect(track.length).toBeGreaterThan(2400);
    expect(track.length).toBeLessThan(2800);
    const gap = Math.hypot(track.px[0] - track.px[track.n - 1], track.py[0] - track.py[track.n - 1]);
    expect(gap).toBeCloseTo(track.step, 0);
  });

  it('locates points on and beside the center line', () => {
    const i = 300;
    const onLine = locate(track, track.px[i], track.py[i], -1);
    expect(onLine.idx).toBe(i);
    expect(Math.abs(onLine.d)).toBeLessThan(1e-6);
    const right = locate(track, track.px[i] + track.nx[i] * 5, track.py[i] + track.ny[i] * 5, i);
    expect(right.d).toBeCloseTo(5, 5);
    expect(surfaceAt(track, right)).toBe('asphalt');
    const far = locate(track, track.px[i] - track.nx[i] * 15, track.py[i] - track.ny[i] * 15, i);
    expect(['grass', 'gravel']).toContain(surfaceAt(track, far));
  });

  it('every wall leaves room for the run-off', () => {
    for (const w of track.wall) expect(w).toBeGreaterThan(track.width / 2 + track.kerbWidth + 3);
  });
});

describe('surfaces', () => {
  const coast = (surface: keyof typeof SURFACES) => {
    let car = { ...createCar(), vx: 30, speed: 30 };
    car.wheels.forEach((w) => (w.omega = 30 / 0.33));
    const surf = [SURFACES[surface], SURFACES[surface], SURFACES[surface], SURFACES[surface]];
    for (let k = 0; k < 2 * SIM_HZ; k++) car = stepCar(car, { ...NEUTRAL_INPUT, gear: 1 } as CarInput, SIM_DT, surf);
    return car.speed;
  };

  it('gravel slows a coasting car far more than grass, grass more than asphalt', () => {
    const asphalt = coast('asphalt');
    const grass = coast('grass');
    const gravel = coast('gravel');
    expect(grass).toBeLessThan(asphalt);
    expect(gravel).toBeLessThan(grass - 3);
  });
});

describe('on track', () => {
  function drive(world: WorldState, seconds: number, log?: CarInput[]) {
    for (let k = 0; k < seconds * SIM_HZ; k++) {
      const input = botInput(world.cars[0], track);
      log?.push(input);
      world = stepWorld(world, [input], track);
    }
    return world;
  }

  it('a bot laps the circuit with consistent, valid lap and sector times', () => {
    const w = drive(createWorld(track), 280);
    const t = w.cars[0].timing;
    expect(t.laps).toBeGreaterThanOrEqual(2);
    expect(t.lastLapValid).toBe(true);
    expect(t.lastLap).toBeGreaterThan(60);
    expect(t.lastLap).toBeLessThan(150);
    expect(t.lastSectors.reduce((a, b) => a + b, 0)).toBeCloseTo(t.lastLap, 6);
    expect(t.bestLap).toBeGreaterThan(0);
  });

  it('replaying the recorded inputs reproduces the lap exactly', () => {
    const log: CarInput[] = [];
    const a = drive(createWorld(track), 150, log);
    let b = createWorld(track);
    for (const input of log) b = stepWorld(b, [input], track);
    expect(b.cars[0].timing.lastLap).toBe(a.cars[0].timing.lastLap);
    expect(b.cars[0].x).toBe(a.cars[0].x);
  });

  it('walls stop a car driven straight off the track', () => {
    let w = createWorld(track);
    // Straight on at the end of the main straight, flat out.
    for (let k = 0; k < 30 * SIM_HZ; k++) w = stepWorld(w, [{ ...NEUTRAL_INPUT, throttle: 1, autoShift: true }], track);
    const c = w.cars[0];
    const pos = locate(track, c.x, c.y, -1);
    expect(Math.abs(pos.d)).toBeLessThan(track.wall[pos.idx * 2 + (pos.d > 0 ? 1 : 0)] + 1);
    expect(Number.isFinite(c.x + c.y)).toBe(true);
  });

  it('reset puts the car back on the center line, stopped, and voids the lap', () => {
    let w = drive(createWorld(track), 20);
    w = stepWorld(w, [{ ...NEUTRAL_INPUT, reset: true }], track);
    const c = w.cars[0];
    expect(c.speed).toBe(0);
    expect(Math.abs(locate(track, c.x, c.y, -1).d)).toBeLessThan(1e-6);
    expect(c.timing.invalid).toBe(true);
  });
});

describe('lap timing rules', () => {
  const L = track.length;
  const base = createWorld(track).cars[0].timing;

  it('the first crossing starts lap 1 without counting a lap', () => {
    const t = updateTiming(base, track, L - 1, 1, 100, SIM_DT, false);
    expect(t.lapStartTick).toBe(100);
    expect(t.laps).toBe(0);
  });

  it('crossing without passing both sectors does not count', () => {
    let t = updateTiming(base, track, L - 1, 1, 100, SIM_DT, false);
    t = updateTiming(t, track, L * 0.4, L * 0.4 + 1, 200, SIM_DT, false); // sector 1 only
    t = updateTiming(t, track, L - 1, 1, 300, SIM_DT, false);
    expect(t.laps).toBe(0);
  });

  it('going off track invalidates the lap; reversing over the line returns to an out lap', () => {
    let t = updateTiming(base, track, L - 1, 1, 100, SIM_DT, false);
    t = updateTiming(t, track, 10, 11, 110, SIM_DT, true);
    expect(t.invalid).toBe(true);
    t = updateTiming(t, track, 1, L - 1, 120, SIM_DT, false);
    expect(t.lapStartTick).toBe(-1);
  });
});
