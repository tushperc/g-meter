/**
 * End-to-end: a simulated trip where GPS position, course, speed, the gyro and the
 * accelerometer all come from one consistent car model — launch from a stop, a 6% hill,
 * a 90° right turn, a stop — through the full Pipeline.
 */
import { describe, it, expect } from 'vitest';
import { Pipeline } from '../pipeline';
import { zeroFromStill, estimateForward, withForward } from '../calibration';
import { AWKWARD, reading, trueUp, rng, gauss } from './synth';
import { G0, type Vec3 } from '../vec3';
import { angleDiff } from '../heading';
import { gradePct } from '../attitude';

const FS = 100;
const n = gauss(rng(33));
const P = AWKWARD;
const toDev = (w: Vec3): Vec3 => [w[0] * P.x[0] + w[1] * P.x[1] + w[2] * P.x[2], w[0] * P.y[0] + w[1] * P.y[1] + w[2] * P.y[2], w[0] * P.z[0] + w[1] * P.z[1] + w[2] * P.z[2]];

function calibrate() {
  const z = zeroFromStill(Array.from({ length: 200 }, () => reading(P, 0, 0)), trueUp(P));
  if (!z.ok) throw new Error();
  return withForward(z.mount, estimateForward(Array.from({ length: 60 }, () => reading(P, -0.4, 0)), z.mount)!.forward);
}

function simulate() {
  const pipe = new Pipeline(calibrate(), 100);
  let v = 0, h = 0 /* compass deg */, east = 0, north = 0, pitch = 0;
  const log: { t: number; h: number; pitch: number; v: number }[] = [];
  let launch: number | null = null, t100: number | null = null;
  const T = 80;
  for (let i = 0; i < T * FS; i++) {
    const t = i / FS, dt = 1 / FS;
    // Speed plan: still 0–3 s, launch at 0.35 g to ~110 km/h, cruise, brake 0.5 g to a stop at the end.
    let lon = 0;
    if (t >= 3 && v < 110 / 3.6 && t < 60) lon = 0.35;
    if (t >= 66 && v > 0) lon = -0.5;
    // Hill: 6% climb from 30 to 45 s (pitch ramps over 2 s)
    const target = t > 30 && t < 45 ? Math.atan(0.06) : 0;
    const pitchRate = Math.max(-0.05, Math.min(0.05, (target - pitch) * 2));
    pitch += pitchRate * dt;
    // Turn: 90° right between 50 and 56 s
    const yaw = t > 50 && t < 56 ? -(Math.PI / 2) / 6 : 0; // rad/s, CCW+
    const lat = (v * yaw) / G0;
    const vPrev = v;
    v = Math.max(0, v + lon * G0 * dt);
    if (lon > 0 && launch === null) launch = t;
    if (launch !== null && t100 === null && v >= 100 / 3.6) t100 = t - launch;
    h = (h - (yaw * 180) / Math.PI * dt + 360) % 360;
    const d = ((vPrev + v) / 2) * dt;
    east += d * Math.sin((h * Math.PI) / 180);
    north += d * Math.cos((h * Math.PI) / 180);
    // Specific force in the car frame: motion + gravity tilted by pitch (nose up → +lon).
    const realLon = v === 0 && vPrev === 0 ? 0 : lon;
    const r = reading(P, realLon + Math.sin(pitch), lat, Math.cos(pitch) - 1);
    const rot = toDev([0, (-pitchRate * 180) / Math.PI, (yaw * 180) / Math.PI]);
    pipe.onMotion({ tMs: t * 1000, raw: [r[0] + n() * 0.1, r[1] + n() * 0.1, r[2] + n() * 0.1], rot });
    if (i % FS === 0) {
      pipe.onFix({
        tMs: t * 1000, lat: 51.5 + north / 111195, lon: -0.12 + east / (111195 * Math.cos((51.5 * Math.PI) / 180)),
        accuracy: 5, speed: v, heading: v > 1 ? h : null,
      });
    }
    log.push({ t, h, pitch, v });
    if (t === 40) (pipe as any)._mid = { grade: gradePct(pipe.attitude.pitch), hErr: 0 };
    if (i === 53 * FS) (pipe as any)._turn = { est: pipe.heading.deg, truth: h };
  }
  return { pipe, t100: t100!, east, north, finalH: h };
}

describe('trip through the full pipeline', () => {
  const { pipe, t100, east, north, finalH } = simulate();

  it('times 0–100 km/h against the model within 0.3 s', () => {
    expect(pipe.timers.best.t100).not.toBeNull();
    expect(Math.abs(pipe.timers.best.t100! - t100)).toBeLessThan(0.3);
  });

  it('reads the 6% hill as ~6% grade mid-climb, and level again after', () => {
    expect((pipe as any)._mid.grade).toBeGreaterThan(5);
    expect((pipe as any)._mid.grade).toBeLessThan(7);
    expect(Math.abs(gradePct(pipe.attitude.pitch))).toBeLessThan(1);
    expect(pipe.extras().maxGradePct).toBeGreaterThan(5);
  });

  it('heading follows the right turn between GPS fixes (gyro) and ends on 090°', () => {
    const mid = (pipe as any)._turn;
    expect(Math.abs(angleDiff(mid.est, mid.truth))).toBeLessThan(8);
    expect(Math.abs(angleDiff(pipe.heading.deg!, finalH))).toBeLessThan(3);
    expect(finalH).toBeCloseTo(90, 0);
  });

  it('records the path: ends where the car ends', () => {
    const last = pipe.track.last!;
    expect(Math.hypot(last.x - east, last.y - north)).toBeLessThan(40); // last fix ≤ 1 s behind
    expect(pipe.track.pts.length).toBeGreaterThan(40);
  });

  it('logs the stop at the end', () => {
    const st = pipe.timers.lastStop!;
    expect(st.toStop).toBe(true);
    expect(st.fromKmh).toBeGreaterThan(105);
  });

  it('extras: max speed, smoothness and a CSV with the new columns', () => {
    const x = pipe.extras();
    expect(x.maxSpeedKmh).toBeGreaterThan(108);
    expect(x.maxSpeedKmh).toBeLessThan(115);
    expect(x.smoothScore).not.toBeNull();
    const csv = pipe.log.toCsv().split('\n');
    expect(csv[0]).toContain('heading_deg,roll_deg,pitch_deg,smooth_score');
    expect(csv.length).toBeGreaterThan(80 * 25 - 5);
  });
});
