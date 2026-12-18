import { describe, it, expect } from 'vitest';
import { toCar, upFromOrientation, yawRate, detectAccelSign, buildFrame, rotationRateVector } from '../frame';
import { zeroFromStill, estimateForward, withForward } from '../calibration';
import { DASH_PORTRAIT, AWKWARD, reading, gyro, trueUp, tilt, type Phone } from './synth';
import type { Vec3 } from '../vec3';

const still = (p: Phone, n = 180, sign: 1 | -1 = 1): Vec3[] => Array.from({ length: n }, () => reading(p, 0, 0, 0, sign));
const brake = (p: Phone, g = 0.5, sign: 1 | -1 = 1): Vec3[] => Array.from({ length: 60 }, () => reading(p, -g, 0, 0, sign));

function calibrated(p: Phone, sign: 1 | -1 = 1, orientation = true) {
  const z = zeroFromStill(still(p, 180, sign), orientation ? trueUp(p) : null);
  if (!z.ok) throw new Error(z.reason);
  const f = estimateForward(brake(p, 0.5, sign), z.mount);
  if (!f) throw new Error('no forward');
  return withForward(z.mount, f.forward);
}

describe('frame rotation', () => {
  it('a dash-mounted portrait phone reads correctly from Zero alone (provisional forward = -z)', () => {
    const z = zeroFromStill(still(DASH_PORTRAIT), trueUp(DASH_PORTRAIT));
    expect(z.ok).toBe(true);
    if (!z.ok) return;
    const c = toCar(reading(DASH_PORTRAIT, -0.5, 0.3), z.mount);
    expect(c.lon).toBeCloseTo(-0.5, 6);
    expect(c.lat).toBeCloseTo(0.3, 6);
    expect(c.vert).toBeCloseTo(0, 6);
  });

  it('a flat phone gets top-of-phone as provisional forward', () => {
    const flat: Phone = { x: [0, -1, 0], y: [1, 0, 0], z: [0, 0, 1] };
    const z = zeroFromStill(still(flat), trueUp(flat));
    if (!z.ok) throw new Error();
    expect(toCar(reading(flat, 0.4, 0), z.mount).lon).toBeCloseTo(0.4, 6);
  });

  it('rest reads zero in every axis', () => {
    const m = calibrated(AWKWARD);
    const c = toCar(reading(AWKWARD, 0, 0), m);
    expect(Math.abs(c.lon) + Math.abs(c.lat) + Math.abs(c.vert)).toBeLessThan(1e-9);
  });

  it.each([
    ['braking', -0.8, 0],
    ['accelerating', 0.35, 0],
    ['left corner', 0, 0.6],
    ['right corner', 0, -0.7],
    ['trail-braking into a left', -0.4, 0.5],
  ])('awkward mount, %s', (_n, lon, lat) => {
    const m = calibrated(AWKWARD);
    const c = toCar(reading(AWKWARD, lon, lat, 0.1), m);
    expect(c.lon).toBeCloseTo(lon, 6);
    expect(c.lat).toBeCloseTo(lat, 6);
    expect(c.vert).toBeCloseTo(0.1, 6);
  });

  it('frame is orthonormal and right-handed', () => {
    const f = buildFrame([0.1, 9.7, 1.2], [0, 0.2, -1]);
    const d = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(d(f.forward, f.left)).toBeCloseTo(0, 12);
    expect(d(f.forward, f.up)).toBeCloseTo(0, 12);
    expect(d(f.left, f.up)).toBeCloseTo(0, 12);
    // forward × left = up
    const c: Vec3 = [
      f.forward[1] * f.left[2] - f.forward[2] * f.left[1],
      f.forward[2] * f.left[0] - f.forward[0] * f.left[2],
      f.forward[0] * f.left[1] - f.forward[1] * f.left[0],
    ];
    expect(d(c, f.up)).toBeCloseTo(1, 12);
  });

  it('refuses a forward hint parallel to gravity', () => {
    expect(() => buildFrame([0, 0, 9.8], [0, 0, 1])).toThrow();
  });
});

describe('accelerometer sign convention', () => {
  it('detects a browser that reports gravity inverted and keeps left as left', () => {
    const z = zeroFromStill(still(AWKWARD, 180, -1), trueUp(AWKWARD));
    expect(z.ok && z.mount.accelSign).toBe(-1);
    expect(z.ok && z.signSource).toBe('orientation');
    const m = calibrated(AWKWARD, -1);
    expect(toCar(reading(AWKWARD, 0, 0.5, 0, -1), m).lat).toBeCloseTo(0.5, 6);
    expect(toCar(reading(AWKWARD, -0.6, 0, 0, -1), m).lon).toBeCloseTo(-0.6, 6);
  });

  it('without orientation data an inverted browser mirrors left/right (the manual flip exists for this)', () => {
    const m = calibrated(AWKWARD, -1, false);
    expect(toCar(reading(AWKWARD, 0, 0.5, 0, -1), m).lat).toBeCloseTo(-0.5, 6);
    expect(toCar(reading(AWKWARD, -0.6, 0, 0, -1), m).lon).toBeCloseTo(-0.6, 6); // braking still right
    const z = zeroFromStill(still(AWKWARD, 180, -1), null, -1);
    if (!z.ok) throw new Error();
    const fixed = withForward(z.mount, estimateForward(brake(AWKWARD, 0.5, -1), z.mount)!.forward);
    expect(toCar(reading(AWKWARD, 0, 0.5, 0, -1), fixed).lat).toBeCloseTo(0.5, 6);
  });

  it('detectAccelSign is undecided when the vectors disagree', () => {
    expect(detectAccelSign([0, 0, 9.8], [1, 0, 0])).toBeNull();
  });
});

describe('orientation and gyro', () => {
  it('upFromOrientation matches spec examples', () => {
    const flat = upFromOrientation(0, 0);
    expect(flat[2]).toBeCloseTo(1, 12);
    const upright = upFromOrientation(90, 0);
    expect(upright[1]).toBeCloseTo(1, 12);
    // tilted back by beta about x: gravity reading is (0, sin b, cos b)
    const u = upFromOrientation(30, 0);
    expect(u[1]).toBeCloseTo(0.5, 12);
    expect(u[2]).toBeCloseTo(Math.sqrt(3) / 2, 12);
  });

  it('upFromOrientation agrees with the reading of a phone rolled by gamma', () => {
    // Rolling a flat phone right-edge-down by +gamma about its y axis.
    const g = 40;
    const flat: Phone = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    const rolled = tilt(flat, [0, 1, 0], g);
    const u = upFromOrientation(0, g);
    const t = trueUp(rolled);
    expect(u[0]).toBeCloseTo(t[0], 9);
    expect(u[2]).toBeCloseTo(t[2], 9);
  });

  it('yaw rate is positive turning left, whatever the mount', () => {
    const m = calibrated(AWKWARD);
    expect(yawRate(gyro(AWKWARD, 0.25), m.frame)).toBeCloseTo(0.25, 9);
    expect(yawRate(gyro(AWKWARD, -0.1), m.frame)).toBeCloseTo(-0.1, 9);
  });

  it('rotationRate {alpha,beta,gamma} maps to device (x,y,z)', () => {
    expect(rotationRateVector({ alpha: 3, beta: 1, gamma: 2 })).toEqual([1, 2, 3]);
    expect(rotationRateVector({ alpha: null, beta: null, gamma: null })).toEqual([0, 0, 0]);
  });
});
