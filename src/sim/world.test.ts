import { describe, expect, it } from 'vitest';
import { CAR, NEUTRAL_INPUT, SIM_HZ, createWorld, stepWorld, type CarInput, type CarState, type WorldState } from '.';

const KMH = 1 / 3.6;

function run(world: WorldState, input: Partial<CarInput>, seconds: number): WorldState {
  const full = { ...NEUTRAL_INPUT, ...input };
  for (let i = 0; i < seconds * SIM_HZ; i++) world = stepWorld(world, [full]);
  return world;
}

/** Run until `done` or the time limit; returns the world and elapsed seconds. */
function runUntil(world: WorldState, input: Partial<CarInput>, done: (c: CarState) => boolean, maxSeconds = 60) {
  const full = { ...NEUTRAL_INPUT, ...input };
  let ticks = 0;
  while (!done(world.cars[0]) && ticks < maxSeconds * SIM_HZ) {
    world = stepWorld(world, [full]);
    ticks++;
  }
  return { world, seconds: ticks / SIM_HZ };
}

const car = (w: WorldState) => w.cars[0];
const finite = (c: CarState) =>
  [c.x, c.y, c.vx, c.vy, c.yawRate, c.rpm, ...c.wheels.map((w) => w.omega)].every(Number.isFinite);

describe('sim plumbing', () => {
  it('is deterministic: same inputs give identical state', () => {
    const a = run(createWorld(), { throttle: 1, steer: 0.3, autoShift: true }, 5);
    const b = run(createWorld(), { throttle: 1, steer: 0.3, autoShift: true }, 5);
    expect(a).toEqual(b);
  });

  it('does not mutate the previous state', () => {
    const w0 = createWorld();
    const snapshot = JSON.parse(JSON.stringify(w0));
    stepWorld(w0, [{ ...NEUTRAL_INPUT, throttle: 1 }]);
    expect(w0).toEqual(snapshot);
  });

  it('a parked car stays exactly where it is', () => {
    const c = car(run(createWorld(), {}, 10));
    expect(Math.hypot(c.x, c.y)).toBeLessThan(1e-6);
    expect(Math.abs(c.heading)).toBeLessThan(1e-6);
  });

  it('survives two minutes of random inputs without NaN or runaway wheels', () => {
    let w = createWorld();
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let input: CarInput = { ...NEUTRAL_INPUT };
    for (let k = 0; k < 120 * SIM_HZ; k++) {
      if (k % 30 === 0) {
        input = {
          steer: rnd() * 2 - 1,
          throttle: rnd() < 0.6 ? rnd() : 0,
          brake: rnd() < 0.3 ? rnd() : 0,
          shiftUp: rnd() < 0.05,
          shiftDown: rnd() < 0.05,
          autoShift: rnd() < 0.5,
          aids: rnd() < 0.5,
        };
      }
      w = stepWorld(w, [input]);
      expect(finite(car(w))).toBe(true);
    }
    expect(Math.max(...car(w).wheels.map((x) => Math.abs(x.omega)))).toBeLessThan(400);
  });
});

