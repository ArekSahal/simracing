/** Minimal engine tone tied to RPM so shifting can be done by ear. Phase 1 makes it sound like an engine. */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;

  /** Must be called from a user gesture (iOS only allows audio after a tap). */
  start(): void {
    if (this.ctx) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start();
    this.ctx = ctx;
    this.osc = osc;
    this.gain = gain;
  }

  update(rpm: number, throttle: number): void {
    if (!this.ctx || !this.osc || !this.gain) return;
    const t = this.ctx.currentTime;
    // Four-cylinder firing frequency: two pulses per revolution.
    this.osc.frequency.setTargetAtTime(rpm / 30, t, 0.02);
    this.gain.gain.setTargetAtTime(0.04 + 0.08 * throttle, t, 0.05);
  }
}
