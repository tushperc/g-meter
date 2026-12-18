/**
 * Smoothness: how gently the car is driven. Passengers feel *changes* in acceleration
 * (jerk, g/s) far more than steady g, so the score is built on jerk:
 *   score = 100 · exp(−RMS jerk / 0.25 g/s)
 * ≈ 85 for a calm motorway drive, ≈ 60 in town, under 30 for stabby driving.
 * Separately, a "spill" is counted when combined g goes over 0.35 g — about where a
 * full cup of coffee on the dash would slop over.
 */
export interface SmoothState {
  prevT: number | null; prevLat: number; prevLon: number;
  /** exponentially weighted mean of jerk², recent ~10 s */ ewJ2: number;
  tripJ2: number; tripS: number;
  spills: number; spilling: boolean; lastSpillT: number;
}
export const initialSmooth = (): SmoothState => ({
  prevT: null, prevLat: 0, prevLon: 0, ewJ2: 0, tripJ2: 0, tripS: 0, spills: 0, spilling: false, lastSpillT: -Infinity,
});

export const SPILL_G = 0.35;
const SPILL_REARM_G = 0.25;
const SPILL_REFRACTORY_MS = 2000;
const TAU_S = 10;
const SCALE = 0.25;

export const scoreFromRms = (rmsJerk: number) => Math.round(100 * Math.exp(-rmsJerk / SCALE));

/**
 * @param lat,lon  g, already smoothed (use ~1.5 Hz low-pass so engine vibration doesn't count as jerk)
 * @param moving   only score while the car is moving; sitting at lights is neither smooth nor rough
 */
export function smoothStep(s: SmoothState, tMs: number, lat: number, lon: number, moving: boolean): SmoothState {
  if (s.prevT === null || !moving) return { ...s, prevT: tMs, prevLat: lat, prevLon: lon };
  const dt = (tMs - s.prevT) / 1000;
  if (!(dt > 0) || dt > 0.5) return { ...s, prevT: tMs, prevLat: lat, prevLon: lon };
  const j2 = ((lat - s.prevLat) ** 2 + (lon - s.prevLon) ** 2) / (dt * dt);
  const a = dt / (TAU_S + dt);
  const g = Math.hypot(lat, lon);
  let { spills, spilling, lastSpillT } = s;
  if (!spilling && g > SPILL_G && tMs - lastSpillT > SPILL_REFRACTORY_MS) { spills++; spilling = true; lastSpillT = tMs; }
  else if (spilling && g < SPILL_REARM_G) spilling = false;
  return {
    prevT: tMs, prevLat: lat, prevLon: lon,
    ewJ2: s.ewJ2 + a * (j2 - s.ewJ2),
    tripJ2: s.tripJ2 + j2 * dt, tripS: s.tripS + dt,
    spills, spilling, lastSpillT,
  };
}

/** Recent score (last ~10 s), or null before any moving data. */
export const recentScore = (s: SmoothState) => (s.tripS > 0 ? scoreFromRms(Math.sqrt(s.ewJ2)) : null);
/** Whole-trip score, or null if the car never moved. */
export const tripScore = (s: SmoothState) => (s.tripS > 5 ? scoreFromRms(Math.sqrt(s.tripJ2 / s.tripS)) : null);
