/** Synthetic sensor generator: a phone at some mount angle inside a car whose motion we prescribe. */
import { G0, type Vec3, dot, rotate } from '../vec3';

/** Car frame in "world" coordinates for these tests: forward = +x, left = +y, up = +z. */
export interface Phone { x: Vec3; y: Vec3; z: Vec3 }

/** Phone standing upright in a dash holder, screen facing the driver. */
export const DASH_PORTRAIT: Phone = { x: [0, -1, 0], y: [0, 0, 1], z: [-1, 0, 0] };

/** Rotate a phone's axes (expressed in car coordinates) about a car-frame axis. */
export function tilt(p: Phone, axis: Vec3, deg: number): Phone {
  const a = (deg * Math.PI) / 180;
  return { x: rotate(p.x, axis, a), y: rotate(p.y, axis, a), z: rotate(p.z, axis, a) };
}

/** An awkward mount: portrait, yawed 25° towards the driver, tilted back 15°, rolled 8°. */
export const AWKWARD: Phone = tilt(tilt(tilt(DASH_PORTRAIT, [0, 0, 1], 25), [0, 1, 0], -15), [1, 0, 0], 8);

/**
 * What accelerationIncludingGravity reads (m/s², device frame, spec sign) for a car-frame
 * linear acceleration in g. At rest it reads +1 g "up".
 */
export function reading(p: Phone, lon: number, lat: number, vert = 0, sign: 1 | -1 = 1): Vec3 {
  const w: Vec3 = [lon * G0, lat * G0, (vert + 1) * G0];
  return [sign * dot(w, p.x), sign * dot(w, p.y), sign * dot(w, p.z)];
}

/** rotationRate as the app vectorises it (deg/s about device x, y, z) for a car yaw rate in rad/s. */
export function gyro(p: Phone, yawRadS: number): Vec3 {
  const w: Vec3 = [0, 0, (yawRadS * 180) / Math.PI];
  return [dot(w, p.x), dot(w, p.y), dot(w, p.z)];
}

/** Device "up" as DeviceOrientation would describe it — the true up vector in device coordinates. */
export const trueUp = (p: Phone): Vec3 => [p.x[2], p.y[2], p.z[2]];

/** Deterministic PRNG so failures are reproducible. */
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Gaussian noise via Box–Muller. */
export function gauss(r: () => number) {
  return () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
}

export const sine = (f: number, t: number, amp = 1, phase = 0) => amp * Math.sin(2 * Math.PI * f * t + phase);
