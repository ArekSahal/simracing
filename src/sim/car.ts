import { CAR, COMPOUNDS, FUEL, TIRE_THERMAL } from './params';
import { peakForce, tireForce } from './tire';
import type { SurfaceProps } from './track';
import { FL, FR, RL, RR, type CarInput, type CarState, type Compound, type LapTiming, type WheelState } from './types';

/**
 * Four-wheel top-down car: a 2D rigid body (x, y, heading, velocity, yaw rate)
 * with four tires, weight transfer, aero, an engine with auto-clutch, a
 * gearbox, brakes and optional driver aids. See PLAN.md section 4.
 */

const G = 9.81;
/** Below this speed slip is computed against this floor, which keeps the stiff tire equations stable at rest. */
const LOW_SPEED = 3;
/** Weight-transfer filter rate (1/s): the chassis doesn't shift its weight instantly. */
const LOAD_FILTER = 12;
const RPM_PER_RADS = 60 / (2 * Math.PI);

/** Wheel positions in the car frame: x forward, y to the right. */
const WHEEL_POS: readonly [number, number][] = [
  [CAR.cgToFront, -CAR.trackWidth / 2],
  [CAR.cgToFront, CAR.trackWidth / 2],
  [-CAR.cgToRear, -CAR.trackWidth / 2],
  [-CAR.cgToRear, CAR.trackWidth / 2],
];

export function wheelPositions(): readonly [number, number][] {
  return WHEEL_POS;
}

export function overallRatio(gear: number): number {
  return CAR.gearRatios[gear - 1] * CAR.finalDrive;
}

export function engineTorque(rpm: number): number {
  const c = CAR.torqueCurve;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i][0]) {
      const [r0, t0] = c[i - 1];
      const [r1, t1] = c[i];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return c[c.length - 1][1];
}

/** Engine RPM if the clutch were locked to the driven wheels. */
function wheelRpm(car: CarState, gear: number): number {
  const omega = (car.wheels[RL].omega + car.wheels[RR].omega) / 2;
  return omega * overallRatio(gear) * RPM_PER_RADS;
}

export function newTiming(): LapTiming {
  return {
    s: 0,
    lapStartTick: -1,
    sectorStartTick: -1,
    sector: 0,
    sectorTimes: [],
    laps: 0,
    lastLap: -1,
    lastLapValid: false,
    lastSectors: [],
    bestLap: -1,
    bestSectors: [-1, -1, -1],
    invalid: false,
    raceStartTick: -1,
    finishTick: -1,
    penalty: 0,
    finishLaps: -1,
  };
}

function newWheel(): WheelState {
  return { omega: 0, load: 0, slipRatio: 0, slipAngle: 0, slip: 0, aid: 1, temp: TIRE_THERMAL.freshTemp, wear: 0 };
}

export function carMass(car: CarState): number {
  return CAR.mass + car.fuel * FUEL.kgPerLiter;
}

/** Grip multiplier from tread temperature (window around the compound's optimum) and wear. */
export function tireGrip(compound: Compound, temp: number, wear: number): number {
  const th = TIRE_THERMAL;
  const x = (temp - COMPOUNDS[compound].optimalTemp) / th.tempWindow;
  const thermal = 1 - th.tempGripLoss * Math.min(1, x * x);
  const worn = wear < 0.7 ? th.wearGripLoss * (wear / 0.7) : th.wearGripLoss + th.wearCliffLoss * ((wear - 0.7) / 0.3) ** 2;
  return COMPOUNDS[compound].grip * thermal * (1 - worn);
}

/** Aero multipliers from the cars ahead. */
export interface AirFlow {
  drag: number;
  downforce: number;
}

export const CLEAN_AIR: AirFlow = { drag: 1, downforce: 1 };

/** Multipliers for tire wear and fuel use (race settings). */
export interface Consumption {
  wear: number;
  fuel: number;
}

export function createCar(x = 0, y = 0, heading = 0, fuel = 60, compound: Compound = 'medium', slot = 0): CarState {
  const car: CarState = {
    x,
    y,
    heading,
    vx: 0,
    vy: 0,
    yawRate: 0,
    speed: 0,
    steerAngle: 0,
    wheels: [newWheel(), newWheel(), newWheel(), newWheel()],
    gear: 1,
    rpm: CAR.idleRpm,
    shiftTimer: 0,
    limiter: false,
    accelLong: 0,
    accelLat: 0,
    trackIdx: -1,
    timing: newTiming(),
    fuel,
    compound,
    pit: { plan: { fuel: 0, tires: null }, inLane: false, service: 0, served: false, speeding: false, stops: 0 },
    finished: false,
    slot,
    draft: 0,
  };
  const loads = staticLoads(carMass(car));
  car.wheels.forEach((w, i) => (w.load = loads[i]));
  return car;
}

