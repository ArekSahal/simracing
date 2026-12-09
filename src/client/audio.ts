/**
 * Synth engine: two detuned oscillators at the firing frequency plus a
 * sub-harmonic, through a low-pass filter that opens with throttle. Enough to
 * hear revs, load and the limiter so shifting can be done by ear.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private oscs: OscillatorNode[] = [];
  private filter: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;

  /** Must be called from a user gesture (iOS only allows audio after a tap). */
  start(): void {
    if (this.ctx) return;
    const ctx = new AudioContext();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 4;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    filter.connect(gain).connect(ctx.destination);
    const make = (type: OscillatorType, level: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start();
      return o;
    };
    this.oscs = [make('sawtooth', 0.5), make('sawtooth', 0.35), make('square', 0.3)];
    this.ctx = ctx;
    this.filter = filter;
    this.gain = gain;
  }

  update(rpm: number, throttle: number, limiter = false): void {
    if (!this.ctx || !this.filter || !this.gain) return;
    const t = this.ctx.currentTime;
    // Four-cylinder-ish firing frequency: two pulses per revolution.
    const f = rpm / 30;
    this.oscs[0].frequency.setTargetAtTime(f, t, 0.015);
    this.oscs[1].frequency.setTargetAtTime(f * 1.012, t, 0.015);
    this.oscs[2].frequency.setTargetAtTime(f / 2, t, 0.015);
    this.filter.frequency.setTargetAtTime(300 + f * (2 + 4 * throttle), t, 0.03);
    const level = limiter ? 0.03 : 0.05 + 0.1 * throttle;
    this.gain.gain.setTargetAtTime(level, t, limiter ? 0.005 : 0.04);
  }
}
