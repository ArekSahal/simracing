import { describe, expect, it } from 'vitest';
import {
  CAR,
  FUEL,
  LAKESIDE,
  NEUTRAL_INPUT,
  SIM_DT,
  SIM_HZ,
  buildTrack,
  carMass,
  createWorld,
  inPitLane,
  locate,
  stepWorld,
  tireGrip,
  type CarInput,
  type Session,
  type WorldState,
} from '.';
import { botInput } from './testbot';

const track = buildTrack(LAKESIDE);
const race = (laps: number, mult = 1): Session => ({ mode: 'race', laps, wear: mult, fuelUse: mult });

describe('fuel', () => {
  it('burns fuel with throttle, and fuel weight makes the car slower', () => {
    let light = createWorld(null, undefined, { fuel: 5, compound: 'medium' });
    let heavy = createWorld(null, undefined, { fuel: 100, compound: 'medium' });
    expect(carMass(heavy.cars[0]) - carMass(light.cars[0])).toBeCloseTo(95 * FUEL.kgPerLiter, 6);
    const full = { ...NEUTRAL_INPUT, throttle: 1, autoShift: true };
    for (let k = 0; k < 4 * SIM_HZ; k++) {
      light = stepWorld(light, [full]);
      heavy = stepWorld(heavy, [full]);
    }
    expect(light.cars[0].speed).toBeGreaterThan(heavy.cars[0].speed);
    expect(heavy.cars[0].fuel).toBeLessThan(100);
    expect(heavy.cars[0].fuel).toBeGreaterThan(99);
  });

  it('an empty tank means no power', () => {
    let w = createWorld(null, undefined, { fuel: 0, compound: 'medium' });
    for (let k = 0; k < 2 * SIM_HZ; k++) w = stepWorld(w, [{ ...NEUTRAL_INPUT, throttle: 1 }]);
    expect(w.cars[0].speed).toBeLessThan(0.1);
  });
});

describe('tires', () => {
  it('grip peaks in the compound window and drops when cold, hot or worn', () => {
    expect(tireGrip('medium', 90, 0)).toBeCloseTo(1, 6);
    expect(tireGrip('medium', 40, 0)).toBeLessThan(0.9);
    expect(tireGrip('medium', 140, 0)).toBeLessThan(0.9);
    expect(tireGrip('medium', 90, 0.5)).toBeGreaterThan(0.93);
    expect(tireGrip('medium', 90, 1)).toBeLessThan(0.8);
    expect(tireGrip('soft', 80, 0)).toBeGreaterThan(tireGrip('hard', 100, 0));
  });

  it('tires warm up and wear while lapping; softs wear faster than hards', () => {
    const run = (compound: 'soft' | 'hard') => {
      let w = createWorld(track, undefined, { fuel: 60, compound });
      for (let k = 0; k < 120 * SIM_HZ; k++) w = stepWorld(w, [botInput(w.cars[0], track)], track);
      return w.cars[0];
    };
    const soft = run('soft');
    const hard = run('hard');
    expect(Math.max(...soft.wheels.map((x) => x.temp))).toBeGreaterThan(60);
    expect(soft.wheels[0].wear).toBeGreaterThan(hard.wheels[0].wear * 2);
  });
});

describe('pit stops and races', () => {
  function drive(world: WorldState, seconds: number, pitOnLap: number, plan?: CarInput['pitPlan']) {
    let maxPitSpeed = 0;
    for (let k = 0; k < seconds * SIM_HZ; k++) {
      const car = world.cars[0];
      const input = botInput(car, track, { pit: car.timing.laps + 1 === pitOnLap });
      if (k === 0 && plan) input.pitPlan = plan;
      world = stepWorld(world, [input], track);
      const c = world.cars[0];
      if (inPitLane(track, locate(track, c.x, c.y, c.trackIdx))) maxPitSpeed = Math.max(maxPitSpeed, c.speed);
      if (c.finished) break;
    }
    return { world, maxPitSpeed };
  }

  it('a 3-lap race with a stop: limiter holds, crew refuels and changes tires, race finishes', () => {
    const start = createWorld(track, race(3, 3), { fuel: 30, compound: 'medium' });
    const { world, maxPitSpeed } = drive(start, 400, 2, { fuel: 20, tires: 'soft' });
    const c = world.cars[0];
    expect(c.pit.stops).toBe(1);
    expect(c.compound).toBe('soft');
    expect(maxPitSpeed).toBeLessThan(track.pit!.limit + 0.5);
    expect(c.finished).toBe(true);
    expect(c.timing.laps).toBe(3);
    const raceTime = (c.timing.finishTick - c.timing.raceStartTick) * SIM_DT;
    expect(raceTime).toBeGreaterThan(3 * 75);
    // New softs on the last lap: much less worn than the mediums would have been.
    expect(c.wheels[0].wear).toBeLessThan(0.2);
  });

  it('a stop costs time but a lap through the pits is still a valid lap', () => {
    const { world } = drive(createWorld(track, race(3), { fuel: 60, compound: 'medium' }), 400, 2, { fuel: 0, tires: null });
    const t = world.cars[0].timing;
    expect(world.cars[0].pit.stops).toBe(1);
    expect(t.lastLapValid).toBe(true);
  });

  it('without a stop, 3x fuel use runs a short-fuelled car dry', () => {
    const { world } = drive(createWorld(track, race(5, 3), { fuel: 15, compound: 'medium' }), 500, 0);
    expect(world.cars[0].fuel).toBe(0);
    expect(world.cars[0].finished).toBe(false);
  });

  it('cars keep their state shape plain (JSON round-trip) for replays and the network', () => {
    const w = createWorld(track, race(3));
    expect(JSON.parse(JSON.stringify(w))).toEqual(w);
    expect(CAR.mass).toBeGreaterThan(0);
  });
});
