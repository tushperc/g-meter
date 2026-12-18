/** Session peaks, all stored as positive magnitudes in g. */
export interface Peaks { left: number; right: number; brake: number; accel: number }

export const emptyPeaks = (): Peaks => ({ left: 0, right: 0, brake: 0, accel: 0 });

/**
 * Fold one (filtered) sample into the peaks. Returns the same object when nothing changed,
 * so callers can cheaply skip re-rendering. lat > 0 is left, lon > 0 is accelerating.
 */
export function updatePeaks(p: Peaks, lat: number, lon: number): Peaks {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return p;
  const left = lat > p.left ? lat : p.left;
  const right = -lat > p.right ? -lat : p.right;
  const accel = lon > p.accel ? lon : p.accel;
  const brake = -lon > p.brake ? -lon : p.brake;
  if (left === p.left && right === p.right && accel === p.accel && brake === p.brake) return p;
  return { left, right, brake, accel };
}

export function peaksOf(samples: Iterable<{ lat: number; lon: number }>): Peaks {
  let p = emptyPeaks();
  for (const s of samples) p = updatePeaks(p, s.lat, s.lon);
  return p;
}
