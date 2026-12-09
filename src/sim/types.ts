/** Everything a driver can do in one tick. Plain data so it can be logged, replayed or sent over a network. */
export interface CarInput {
  /** -1 (full left lock) to 1 (full right lock). */
  steer: number;
  /** 0 to 1. */
  throttle: number;
  /** 0 to 1. */
  brake: number;
  /** Edge-triggered: true only on the tick the shift is requested. */
  shiftUp: boolean;
  shiftDown: boolean;
  /** Driver aid: the car picks gears itself (manual shift requests are ignored). */
  autoShift?: boolean;
}

export const NEUTRAL_INPUT: CarInput = Object.freeze({
  steer: 0,
  throttle: 0,
  brake: 0,
  shiftUp: false,
  shiftDown: false,
  autoShift: false,
});

export interface CarState {
  /** World position in meters. */
  x: number;
  y: number;
  /** Heading in radians, 0 = +x. */
  heading: number;
  /** Forward speed in m/s. */
  speed: number;
  yawRate: number;
  /** 1..gearRatios.length. */
  gear: number;
  rpm: number;
  /** Seconds left in the current shift (no drive while shifting). */
  shiftTimer: number;
}

export interface WorldState {
  tick: number;
  cars: CarState[];
}
