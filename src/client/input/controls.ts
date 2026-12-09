import type { CarInput, PitPlan } from '../../sim';
import { angleDelta, sliderAxis, tiltRoll } from './math';
import type { ControlSettings } from './settings';
import { SwipeDetector } from './swipe';

const STEER_DEADZONE_PX = 4;
const STEER_CURVE = 1.3;
const PEDAL_DEADZONE_PX = 6;
/** Rate the steering returns to center after the thumb lifts (1/s). */
const STEER_RETURN_RATE = 14;
/** Smoothing for tilt readings (1/s); higher follows the phone faster. */
const TILT_SMOOTHING = 20;

export interface ControlElements {
  steerZone: HTMLElement;
  pedalZone: HTMLElement;
  steerIndicator: HTMLElement;
  steerKnob: HTMLElement;
  pedalIndicator: HTMLElement;
  pedalKnob: HTMLElement;
  shiftUp: HTMLElement;
  shiftDown: HTMLElement;
}

interface Slider {
  pointer: number | null;
  anchorX: number;
  anchorY: number;
}

/**
 * Touch controls:
 * - Left half: put a thumb down anywhere and slide sideways to steer (or tilt the phone).
 * - Right half: put a thumb down anywhere, slide up for gas, down for brake.
 *   While pressing, flick the thumb right to shift up, left to shift down.
 * - Optional paddles at the top corners: left = shift down, right = shift up.
 */
export class TouchControls {
  steer = 0;
  throttle = 0;
  brake = 0;
  private steerTarget = 0;
  private steerSlider: Slider = { pointer: null, anchorX: 0, anchorY: 0 };
  private pedalSlider: Slider = { pointer: null, anchorX: 0, anchorY: 0 };
  private swipe = new SwipeDetector();
  private pendingReset = false;
  private pendingPlan: PitPlan | null = null;
  private pendingUp = 0;
  private pendingDown = 0;
  private tiltCenter: number | null = null;
  private tiltRaw: number | null = null;

  constructor(
    private readonly el: ControlElements,
    private settings: ControlSettings,
    private readonly onShift: (dir: 1 | -1) => void = () => {},
  ) {
    this.bindSteer();
    this.bindPedal();
    this.bindPaddle(el.shiftUp, 1);
    this.bindPaddle(el.shiftDown, -1);
    addEventListener('devicemotion', (e) => this.onMotion(e));
    this.applySettings(settings);
  }

  applySettings(s: ControlSettings): void {
    this.settings = s;
    document.body.dataset.steering = s.steering;
    document.body.dataset.shifting = s.shifting;
    this.recenterTilt();
  }

  /** Send a new pit stop plan to the car on the next tick. */
  setPitPlan(plan: PitPlan): void {
    this.pendingPlan = plan;
  }

  /** Put the car back on track on the next tick. */
  requestReset(): void {
    this.pendingReset = true;
  }

  /** Use the phone's current angle as straight ahead. */
  recenterTilt(): void {
    this.tiltCenter = this.tiltRaw;
  }

  get tiltAvailable(): boolean {
    return this.tiltRaw !== null;
  }

  /** Called once per sim tick. Shift requests are delivered on exactly one tick each. */
  takeInput(): CarInput {
    const input: CarInput = {
      steer: this.steer,
      throttle: this.throttle,
      brake: this.brake,
      shiftUp: this.pendingUp > 0,
      shiftDown: this.pendingDown > 0,
      autoShift: this.settings.shifting === 'auto',
      aids: this.settings.aids,
      reset: this.pendingReset,
      ...(this.pendingPlan ? { pitPlan: this.pendingPlan } : {}),
    };
    this.pendingReset = false;
    this.pendingPlan = null;
    if (this.pendingUp > 0) this.pendingUp--;
    if (this.pendingDown > 0) this.pendingDown--;
    return input;
  }

  /** Called once per rendered frame with real elapsed seconds. */
  update(dt: number): void {
    if (this.settings.steering === 'tilt') {
      this.steerTarget = this.tiltSteer();
      this.steer += (this.steerTarget - this.steer) * (1 - Math.exp(-TILT_SMOOTHING * dt));
    } else if (this.steerSlider.pointer === null) {
      this.steer *= Math.exp(-STEER_RETURN_RATE * dt);
      if (Math.abs(this.steer) < 0.002) this.steer = 0;
    } else {
      this.steer = this.steerTarget;
    }
    this.el.steerKnob.style.transform = `translateX(${this.steer * this.steerRange()}px)`;
  }

