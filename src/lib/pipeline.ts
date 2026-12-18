/**
 * The whole signal chain, free of DOM APIs so it can be driven by synthetic data in tests.
 *
 *  raw accel (device, m/s²) ──toCar──► lon/lat/vert (g)
 *                                       ├─ lon, lat ─► 5 Hz low-pass ─► display, peaks, trail, time-above
 *                                       └─ vert (raw rate) ─► bump detector, bump strip
 *  gyro (deg/s) ─► yaw ─┐
 *  lat ─► 2 Hz LP ──────┼─► mount check against GPS speed (10 Hz window)
 *  GPS fixes ─► speed, distance, track, heading correction
 *  gyro yaw ─► heading between fixes;  gyro roll/pitch + accel − GPS-explained motion ─► attitude
 *  lon − sin(pitch) ─► performance timers;  lat/lon at 1.5 Hz ─► smoothness (jerk)
 */
import { type Vec3, G0 } from './vec3';
import { type Mount, toCar, bodyRates } from './frame';
import { type BiquadCoeffs, type BiquadState, designLowpass, initialState, biquadStep, estimateSampleRate } from './filter';
import { type Peaks, emptyPeaks, updatePeaks } from './peaks';
import { type BumpState, initialBumps, stepBump, DEFAULT_BUMP, type BumpConfig } from './bumps';
import { type MountCheck, type MountSample, mountCheck } from './mount';
import { type Fix, distanceStep, speedOf } from './geo';
import { timeAboveStep, summarise, type DriveSummary } from './stats';
import { LogStore } from './logstore';
import { Ring } from './ring';
import { type HeadingState, initialHeading, headingGyroStep, headingGpsStep } from './heading';
import { Track, bearing, toLocal } from './track';
import { type AttitudeState, initialAttitude, attitudeStep, attitudePitchFix } from './attitude';
import { type SmoothState, initialSmooth, smoothStep, recentScore, tripScore } from './smoothness';
import { type TimerState, initialTimers, timerImu, timerGps } from './timers';

export interface MotionInput { tMs: number; raw: Vec3; rot: Vec3 | null }

export const DISPLAY_CUTOFF_HZ = 5;
const CHECK_CUTOFF_HZ = 2;
const TRAIL_MS = 3000;
const LOG_INTERVAL_MS = 40; // 25 Hz CSV
const CHECK_INTERVAL_MS = 100; // 10 Hz into the mount-check window
const CHECK_WINDOW = 100; // 10 s
const FIX_MAX_AGE_MS = 3000;
const SMOOTH_CUTOFF_HZ = 1.5;
const MOVING_MS = 2; // m/s

export interface DriveExtras {
  maxSpeedKmh: number;
  avgMovingKmh: number | null;
  movingMs: number;
  smoothScore: number | null;
  spills: number;
  maxRollDeg: number;
  maxPitchDeg: number;
  maxGradePct: number;
  best: TimerState['best'];
}

export class Pipeline {
  mount: Mount;
  private fs: number;
  private cDisplay: BiquadCoeffs;
  private cCheck: BiquadCoeffs;
  private cSmooth: BiquadCoeffs;
  private sLatS: BiquadState = initialState();
  private sLonS: BiquadState = initialState();
  private sLon: BiquadState = initialState();
  private sLat: BiquadState = initialState();
  private sLatC: BiquadState = initialState();
  private sYawC: BiquadState = initialState();
  private stamps: number[] = [];
  private bumpState: BumpState;
  private lastFix: Fix | null = null;
  private lastT: number | null = null;
  private nextLogT = 0;
  private nextCheckT = 0;
  private pendingVert = 0;
  private pendingBump = false;
  private checkWin: MountSample[] = [];
  private prevGpsV: { t: number; v: number } | null = null;
  /** Sums over the current GPS interval, for the per-fix pitch correction. */
  private iv = { n: 0, lon: 0, lon2: 0, pitch: 0 };
  private prevIvLon: number | null = null;

