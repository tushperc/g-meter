const R = 6371008.8; // mean Earth radius, m
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface Fix {
  tMs: number; lat: number; lon: number; accuracy: number; speed: number | null;
  /** GPS course over ground, degrees clockwise from true north; null when stationary or unsupported. */
  heading?: number | null;
}

/**
 * Distance to add for a new GPS fix. Ignores poor fixes and implausible jumps
 * (GPS wander while parked would otherwise inflate distance and deflate bumps/km).
 */
export function distanceStep(prev: Fix | null, next: Fix, maxAccuracy = 30, maxSpeed = 90): number {
  if (!prev || next.accuracy > maxAccuracy || prev.accuracy > maxAccuracy) return 0;
  const d = haversine(prev.lat, prev.lon, next.lat, next.lon);
  const dt = (next.tMs - prev.tMs) / 1000;
  if (dt <= 0 || d / dt > maxSpeed) return 0;
  // Stationary jitter: under ~1 m/s and inside the accuracy circle, count nothing.
  if (d < Math.min(next.accuracy, 10) && d / dt < 1) return 0;
  return d;
}

/** Speed in m/s: the fix's own Doppler speed if present, else derived from position. */
export function speedOf(prev: Fix | null, next: Fix): number | null {
  if (next.speed !== null && Number.isFinite(next.speed) && next.speed >= 0) return next.speed;
  if (!prev) return null;
  const dt = (next.tMs - prev.tMs) / 1000;
  if (dt <= 0 || dt > 10) return null;
  return haversine(prev.lat, prev.lon, next.lat, next.lon) / dt;
}
