import { describe, expect, it } from 'vitest';
import { CAR_PARAMS, NEUTRAL_INPUT, SIM_HZ, createWorld, stepWorld, type CarInput, type WorldState } from '.';

const run = (world: WorldState, input: Partial<CarInput>, seconds: number) => {
  const full = { ...NEUTRAL_INPUT, ...input };
  for (let i = 0; i < seconds * SIM_HZ; i++) world = stepWorld(world, [full]);
  return world;
};

describe('world step', () => {
  it('is deterministic: same inputs give identical state', () => {
    const a = run(createWorld(), { throttle: 1, steer: 0.3 }, 5);
    const b = run(createWorld(), { throttle: 1, steer: 0.3 }, 5);
    expect(a).toEqual(b);
  });

  it('does not mutate the previous state', () => {
    const w0 = createWorld();
    const snapshot = JSON.parse(JSON.stringify(w0));
    stepWorld(w0, [{ ...NEUTRAL_INPUT, throttle: 1 }]);
    expect(w0).toEqual(snapshot);
  });

  it('accelerates with throttle and stops with brake, never reversing', () => {
    let w = run(createWorld(), { throttle: 1 }, 3);
    expect(w.cars[0].speed).toBeGreaterThan(10);
    w = run(w, { brake: 1 }, 5);
    expect(w.cars[0].speed).toBe(0);
  });

  it('turns right with positive steer', () => {
    const w = run(createWorld(), { throttle: 0.5, steer: 0.5 }, 2);
    expect(w.cars[0].heading).toBeGreaterThan(0);
  });

  it('shifts one gear per request, within limits', () => {
    let w = createWorld();
    w = stepWorld(w, [{ ...NEUTRAL_INPUT, shiftDown: true }]);
    expect(w.cars[0].gear).toBe(1);
    for (let i = 0; i < 10; i++) w = stepWorld(w, [{ ...NEUTRAL_INPUT, shiftUp: true }]);
    expect(w.cars[0].gear).toBe(CAR_PARAMS.gearRatios.length);
  });

  it('hits the rev limiter in first gear', () => {
    const w = run(createWorld(), { throttle: 1 }, 10);
    expect(w.cars[0].rpm).toBeGreaterThan(CAR_PARAMS.maxRpm * 0.97);
  });

  it('auto-shift climbs through the gears and comes back down when braking', () => {
    let w = run(createWorld(), { throttle: 1, autoShift: true }, 25);
    expect(w.cars[0].gear).toBeGreaterThanOrEqual(5);
    expect(w.cars[0].rpm).toBeLessThan(CAR_PARAMS.maxRpm);
    w = run(w, { brake: 1, autoShift: true }, 10);
    expect(w.cars[0].gear).toBe(1);
  });

  it('auto-shift ignores manual shift requests', () => {
    const w = stepWorld(createWorld(), [{ ...NEUTRAL_INPUT, shiftUp: true, autoShift: true }]);
    expect(w.cars[0].gear).toBe(1);
  });
});