describe('performance envelope (GT car, aids on, auto-shift)', () => {
  it('0-100 km/h in 3.5 to 5.5 s', () => {
    const { seconds } = runUntil(createWorld(), { throttle: 1, autoShift: true }, (c) => c.speed >= 100 * KMH);
    expect(seconds).toBeGreaterThan(3.5);
    expect(seconds).toBeLessThan(5.5);
  });

  it('top speed 250 to 310 km/h in top gear', () => {
    const c = car(run(createWorld(), { throttle: 1, autoShift: true }, 60));
    expect(c.speed / KMH).toBeGreaterThan(250);
    expect(c.speed / KMH).toBeLessThan(310);
    expect(c.gear).toBe(CAR.gearRatios.length);
  });

  it('stops from 100 km/h in 28 to 40 m', () => {
    let { world } = runUntil(createWorld(), { throttle: 1, autoShift: true }, (c) => c.speed >= 100 * KMH);
    const x0 = car(world).x;
    ({ world } = runUntil(world, { brake: 1, autoShift: true }, (c) => c.speed < 0.05));
    const dist = car(world).x - x0;
    expect(dist).toBeGreaterThan(28);
    expect(dist).toBeLessThan(40);
  });

  it('holds 1.0 to 1.4 g on a skidpad at 80 km/h', () => {
    let w = run(createWorld(), { throttle: 0.6, autoShift: true }, 4);
    let best = 0;
    for (let k = 0; k < 14 * SIM_HZ; k++) {
      const c = car(w);
      const throttle = c.speed < 22 ? 0.6 : 0.15;
      w = stepWorld(w, [{ ...NEUTRAL_INPUT, throttle, steer: 0.8, autoShift: true }]);
      if (k > 8 * SIM_HZ) best = Math.max(best, Math.abs(car(w).accelLat) / 9.81);
    }
    expect(best).toBeGreaterThan(1.0);
    expect(best).toBeLessThan(1.4);
  });

  it('turns right with positive steer', () => {
    const c = car(run(createWorld(), { throttle: 0.5, steer: 0.5, autoShift: true }, 3));
    expect(c.heading).toBeGreaterThan(0.2);
  });

  it('hits the rev limiter in first gear without exceeding it', () => {
    const c = car(run(createWorld(), { throttle: 1 }, 8));
    expect(c.gear).toBe(1);
    expect(c.rpm).toBeGreaterThan(CAR.maxRpm * 0.97);
    expect(c.rpm).toBeLessThanOrEqual(CAR.maxRpm);
  });
});

describe('driver aids', () => {
  it('traction control keeps rear wheelspin near the grip peak; without it they spin up', () => {
    const withTc = car(run(createWorld(), { throttle: 1, aids: true }, 0.6));
    const noTc = car(run(createWorld(), { throttle: 1, aids: false }, 0.6));
    expect(withTc.wheels[2].slipRatio).toBeLessThan(CAR.peakSlipRatio * 2);
    expect(noTc.wheels[2].slipRatio).toBeGreaterThan(0.5);
  });

  it('ABS keeps the front wheels turning under full brake; without it they lock', () => {
    const fast = run(createWorld(), { throttle: 1, autoShift: true }, 5);
    const abs = car(run(fast, { brake: 1, autoShift: true, aids: true }, 0.5));
    const locked = car(run(fast, { brake: 1, autoShift: true, aids: false }, 0.5));
    expect(abs.wheels[0].omega).toBeGreaterThan(10);
    expect(locked.wheels[0].omega).toBe(0);
  });

  it('with aids, a high-speed lane change stays composed', () => {
    let w = run(createWorld(), { throttle: 1, autoShift: true }, 9);
    w = run(w, { throttle: 0.6, steer: 0.6, autoShift: true }, 0.6);
    w = run(w, { throttle: 0.6, steer: -0.6, autoShift: true }, 0.6);
    w = run(w, { throttle: 0.6, autoShift: true }, 3);
    expect(Math.abs(car(w).yawRate)).toBeLessThan(0.05);
  });
});

describe('gearbox', () => {
  it('shifts one gear per request, within limits', () => {
    let w = createWorld();
    w = stepWorld(w, [{ ...NEUTRAL_INPUT, shiftDown: true }]);
    expect(car(w).gear).toBe(1);
    for (let i = 0; i < 10; i++) w = stepWorld(w, [{ ...NEUTRAL_INPUT, shiftUp: true }]);
    expect(car(w).gear).toBe(CAR.gearRatios.length);
  });

  it('auto-shift climbs through the gears and comes back down when braking', () => {
    let w = run(createWorld(), { throttle: 1, autoShift: true }, 25);
    expect(car(w).gear).toBeGreaterThanOrEqual(5);
    w = run(w, { brake: 1, autoShift: true }, 10);
    expect(car(w).gear).toBe(1);
  });

  it('auto-shift ignores manual shift requests', () => {
    const w = stepWorld(createWorld(), [{ ...NEUTRAL_INPUT, shiftUp: true, autoShift: true }]);
    expect(car(w).gear).toBe(1);
  });
});
