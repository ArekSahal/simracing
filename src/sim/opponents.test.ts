import { describe, expect, it } from 'vitest';
import {
  AiDriver,
  CAR,
  LAKESIDE,
  NEUTRAL_INPUT,
  SIM_DT,
  SIM_HZ,
  airFor,
  buildTrack,
  createCar,
  createWorld,
  fieldSkills,
  locate,
  raceTime,
  standings,
  stepWorld,
  type CarState,
  type Session,
  type WorldState,
} from '.';

const track = buildTrack(LAKESIDE);
const race = (laps: number, mult = 1, startTick = 0): Session => ({ mode: 'race', laps, wear: mult, fuelUse: mult, startTick });
const moving = (x: number, y: number, v: number): CarState => ({ ...createCar(x, y, 0), vx: v, speed: v });

describe('slipstream', () => {
  it('a car close behind and in line loses drag; beside or far back it does not', () => {
    const lead = moving(20, 0, 50);
    const close = airFor([lead, moving(12, 0, 50)], 1);
    const far = airFor([lead, moving(-60, 0, 50)], 1);
    const beside = airFor([lead, moving(12, 6, 50)], 1);
    const ahead = airFor([lead, moving(12, 0, 50)], 0);
    expect(close.drag).toBeLessThan(0.75);
    expect(close.downforce).toBeLessThan(1);
    expect(far.drag).toBe(1);
    expect(beside.drag).toBe(1);
    expect(ahead.drag).toBe(1);
  });

  it('the tow fades with the gap', () => {
    const lead = moving(100, 0, 50);
    const gaps = [10, 25, 45].map((g) => airFor([lead, moving(100 - CAR.length - g, 0, 50)], 1).drag);
    expect(gaps[0]).toBeLessThan(gaps[1]);
    expect(gaps[1]).toBeLessThan(gaps[2]);
  });

  it('on a straight, the car behind catches the car ahead at full throttle', () => {
    let world: WorldState = { tick: 0, session: { mode: 'practice', laps: 0, wear: 1, fuelUse: 1 }, cars: [moving(15, 0, 60), moving(0, 0, 60)] };
    const full = { ...NEUTRAL_INPUT, throttle: 1, autoShift: true };
    const gap0 = world.cars[0].x - world.cars[1].x;
    for (let k = 0; k < 6 * SIM_HZ; k++) world = stepWorld(world, [full, full]);
    expect(world.cars[1].draft).toBeGreaterThan(0.1);
    expect(world.cars[0].x - world.cars[1].x).toBeLessThan(gap0 - 3);
  });
});

describe('car contact', () => {
  it('cars driving into each other bounce apart and never pass through', () => {
    let world: WorldState = {
      tick: 0,
      session: { mode: 'practice', laps: 0, wear: 1, fuelUse: 1 },
      cars: [moving(0, 0, 20), { ...createCar(10, 0.5, Math.PI), vx: -20, speed: 20 }],
    };
    const p0 = world.cars[0].vx * CAR.mass + world.cars[1].vx * CAR.mass;
    let minDist = Infinity;
    for (let k = 0; k < SIM_HZ; k++) {
      world = stepWorld(world, []);
      minDist = Math.min(minDist, Math.hypot(world.cars[0].x - world.cars[1].x, world.cars[0].y - world.cars[1].y));
    }
    expect(minDist).toBeGreaterThan(CAR.width * 0.8);
    expect(world.cars[0].x).toBeLessThan(world.cars[1].x);
    expect(world.cars[0].vx).toBeLessThan(5);
    // Contact itself conserves momentum (tires and drag aside), so the cars don't fly off.
    const p1 = world.cars[0].vx * (CAR.mass + 60 * 0.74) + world.cars[1].vx * (CAR.mass + 60 * 0.74);
    expect(Math.abs(p1)).toBeLessThan(Math.abs(p0) + 5000);
  });
});

