import { describe, it, expect } from 'vitest';
import { attitudeStep, attitudePitchFix, initialAttitude, deg, gradePct, type AttitudeInput } from '../attitude';
import { bodyRates, toCar } from '../frame';
import { zeroFromStill, estimateForward, withForward } from '../calibration';
import { AWKWARD, reading, trueUp, tilt, type Phone } from './synth';
import type { Vec3 } from '../vec3';
import { G0 } from '../vec3';

const DT = 0.01;
function run(n: number, f: (t: number) => Partial<AttitudeInput>, s = initialAttitude()) {
  for (let i = 0; i < n; i++) {
    s = attitudeStep(s, { dtS: DT, lat: 0, lon: 0, rollRate: 0, pitchRate: 0, motionLat: 0, gps: false, ...f(i * DT) });
  }
  return s;
}

/**
 * Drive with GPS: the accelerometer reads lon(t) + sin(pitch(t)); GPS reports speed once a second,
 * `lagS` late. Pitch is corrected per fix from interval means, as the pipeline does.
 */
function driveWithGps(secs: number, lonOf: (t: number) => number, pitchOf: (t: number) => number, lagS: number) {
  let s = initialAttitude();
  let v = 0, iv = { n: 0, lon: 0, lon2: 0, pitch: 0 };
  const vHist: number[] = [];
  let prevFix: { t: number; v: number } | null = null;
  let prevMean: number | null = null;
  let maxErr = 0;
  for (let i = 0; i < secs / DT; i++) {
    const t = i * DT;
    const p = pitchOf(t), pPrev = pitchOf(t - DT);
    v += lonOf(t) * G0 * DT;
    vHist.push(v);
    const reading = lonOf(t) + Math.sin(p);
    s = attitudeStep(s, { dtS: DT, lat: 0, lon: reading, rollRate: 0, pitchRate: (p - pPrev) / DT, motionLat: 0, gps: true });
    iv.n++; iv.lon += reading; iv.lon2 += reading * reading; iv.pitch += s.pitch;
    if (i > 0 && i % 100 === 0) {
      const lagged = vHist[Math.max(0, i - Math.round(lagS / DT))];
      if (prevFix) {
        const mean = iv.lon / iv.n;
        s = attitudePitchFix(s, { meanLon: mean, sdLon: Math.sqrt(Math.max(0, iv.lon2 / iv.n - mean * mean)), meanPitch: iv.pitch / iv.n, aLon: (lagged - prevFix.v) / G0, prevMeanLon: prevMean });
        prevMean = mean;
      }
      prevFix = { t, v: lagged };
      iv = { n: 0, lon: 0, lon2: 0, pitch: 0 };
    }
    if (t > 3) maxErr = Math.max(maxErr, Math.abs(s.pitch - p));
  }
  return { s, maxErr };
}