  /** Latest filtered values, g. */
  lat = 0; lon = 0; vertRaw = 0;
  /** Latest filtered yaw for checks, rad/s. */
  yaw = 0;
  speed: number | null = null;
  peaks: Peaks = emptyPeaks();
  maxCombined = 0;
  distanceM = 0;
  timeAboveMs = 0;
  startMs: number | null = null;
  mountStatus: MountCheck = { status: 'insufficient', residualRms: 0, bias: 0, correlation: null, n: 0 };
  readonly trail = new Ring(600, 3); // t, lat, lon
  readonly strip = new Ring(2000, 2); // t, vert (raw)
  readonly hits = new Ring(128, 2); // t, vert at the hit
  /** Increments on resetPeaks so views can clear derived state (e.g. the g-g envelope). */
  peaksEpoch = 0;
  readonly log = new LogStore();
  samples = 0;

  heading: HeadingState = initialHeading();
  attitude: AttitudeState = initialAttitude();
  smooth: SmoothState = initialSmooth();
  timers: TimerState = initialTimers();
  readonly track = new Track();
  maxSpeed = 0;
  movingMs = 0;
  maxRoll = 0;
  maxPitch = 0;
  private movingDist = 0;

  constructor(mount: Mount, initialRateHz = 60, readonly bumpCfg: BumpConfig = DEFAULT_BUMP) {
    this.mount = mount;
    this.fs = initialRateHz;
    this.cDisplay = designLowpass(DISPLAY_CUTOFF_HZ, this.fs);
    this.cCheck = designLowpass(CHECK_CUTOFF_HZ, this.fs);
    this.cSmooth = designLowpass(SMOOTH_CUTOFF_HZ, this.fs);
    this.bumpState = initialBumps();
  }

  get sampleRate(): number { return this.fs; }
  get bumps(): number { return this.bumpState.count; }
  get trailWindowMs(): number { return TRAIL_MS; }

  private retune(tMs: number) {
    this.stamps.push(tMs);
    if (this.stamps.length < 40) return;
    const est = estimateSampleRate(this.stamps);
    this.stamps = this.stamps.slice(-8);
    if (est && Math.abs(est - this.fs) / this.fs > 0.15) {
      this.fs = est;
      this.cDisplay = designLowpass(DISPLAY_CUTOFF_HZ, est);
      this.cCheck = designLowpass(CHECK_CUTOFF_HZ, est);
      this.cSmooth = designLowpass(SMOOTH_CUTOFF_HZ, est);
    }
  }

