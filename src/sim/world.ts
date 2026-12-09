import { createCar, stepCar } from './car';
import { NEUTRAL_INPUT, type CarInput, type WorldState } from './types';

/** Physics rate. Tire forces are stiff, so the sim runs well above display rate. */
export const SIM_HZ = 240;
export const SIM_DT = 1 / SIM_HZ;

export function createWorld(): WorldState {
  return { tick: 0, cars: [createCar()] };
}

/**
 * Advance the world one fixed tick. Pure: same state + same inputs = same result.
 * inputs[i] drives cars[i]; a missing input means hands off.
 */
export function stepWorld(world: WorldState, inputs: readonly CarInput[]): WorldState {
  return {
    tick: world.tick + 1,
    cars: world.cars.map((car, i) => stepCar(car, inputs[i] ?? NEUTRAL_INPUT, SIM_DT)),
  };
}