describe('attitude (roll / pitch)', () => {
  it('a steady 6% climb reads as 6% grade (GPS: per-fix correction)', () => {
    // initialise level, then drive onto the hill; gyro deliberately silent so only the fixes can find it
    const pitch = Math.atan(0.06);
    let s = run(100, () => ({}));
    for (let k = 0; k < 20; k++) {
      s = run(100, () => ({ lon: Math.sin(pitch), gps: true }), s);
      s = attitudePitchFix(s, { meanLon: Math.sin(pitch), sdLon: 0.002, meanPitch: s.pitch, aLon: 0, prevMeanLon: Math.sin(pitch) });
    }
    expect(gradePct(s.pitch)).toBeCloseTo(6, 1);
    expect(deg(s.roll)).toBeCloseTo(0, 6);
  });

  it('launch and stop with GPS 0.8 s late do not invent a hill (regression)', () => {
    const lon = (t: number) => (t > 4 && t < 12 ? 0.35 : t > 20 && t < 25 ? -0.5 : 0);
    const { maxErr } = driveWithGps(30, lon, () => 0, 0.8);
    expect(deg(maxErr)).toBeLessThan(0.5);
  });

  it('tracks a real hill while driving, through launches, with lagging GPS', () => {
    const lon = (t: number) => (t > 4 && t < 12 ? 0.3 : 0);
    const pitch = (t: number) => (t > 15 && t < 40 ? Math.atan(0.08) * Math.min(1, (t - 15) / 3) : 0);
    const { s, maxErr } = driveWithGps(40, lon, pitch, 0.8);
    expect(gradePct(s.pitch)).toBeCloseTo(8, 0);
    expect(deg(maxErr)).toBeLessThan(1);
  });

  it('without GPS, a brake transient barely moves pitch (accelerometer ignored when not calm)', () => {
    let s = run(200, () => ({}));
    s = run(150, () => ({ lon: -0.5 }), s);
    expect(Math.abs(deg(s.pitch))).toBeLessThan(0.5);
  });

  it('without GPS, a gentle slope is still found while calm', () => {
    const s = run(1500, () => ({ lon: 0.05 }));
    expect(gradePct(s.pitch)).toBeCloseTo(5, 0);
  });

  it('a corner is not body roll, except the real roll the gyro sees', () => {
    // 0.5 g left corner, explained by v·yaw; the body rolls 3° right-side-down over 0.5 s
    const roll = (3 * Math.PI) / 180;
    let s = run(100, () => ({}));
    s = run(300, (t) => {
      const r = Math.min(1, t / 0.5) * roll;
      return { lat: 0.5 + Math.sin(r), motionLat: 0.5, rollRate: t < 0.5 ? roll / 0.5 : 0, gps: true };
    }, s);
    expect(deg(s.roll)).toBeCloseTo(3, 1);
  });

  it('gyro carries quick changes before the accelerometer catches up', () => {
    let s = run(100, () => ({}));
    const p = (5 * Math.PI) / 180; // nose up 5° in 0.25 s (driving onto a ramp)
    s = run(25, () => ({ pitchRate: p / 0.25, lon: 0, gps: true }), s);
    expect(deg(s.pitch)).toBeGreaterThan(4.9);
  });

  it('a per-fix correction is skipped when the interval was not steady', () => {
    const s = { roll: 0, pitch: 0, init: true };
    expect(attitudePitchFix(s, { meanLon: 0.2, sdLon: 0.12, meanPitch: 0, aLon: 0, prevMeanLon: 0.2 })).toBe(s);
    // steady now, but the acceleration changed since the last interval: GPS may still be describing that one
    expect(attitudePitchFix(s, { meanLon: 0.35, sdLon: 0, meanPitch: 0, aLon: 0.07, prevMeanLon: 0 })).toBe(s);
  });

  it('body rates from a tilted mount: roll right-down and nose-up are positive', () => {
    const z = zeroFromStill(Array.from({ length: 100 }, () => reading(AWKWARD, 0, 0)), trueUp(AWKWARD));
    if (!z.ok) throw new Error();
    const m = withForward(z.mount, estimateForward(Array.from({ length: 50 }, () => reading(AWKWARD, -0.5, 0)), z.mount)!.forward);
    const dev = (p: Phone, w: Vec3): Vec3 => [w[0] * p.x[0] + w[1] * p.x[1] + w[2] * p.x[2], w[0] * p.y[0] + w[1] * p.y[1] + w[2] * p.y[2], w[0] * p.z[0] + w[1] * p.z[1] + w[2] * p.z[2]];
    // Right side down = rotation about +forward (x) by +angle; nose up = rotation about +left by −angle.
    const r = bodyRates(dev(AWKWARD, [10, 0, 0]), m.frame);
    expect(deg(r.roll)).toBeCloseTo(10, 6);
    const p = bodyRates(dev(AWKWARD, [0, -10, 0]), m.frame);
    expect(deg(p.pitch)).toBeCloseTo(10, 6);
    // and a phone in a car parked nose-up on a 10% slope reads lon = +sin(pitch)
    const nose = Math.atan(0.1);
    const tilted = tilt(AWKWARD, [0, 1, 0], (-nose * 180) / Math.PI);
    expect(toCar(reading(tilted, 0, 0), m).lon * 1).toBeCloseTo(Math.sin(nose), 2);
    void G0;
  });
});
