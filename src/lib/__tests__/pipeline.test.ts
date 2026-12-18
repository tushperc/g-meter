import { describe, it, expect } from 'vitest';
import { Pipeline } from '../pipeline';
import { zeroFromStill, estimateForward, withForward } from '../calibration';
import { AWKWARD, reading, gyro, trueUp, rng, gauss, sine, tilt, type Phone } from './synth';
import type { Vec3 } from '../vec3';
import { G0 } from '../vec3';

const FS = 100;
const n = gauss(rng(21));

/** Car-frame motion profile: returns lon, lat (g), vertical (g), yaw (rad/s), speed (m/s). */
function profile(t: number) {
  // 0–3 s accelerate 0.25 g, 4–8 s left corner 0.5 g, 9–13 s right corner 0.6 g, 14–16 s brake 0.8 g, cruise otherwise
  const ramp = (a: number, b: number) => Math.min(1, Math.max(0, (t - a) / 0.4)) * Math.min(1, Math.max(0, (b - t) / 0.4));
  const speed = 20;
  const lon = 0.25 * ramp(0, 3) - 0.8 * ramp(14, 16);
  const lat = 0.5 * ramp(4, 8) - 0.6 * ramp(9, 13);
  const yaw = (lat * G0) / speed;
  let vert = 0;
  for (const t0 of [2.5, 11.2]) if (t >= t0) vert += 1.1 * Math.exp(-(t - t0) * 6) * Math.sin(2 * Math.PI * 9 * (t - t0));
  return { lon, lat, vert, yaw, speed };
}

function calibrate(p: Phone) {
  const still: Vec3[] = Array.from({ length: 300 }, () => {
    const r = reading(p, 0, 0);
    return [r[0] + n() * 0.08, r[1] + n() * 0.08, r[2] + n() * 0.08];
  });
  const z = zeroFromStill(still, trueUp(p));
  if (!z.ok) throw new Error(z.reason);
  const brake = Array.from({ length: 80 }, () => reading(p, -0.45 + n() * 0.03, n() * 0.03));
  return withForward(z.mount, estimateForward(brake, z.mount)!.forward);
}

function drive(p: Phone, wobble = 0) {
  const pipe = new Pipeline(calibrate(p), 60); // deliberately wrong initial rate: must retune to 100 Hz
  const secs = 18;
  for (let i = 0; i < secs * FS; i++) {
    const t = i / FS;
    const m = profile(t);
    // a loose holder rocks the phone about the car's forward axis
    const phone = wobble ? tilt(p, [1, 0, 0], sine(1.3, t, wobble)) : p;
    const r = reading(phone, m.lon, m.lat, m.vert);
    // engine and road vibration on every axis
    const vib = () => sine(31, t, 0.6) + n() * 0.15;
    pipe.onMotion({ tMs: t * 1000, raw: [r[0] + vib(), r[1] + vib(), r[2] + vib()], rot: gyro(phone, m.yaw) });
    if (i % FS === 0) {
      pipe.onFix({ tMs: t * 1000, lat: 51.5 + (m.speed * t) / 111195, lon: 0, accuracy: 5, speed: m.speed });
    }
  }
  return pipe;
}

describe('pipeline: synthetic 18 s drive through an awkward mount at 100 Hz', () => {
  const pipe = drive(AWKWARD);

  it('retunes the filter to the real sample rate', () => {
    expect(pipe.sampleRate).toBeCloseTo(100, 0);
  });

  it('reports peak g in each direction within 0.04 g, despite vibration and bumps', () => {
    const p = pipe.peaks;
    expect(p.accel).toBeCloseTo(0.25, 1);
    expect(p.left).toBeCloseTo(0.5, 1);
    expect(p.right).toBeCloseTo(0.6, 1);
    expect(p.brake).toBeCloseTo(0.8, 1);
    for (const [got, want] of [[p.accel, 0.25], [p.left, 0.5], [p.right, 0.6], [p.brake, 0.8]]) {
      expect(Math.abs(got - want)).toBeLessThan(0.04);
    }
  });

  it('counts both bumps from the raw vertical channel', () => {
    expect(pipe.bumps).toBe(2);
  });

  it('measures time above 0.3 g', () => {
    // compare with the noiseless profile; the 5 Hz filter adds a little lag at each edge
    let truth = 0;
    for (let i = 0; i < 18 * FS; i++) {
      const m = profile(i / FS);
      if (Math.hypot(m.lon, m.lat) > 0.3) truth += 10;
    }
    expect(Math.abs(pipe.timeAboveMs - truth)).toBeLessThan(500);
  });

  it('accumulates GPS distance (~20 m/s × 17 s)', () => {
    expect(pipe.distanceM).toBeGreaterThan(320);
    expect(pipe.distanceM).toBeLessThan(360);
  });

  it('writes a 25 Hz log and a coherent summary', () => {
    expect(pipe.log.length).toBeGreaterThan(18 * 25 - 3);
    expect(pipe.log.filter((r) => r.bump).length).toBe(2);
    const s = pipe.summary();
    expect(s.durationMs).toBeCloseTo(17990, -1);
    expect(s.bumps).toBe(2);
    expect(s.maxCombined).toBeGreaterThan(0.75);
  });

  it('mount check passes on a solid mount', () => {
    expect(pipe.mountStatus.status).toBe('ok');
  });

  it('mount check flags a holder rocking ±10°', () => {
    expect(drive(AWKWARD, 10).mountStatus.status).toBe('loose');
  });

  it('reset clears peaks but keeps the trip', () => {
    const p2 = drive(AWKWARD);
    p2.resetPeaks();
    expect(p2.peaks).toEqual({ left: 0, right: 0, brake: 0, accel: 0 });
    expect(p2.bumps).toBe(2);
  });
});
