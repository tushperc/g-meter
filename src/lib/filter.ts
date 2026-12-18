/**
 * Second-order Butterworth low-pass (bilinear transform, RBJ form), Direct Form I.
 * At 5 Hz cut-off it removes engine/road vibration from the displayed g while keeping
 * the shape of braking and cornering events, which live well below 2 Hz.
 */
export interface BiquadCoeffs { b0: number; b1: number; b2: number; a1: number; a2: number }

export function designLowpass(cutoffHz: number, sampleRateHz: number, q = Math.SQRT1_2): BiquadCoeffs {
  if (!(cutoffHz > 0) || !(sampleRateHz > 0)) throw new Error('cut-off and sample rate must be positive');
  // Keep the cut-off safely below Nyquist so slow sensors still get a stable filter.
  const fc = Math.min(cutoffHz, sampleRateHz * 0.45);
  const k = Math.tan((Math.PI * fc) / sampleRateHz);
  const k2 = k * k;
  const n = 1 / (1 + k / q + k2);
  const b0 = k2 * n;
  return { b0, b1: 2 * b0, b2: b0, a1: 2 * (k2 - 1) * n, a2: (1 - k / q + k2) * n };
}

export interface BiquadState { x1: number; x2: number; y1: number; y2: number; primed: boolean }

export const initialState = (): BiquadState => ({ x1: 0, x2: 0, y1: 0, y2: 0, primed: false });

/**
 * One filter step. Pure: returns the output and the next state.
 * The first sample primes the history to that value so the output starts there
 * instead of ringing up from zero.
 */
export function biquadStep(c: BiquadCoeffs, s: BiquadState, x: number): [number, BiquadState] {
  const p = s.primed ? s : { x1: x, x2: x, y1: x, y2: x, primed: true };
  const y = c.b0 * x + c.b1 * p.x1 + c.b2 * p.x2 - c.a1 * p.y1 - c.a2 * p.y2;
  return [y, { x1: x, x2: p.x1, y1: y, y2: p.y1, primed: true }];
}

/** Filter a whole signal at once (used in tests and for post-processing). */
export function lowpass(signal: readonly number[], cutoffHz: number, sampleRateHz: number): number[] {
  const c = designLowpass(cutoffHz, sampleRateHz);
  let s = initialState();
  const out = new Array<number>(signal.length);
  for (let i = 0; i < signal.length; i++) {
    const [y, next] = biquadStep(c, s, signal[i]);
    out[i] = y;
    s = next;
  }
  return out;
}

/** Magnitude response |H(f)| of a design, for tests and docs. */
export function gainAt(c: BiquadCoeffs, f: number, fs: number): number {
  const w = (2 * Math.PI * f) / fs;
  const re = (a0: number, a1: number, a2: number) => a0 + a1 * Math.cos(w) + a2 * Math.cos(2 * w);
  const im = (a1: number, a2: number) => -(a1 * Math.sin(w) + a2 * Math.sin(2 * w));
  const num = Math.hypot(re(c.b0, c.b1, c.b2), im(c.b1, c.b2));
  const den = Math.hypot(re(1, c.a1, c.a2), im(c.a1, c.a2));
  return num / den;
}

/**
 * Sample-rate estimate from event timestamps (ms): median interval, robust to the
 * occasional dropped or doubled event. Returns null until there are enough intervals.
 */
export function estimateSampleRate(timestampsMs: readonly number[]): number | null {
  if (timestampsMs.length < 6) return null;
  const d: number[] = [];
  for (let i = 1; i < timestampsMs.length; i++) {
    const dt = timestampsMs[i] - timestampsMs[i - 1];
    if (dt > 0.5 && dt < 250) d.push(dt);
  }
  if (d.length < 5) return null;
  d.sort((a, b) => a - b);
  return 1000 / d[Math.floor(d.length / 2)];
}
