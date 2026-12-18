/** Minimal 3-vector maths. Plain tuples so samples stay cheap to allocate. */
export type Vec3 = readonly [number, number, number];

/** Standard gravity, m/s². All "g" figures in the app are divided by this. */
export const G0 = 9.80665;

export const vec = (x: number, y: number, z: number): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

export function normalize(a: Vec3): Vec3 {
  const n = norm(a);
  if (n === 0 || !Number.isFinite(n)) throw new Error('Cannot normalise a zero or non-finite vector');
  return scale(a, 1 / n);
}

/** Component of `a` perpendicular to unit vector `n`. */
export const reject = (a: Vec3, n: Vec3): Vec3 => sub(a, scale(n, dot(a, n)));

export function mean(vs: readonly Vec3[]): Vec3 {
  if (vs.length === 0) throw new Error('mean of empty list');
  let x = 0, y = 0, z = 0;
  for (const v of vs) { x += v[0]; y += v[1]; z += v[2]; }
  return [x / vs.length, y / vs.length, z / vs.length];
}

/** Rodrigues rotation of `v` about unit `axis` by `angle` radians. Used by tests to build tilted mounts. */
export function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const k = normalize(axis);
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}
