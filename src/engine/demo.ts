/**
 * Synthetic sensor feed for previews (open the app with ?demo).
 * One consistent car model: a phone in a dash holder, a car that launches from a stop,
 * cruises, climbs a 6% hill, turns, hits the odd pothole and stops again — on a 70 s loop.
 * GPS position, course and speed, the gyro and the accelerometer all come from the same state,
 * so the path, heading, timers and attitude gauges show what they would in a real car.
 */
import { G0, type Vec3 } from '../lib/vec3';
import type { MotionSample } from './sensors';
import type { Fix } from '../lib/geo';

const AX: Vec3 = [0, -1, 0], AY: Vec3 = [0, 0, 1], AZ: Vec3 = [-1, 0, 0]; // dash portrait
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const toDev = (w: Vec3): Vec3 => [dot(w, AX), dot(w, AY), dot(w, AZ)];

/** accelerationIncludingGravity for a car-frame motion (g) and body attitude (rad). */
export function demoReading(lon: number, lat: number, vert: number, pitch = 0, roll = 0): Vec3 {
  const up: Vec3 = [Math.sin(pitch), Math.sin(roll) * Math.cos(pitch), Math.cos(roll) * Math.cos(pitch)];
  return toDev([(lon + up[0]) * G0, (lat + up[1]) * G0, (vert + up[2]) * G0]);
}

const LOOP = 70;
const kmh = (x: number) => x / 3.6;
function plan(T: number) {
  const vt = T < 3 ? 0 : T < 28 ? kmh(105) : T < 40 ? kmh(55) : T < 58 ? kmh(90) : 0;
  const turnDeg = T >= 32 && T < 38 ? 90 / 6 : T >= 45 && T < 52 ? -45 / 7 : T >= 14 && T < 18 ? 10 / 4 : 0; // + = right
  const pitch = T >= 20 && T < 28 ? Math.atan(0.06) : 0;
  return { vt, turnDeg, pitch };
}

export function startDemo(onMotion: (s: MotionSample) => void, onFix: (f: Fix) => void, rateHz = 60): () => void {
  const t0 = performance.now();
  let prev = t0, v = 0, h = 20, east = 0, north = 0, pitch = 0, roll = 0, lastFixSec = -1;
  const id = window.setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - prev) / 1000);
    prev = now;
    const t = (now - t0) / 1000;
    const T = t % LOOP;
    const p = plan(T);

    // Longitudinal: chase the planned speed with limited accel / braking.
    let lon = Math.max(-0.5, Math.min(0.35, (1.5 * (p.vt - v)) / G0));
    if (p.vt === 0 && v < 0.4) { v = 0; lon = 0; }
    const vPrev = v;
    v = Math.max(0, v + lon * G0 * dt);
    if (v === 0 && vPrev === 0) lon = 0;

    // Yaw (rad/s, anticlockwise +): a right turn is negative.
    const yaw = v > 1 ? (-p.turnDeg * Math.PI) / 180 : 0;
    const lat = (v * yaw) / G0;
    h = (h - (yaw * 180 * dt) / Math.PI + 360) % 360;
    const d = ((vPrev + v) / 2) * dt;
    east += d * Math.sin((h * Math.PI) / 180);
    north += d * Math.cos((h * Math.PI) / 180);

    // Body: pitch follows the hill (rate-limited); roll ~3° per 0.5 g of cornering, leaning out of the turn.
    const pitchRate = Math.max(-0.05, Math.min(0.05, (p.pitch - pitch) * 2));
    pitch += pitchRate * dt;
    const rollTarget = (lat / 0.5) * (3 * Math.PI) / 180; // lat > 0 = left turn → body leans right (roll +)
    const rollRate = (rollTarget - roll) * 4;
    roll += rollRate * dt;

    let vert = 0;
    for (const b of [9.3, 25.1, 25.6, 47.2]) if (T >= b && T < b + 1) vert += 0.9 * Math.exp(-(T - b) * 6) * Math.sin(2 * Math.PI * 9 * (T - b));

    const vib = () => (v > 0 ? (Math.random() - 0.5) * 0.4 + 0.3 * Math.sin(2 * Math.PI * 29 * t) : (Math.random() - 0.5) * 0.08);
    const r = demoReading(lon, lat, vert, pitch, roll); // car-frame lateral is + to the left
    const rad2deg = 180 / Math.PI;
    const rot = toDev([rollRate * rad2deg, -pitchRate * rad2deg, yaw * rad2deg]);
    onMotion({ tMs: now, raw: [r[0] + vib(), r[1] + vib(), r[2] + vib()], rot });

    if (Math.floor(t) !== lastFixSec) {
      lastFixSec = Math.floor(t);
      onFix({
        tMs: now, lat: 51.5 + north / 111195, lon: -0.12 + east / (111195 * Math.cos((51.5 * Math.PI) / 180)),
        accuracy: 6, speed: v, heading: v > 1 ? h : null,
      });
    }
  }, 1000 / rateHz);
  return () => clearInterval(id);
}

/** Readings for a perfectly still phone in the demo mount, used to fake the Zero step. */
export const demoStill = (): Vec3 => {
  const r = demoReading(0, 0, 0);
  return [r[0] + (Math.random() - 0.5) * 0.05, r[1] + (Math.random() - 0.5) * 0.05, r[2] + (Math.random() - 0.5) * 0.05];
};
