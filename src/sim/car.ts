import type { CarInput, CarState } from './types';

/**
 * PLACEHOLDER car model for phase 0: a kinematic bicycle with a gearbox so the
 * controls have something to drive. Phase 1 replaces this with the tire model
 * described in PLAN.md section 4. Keep the CarInput/CarState shapes stable.
 */
export const CAR_PARAMS = {
  wheelbase: 2.7,
  /** Max front wheel angle in radians at full steering lock. */
  maxSteerAngle: 0.5,
  gearRatios: [3.2, 2.3, 1.75, 1.4, 1.15, 0.95],
  finalDrive: 3.7,
  wheelRadius: 0.33,
  idleRpm: 1000,
  maxRpm: 8000,
  /** Peak drive acceleration in m/s^2 at ratio 1.0 overall (scaled by gear). */
  driveAccel: 0.6,
  brakeDecel: 12,
  dragCoeff: 0.0003,
  rollingDecel: 0.3,
  shiftTime: 0.08,
  /** Auto-shift: upshift at this RPM, downshift when the lower gear would be below downshiftRpm. */
  autoUpshiftRpm: 7600,
  autoDownshiftRpm: 6800,
};

/** Gear change the auto-shift aid wants for this car right now: +1, -1 or 0. */
export function autoShiftDecision(car: CarState): -1 | 0 | 1 {
  const p = CAR_PARAMS;
  if (car.shiftTimer > 0) return 0;
  if (car.gear < p.gearRatios.length && rpmFor(car.speed, car.gear) >= p.autoUpshiftRpm) return 1;
  if (car.gear > 1 && rpmFor(car.speed, car.gear - 1) < p.autoDownshiftRpm) return -1;
  return 0;
}

function overallRatio(gear: number): number {
  return CAR_PARAMS.gearRatios[gear - 1] * CAR_PARAMS.finalDrive;
}

export function rpmFor(speed: number, gear: number): number {
  const wheelRps = Math.abs(speed) / (2 * Math.PI * CAR_PARAMS.wheelRadius);
  return Math.max(CAR_PARAMS.idleRpm, wheelRps * overallRatio(gear) * 60);
}

export function createCar(x = 0, y = 0, heading = 0): CarState {
  return { x, y, heading, speed: 0, yawRate: 0, gear: 1, rpm: CAR_PARAMS.idleRpm, shiftTimer: 0 };
}

export function stepCar(car: CarState, input: CarInput, dt: number): CarState {
  const p = CAR_PARAMS;
  let { gear, shiftTimer } = car;

  let up = input.shiftUp;
  let down = input.shiftDown;
  if (input.autoShift) {
    const d = autoShiftDecision(car);
    up = d > 0;
    down = d < 0;
  }

  if (up && gear < p.gearRatios.length) {
    gear += 1;
    shiftTimer = p.shiftTime;
  } else if (down && gear > 1) {
    gear -= 1;
    shiftTimer = p.shiftTime;
  }
  shiftTimer = Math.max(0, shiftTimer - dt);

  const rpm = rpmFor(car.speed, gear);
  const atLimiter = rpm >= p.maxRpm;
  const drive =
    shiftTimer > 0 || atLimiter ? 0 : clamp01(input.throttle) * p.driveAccel * overallRatio(gear);
  const resist = p.dragCoeff * car.speed * car.speed + p.rollingDecel + clamp01(input.brake) * p.brakeDecel;

  let speed = car.speed + drive * dt;
  // Resistive forces bring the car to rest but never push it backwards.
  speed = Math.max(0, speed - resist * dt);

  const steerAngle = clamp(input.steer, -1, 1) * p.maxSteerAngle;
  const yawRate = (speed / p.wheelbase) * Math.tan(steerAngle);
  const heading = car.heading + yawRate * dt;

  return {
    x: car.x + Math.cos(heading) * speed * dt,
    y: car.y + Math.sin(heading) * speed * dt,
    heading,
    speed,
    yawRate,
    gear,
    rpm: Math.min(p.maxRpm, rpmFor(speed, gear)),
    shiftTimer,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}
