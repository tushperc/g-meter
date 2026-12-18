import type { Peaks } from './peaks';
import { bumpsPerKm } from './bumps';

/** Combined g above which a moment counts as "working the tyres". */
export const HARD_G = 0.3;

/** Add the time of one sample interval if the combined g was above threshold. Gaps over 250 ms are capped. */
export function timeAboveStep(totalMs: number, dtMs: number, lat: number, lon: number, threshold = HARD_G): number {
  if (!(dtMs > 0)) return totalMs;
  return Math.hypot(lat, lon) > threshold ? totalMs + Math.min(dtMs, 250) : totalMs;
}

export interface DriveSummary {
  durationMs: number;
  distanceM: number;
  peaks: Peaks;
  maxCombined: number;
  bumps: number;
  bumpsPerKm: number | null;
  timeAboveMs: number;
  /** Fraction of the drive above HARD_G. */
  timeAboveFraction: number;
}

export function summarise(i: {
  durationMs: number; distanceM: number; peaks: Peaks; maxCombined: number; bumps: number; timeAboveMs: number;
}): DriveSummary {
  return {
    ...i,
    bumpsPerKm: bumpsPerKm(i.bumps, i.distanceM),
    timeAboveFraction: i.durationMs > 0 ? i.timeAboveMs / i.durationMs : 0,
  };
}