  onMotion({ tMs, raw, rot }: MotionInput): void {
    if (!raw.every(Number.isFinite)) return;
    if (this.startMs === null) { this.startMs = tMs; this.nextLogT = tMs; this.nextCheckT = tMs; }
    const dt = this.lastT === null ? 0 : tMs - this.lastT;
    if (dt < 0) return; // out-of-order event
    this.lastT = tMs;
    this.samples++;
    this.retune(tMs);

    const car = toCar(raw, this.mount);
    let y: number;
    [y, this.sLon] = biquadStep(this.cDisplay, this.sLon, car.lon); this.lon = y;
    [y, this.sLat] = biquadStep(this.cDisplay, this.sLat, car.lat); this.lat = y;
    this.vertRaw = car.vert;

    // Peaks, time-above and trail all use the filtered values: a pothole spike in the
    // lateral axis should not be reported as a 1.2 g corner.
    this.peaks = updatePeaks(this.peaks, this.lat, this.lon);
    const comb = Math.hypot(this.lat, this.lon);
    if (comb > this.maxCombined) this.maxCombined = comb;
    this.timeAboveMs = timeAboveStep(this.timeAboveMs, dt, this.lat, this.lon);
    this.trail.push(tMs, this.lat, this.lon);

    // Bumps use the raw, unfiltered vertical channel.
    let hit: boolean;
    [hit, this.bumpState] = stepBump(this.bumpState, tMs, car.vert, this.bumpCfg);
    this.strip.push(tMs, car.vert);
    this.pendingVert = Math.max(this.pendingVert, Math.abs(car.vert));
    this.pendingBump ||= hit;
    if (hit) this.hits.push(tMs, car.vert);

    // Mount cross-check channels.
    [y, this.sLatC] = biquadStep(this.cCheck, this.sLatC, car.lat);
    const latC = y;
    const rates = rot ? bodyRates(rot, this.mount.frame) : null;
    if (rates) {
      [y, this.sYawC] = biquadStep(this.cCheck, this.sYawC, rates.yaw);
      this.yaw = y;
    }
    this.driveStep(tMs, dt / 1000, rates);
    if (tMs >= this.nextCheckT) {
      this.nextCheckT += CHECK_INTERVAL_MS;
      if (this.nextCheckT < tMs) this.nextCheckT = tMs + CHECK_INTERVAL_MS;
      const fresh = this.lastFix && tMs - this.lastFix.tMs < FIX_MAX_AGE_MS;
      if (rot) {
        this.checkWin.push({ lat: latC, yaw: this.yaw, speed: fresh && this.speed !== null ? this.speed : NaN });
        if (this.checkWin.length > CHECK_WINDOW) this.checkWin.shift();
        if (this.checkWin.length % 10 === 0 || this.checkWin.length === CHECK_WINDOW) {
          this.mountStatus = mountCheck(this.checkWin);
        }
      }
    }

    if (tMs >= this.nextLogT) {
      this.nextLogT += LOG_INTERVAL_MS;
      if (this.nextLogT < tMs) this.nextLogT = tMs + LOG_INTERVAL_MS;
      const fix = this.lastFix;
      const fresh = !!fix && tMs - fix.tMs < FIX_MAX_AGE_MS;
      this.log.push({
        t_s: (tMs - this.startMs) / 1000,
        lateral_g: this.lat, longitudinal_g: this.lon, vertical_peak_g: this.pendingVert,
        speed_kmh: fresh ? this.timers.v * 3.6 : null,
        latitude: fix?.lat ?? null, longitude: fix?.lon ?? null,
        bump: this.pendingBump ? 1 : 0,
        heading_deg: this.heading.deg,
        roll_deg: this.attitude.init ? (this.attitude.roll * 180) / Math.PI : null,
        pitch_deg: this.attitude.init ? (this.attitude.pitch * 180) / Math.PI : null,
        smooth_score: recentScore(this.smooth),
      });
      this.pendingVert = 0;
      this.pendingBump = false;
    }
  }

  /** Everything that runs at the sensor rate for the Drive and Path pages. */
  private driveStep(tMs: number, dtS: number, rates: { roll: number; pitch: number; yaw: number } | null) {
    let y: number;
    [y, this.sLatS] = biquadStep(this.cSmooth, this.sLatS, this.lat); const latS = y;
    [y, this.sLonS] = biquadStep(this.cSmooth, this.sLonS, this.lon); const lonS = y;

    const fresh = !!this.lastFix && tMs - this.lastFix.tMs < FIX_MAX_AGE_MS;
    const v = this.timers.v;
    this.attitude = attitudeStep(this.attitude, {
      dtS, lat: latS, lon: lonS,
      rollRate: rates?.roll ?? null, pitchRate: rates?.pitch ?? null,
      motionLat: fresh && rates ? (v * this.yaw) / G0 : null,
      gps: fresh,
    });
    this.iv.n++; this.iv.lon += lonS; this.iv.lon2 += lonS * lonS; this.iv.pitch += this.attitude.pitch;
    if (this.attitude.init) {
      this.maxRoll = Math.max(this.maxRoll, Math.abs(this.attitude.roll));
      this.maxPitch = Math.max(this.maxPitch, Math.abs(this.attitude.pitch));
    }
    // Timers want the car's own acceleration: take the hill out of the longitudinal reading.
    const grade = this.attitude.init ? Math.sin(this.attitude.pitch) : 0;
    this.timers = timerImu(this.timers, tMs, this.lon - grade);

    if (rates) this.heading = headingGyroStep(this.heading, dtS, rates.yaw);
    const moving = this.timers.v > MOVING_MS;
    this.smooth = smoothStep(this.smooth, tMs, latS, lonS, moving);
    if (moving && dtS > 0 && dtS < 0.5) { this.movingMs += dtS * 1000; this.movingDist += this.timers.v * dtS; }
    if (this.timers.v > this.maxSpeed) this.maxSpeed = this.timers.v;
  }