  private steerRange(): number {
    return Math.min(130, innerWidth * 0.14);
  }

  private pedalRange(): number {
    return Math.min(110, innerHeight * 0.24);
  }

  private tiltSteer(): number {
    if (this.tiltRaw === null) return 0;
    if (this.tiltCenter === null) this.tiltCenter = this.tiltRaw;
    const deg = (angleDelta(this.tiltCenter, this.tiltRaw) * 180) / Math.PI;
    const v = Math.max(-1, Math.min(1, deg / this.settings.tiltRange));
    return this.settings.invertTilt ? -v : v;
  }

  private onMotion(e: DeviceMotionEvent): void {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x === null || g.y === null) return;
    const angle = screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0;
    this.tiltRaw = tiltRoll(g.x, g.y, Number(angle));
  }

  private queueShift(dir: 1 | -1, source: 'swipe' | 'paddles'): void {
    if (this.settings.shifting !== source) return;
    if (dir > 0) this.pendingUp++;
    else this.pendingDown++;
    this.onShift(dir);
  }

  private bindSteer(): void {
    const { steerZone, steerIndicator } = this.el;
    this.bindSlider(steerZone, this.steerSlider, {
      enabled: () => this.settings.steering === 'slider',
      down: (s) => {
        place(steerIndicator, s.anchorX, s.anchorY);
        steerIndicator.classList.add('active');
      },
      move: (dx) => {
        this.steerTarget = sliderAxis(dx, this.steerRange(), STEER_DEADZONE_PX, STEER_CURVE);
      },
      up: () => {
        steerIndicator.classList.remove('active');
      },
    });
  }

  private bindPedal(): void {
    const { pedalZone, pedalIndicator, pedalKnob } = this.el;
    this.bindSlider(pedalZone, this.pedalSlider, {
      enabled: () => true,
      down: (s) => {
        place(pedalIndicator, s.anchorX, s.anchorY);
        pedalIndicator.classList.add('active');
        this.swipe.reset(s.anchorX);
      },
      sample: (t, x, y) => {
        const dir = this.swipe.add(t, x, y);
        if (dir !== 0) this.queueShift(dir, 'swipe');
      },
      move: (_dx, dy) => {
        const range = this.pedalRange();
        const v = sliderAxis(-dy, range, PEDAL_DEADZONE_PX);
        this.throttle = Math.max(0, v);
        this.brake = Math.max(0, -v);
        pedalKnob.style.transform = `translateY(${-v * range}px)`;
        pedalIndicator.dataset.state = v > 0 ? 'gas' : v < 0 ? 'brake' : '';
      },
      up: () => {
        this.throttle = 0;
        this.brake = 0;
        pedalKnob.style.transform = '';
        pedalIndicator.dataset.state = '';
        pedalIndicator.classList.remove('active');
      },
    });
  }

  private bindSlider(
    zone: HTMLElement,
    s: Slider,
    h: {
      enabled(): boolean;
      down(s: Slider): void;
      move(dx: number, dy: number): void;
      up(): void;
      sample?(t: number, x: number, y: number): void;
    },
  ): void {
    zone.addEventListener('pointerdown', (e) => {
      if (s.pointer !== null || !h.enabled()) return;
      s.pointer = e.pointerId;
      s.anchorX = e.clientX;
      s.anchorY = e.clientY;
      capture(zone, e.pointerId);
      h.down(s);
      h.sample?.(e.timeStamp, e.clientX, e.clientY);
      h.move(0, 0);
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== s.pointer) return;
      h.sample?.(e.timeStamp, e.clientX, e.clientY);
      h.move(e.clientX - s.anchorX, e.clientY - s.anchorY);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== s.pointer) return;
      s.pointer = null;
      h.up();
    };
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);
  }

  private bindPaddle(el: HTMLElement, dir: 1 | -1): void {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.classList.add('pressed');
      this.queueShift(dir, 'paddles');
    });
    const release = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('pointerleave', release);
  }
}

function place(el: HTMLElement, x: number, y: number): void {
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

/** Keep receiving a finger's moves after it slides off the control. */
function capture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Pointer already gone (e.g. lifted in the same frame); nothing to capture.
  }
}

/** iOS only delivers motion events after the player allows it, from inside a tap. */
export async function requestMotionPermission(): Promise<boolean> {
  const DME = (globalThis as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DME?.requestPermission) return true;
  try {
    return (await DME.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}
