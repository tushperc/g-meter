/**
 * Roll and pitch of the car body (and so the road's slope), by complementary filter.
 *
 * The accelerometer alone can't tell a hill from braking: on a level road a 0.3 g stop
 * reads exactly like a 17° nose-down slope. So the accelerometer's tilt estimate first
 * subtracts the motion the car is known to be making, and whatever is left is gravity
 * leaking in, i.e. tilt. The gyro's roll/pitch rates carry the estimate in between.
 *
 * Roll: lateral motion is v × yaw rate, known at the sensor rate, so roll is corrected continuously.
 * Pitch: longitudinal motion comes from GPS speed, which arrives about once a second and lags
 *   by up to a second. Comparing it sample-by-sample with the accelerometer turns every launch
 *   and stop into a fake hill. Instead, at each fix compare like with like — the *mean*
 *   accelerometer reading over the fix interval against GPS's Δv over the same interval — and
 *   only when that interval was steady (no launch or stop in progress).
 *
 * Signs: roll > 0 = right side down; pitch > 0 = nose up. Both relative to the attitude at Zero.
 */
export interface AttitudeState { roll: number; pitch: number; init: boolean }
export const initialAttitude = (): AttitudeState => ({ roll: 0, pitch: 0, init: false });

export interface AttitudeInput {
  dtS: number;
  /** g, gravity-subtracted car-frame readings (filtered) */ lat: number; lon: number;
  /** rad/s body rates, or null without a gyro */ rollRate: number | null; pitchRate: number | null;
  /** g of lateral motion explained by v × yaw, or null without fresh GPS + gyro */ motionLat: number | null;
  /** true when GPS is fresh: pitch is then corrected per fix by attitudePitchFix, not here */ gps: boolean;
}

const asinC = (x: number) => Math.asin(Math.max(-1, Math.min(1, x)));

/** Sensor-rate step: gyro integration, continuous roll correction, and pitch correction only without GPS and when calm. */
export function attitudeStep(s: AttitudeState, i: AttitudeInput, tauS = 2): AttitudeState {
  if (!(i.dtS > 0) || i.dtS > 0.5) return s;
  const calm = Math.abs(i.lat) < 0.08 && Math.abs(i.lon) < 0.08;
  const rollAcc = asinC(i.lat - (i.motionLat ?? 0));
  const pitchAcc = asinC(i.lon);
  const rollOk = i.motionLat !== null || calm;
  const pitchOk = !i.gps && calm;

  if (!s.init) {
    // Start from the accelerometer once it can be trusted for both axes.
    return rollOk && calm ? { roll: rollAcc, pitch: pitchAcc, init: true } : s;
  }
  const hasGyro = i.rollRate !== null && i.pitchRate !== null;
  const tau = hasGyro ? tauS : tauS * 2;
  const a = i.dtS / (tau + i.dtS);
  const roll = s.roll + (hasGyro ? i.rollRate! * i.dtS : 0);
  const pitch = s.pitch + (hasGyro ? i.pitchRate! * i.dtS : 0);
  return {
    roll: rollOk ? roll + a * (rollAcc - roll) : roll,
    pitch: pitchOk ? pitch + a * (pitchAcc - pitch) : pitch,
    init: true,
  };
}

export interface PitchFixInput {
  /** mean longitudinal reading (g) over the interval between two GPS fixes */ meanLon: number;
  /** its standard deviation — large means a launch/stop was in progress */ sdLon: number;
  /** mean of the pitch estimate over the same interval (rad) */ meanPitch: number;
  /** GPS Δv / Δt / g over the interval */ aLon: number;
  /** meanLon of the previous interval, or null if there wasn't one */ prevMeanLon: number | null;
}

/**
 * Per-fix pitch correction. Skipped unless the acceleration was steady over this interval AND
 * the one before: GPS can be up to a second late, so its Δv may describe the previous interval.
 */
export function attitudePitchFix(s: AttitudeState, f: PitchFixInput, gain = 0.35, maxSd = 0.04, maxStep = 0.03): AttitudeState {
  if (!s.init || !(f.sdLon <= maxSd) || Math.abs(f.aLon) > 0.25) return s;
  if (f.prevMeanLon === null || Math.abs(f.meanLon - f.prevMeanLon) > maxStep) return s;
  const err = asinC(f.meanLon - f.aLon) - f.meanPitch;
  return { ...s, pitch: s.pitch + gain * err };
}

export const deg = (rad: number) => (rad * 180) / Math.PI;
/** Road grade in percent from pitch. */
export const gradePct = (pitchRad: number) => Math.tan(pitchRad) * 100;
