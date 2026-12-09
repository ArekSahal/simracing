/**
 * A GT-style rear-drive car (roughly GT4 class: ~400 hp, 1300 kg).
 * Units: SI (m, kg, N, N*m, rad, s).
 */
export const CAR = {
  mass: 1300,
  /** Yaw moment of inertia. */
  inertiaYaw: 2200,
  wheelbase: 2.6,
  /** CG to front axle; front weight share = cgToRear / wheelbase (47%). */
  cgToFront: 1.38,
  cgToRear: 1.22,
  cgHeight: 0.45,
  trackWidth: 1.6,
  /** Share of lateral load transfer taken by the front axle (higher = more understeer). */
  rollStiffnessFront: 0.6,
  length: 4.5,
  width: 1.9,

  wheelRadius: 0.33,
  wheelInertia: 1.1,
  /** Tire peak friction coefficient and its fall-off with load. */
  mu: 1.3,
  /** Wider rear tires: extra grip on the driven axle, which keeps the car stable at the limit. */
  rearGrip: 1.06,
  nominalLoad: 3200,
  loadSensitivity: 0.12,
  /** Slip at the grip peak. */
  peakSlipRatio: 0.1,
  peakSlipAngle: 0.12,
  /** Rolling resistance coefficient. */
  rollingResistance: 0.015,

  /** Aero: drag area (Cd*A) and downforce area (Cl*A), front share of downforce. */
  dragArea: 0.75,
  downforceArea: 1.6,
  downforceFront: 0.45,
  airDensity: 1.225,

  /** Engine torque curve: [rpm, N*m] points, linearly interpolated. */
  torqueCurve: [
    [1000, 260],
    [2000, 330],
    [3000, 400],
    [4000, 450],
    [5000, 480],
    [6000, 480],
    [7000, 450],
    [8000, 400],
  ] as [number, number][],
  idleRpm: 1000,
  maxRpm: 8000,
  /** Engine braking torque at the crank: a + b * rpm (N*m). */
  engineBrakeBase: 15,
  engineBrakePerRpm: 0.006,
  engineInertia: 0.2,
  /** RPM the auto-clutch holds when pulling away, at idle and at full throttle. */
  launchRpmIdle: 1200,
  launchRpmFull: 3500,
  drivetrainEfficiency: 0.9,

  gearRatios: [3.2, 2.3, 1.75, 1.4, 1.15, 0.95],
  finalDrive: 3.7,
  shiftTime: 0.08,
  autoUpshiftRpm: 7600,
  autoDownshiftRpm: 6800,

  /** Total brake torque at full pedal and the front share. */
  brakeTorque: 7000,
  brakeBiasFront: 0.62,

  /** Steering: wheel angle at full input, and how fast it can move. */
  maxSteerAngle: 0.45,
  steerRate: 3.0,
  /** Aids: ABS / TC target slip as a multiple of the peak slip. */
  absSlip: 1.1,
  tcSlip: 1.2,
};

export type CarParams = typeof CAR;

export type Compound = 'soft' | 'medium' | 'hard';

/** Tire compounds: peak grip, wear rate, and the temperature window they work in (C). */
export const COMPOUNDS: Record<Compound, { grip: number; wear: number; optimalTemp: number }> = {
  soft: { grip: 1.05, wear: 1.7, optimalTemp: 80 },
  medium: { grip: 1.0, wear: 1.0, optimalTemp: 90 },
  hard: { grip: 0.96, wear: 0.6, optimalTemp: 100 },
};

export const FUEL = {
  tankLiters: 100,
  kgPerLiter: 0.74,
  /** Burn rate in L/s: idle + full * throttle * rpm fraction. */
  idleBurn: 0.004,
  fullBurn: 0.075,
};

export const TIRE_THERMAL = {
  ambient: 25,
  /** Temperature a fresh set of tires starts at (C). */
  freshTemp: 45,
  /** Heat capacity of the tread, J/K. */
  heatCapacity: 9000,
  /** Fraction of rolling (carcass flex) power per N load per m/s that heats the tire. */
  rollingHeat: 0.004,
  /** Cooling: W per K above ambient, rising with speed. */
  cooling: 18,
  coolingPerSpeed: 1.2,
  /** Grip lost at the edge of the window and beyond (fraction), and the window half-width (K). */
  tempGripLoss: 0.15,
  tempWindow: 40,
  /** Wear per joule of sliding energy (medium compound, 1x). */
  wearPerJoule: 1.2e-7,
  /** Grip lost by fully worn tires: gradual to 70% wear, then steep. */
  wearGripLoss: 0.08,
  wearCliffLoss: 0.17,
};
