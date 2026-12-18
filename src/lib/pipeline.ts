/**
 * The whole signal chain, free of DOM APIs so it can be driven by synthetic data in tests.
 *
 *  raw accel (device, m/s²) ──toCar──► lon/lat/vert (g)
 *                                       ├─ lon, lat ─► 5 Hz low-pass ─► display, peaks, trail, time-above
 *                                       └─ vert (raw rate) ─► bump detector, bump strip
 *  gyro (deg/s) ─► yaw ─┐
 *  lat ─► 2 Hz LP ──────┼─► mount check against GPS speed (10 Hz window)
 *  GPS fixes ─► speed, distance
 */
import { type Vec3, G0 } from './vec3';
import { type Mount, toCar, yawRate } from './frame';
import { type BiquadCoeffs, type BiquadState, designLowpass, initialState, biquadStep, estimateSampleRate } from './filter';
import { type Peaks, emptyPeaks, updatePeaks } from './peaks';
import { type BumpState, initialBumps, stepBump, DEFAULT_BUMP, type BumpConfig } from './bumps';
import { type MountCheck, type MountSample, mountCheck } from './mount';
import { type Fix, distanceStep, speedOf } from './geo';
import { timeAboveStep, summarise, type DriveSummary } from './stats';
import type { LogRow } from './csv';
import { Ring } from './ring';

export interface MotionInput { tMs: number; raw: Vec3; rot: Vec3 | null }

export const DISPLAY_CUTOFF_HZ = 5;
const CHECK_CUTOFF_HZ = 2;
const TRAIL_MS = 3000;
const LOG_INTERVAL_MS = 40; // 25 Hz CSV
const CHECK_INTERVAL_MS = 100; // 10 Hz into the mount-check window
const CHECK_WINDOW = 100; // 10 s
const FIX_MAX_AGE_MS = 3000;

export class Pipeline {
  mount: Mount;
  private fs: number;
  private cDisplay: BiquadCoeffs;
  private cCheck: BiquadCoeffs;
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
  readonly log: LogRow[] = [];
  samples = 0;

  constructor(mount: Mount, initialRateHz = 60, readonly bumpCfg: BumpConfig = DEFAULT_BUMP) {
    this.mount = mount;
    this.fs = initialRateHz;
    this.cDisplay = designLowpass(DISPLAY_CUTOFF_HZ, this.fs);
    this.cCheck = designLowpass(CHECK_CUTOFF_HZ, this.fs);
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
    if (rot) {
      [y, this.sYawC] = biquadStep(this.cCheck, this.sYawC, yawRate(rot, this.mount.frame));
      this.yaw = y;
    }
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
      this.log.push({
        t: (tMs - this.startMs) / 1000,
        lat: this.lat, lon: this.lon, vertPeak: this.pendingVert,
        speed: fix && tMs - fix.tMs < FIX_MAX_AGE_MS ? this.speed : null,
        gpsLat: fix?.lat ?? null, gpsLon: fix?.lon ?? null,
        bump: this.pendingBump,
      });
      this.pendingVert = 0;
      this.pendingBump = false;
    }
  }

  onFix(fix: Fix): void {
    const s = speedOf(this.lastFix, fix);
    if (s !== null) this.speed = s;
    this.distanceM += distanceStep(this.lastFix, fix);
    if (!this.lastFix || fix.accuracy <= 30 || fix.accuracy <= this.lastFix.accuracy) this.lastFix = fix;
  }

  resetPeaks(): void {
    this.peaks = emptyPeaks();
    this.maxCombined = 0;
    this.peaksEpoch++;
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
