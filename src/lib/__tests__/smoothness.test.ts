import { describe, it, expect } from 'vitest';
import { smoothStep, initialSmooth, recentScore, tripScore, scoreFromRms } from '../smoothness';
import { lowpass } from '../filter';

const FS = 50;
function drive(lat: (t: number) => number, lon: (t: number) => number, secs: number, moving = (_t: number) => true) {
  const n = secs * FS;
  const la = lowpass(Array.from({ length: n }, (_, i) => lat(i / FS)), 1.5, FS);
  const lo = lowpass(Array.from({ length: n }, (_, i) => lon(i / FS)), 1.5, FS);
  let s = initialSmooth();
  for (let i = 0; i < n; i++) s = smoothStep(s, (i / FS) * 1000, la[i], lo[i], moving(i / FS));
  return s;
}

describe('smoothness', () => {
  it('score scale', () => {
    expect(scoreFromRms(0)).toBe(100);
    expect(scoreFromRms(0.25)).toBe(37);
  });

  it('a calm motorway drive scores high and spills nothing', () => {
    const s = drive((t) => 0.08 * Math.sin(2 * Math.PI * 0.05 * t), (t) => 0.05 * Math.sin(2 * Math.PI * 0.03 * t), 120);
    expect(tripScore(s)!).toBeGreaterThan(90);
    expect(s.spills).toBe(0);
  });

  it('stabby braking and cornering scores low and spills the cup', () => {
    // 0.45 g on/off every 3 s with sharp edges
    const sq = (t: number) => (Math.floor(t / 1.5) % 2 ? 0.45 : 0);
    const s = drive(sq, (t) => -sq(t + 0.7), 60);
    expect(tripScore(s)!).toBeLessThan(40);
    expect(s.spills).toBeGreaterThan(10);
  });

  it('time stopped is not scored', () => {
    const s = drive(() => 0, () => 0, 30, () => false);
    expect(tripScore(s)).toBeNull();
    expect(recentScore(s)).toBeNull();
  });

  it('the recent score recovers after a rough patch', () => {
    const rough = (t: number) => (t < 20 ? (Math.floor(t / 1.5) % 2 ? 0.4 : 0) : 0.02);
    const s = drive(rough, () => 0, 120);
    expect(recentScore(s)!).toBeGreaterThan(tripScore(s)!);
    expect(recentScore(s)!).toBeGreaterThan(90);
  });
});
