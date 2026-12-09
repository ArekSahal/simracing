import type { CarInput } from '../../sim';
import { FlickDetector } from './flick';
import { angleDelta, pedalValue } from './wheel-math';

/** On-screen wheel lock each side, in radians (180 degrees). */
const WHEEL_LOCK = Math.PI;
/** Return-to-center speed when the wheel is released (1/s). */
const WHEEL_RETURN_RATE = 10;
/** Touches closer than this to the wheel center (px) give no reliable angle. */
const WHEEL_DEADZONE_PX = 14;

/**
 * Touch controls: steering wheel on the left, brake and gas on the right.
 * Quick flick on gas = upshift, quick flick on brake = downshift.
 */
export class TouchControls {
  wheelRotation = 0;
  throttle = 0;
  brake = 0;
  private wheelPointer: number | null = null;
  private lastFingerAngle = 0;
  private pendingUp = 0;
  private pendingDown = 0;

  constructor(
    private readonly wheelEl: HTMLElement,
    gasEl: HTMLElement,
    brakeEl: HTMLElement,
    private readonly onShift: (dir: 1 | -1) => void = () => {},
  ) {
    this.bindWheel();
    this.bindPedal(gasEl, (v) => (this.throttle = v), () => this.queueShift(1));
    this.bindPedal(brakeEl, (v) => (this.brake = v), () => this.queueShift(-1));
  }

  get steer(): number {
    return this.wheelRotation / WHEEL_LOCK;
  }

  /** Called once per sim tick. Shift requests are delivered on exactly one tick each. */
  takeInput(): CarInput {
    const input: CarInput = {
      steer: this.steer,
      throttle: this.throttle,
      brake: this.brake,
      shiftUp: this.pendingUp > 0,
      shiftDown: this.pendingDown > 0,
    };
    if (this.pendingUp > 0) this.pendingUp--;
    if (this.pendingDown > 0) this.pendingDown--;
    return input;
  }

  /** Called once per rendered frame with real elapsed seconds. */
  update(dt: number): void {
    if (this.wheelPointer === null && this.wheelRotation !== 0) {
      this.wheelRotation *= Math.exp(-WHEEL_RETURN_RATE * dt);
      if (Math.abs(this.wheelRotation) < 0.002) this.wheelRotation = 0;
    }
    this.wheelEl.style.transform = `rotate(${this.wheelRotation}rad)`;
  }

  private queueShift(dir: 1 | -1): void {
    if (dir > 0) this.pendingUp++;
    else this.pendingDown++;
    this.onShift(dir);
  }

  private fingerAngle(e: PointerEvent): number | null {
    const r = this.wheelEl.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < WHEEL_DEADZONE_PX) return null;
    return Math.atan2(dy, dx);
  }

  private bindWheel(): void {
    const el = this.wheelEl;
    el.addEventListener('pointerdown', (e) => {
      if (this.wheelPointer !== null) return;
      this.wheelPointer = e.pointerId;
      capture(el, e.pointerId);
      this.lastFingerAngle = this.fingerAngle(e) ?? this.lastFingerAngle;
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.wheelPointer) return;
      const a = this.fingerAngle(e);
      if (a === null) return;
      const next = this.wheelRotation + angleDelta(this.lastFingerAngle, a);
      this.wheelRotation = Math.max(-WHEEL_LOCK, Math.min(WHEEL_LOCK, next));
      this.lastFingerAngle = a;
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId === this.wheelPointer) this.wheelPointer = null;
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  private bindPedal(el: HTMLElement, set: (v: number) => void, onFlick: () => void): void {
    let pointer: number | null = null;
    const flick = new FlickDetector();
    const valueAt = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return pedalValue(e.clientY, r.top, r.height);
    };
    el.addEventListener('pointerdown', (e) => {
      if (pointer !== null) return;
      pointer = e.pointerId;
      capture(el, e.pointerId);
      flick.reset();
      flick.add(e.timeStamp, e.clientX, e.clientY);
      set(valueAt(e));
      el.classList.add('pressed');
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointer) return;
      set(valueAt(e));
      if (flick.add(e.timeStamp, e.clientX, e.clientY)) onFlick();
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = null;
      set(0);
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }
}

/** Keep receiving a finger's moves after it slides off the control. */
function capture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Pointer already gone (e.g. lifted in the same frame); nothing to capture.
  }
}