  onFix(fix: Fix): void {
    const s = speedOf(this.lastFix, fix);
    if (s !== null) this.speed = s;
    this.distanceM += distanceStep(this.lastFix, fix);
    if (s !== null) {
      // Longitudinal acceleration as GPS sees it, for separating braking from hills.
      const iv = this.iv;
      if (this.prevGpsV && fix.tMs - this.prevGpsV.t > 300 && fix.tMs - this.prevGpsV.t < 2500 && iv.n >= 10) {
        const aLon = (s - this.prevGpsV.v) / ((fix.tMs - this.prevGpsV.t) / 1000) / G0;
        const meanLon = iv.lon / iv.n;
        this.attitude = attitudePitchFix(this.attitude, {
          meanLon, sdLon: Math.sqrt(Math.max(0, iv.lon2 / iv.n - meanLon * meanLon)), meanPitch: iv.pitch / iv.n, aLon,
          prevMeanLon: this.prevIvLon,
        });
        this.prevIvLon = meanLon;
      } else this.prevIvLon = null;
      this.iv = { n: 0, lon: 0, lon2: 0, pitch: 0 };
      this.prevGpsV = { t: fix.tMs, v: s };
      this.timers = timerGps(this.timers, s);
    }
    // Course: the fix's own, or the bearing of the last few metres of track.
    const before = this.track.last;
    this.track.add(fix.lat, fix.lon, fix.accuracy);
    let course = fix.heading ?? null;
    if ((course === null || Number.isNaN(course)) && before && this.track.origin) {
      const now = toLocal(this.track.origin, fix.lat, fix.lon);
      if (Math.hypot(now.x - before.x, now.y - before.y) > 8) course = bearing(before, now);
    }
    this.heading = headingGpsStep(this.heading, course, s);
    if (!this.lastFix || fix.accuracy <= 30 || fix.accuracy <= this.lastFix.accuracy) this.lastFix = fix;
  }

  resetPeaks(): void {
    this.peaks = emptyPeaks();
    this.maxCombined = 0;
    this.peaksEpoch++;
  }

  extras(): DriveExtras {
    const r2d = 180 / Math.PI;
    return {
      maxSpeedKmh: this.maxSpeed * 3.6,
      avgMovingKmh: this.movingMs > 30_000 ? (this.movingDist / (this.movingMs / 1000)) * 3.6 : null,
      movingMs: this.movingMs,
      smoothScore: tripScore(this.smooth),
      spills: this.smooth.spills,
      maxRollDeg: this.maxRoll * r2d,
      maxPitchDeg: this.maxPitch * r2d,
      maxGradePct: Math.tan(this.maxPitch) * 100,
      best: this.timers.best,
    };
  }

  summary(): DriveSummary {
    return summarise({
      durationMs: this.startMs === null || this.lastT === null ? 0 : this.lastT - this.startMs,
      distanceM: this.distanceM,
      peaks: this.peaks,
      maxCombined: this.maxCombined,
      bumps: this.bumps,
      timeAboveMs: this.timeAboveMs,
    });
  }
}

export { G0 };
