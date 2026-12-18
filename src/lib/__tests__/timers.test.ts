import { describe, it, expect } from 'vitest';
import { initialTimers, timerImu, timerGps, timerPhase, type TimerState } from '../timers';
import { G0 } from '../vec3';

const FS = 100;
/**
 * Simulate a car with a longitudinal-g profile; GPS reports true speed once a second.
 * Returns the timer state and the true speed history for checking.
 */
function sim(lonOf: (t: number, v: number) => number, secs: number, gpsNoise = 0, start: TimerState = initialTimers(), t0 = 0) {
  let s = start, v = 0, x = 0;
  const truth = { t60: null as number | null, t100: null as number | null, tqm: null as number | null, launch: null as number | null };
  for (let i = 0; i < secs * FS; i++) {
    const t = t0 + i / FS;
    const a = lonOf(t, v);
    const vPrev = v;
    v = Math.max(0, v + a * G0 / FS);
    x += ((vPrev + v) / 2) / FS;
    if (truth.launch === null && a > 0.08) truth.launch = t;
    if (truth.launch !== null) {
      if (truth.t60 === null && v >= 60 / 3.6) truth.t60 = t - truth.launch;
      if (truth.t100 === null && v >= 100 / 3.6) truth.t100 = t - truth.launch;
    }
    if (i % FS === 0) s = timerGps(s, v + gpsNoise * Math.sin(i));
    s = timerImu(s, t * 1000, a);
  }
  return { s, truth, v, x };
}

describe('performance timers', () => {
  it('times a 0.4 g launch: 0–60, 0–100 and quarter mile', () => {
    const { s, truth } = sim((t) => (t < 3 ? 0 : t < 40 ? Math.max(0.15, 0.4 - 0.01 * (t - 3)) : 0), 45, 0.15);
    const r = s.lastLaunch!;
    expect(r).not.toBeNull();
    expect(Math.abs(r.t60! - truth.t60!)).toBeLessThan(0.15);
    expect(Math.abs(r.t100! - truth.t100!)).toBeLessThan(0.15);
    // closed form check of quarter mile is messy; it should be plausible and after the 0–100
    expect(r.qmTime!).toBeGreaterThan(r.t100!);
    expect(r.qmTime!).toBeLessThan(25);
    expect(s.best.t100).toBe(r.t100);
  });

  it('catches 0–60 even when a GPS correction jumps the speed past it between sensor samples (regression)', () => {
    let s = timerGps(initialTimers(), 0);
    let t = 0;
    for (; t < 1.5; t += 0.01) s = timerImu(s, t * 1000, 0);
    // launch; the IMU underestimates (it reads 0.25 g while the car does 0.35 g); GPS corrects each second
    let v = 0;
    for (; t < 12; t += 0.01) {
      v += 0.35 * G0 * 0.01;
      s = timerImu(s, t * 1000, 0.25);
      if (Math.abs(t * 100 - Math.round(t) * 100) < 0.5) s = timerGps(s, v, 0.9);
    }
    expect(s.lastLaunch?.t60 ?? s.launch?.res.t60 ?? null).not.toBeNull();
  });

  it('one launch, then speeding up from a rolling 55 km/h is not timed as another launch (regression)', () => {
    const lon = (t: number, v: number) =>
      t < 3 ? 0 : t < 25 ? (v < 105 / 3.6 ? 0.35 : 0) : t < 32 ? (v > 55 / 3.6 ? -0.4 : 0) : (v < 90 / 3.6 ? 0.25 : 0);
    const { s } = sim(lon, 50, 0.1);
    expect(s.best.t100).not.toBeNull();
    expect(s.best.t60!).toBeGreaterThan(4); // the real 0–60 at 0.35 g is ~4.9 s, never a fraction of a second
    expect(s.lastLaunch!.t60!).toBeCloseTo(s.best.t60!, 6); // only one launch happened
    expect(timerPhase(s)).not.toBe('armed');
    expect(s.launch).toBeNull(); // cruising at 90: nothing should be timing
  });

  it('needs the car to be still first: no launch timing from a rolling start', () => {
    const { s } = sim((t) => (t < 5 ? 0.05 : 0.3), 10, 0, timerGps(initialTimers(), 10));
    expect(s.lastLaunch).toBeNull();
  });

  it('phases: waiting → armed → launch', () => {
    let s = timerGps(initialTimers(), 0);
    expect(timerPhase(s)).toBe('waiting');
    for (let i = 0; i <= 110; i++) s = timerImu(s, i * 10, 0);
    expect(timerPhase(s)).toBe('armed');
    s = timerImu(s, 1110, 0.3);
    expect(timerPhase(s)).toBe('launch');
  });

  it('measures a stop from 100 km/h and normalises 100–0', () => {
    const v0 = 105 / 3.6;
    let s = timerGps(initialTimers(), v0);
    // cruise 2 s, brake at 0.8 g to a stop
    let v = v0, dist = 0, t = 0, started = false;
    for (let i = 0; i < 8 * FS; i++) {
      t = i / FS;
      const a = t < 2 || v <= 0 ? 0 : -0.8;
      const vp = v;
      v = Math.max(0, v + a * G0 / FS);
      if (a < 0) { started = true; dist += ((vp + v) / 2) / FS; }
      if (i % FS === 0) s = timerGps(s, v);
      s = timerImu(s, t * 1000, v <= 0 && started ? 0 : a);
    }
    const r = s.lastStop!;
    expect(r.toStop).toBe(true);
    expect(r.fromKmh).toBeCloseTo(105, 0);
    expect(Math.abs(r.distM - dist)).toBeLessThan(2);
    expect(r.peakG).toBeCloseTo(0.8, 6);
    expect(s.best.stop100!).toBeCloseTo(dist * (100 / 105) ** 2, -0.5);
  });

  it('a slowdown that does not stop is reported, but not as a 100–0', () => {
    const v0 = 110 / 3.6;
    let s = timerGps(initialTimers(), v0);
    for (let i = 0; i < 6 * FS; i++) {
      const t = i / FS;
      const a = t > 1 && t < 2.5 ? -0.4 : 0;
      s = timerImu(s, t * 1000, a);
    }
    expect(s.lastStop!.toStop).toBe(false);
    expect(s.lastStop!.fromKmh).toBeCloseTo(110, 0);
    expect(s.best.stop100).toBeNull();
  });
});
