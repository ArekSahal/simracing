export type SteeringScheme = 'slider' | 'tilt';
export type ShiftingScheme = 'swipe' | 'paddles' | 'auto';
export type CameraMode = 'chase' | 'fixed';

export interface ControlSettings {
  steering: SteeringScheme;
  shifting: ShiftingScheme;
  camera: CameraMode;
  /** ABS, traction control and steering help. Off = sim. */
  aids: boolean;
  telemetry: boolean;
  ghost: boolean;
  /** Driving line on the track, colored by whether to accelerate, lift or brake. */
  racingLine: boolean;
  /** Tilt angle in degrees that gives full steering lock. */
  tiltRange: number;
  invertTilt: boolean;
}

export const DEFAULT_SETTINGS: ControlSettings = {
  steering: 'slider',
  shifting: 'auto',
  camera: 'chase',
  aids: true,
  telemetry: false,
  ghost: true,
  racingLine: true,
  tiltRange: 30,
  invertTilt: false,
};

// v2: new defaults (automatic shifting, chase camera) replace saved v1 choices.
const KEY = 'simracing.controls.v2';

export function loadSettings(): ControlSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // Private mode or bad data: fall back to defaults.
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: ControlSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable; settings last for this session only.
  }
}
