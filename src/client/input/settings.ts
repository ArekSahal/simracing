export type SteeringScheme = 'slider' | 'tilt';
export type ShiftingScheme = 'paddles' | 'auto';

export interface ControlSettings {
  steering: SteeringScheme;
  shifting: ShiftingScheme;
  /** Tilt angle in degrees that gives full steering lock. */
  tiltRange: number;
  invertTilt: boolean;
}

export const DEFAULT_SETTINGS: ControlSettings = {
  steering: 'slider',
  shifting: 'paddles',
  tiltRange: 30,
  invertTilt: false,
};

const KEY = 'simracing.controls.v1';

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
