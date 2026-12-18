import { describe, it, expect } from 'vitest';
import { stepBump, initialBumps, bumpsPerKm } from '../bumps';
import { rng, gauss } from './synth';

function run(signal: number[], fs: number) {
  let s = initialBumps();
  const hits: number[] = [];
  signal.forEach((v, i) => {
    const t = (i / fs) * 1000;
    let hit: boolean;
    [hit, s] = stepBump(s, t, v);
    if (hit) hits.push(t);
  });
  return { count: s.count, hits };
}

/** Pothole: damped 9 Hz suspension ring-down starting at t0. */
const pothole = (t: number, t0: number, amp: number) =>
  t < t0 ? 0 : amp * Math.exp(-(t - t0) * 6) * Math.sin(2 * Math.PI * 9 * (t - t0));

describe('bump detector (raw vertical channel)', () => {
  const fs = 100;
  const n = gauss(rng(5));
  const road = (secs: number) => Array.from({ length: secs * fs }, () => n() * 0.08);

  it('counts each pothole once, despite the suspension ringing', () => {
    const sig = road(10).map((v, i) => {
      const t = i / fs;
      return v + pothole(t, 2, 1.2) + pothole(t, 5, 0.9) + pothole(t, 8.4, 0.8);
    });
    const r = run(sig, fs);
    expect(r.count).toBe(3);
    expect(r.hits.map((h) => Math.round(h / 100) / 10)).toEqual([2, 5, 8.4]);
  });

  it('ignores rough road below 0.5 g', () => {
    // 0.3 g of 12 Hz washboard plus 0.04 g noise: rough, but never a 0.5 g hit
    const sig = Array.from({ length: 10 * fs }, (_, i) => n() * 0.04 + 0.3 * Math.sin(2 * Math.PI * 12 * (i / fs)));
    expect(run(sig, fs).count).toBe(0);
  });

  it('counts both axle hits of a speed bump when they are far enough apart', () => {
    const sig = road(4).map((v, i) => v + pothole(i / fs, 1, 0.9) + pothole(i / fs, 1.6, 0.9));
    expect(run(sig, fs).count).toBe(2);
  });

  it('downward hits (dips) count too', () => {
    const sig = road(3).map((v, i) => v - pothole(i / fs, 1, 0.9));
    expect(run(sig, fs).count).toBe(1);
  });

  it('works the same at 60 Hz', () => {
    const fs60 = 60;
    const sig = Array.from({ length: 6 * fs60 }, (_, i) => n() * 0.08 + pothole(i / fs60, 1, 1) + pothole(i / fs60, 4, 1));
    expect(run(sig, fs60).count).toBe(2);
  });

  it('per km needs some distance', () => {
    expect(bumpsPerKm(6, 1500)).toBeCloseTo(4, 9);
    expect(bumpsPerKm(3, 50)).toBeNull();
  });
});
