import { describe, it, expect } from 'vitest';
import { mountCheck, expectedLateral, type MountSample } from '../mount';
import { rng, gauss, sine } from './synth';

const n = gauss(rng(9));
/** 10 s at 10 Hz of S-bends at 15 m/s. */
function drive(latFn: (expected: number, t: number) => number, speed = 15): MountSample[] {
  return Array.from({ length: 100 }, (_, i) => {
    const t = i / 10;
    const yaw = sine(0.15, t, 0.3);
    return { speed, yaw, lat: latFn(expectedLateral(speed, yaw), t) };
  });
}

describe('mount cross-check (lateral g vs GPS speed × gyro yaw)', () => {
  it('passes a solid mount with sensor noise and road camber', () => {
    const r = mountCheck(drive((e) => e + 0.02 + n() * 0.02));
    expect(r.status).toBe('ok');
    expect(r.correlation!).toBeGreaterThan(0.95);
  });

  it('flags a mount that wobbles', () => {
    const r = mountCheck(drive((e, t) => e + sine(0.7, t, 0.25)));
    expect(r.status).toBe('loose');
  });

  it('flags a mount that has slipped (lateral reading no longer follows the turn)', () => {
    const r = mountCheck(drive((e) => e * 0.2 + n() * 0.04));
    expect(r.status).toBe('loose');
  });

  it('flags a mount that has rotated so lateral reads backwards', () => {
    expect(mountCheck(drive((e) => -e)).status).toBe('loose');
  });

  it('says nothing below walking speed or without enough data', () => {
    expect(mountCheck(drive((e) => e + 1, 2)).status).toBe('insufficient');
    expect(mountCheck(drive((e) => e).slice(0, 10)).status).toBe('insufficient');
  });

  it('on a straight road it still catches big noise but reports no correlation', () => {
    const straight = Array.from({ length: 100 }, () => ({ speed: 20, yaw: 0, lat: n() * 0.01 }));
    const r = mountCheck(straight);
    expect(r.status).toBe('ok');
    expect(r.correlation).toBeNull();
    const shaky = straight.map((s, i) => ({ ...s, lat: sine(1, i / 10, 0.3) }));
    expect(mountCheck(shaky).status).toBe('loose');
  });

  it('expected lateral: 20 m/s at 0.245 rad/s is about 0.5 g', () => {
    expect(expectedLateral(20, 0.245)).toBeCloseTo(0.5, 2);
  });
});
