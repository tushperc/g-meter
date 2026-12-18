import { describe, it, expect } from 'vitest';
import { designLowpass, gainAt, lowpass, estimateSampleRate, biquadStep, initialState } from '../filter';
import { sine, rng, gauss } from './synth';

const amplitude = (xs: number[]) => Math.max(...xs.map(Math.abs));
const tone = (f: number, fs: number, seconds: number) => Array.from({ length: Math.round(fs * seconds) }, (_, i) => sine(f, i / fs));

describe('5 Hz Butterworth low-pass', () => {
  it.each([60, 100])('is -3 dB at the cut-off at %i Hz sampling', (fs) => {
    expect(gainAt(designLowpass(5, fs), 5, fs)).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it.each([60, 100])('has unity DC gain at %i Hz', (fs) => {
    expect(gainAt(designLowpass(5, fs), 0, fs)).toBeCloseTo(1, 12);
    const y = lowpass(Array(fs * 2).fill(0.42), 5, fs);
    expect(y.every((v) => Math.abs(v - 0.42) < 1e-12)).toBe(true); // primed: no start-up transient
  });

  it('passes a 1 Hz cornering signal and kills 25 Hz engine vibration', () => {
    const fs = 100;
    const slow = lowpass(tone(1, fs, 4), 5, fs).slice(fs * 2);
    const fast = lowpass(tone(25, fs, 4), 5, fs).slice(fs * 2);
    expect(amplitude(slow)).toBeGreaterThan(0.97);
    expect(amplitude(fast)).toBeLessThan(0.05);
  });

  it('recovers a braking step buried in vibration and noise', () => {
    const fs = 100, n = gauss(rng(3));
    const truth = Array.from({ length: 600 }, (_, i) => (i >= 200 && i < 400 ? -0.6 : 0));
    const noisy = truth.map((v, i) => v + sine(28, i / fs, 0.25) + sine(13, i / fs, 0.1) + n() * 0.05);
    const y = lowpass(noisy, 5, fs);
    // after 150 ms settling, within 0.05 g of the truth
    for (const i of [250, 300, 350, 450, 550]) expect(Math.abs(y[i] - truth[i])).toBeLessThan(0.05);
    expect(amplitude(noisy.slice(450).map((v, i) => v - truth[450 + i]))).toBeGreaterThan(0.25);
  });

  it('step is pure', () => {
    const c = designLowpass(5, 60);
    const s = initialState();
    const [a, s1] = biquadStep(c, s, 1);
    const [b] = biquadStep(c, s, 1);
    expect(a).toBe(b);
    expect(s.primed).toBe(false);
    expect(s1.primed).toBe(true);
  });

  it('clamps the cut-off below Nyquist for a slow sensor', () => {
    const c = designLowpass(5, 8);
    expect(Number.isFinite(c.b0) && Number.isFinite(c.a1)).toBe(true);
  });
});

describe('sample-rate estimate', () => {
  it('is robust to jitter and a dropped event', () => {
    const r = rng(11);
    const ts: number[] = [];
    let t = 0;
    for (let i = 0; i < 60; i++) {
      t += 16.67 + (r() - 0.5) * 3 + (i === 30 ? 16.67 : 0);
      ts.push(t);
    }
    expect(Math.abs(estimateSampleRate(ts)! - 60)).toBeLessThan(2);
  });
  it('needs a few samples first', () => {
    expect(estimateSampleRate([0, 10, 20])).toBeNull();
  });
});
