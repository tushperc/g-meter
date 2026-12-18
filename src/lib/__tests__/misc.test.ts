import { describe, it, expect } from 'vitest';
import { haversine, distanceStep, speedOf, type Fix } from '../geo';
import { timeAboveStep, summarise } from '../stats';
import { toCsv, CSV_HEADER } from '../csv';
import { Ring } from '../ring';

describe('geo', () => {
  it('one degree of latitude is ~111.2 km', () => {
    expect(haversine(0, 0, 1, 0)).toBeCloseTo(111195, -1);
  });
  const fix = (tMs: number, lat: number, accuracy = 5, speed: number | null = null): Fix => ({ tMs, lat, lon: 0, accuracy, speed });
  it('adds plausible movement, ignores jitter, bad fixes and teleports', () => {
    expect(distanceStep(fix(0, 0), fix(1000, 0.0002))).toBeCloseTo(22.2, 0);
    expect(distanceStep(fix(0, 0), fix(1000, 0.000005))).toBe(0); // 0.5 m in 1 s: parked jitter
    expect(distanceStep(fix(0, 0), fix(1000, 0.0002, 80))).toBe(0);
    expect(distanceStep(fix(0, 0), fix(1000, 0.01))).toBe(0); // 1.1 km in 1 s
    expect(distanceStep(null, fix(0, 0))).toBe(0);
  });
  it('prefers Doppler speed, else derives it', () => {
    expect(speedOf(null, fix(0, 0, 5, 12.5))).toBe(12.5);
    expect(speedOf(fix(0, 0), fix(2000, 0.0002))).toBeCloseTo(11.1, 0);
    expect(speedOf(null, fix(0, 0))).toBeNull();
  });
});

describe('time above 0.3 g', () => {
  it('accumulates only above threshold on the combined vector', () => {
    let t = 0;
    t = timeAboveStep(t, 10, 0.25, 0); // below
    t = timeAboveStep(t, 10, 0.25, -0.2); // combined 0.32
    t = timeAboveStep(t, 10, 0, -0.5);
    t = timeAboveStep(t, 2000, 0, -0.5); // gap capped
    expect(t).toBe(270);
  });
  it('summary computes rates', () => {
    const s = summarise({ durationMs: 600_000, distanceM: 8000, peaks: { left: 0.4, right: 0.5, brake: 0.6, accel: 0.3 }, maxCombined: 0.62, bumps: 12, timeAboveMs: 60_000 });
    expect(s.bumpsPerKm).toBe(1.5);
    expect(s.timeAboveFraction).toBeCloseTo(0.1, 9);
  });
});

describe('csv', () => {
  it('formats rows, blanks for missing GPS', () => {
    const csv = toCsv([
      { t: 0.04, lat: 0.1234, lon: -0.5, vertPeak: 0.61, speed: 10, gpsLat: 51.5, gpsLon: -0.12, bump: true },
      { t: 0.08, lat: 0, lon: 0, vertPeak: 0, speed: null, gpsLat: null, gpsLon: null, bump: false },
    ]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe(CSV_HEADER);
    expect(lines[1]).toBe('0.040,0.123,-0.500,0.610,36.0,51.500000,-0.120000,1');
    expect(lines[2]).toBe('0.080,0.000,0.000,0.000,,,,0');
  });
});

describe('ring buffer', () => {
  it('keeps the newest N in order', () => {
    const r = new Ring(3, 2);
    for (let i = 1; i <= 5; i++) r.push(i, i * 10);
    expect(r.size).toBe(3);
    expect([0, 1, 2].map((i) => r.get(0, i))).toEqual([3, 4, 5]);
    expect(r.last(1)).toBe(50);
  });
});