describe('grid and start', () => {
  it('puts every car in its own slot behind the line, the player at the back', () => {
    const opp = Array.from({ length: 5 }, () => ({ fuel: 40, compound: 'medium' as const }));
    const world = createWorld(track, race(3), { fuel: 40, compound: 'medium' }, opp);
    expect(world.cars.map((c) => c.slot).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(world.cars[0].slot).toBe(5);
    for (let a = 0; a < world.cars.length; a++)
      for (let b = a + 1; b < world.cars.length; b++)
        expect(Math.hypot(world.cars[a].x - world.cars[b].x, world.cars[a].y - world.cars[b].y)).toBeGreaterThan(5);
    // Pole is nearest the line.
    const order = standings(world, track);
    expect(world.cars[order[0]].slot).toBe(0);
  });

  it('holds the cars until lights out', () => {
    let world = createWorld(track, race(3, 1, 2 * SIM_HZ), { fuel: 40, compound: 'medium' }, [{ fuel: 40, compound: 'medium' }]);
    const x0 = world.cars[0].x;
    const full = { ...NEUTRAL_INPUT, throttle: 1, autoShift: true };
    for (let k = 0; k < 2 * SIM_HZ; k++) world = stepWorld(world, [full, full], track);
    expect(world.cars[0].x).toBe(x0);
    expect(world.cars[0].rpm).toBeGreaterThan(4000);
    for (let k = 0; k < SIM_HZ; k++) world = stepWorld(world, [full, full], track);
    expect(world.cars[0].speed).toBeGreaterThan(5);
  });
});

describe('AI opponents', () => {
  it('a field is spread around its level, fastest first', () => {
    const f = fieldSkills('medium', 5).map((k) => k.pace);
    expect(f[0]).toBeGreaterThan(f[4]);
    expect((f[0] + f[4]) / 2).toBeCloseTo(0.76, 6);
    expect(fieldSkills('hard', 1)[0].pace).toBeCloseTo(0.88, 6);
  });

  it('a field of AI drivers races, stops for fuel and finishes in pace order without crashing', () => {
    const fuel = 22;
    // Slowest on pole so the faster cars have to find a way by.
    const skills = [0.91, 0.84, 0.77, 0.7].map((pace) => ({ pace }));
    const opp = skills.slice(1).map(() => ({ fuel, compound: 'medium' as const }));
    let world = createWorld(track, race(4, 3, SIM_HZ), { fuel, compound: 'medium' }, opp, 0);
    const drivers = world.cars.map((_, i) => new AiDriver(track, i, skills[3 - i]));
    let resets = 0;
    for (let k = 0; k < 600 * SIM_HZ && !world.cars.every((c) => c.finished); k++) {
      const inputs = drivers.map((d) => d.input(world, SIM_DT));
      resets += inputs.filter((i) => i.reset).length;
      world = stepWorld(world, inputs, track);
    }
    expect(world.cars.every((c) => c.finished)).toBe(true);
    expect(resets).toBeLessThanOrEqual(1);
    for (const c of world.cars) {
      // 22 L at 3x is about 2.7 laps: everyone had to stop once, and nobody ran dry.
      expect(c.pit.stops).toBe(1);
      expect(c.fuel).toBeGreaterThan(0);
      expect(c.timing.penalty).toBe(0);
      expect(c.timing.finishLaps).toBe(4);
    }
    // The fastest driver (started last) gets through the field and wins.
    const order = standings(world, track);
    expect(order[0]).toBe(3);
    const times = order.map((i) => raceTime(world.cars[i]));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  }, 60000);

  it('the racing line uses the track width and is faster than the center line', () => {
    let world = createWorld(track, { mode: 'practice', laps: 0, wear: 0, fuelUse: 0 }, { fuel: 30, compound: 'medium' });
    const ai = new AiDriver(track, 0, { pace: 0.76 });
    let maxD = 0;
    for (let k = 0; k < 200 * SIM_HZ && world.cars[0].timing.laps < 2; k++) {
      world = stepWorld(world, [ai.input(world, SIM_DT)], track);
      maxD = Math.max(maxD, Math.abs(locate(track, world.cars[0].x, world.cars[0].y, world.cars[0].trackIdx).d));
    }
    const t = world.cars[0].timing;
    expect(t.laps).toBe(2);
    expect(t.lastLapValid).toBe(true);
    expect(maxD).toBeGreaterThan(track.width / 2 - 2.5);
    expect(t.lastLap).toBeLessThan(82);
  }, 30000);
});