function staticLoads(mass: number): number[] {
  const front = (mass * G * CAR.cgToRear) / CAR.wheelbase / 2;
  const rear = (mass * G * CAR.cgToFront) / CAR.wheelbase / 2;
  return [front, front, rear, rear];
}

/** Gear change the auto-shift aid wants right now: +1, -1 or 0. */
export function autoShiftDecision(car: CarState): -1 | 0 | 1 {
  if (car.shiftTimer > 0) return 0;
  const rpm = wheelRpm(car, car.gear);
  if (car.gear < CAR.gearRatios.length && rpm >= CAR.autoUpshiftRpm) return 1;
  if (car.gear > 1) {
    const lower = (rpm * overallRatio(car.gear - 1)) / overallRatio(car.gear);
    if (lower < CAR.autoDownshiftRpm) return -1;
  }
  return 0;
}

/**
 * Full-lock wheel angle. A thumb has far less travel than a steering wheel, so
 * lock always shrinks with speed. With aids, full input stays near peak grip;
 * without, it allows enough extra angle to overdrive the front tires or
 * provoke a spin.
 */
function steerLimit(speed: number, aids: boolean): number {
  const v = Math.max(Math.abs(speed), 1);
  const kinematic = (CAR.wheelbase * CAR.mu * G) / (v * v);
  const margin = CAR.peakSlipAngle * (aids ? 0.6 : 2);
  return Math.min(CAR.maxSteerAngle, kinematic + margin);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const ASPHALT: SurfaceProps = { grip: 1, drag: 0 };

/** World positions of the four tire contact patches. */
export function wheelWorldPositions(car: CarState): [number, number][] {
  const c = Math.cos(car.heading);
  const s = Math.sin(car.heading);
  return WHEEL_POS.map(([px, py]) => [car.x + px * c - py * s, car.y + px * s + py * c]);
}

/**
 * Advance one car by dt. `surfaces[i]` is what wheel i is on (asphalt if omitted).
 */
export function stepCar(
  car: CarState,
  input: CarInput,
  dt: number,
  surfaces: readonly SurfaceProps[] = [ASPHALT, ASPHALT, ASPHALT, ASPHALT],
  use: Consumption = { wear: 1, fuel: 1 },
  /** Speed limit (m/s) enforced by the pit limiter, or 0 for none. */
  limit = 0,
  /** Air around the car: slipstream cuts drag, dirty air cuts downforce (multipliers). */
  air: AirFlow = CLEAN_AIR,
): CarState {
  const aids = input.aids ?? true;
  const mass = carMass(car);
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  // Body velocity in the car frame (u forward, v right).
  const u = car.vx * cos + car.vy * sin;
  const v = -car.vx * sin + car.vy * cos;
  const r = car.yawRate;

  // --- Gearbox ---------------------------------------------------------------
  let gear = car.gear;
  let shiftTimer = Math.max(0, car.shiftTimer - dt);
  let up = input.shiftUp;
  let down = input.shiftDown;
  if (input.autoShift) {
    const d = autoShiftDecision(car);
    up = d > 0;
    down = d < 0;
  }
  if (up && gear < CAR.gearRatios.length) {
    gear++;
    shiftTimer = CAR.shiftTime;
  } else if (down && gear > 1) {
    gear--;
    shiftTimer = CAR.shiftTime;
  }

  // --- Steering --------------------------------------------------------------
  const steerTarget = clamp(input.steer, -1, 1) * steerLimit(u, aids);
  const maxStep = CAR.steerRate * dt;
  const steerAngle = car.steerAngle + clamp(steerTarget - car.steerAngle, -maxStep, maxStep);

  // --- Loads: static + aero + weight transfer --------------------------------
  const speed2 = u * u;
  const downforce = 0.5 * CAR.airDensity * CAR.downforceArea * air.downforce * speed2;
  const base = staticLoads(mass);
  const longShift = (mass * car.accelLong * CAR.cgHeight) / CAR.wheelbase / 2;
  const latTotal = (mass * car.accelLat * CAR.cgHeight) / CAR.trackWidth;
  const latFront = latTotal * CAR.rollStiffnessFront;
  const latRear = latTotal * (1 - CAR.rollStiffnessFront);
  const dfFront = (downforce * CAR.downforceFront) / 2;
  const dfRear = (downforce * (1 - CAR.downforceFront)) / 2;
  // accelLat > 0 = turning right: load moves to the left (outside) wheels.
  const loads = [
    base[FL] - longShift + latFront + dfFront,
    base[FR] - longShift - latFront + dfFront,
    base[RL] + longShift + latRear + dfRear,
    base[RR] + longShift - latRear + dfRear,
  ].map((l) => Math.max(0, l));

  // --- Engine and clutch -----------------------------------------------------
  const shifting = shiftTimer > 0;
  const ratio = overallRatio(gear);
  let throttle = clamp(input.throttle, 0, 1);
  // Pit limiter cuts power at the limit; an empty tank cuts it completely.
  if (limit > 0 && u > limit - 0.3) throttle = 0;
  if (car.fuel <= 0) throttle = 0;
  const brake = clamp(input.brake, 0, 1);

  // Traction control: trim throttle when the rear tires spin past their peak,
  // or (stability control) when they are already sliding sideways and power
  // would push them further.
  const rearSpin = Math.max(car.wheels[RL].slipRatio, car.wheels[RR].slipRatio);
  const rearSlide = Math.max(car.wheels[RL].slip, car.wheels[RR].slip);
  const overLimit = rearSpin > CAR.peakSlipRatio * CAR.tcSlip || rearSlide > 1.05;
  let tc = (car.wheels[RL].aid + car.wheels[RR].aid) / 2;
  if (aids) {
    tc = overLimit ? Math.max(0, tc - 12 * dt) : Math.min(1, tc + 4 * dt);
    throttle *= tc;
  } else {
    tc = 1;
  }

  const lockedRpm = wheelRpm(car, gear);
  const launchRpm = CAR.launchRpmIdle + (CAR.launchRpmFull - CAR.launchRpmIdle) * throttle;
  // Auto-clutch slips while the wheels are too slow for the engine to run.
  const clutchSlipping = lockedRpm < launchRpm;
  let rpm = clutchSlipping ? launchRpm : lockedRpm;
  const limiter = car.limiter ? rpm > CAR.maxRpm - 150 : rpm >= CAR.maxRpm;
  rpm = Math.min(rpm, CAR.maxRpm);

  let crankTorque = 0;
  if (!shifting) {
    const drive = limiter ? 0 : throttle * engineTorque(rpm);
    // With aids, engine braking is eased off too while the rears slide (like
    // an engine drag-torque control), so lifting mid-corner doesn't spin the car.
    const dragScale = aids && rearSlide > 1 ? tc : 1;
    const engineBrake = clutchSlipping
      ? 0
      : (1 - throttle) * (CAR.engineBrakeBase + CAR.engineBrakePerRpm * rpm) * dragScale;
    crankTorque = drive - engineBrake;
  }
  const axleTorque = crankTorque * ratio * CAR.drivetrainEfficiency;
  // Engine inertia as felt at each rear wheel when the clutch is closed.
  const reflectedInertia = shifting || clutchSlipping ? 0 : (CAR.engineInertia * ratio * ratio) / 2;

  // --- Tires ---------------------------------------------------------------
  let fxCar = 0;
  let fyCar = 0;
  let moment = 0;
  const wheels: WheelState[] = [];

  for (let i = 0; i < 4; i++) {
    const prev = car.wheels[i];
    const [px, py] = WHEEL_POS[i];
    const front = i === FL || i === FR;
    const delta = front ? steerAngle : 0;
    const cd = Math.cos(delta);
    const sd = Math.sin(delta);

    // Contact patch velocity in the car frame, then in the wheel frame.
    const wu = u - r * py;
    const wv = v + r * px;
    const vLong = wu * cd + wv * sd;
    const vLat = -wu * sd + wv * cd;
    const denom = Math.max(Math.abs(vLong), LOW_SPEED);

    const surface = surfaces[i];
    const grip = tireGrip(car.compound, prev.temp, prev.wear);
    const peak = peakForce(loads[i], surface.grip * grip * (front ? 1 : CAR.rearGrip));
    const slipAngle = Math.atan2(vLat, denom);
    const R = CAR.wheelRadius;

    // Brake torque, with ABS easing off a wheel that slips past the peak.
    let aid = prev.aid;
    let brakeTorque = brake * CAR.brakeTorque * (front ? CAR.brakeBiasFront : 1 - CAR.brakeBiasFront) / 2;
    // ABS switches off at walking pace so the car can come to a stop.
    if (aids && brake > 0 && Math.abs(vLong) > LOW_SPEED) {
      aid = prev.slipRatio < -CAR.peakSlipRatio * CAR.absSlip ? Math.max(0.2, aid - 25 * dt) : Math.min(1, aid + 8 * dt);
      brakeTorque *= aid;
    } else if (!front) {
      aid = tc;
    } else {
      aid = 1;
    }

    const driveTorque = front ? 0 : axleTorque / 2;
    const inertia = CAR.wheelInertia + (front ? 0 : reflectedInertia);

    // Wheel spin. The tire force is very stiff against the wheel's small
    // inertia, so it is integrated implicitly using the secant slope of the
    // force curve (force / slip). That pulls the wheel toward free rolling
    // without ever overshooting past it, which would inject energy.
    const sr0 = (prev.omega * R - vLong) / denom;
    const f0 = tireForce(sr0, slipAngle, peak);
    const stiffness = Math.abs(sr0) > 1e-6 ? f0.fx / sr0 : peak * 29; // N per unit slip (29 = curve slope at 0 / peak slip)
    const k = Math.max(0, stiffness) * (R / denom) * R; // N*m per rad/s
    const omegaFree = vLong / R;
    let omega = omegaFree + (inertia * (prev.omega - omegaFree) + dt * driveTorque) / (inertia + dt * k);

    // Brakes oppose rotation and can stop the wheel but never reverse it.
    const brakeDelta = (brakeTorque * dt) / inertia;
    if (omega > 0) omega = Math.max(0, omega - brakeDelta);
    else if (omega < 0) omega = Math.min(0, omega + brakeDelta);

    const slipRatio = (omega * R - vLong) / denom;
    const f = tireForce(slipRatio, slipAngle, peak);

    // Rolling resistance, faded in so the car can come to a clean stop.
    const roll =
      -Math.sign(vLong) * (CAR.rollingResistance + surface.drag) * loads[i] * Math.min(1, Math.abs(vLong) / 0.5);
    const fxW = f.fx + roll;
    const fyW = f.fy;

    // Back to the car frame.
    const fx = fxW * cd - fyW * sd;
    const fy = fxW * sd + fyW * cd;
    fxCar += fx;
    fyCar += fy;
    moment += px * fy - py * fx;

    // Tread heat from sliding (force x slip speed) and carcass flex; cooling to air.
    const th = TIRE_THERMAL;
    const slidePower = Math.abs(f.fx * (omega * R - vLong)) + Math.abs(f.fy * vLat);
    const rollPower = th.rollingHeat * loads[i] * Math.abs(vLong);
    const cool = (th.cooling + th.coolingPerSpeed * Math.abs(vLong)) * (prev.temp - th.ambient);
    const temp = prev.temp + ((slidePower + rollPower - cool) * dt) / th.heatCapacity;
    // Wear from sliding energy, faster on softer compounds and outside the temperature window.
    const hot = Math.max(0, prev.temp - COMPOUNDS[car.compound].optimalTemp - 15) / 30;
    const wear = Math.min(1, prev.wear + slidePower * dt * th.wearPerJoule * COMPOUNDS[car.compound].wear * use.wear * (1 + hot));

    wheels.push({ omega, load: loads[i], slipRatio, slipAngle, slip: f.s, aid, temp, wear });
  }

  // --- Aero drag -----------------------------------------------------------
  const drag = 0.5 * CAR.airDensity * CAR.dragArea * air.drag * Math.hypot(u, v);
  fxCar -= drag * u;
  fyCar -= drag * v;

  // --- Integrate (semi-implicit Euler in the world frame) --------------------
  const ax = fxCar / mass;
  const ay = fyCar / mass;
  const vx = car.vx + (ax * cos - ay * sin) * dt;
  const vy = car.vy + (ax * sin + ay * cos) * dt;
  const yawRate = r + (moment / CAR.inertiaYaw) * dt;
  const heading = car.heading + yawRate * dt;

  const k = 1 - Math.exp(-LOAD_FILTER * dt);
  const newRpm = shifting ? car.rpm : clamp(rpm, CAR.idleRpm, CAR.maxRpm);

  return {
    x: car.x + vx * dt,
    y: car.y + vy * dt,
    heading,
    vx,
    vy,
    yawRate,
    speed: vx * Math.cos(heading) + vy * Math.sin(heading),
    steerAngle,
    wheels,
    gear,
    rpm: newRpm,
    shiftTimer,
    limiter,
    accelLong: car.accelLong + (ax - car.accelLong) * k,
    accelLat: car.accelLat + (ay - car.accelLat) * k,
    trackIdx: car.trackIdx,
    timing: car.timing,
    fuel: Math.max(0, car.fuel - (FUEL.idleBurn + FUEL.fullBurn * throttle * (rpm / CAR.maxRpm)) * use.fuel * dt),
    compound: car.compound,
    pit: car.pit,
    finished: car.finished,
    slot: car.slot,
    draft: 1 - air.drag,
  };
}
