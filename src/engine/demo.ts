/**
 * Synthetic sensor feed for desktop previews (open the app with ?demo).
 * A phone in a dash holder, a car doing laps of a loop with corners, braking and the odd pothole.
 */
import { G0, type Vec3 } from '../lib/vec3';
import type { MotionSample } from './sensors';
import type { Fix } from '../lib/geo';

const AX: Vec3 = [0, -1, 0], AY: Vec3 = [0, 0, 1], AZ: Vec3 = [-1, 0, 0]; // dash portrait
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function demoReading(lon: number, lat: number, vert: number): Vec3 {
  const w: Vec3 = [lon * G0, lat * G0, (1 + vert) * G0];
  return [dot(w, AX), dot(w, AY), dot(w, AZ)];
}

function motion(t: number) {
  const T = t % 24;
  const bell = (c: number, w: number) => Math.exp(-(((T - c) / w) ** 2));
  const lon = 0.32 * bell(2, 1.2) - 0.78 * bell(9, 0.8) + 0.22 * bell(17, 1.5) - 0.45 * bell(22, 0.7);
  const lat = 0.55 * bell(5.5, 1.3) - 0.68 * bell(12.5, 1.4) + 0.35 * bell(19.5, 0.9) - 0.3 * bell(11, 0.6);
  let vert = 0;
  for (const p of [7.3, 15.1, 15.6]) if (T >= p) vert += 0.9 * Math.exp(-(T - p) * 6) * Math.sin(2 * Math.PI * 9 * (T - p));
  const speed = 18 + 4 * Math.sin((2 * Math.PI * T) / 24);
  return { lon, lat, vert, speed, yaw: (lat * G0) / speed };
}

export function startDemo(onMotion: (s: MotionSample) => void, onFix: (f: Fix) => void, rateHz = 60): () => void {
  const t0 = performance.now();
  let lastFix = -1, dist = 0, prevT = 0;
  const id = window.setInterval(() => {
    const now = performance.now();
    const t = (now - t0) / 1000;
    const m = motion(t);
    const vib = () => (Math.random() - 0.5) * 0.4 + 0.3 * Math.sin(2 * Math.PI * 29 * t);
    const r = demoReading(m.lon, m.lat, m.vert);
    const yawDeg = (m.yaw * 180) / Math.PI;
    onMotion({ tMs: now, raw: [r[0] + vib(), r[1] + vib(), r[2] + vib()], rot: [dot([0, 0, yawDeg], AX), dot([0, 0, yawDeg], AY), dot([0, 0, yawDeg], AZ)] });
    dist += m.speed * (t - prevT);
    prevT = t;
    if (Math.floor(t) !== lastFix) {
      lastFix = Math.floor(t);
      onFix({ tMs: now, lat: 51.5 + dist / 111195, lon: -0.12, accuracy: 6, speed: m.speed });
    }
  }, 1000 / rateHz);
  return () => clearInterval(id);
}

/** Readings for a perfectly still phone in the demo mount, used to fake the Zero step. */
export const demoStill = (): Vec3 => {
  const r = demoReading(0, 0, 0);
  return [r[0] + (Math.random() - 0.5) * 0.05, r[1] + (Math.random() - 0.5) * 0.05, r[2] + (Math.random() - 0.5) * 0.05];
};
