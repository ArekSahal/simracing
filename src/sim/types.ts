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
  /** Driver aids: ABS, traction control and speed-sensitive steering. Off = full sim. */
  aids?: boolean;
  /** Edge-triggered: put the car back on the track, stopped (invalidates the lap). */
  reset?: boolean;
}

export const NEUTRAL_INPUT: CarInput = Object.freeze({
  steer: 0,
  throttle: 0,
  brake: 0,
  shiftUp: false,
  shiftDown: false,
  autoShift: false,
  aids: true,
});

/** Index order of the four wheels everywhere in the sim. */
export const FL = 0;
export const FR = 1;
export const RL = 2;
export const RR = 3;

export interface WheelState {
  /** Angular velocity, rad/s (positive = rolling forward). */
  omega: number;
  /** Vertical load, N (from the last tick; for display and load transfer). */
  load: number;
  /** Longitudinal slip ratio (last tick). */
  slipRatio: number;
  /** Slip angle in radians (last tick). */
  slipAngle: number;
  /** Combined slip relative to the grip peak: below 1 = gripping, above 1 = sliding. */
  slip: number;
  /** ABS / traction-control modulation, 1 = no intervention. */
  aid: number;
}

export interface CarState {
  /** World position of the center of gravity, m. */
  x: number;
  y: number;
  /** Heading in radians, 0 = +x. Positive yaw turns right on screen. */
  heading: number;
  /** World-frame velocity, m/s. */
  vx: number;
  vy: number;
  /** rad/s, positive = turning right. */
  yawRate: number;
  /** Forward speed in the car's frame, m/s (derived, for HUD and audio). */
  speed: number;
  /** Front wheel angle actually applied, rad (rate-limited from the input). */
  steerAngle: number;
  wheels: WheelState[];
  /** 1..gearRatios.length. */
  gear: number;
  rpm: number;
  /** Seconds left in the current shift (clutch open). */
  shiftTimer: number;
  /** True while the rev limiter is cutting fuel. */
  limiter: boolean;
  /** Filtered body accelerations in the car frame (m/s^2), used for weight transfer. */
  accelLong: number;
  accelLat: number;
  /** Nearest track sample (search hint), -1 when there is no track. */
  trackIdx: number;
  timing: LapTiming;
}

/** Lap timing, in seconds. -1 means "none yet". */
export interface LapTiming {
  /** Distance along the lap, m. */
  s: number;
  /** Tick the current timed lap started, -1 on an out lap. */
  lapStartTick: number;
  sectorStartTick: number;
  /** Sector the car is in: 0, 1 or 2. */
  sector: number;
  /** Sector times completed so far this lap. */
  sectorTimes: number[];
  /** Completed laps (timed). */
  laps: number;
  lastLap: number;
  lastLapValid: boolean;
  lastSectors: number[];
  bestLap: number;
  bestSectors: number[];
  /** Current lap broke track limits (or the car was reset). */
  invalid: boolean;
}

export interface WorldState {
  tick: number;
  cars: CarState[];
}
