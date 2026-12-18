/**
 * Performance timers: 0–60 km/h, 0–100 km/h, quarter mile (402 m), and stops.
 *
 * GPS speed is accurate but arrives only about once a second, so speed is carried between
 * fixes by integrating longitudinal g at the sensor rate (and nudged back to GPS on each fix).
 * A launch starts at the first sample above 0.08 g after the car has been still for 1 s,
 * so the clock starts when the car moves, not when GPS notices. Expect ±0.2–0.3 s.
 */
import { G0 } from './vec3';

export interface LaunchResult { t60: number | null; t100: number | null; qmTime: number | null; qmKmh: number | null }
export interface StopResult { fromKmh: number; distM: number; timeS: number; peakG: number; toStop: boolean }

export interface TimerState {
  v: number; // m/s, fused estimate
  hasFix: boolean;
  stillSinceMs: number | null;
  armed: boolean;
  launch: null | { t0: number; dist: number; maxV: number; res: LaunchResult };
  stop: null | { t0: number; v0: number; dist: number; peak: number; releaseSince: number | null };
  lastLaunch: LaunchResult | null;
  best: { t60: number | null; t100: number | null; qm: number | null; qmKmh: number | null; stop100: number | null };
  lastStop: StopResult | null;
  /** ms timestamp of the previous IMU step */ prevT: number | null;
  /** speed after the previous IMU step — GPS nudges in between must not hide a crossing */ imuV: number | null;
}

export const initialTimers = (): TimerState => ({
  v: 0, hasFix: false, stillSinceMs: null, armed: false, launch: null, stop: null, lastLaunch: null,
  best: { t60: null, t100: null, qm: null, qmKmh: null, stop100: null }, lastStop: null, prevT: null, imuV: null,
});

const STILL_V = 0.6; // m/s
const LAUNCH_G = 0.08;
const BRAKE_G = -0.22;
const BRAKE_MIN_V = 30 / 3.6;
const QM = 402.336;
const minN = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));

function finishLaunch(s: TimerState): TimerState {
  if (!s.launch) return s;
  const r = s.launch.res;
  return {
    ...s, launch: null, lastLaunch: r,
    best: { ...s.best, t60: minN(s.best.t60, r.t60), t100: minN(s.best.t100, r.t100),
      qm: minN(s.best.qm, r.qmTime), qmKmh: r.qmTime !== null && (s.best.qm === null || r.qmTime < s.best.qm) ? r.qmKmh : s.best.qmKmh },
  };
}

function finishStop(s: TimerState, toStop: boolean, tMs: number): TimerState {
  if (!s.stop) return s;
  const st = s.stop;
  const r: StopResult = { fromKmh: st.v0 * 3.6, distM: st.dist, timeS: (tMs - st.t0) / 1000, peakG: st.peak, toStop };
  // A 100–0 figure only from a full stop that began between 100 and 115 km/h, scaled to exactly 100 (distance ∝ v²).
  const d100 = toStop && r.fromKmh >= 100 && r.fromKmh <= 115 ? r.distM * (100 / r.fromKmh) ** 2 : null;
  return { ...s, stop: null, lastStop: r, best: { ...s.best, stop100: minN(s.best.stop100, d100) } };
}

/** IMU step: longitudinal g (filtered), at the sensor rate. */
export function timerImu(s0: TimerState, tMs: number, lonG: number): TimerState {
  let s = s0;
  const dt = s.prevT === null ? 0 : (tMs - s.prevT) / 1000;
  s = { ...s, prevT: tMs };
  if (!(dt > 0) || dt > 0.5) return s;
  // Crossings are judged from the speed this step started at *as the timer last saw it*,
  // so a GPS correction that jumps the speed past 60 km/h between steps is still caught.
  const vPrev = Math.min(s.imuV ?? s.v, s.v);
  let v = Math.max(0, s.v + lonG * G0 * dt);
  // Still: trust zero. A car can't creep backwards in this model.
  if (s.hasFix && s.v < STILL_V && Math.abs(lonG) < 0.04) v = s.v;
  s = { ...s, v, imuV: v };

  // Arm after 1 s still — but never while a launch is already being timed (its first samples are still slow).
  if (v < STILL_V) {
    const since = s.stillSinceMs ?? tMs;
    s = { ...s, stillSinceMs: since, armed: s.armed || (!s.launch && tMs - since >= 1000) };
    if (s.stop) s = finishStop(s, true, tMs);
    if (s.launch && tMs - s.launch.t0 > 1500) s = finishLaunch(s);
  } else {
    // Rolled away without a clear launch (e.g. creeping in traffic): disarm, a later burst isn't from a stop.
    s = { ...s, stillSinceMs: null, armed: s.armed && v < 3 };
  }

  // Launch
  if (s.armed && !s.launch && lonG > LAUNCH_G) {
    s = { ...s, armed: false, stillSinceMs: null, launch: { t0: tMs, dist: 0, maxV: 0, res: { t60: null, t100: null, qmTime: null, qmKmh: null } } };
  }
  if (s.launch) {
    const L = s.launch;
    const el = (tMs - L.t0) / 1000;
    const dist = L.dist + ((vPrev + v) / 2) * dt;
    const res = { ...L.res };
    const cross = (target: number) => (vPrev < target && v >= target ? el - dt * ((v - target) / (v - vPrev)) : null);
    if (res.t60 === null) res.t60 = cross(60 / 3.6);
    if (res.t100 === null) res.t100 = cross(100 / 3.6);
    if (res.qmTime === null && dist >= QM) {
      const frac = (dist - QM) / Math.max(1e-6, dist - L.dist);
      res.qmTime = el - dt * frac;
      res.qmKmh = v * 3.6;
    }
    s = { ...s, launch: { ...L, dist, maxV: Math.max(L.maxV, v), res } };
    // Done: everything measured, the driver lifted (speed fell 2 m/s below its max), or 60 s passed.
    const allDone = res.t100 !== null && res.qmTime !== null;
    if (allDone || v < s.launch!.maxV - 2 || el > 60) s = finishLaunch(s);
  }

  // Braking
  if (!s.stop && lonG < BRAKE_G && vPrev >= BRAKE_MIN_V) {
    s = { ...s, stop: { t0: tMs, v0: vPrev, dist: 0, peak: -lonG, releaseSince: null } };
  } else if (s.stop) {
    const st = s.stop;
    const releaseSince = lonG > -0.05 ? st.releaseSince ?? tMs : null;
    s = { ...s, stop: { ...st, dist: st.dist + ((vPrev + v) / 2) * dt, peak: Math.max(st.peak, -lonG), releaseSince } };
    if (releaseSince !== null && tMs - releaseSince > 1000) s = finishStop(s, false, tMs);
  }
  return s;
}

/** GPS step: pull the fused speed towards the GPS speed. */
export function timerGps(s: TimerState, speed: number | null, gain = 0.5): TimerState {
  if (speed === null || !Number.isFinite(speed)) return s;
  if (!s.hasFix) return { ...s, v: speed, hasFix: true };
  const v = speed < 0.3 && s.v < 1.5 ? 0 : s.v + gain * (speed - s.v);
  return { ...s, v: Math.max(0, v) };
}

export type TimerPhase = 'waiting' | 'armed' | 'launch' | 'braking';
export function timerPhase(s: TimerState): TimerPhase {
  return s.launch ? 'launch' : s.stop ? 'braking' : s.armed ? 'armed' : 'waiting';
}
