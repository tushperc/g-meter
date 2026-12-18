/**
 * Heading for the path HUD. GPS gives a course once a second and nothing at all when slow;
 * the gyro gives a smooth turn rate at 60–100 Hz but drifts. Blend them: integrate the gyro
 * between fixes, pull towards the GPS course on each fix while moving.
 * Headings are compass degrees: 0 = north, clockwise positive.
 */
export const wrap360 = (d: number) => ((d % 360) + 360) % 360;
/** Signed smallest difference a − b in degrees, in (−180, 180]. */
export function angleDiff(a: number, b: number): number {
  const d = wrap360(a - b);
  return d > 180 ? d - 360 : d;
}

export interface HeadingState { deg: number | null }
export const initialHeading = (): HeadingState => ({ deg: null });

/** Advance by the gyro. yaw is rad/s, anticlockwise positive, so compass heading decreases. */
export function headingGyroStep(s: HeadingState, dtS: number, yawRadS: number): HeadingState {
  if (s.deg === null || !(dtS > 0) || dtS > 0.5 || !Number.isFinite(yawRadS)) return s;
  return { deg: wrap360(s.deg - (yawRadS * 180 / Math.PI) * dtS) };
}

/** Correct with a GPS course. Ignored below `minSpeed` m/s, where GPS course is noise. */
export function headingGpsStep(s: HeadingState, courseDeg: number | null | undefined, speed: number | null, gain = 0.5, minSpeed = 3): HeadingState {
  if (courseDeg == null || !Number.isFinite(courseDeg) || speed === null || speed < minSpeed) return s;
  if (s.deg === null) return { deg: wrap360(courseDeg) };
  return { deg: wrap360(s.deg + gain * angleDiff(courseDeg, s.deg)) };
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compassPoint = (deg: number) => COMPASS[Math.round(wrap360(deg) / 45) % 8];
