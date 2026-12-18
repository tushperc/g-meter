/**
 * Bump counter on raw (unfiltered, 60–100 Hz) vertical acceleration with gravity removed.
 * A hit is a crossing above |threshold|. To count a pothole once rather than on every
 * oscillation of the suspension, the detector re-arms only after the signal has dropped
 * below `rearm` AND `refractoryMs` has passed.
 */
export interface BumpConfig { threshold: number; rearm: number; refractoryMs: number }
export const DEFAULT_BUMP: BumpConfig = { threshold: 0.5, rearm: 0.3, refractoryMs: 350 };

export interface BumpState { armed: boolean; lastHitMs: number; count: number }
export const initialBumps = (): BumpState => ({ armed: true, lastHitMs: -Infinity, count: 0 });

export function stepBump(s: BumpState, tMs: number, vertG: number, cfg: BumpConfig = DEFAULT_BUMP): [boolean, BumpState] {
  const a = Math.abs(vertG);
  if (!Number.isFinite(a)) return [false, s];
  if (s.armed) {
    if (a >= cfg.threshold && tMs - s.lastHitMs >= cfg.refractoryMs) {
      return [true, { armed: false, lastHitMs: tMs, count: s.count + 1 }];
    }
    return [false, s];
  }
  if (a < cfg.rearm && tMs - s.lastHitMs >= cfg.refractoryMs) return [false, { ...s, armed: true }];
  return [false, s];
}

/** Hits per km, or null if not enough distance to be meaningful. */
export function bumpsPerKm(count: number, distanceM: number, minDistanceM = 200): number | null {
  return distanceM >= minDistanceM ? count / (distanceM / 1000) : null;
}
