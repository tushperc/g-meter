import type { Vec3 } from '../lib/vec3';
import { zeroFromStill, estimateForward, withForward, BRAKE_THRESHOLD_G } from '../lib/calibration';
import type { Mount } from '../lib/frame';
import { reject, sub, scale, norm, G0 } from '../lib/vec3';
import { Pipeline } from '../lib/pipeline';
import type { Peaks } from '../lib/peaks';
import type { DriveSummary } from '../lib/stats';
import type { DriveExtras } from '../lib/pipeline';
import { type TimerPhase, type LaunchResult, type StopResult, timerPhase } from '../lib/timers';
import { recentScore } from '../lib/smoothness';
import { gradePct } from '../lib/attitude';
import { bumpsPerKm } from '../lib/bumps';
import type { Source } from './source';
import { holdWakeLock } from './sensors';
import { loadMount, saveMount, type StoredMount } from './storage';

export type Cal =
  | { step: 'idle' }
  | { step: 'zero'; progress: number }
  | { step: 'forward'; peak: number }
  | { step: 'done'; message: string }
  | { step: 'error'; message: string };

export interface DriveLive {
  speedKmh: number | null;
  headingDeg: number | null;
  rollDeg: number | null;
  pitchDeg: number | null;
  gradePct: number | null;
  smoothNow: number | null;
  extras: DriveExtras;
  distanceM: number;
  phase: TimerPhase;
  /** while a launch is being timed */ launchElapsedS: number | null;
  lastLaunch: LaunchResult | null;
  lastStop: StopResult | null;
}

export interface TripSummary { base: DriveSummary; extras: DriveExtras }

export interface Snapshot {
  running: boolean;
  calibrated: boolean;
  forwardSet: boolean;
  flipped: boolean;
  cal: Cal;
  lat: number; lon: number;
  peaks: Peaks;
  bumps: number;
  perKm: number | null;
  speedKmh: number | null;
  hz: number | null;
  elapsedMs: number;
  mountWarning: boolean;
  notice: string | null;
  summary: TripSummary | null;
  hasLog: boolean;
  drive: DriveLive | null;
}

const ZERO_MS = 3000;

export class Controller {
  pipeline: Pipeline | null = null;
  private stored: StoredMount | null = loadMount();
  private stops: Array<() => void> = [];
  private calStops: Array<() => void> = [];
  private listeners = new Set<() => void>();
  private tick: number | null = null;
  private recentStatus: string[] = [];
  private lastMountStatus: unknown = null;
  private snap: Snapshot;

  constructor(private source: Source) {
    this.snap = this.build({ cal: { step: 'idle' }, notice: null, summary: null });
  }

  // ---- React glue -------------------------------------------------------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  private emit(patch: Partial<Snapshot> = {}) {
    this.snap = this.build({ ...this.snap, ...patch });
    this.listeners.forEach((l) => l());
  }
  private build(base: Pick<Snapshot, 'cal' | 'notice' | 'summary'> & Partial<Snapshot>): Snapshot {
    const p = this.pipeline;
    const running = this.stops.length > 0;
    return {
      ...base,
      running,
      calibrated: !!this.stored,
      forwardSet: !!this.stored?.forwardSet,
      flipped: !!this.stored?.flipped,
      lat: p?.lat ?? 0,
      lon: p?.lon ?? 0,
      peaks: p?.peaks ?? { left: 0, right: 0, brake: 0, accel: 0 },
      bumps: p?.bumps ?? 0,
      perKm: p ? bumpsPerKm(p.bumps, p.distanceM) : null,
      speedKmh: p && p.timers.hasFix ? p.timers.v * 3.6 : null,
      hz: p && p.samples > 40 ? p.sampleRate : null,
      elapsedMs: p ? p.summary().durationMs : 0,
      mountWarning: running && this.mountWarning(),
      hasLog: !!p && p.log.length > 0,
      drive: p ? driveLive(p) : null,
    };
  }

  private mountWarning(): boolean {
    const p = this.pipeline;
    if (!p) return false;
    if (p.mountStatus !== this.lastMountStatus) {
      this.lastMountStatus = p.mountStatus;
      this.recentStatus.push(p.mountStatus.status);
      if (this.recentStatus.length > 3) this.recentStatus.shift();
    }
    // Debounce: two "loose" verdicts out of the last three.
    return this.recentStatus.filter((s) => s === 'loose').length >= 2;
  }

  get mount(): Mount | null { return this.stored?.mount ?? null; }

  // ---- Calibration ------------------------------------------------------
  /** Must be called from a tap handler (iOS permission). */
  async zero(): Promise<void> {
    if (this.stops.length) return;
    this.cancelCalibration();
    if (this.source.support() === 'insecure') return this.emit({ cal: { step: 'error', message: 'Motion sensors need HTTPS. Open the app over https:// (see README).' } });
    if (this.source.support() === 'unsupported') return this.emit({ cal: { step: 'error', message: 'This browser has no motion sensors.' } });
    if ((await this.source.permission()) !== 'granted') {
      return this.emit({ cal: { step: 'error', message: 'Motion access was denied. On iPhone: close the tab, reopen the app and tap Allow (README → iOS).' } });
    }
    this.source.setScenario?.('still');
    const samples: Vec3[] = [];
    let t0: number | null = null;
    const orient = this.source.orientation();
    this.emit({ cal: { step: 'zero', progress: 0 } });

    await new Promise<void>((resolve) => {
      const stopMotion = this.source.motion((s) => {
        t0 ??= s.tMs;
        samples.push(s.raw);
        const progress = Math.min(1, (s.tMs - t0) / ZERO_MS);
        if (samples.length % 6 === 0) this.emit({ cal: { step: 'zero', progress } });
        if (progress >= 1) { stopMotion(); resolve(); }
      });
      const guard = window.setTimeout(() => { stopMotion(); resolve(); }, ZERO_MS + 2500);
      this.calStops.push(() => { clearTimeout(guard); stopMotion(); orient.stop(); resolve(); });
    });
    const up = orient.up();
    orient.stop();
    if (this.snap.cal.step !== 'zero') return; // cancelled

    const keepFlip = !!this.stored?.flipped;
    const r = zeroFromStill(samples, up);
    if (!r.ok) {
      const message = {
        'too-few-samples': 'No motion data arrived. Check that motion access is allowed.',
        moving: 'Too much movement. Hold still — engine idling is fine — and tap Zero again.',
        implausible: 'Gravity reading looks wrong. Restart the browser and try again.',
      }[r.reason];
      return this.emit({ cal: { step: 'error', message } });
    }
    this.stored = { mount: r.mount, forwardSet: false, flipped: false, at: Date.now() };
    // A manual left/right flip only matters when orientation couldn't decide the sign; keep it then.
    if (keepFlip && r.signSource === 'default') this.flipLateral();
    saveMount(this.stored);
    this.startForwardStep();
  }

  /** Step 2: wait for a firm, straight-line stop and derive "forward" from it. */
  private startForwardStep() {
    const mount = this.stored!.mount;
    this.source.setScenario?.('brake');
    const buf: { t: number; raw: Vec3 }[] = [];
    const speeds: { t: number; v: number }[] = [];
    let peak = 0;
    let lastEval = 0;
    this.emit({ cal: { step: 'forward', peak: 0 } });

    const stopGps = this.source.gps((f) => { if (f.speed !== null) speeds.push({ t: f.tMs, v: f.speed }); }, () => {});
    const stopMotion = this.source.motion((s) => {
      buf.push({ t: s.tMs, raw: s.raw });
      while (buf.length && s.tMs - buf[0].t > 6000) buf.shift();
      const h = norm(reject(sub(scale(s.raw, mount.accelSign), mount.gravity), mount.frame.up)) / G0;
      if (h > peak) { peak = h; }
      if (s.tMs - lastEval < 250) return;
      lastEval = s.tMs;
      // The event is over once the last 0.4 s are quiet.
      const tail = buf.filter((b) => s.tMs - b.t < 400);
      const quiet = tail.every((b) => norm(reject(sub(scale(b.raw, mount.accelSign), mount.gravity), mount.frame.up)) / G0 < BRAKE_THRESHOLD_G);
      this.emit({ cal: { step: 'forward', peak } });
      if (!quiet) return;
      const est = estimateForward(buf.map((b) => b.raw), mount, speedChange(speeds, buf[0].t, s.tMs));
      if (est && est.peakG >= 0.2 && est.confidence > 0.85 && est.samplesUsed >= 20) {
        this.finishForward(withForward(mount, est.forward), `Forward set from a ${est.peakG.toFixed(2)} g stop.`);
      }
    });
    this.calStops.push(stopMotion, stopGps);
  }

  private finishForward(mount: Mount, message: string) {
    this.stopCal();
    // withForward rebuilds left from the stored (possibly mirrored) up, so a flip carries over.
    this.stored = { mount, forwardSet: true, flipped: !!this.stored?.flipped, at: Date.now() };
    saveMount(this.stored);
    this.source.setScenario?.('drive');
    this.emit({ cal: { step: 'done', message } });
  }

  /** Keep the provisional forward axis (fine for a phone upright in a dash holder). */
  skipForward() {
    this.stopCal();
    this.source.setScenario?.('drive');
    this.emit({ cal: { step: 'done', message: 'Using the mount’s natural forward. Brake test skipped.' } });
  }

  /** Mirror left/right (for a browser that reports gravity inverted with no orientation sensor). */
  flipLateral() {
    if (!this.stored) return;
    const f = this.stored.mount.frame;
    const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
    this.stored = {
      ...this.stored,
      flipped: !this.stored.flipped,
      mount: { ...this.stored.mount, frame: { forward: f.forward, left: neg(f.left), up: neg(f.up) } },
    };
    saveMount(this.stored);
    if (this.pipeline) this.pipeline.mount = this.stored.mount;
    this.emit();
  }

  private stopCal() { this.calStops.splice(0).forEach((s) => s()); }
  cancelCalibration() { this.stopCal(); this.source.setScenario?.('drive'); if (this.snap.cal.step !== 'idle') this.emit({ cal: { step: 'idle' } }); }
  dismissCal() { this.emit({ cal: { step: 'idle' } }); }

  // ---- Running ------------------------------------------------------------
  async start(): Promise<void> {
    if (this.stops.length) return;
    if (!this.stored) return this.emit({ cal: { step: 'error', message: 'Mount the phone, park, and tap Zero first.' } });
    if ((await this.source.permission()) !== 'granted') {
      return this.emit({ cal: { step: 'error', message: 'Motion access was denied (README → iOS).' } });
    }
    this.cancelCalibration();
    this.source.setScenario?.('drive');
    const p = new Pipeline(this.stored.mount, 60);
    this.pipeline = p;
    this.recentStatus = [];
    this.stops.push(
      this.source.motion((s) => p.onMotion(s)),
      this.source.gps((f) => p.onFix(f), (m) => this.emit({ notice: m })),
      holdWakeLock(),
    );
    this.tick = window.setInterval(() => this.emit(), 100);
    this.emit({ summary: null, notice: null });
  }

  stop(): void {
    if (!this.stops.length) return;
    this.stops.splice(0).forEach((s) => s());
    if (this.tick !== null) clearInterval(this.tick);
    this.tick = null;
    const p = this.pipeline;
    this.emit({ summary: p ? { base: p.summary(), extras: p.extras() } : null });
  }

  resetPeaks() { this.pipeline?.resetPeaks(); this.emit(); }
  closeSummary() { this.emit({ summary: null }); }
  clearNotice() { this.emit({ notice: null }); }

  /** For sandboxed hosts where downloads are blocked. */
  async copyCsv(): Promise<void> {
    if (!this.pipeline) return;
    try {
      await navigator.clipboard.writeText(this.pipeline.log.toCsv());
      this.emit({ notice: `Copied ${this.pipeline.log.length} CSV rows to the clipboard.` });
    } catch {
      this.emit({ notice: 'Clipboard blocked here — use the installed app to export CSV.' });
    }
  }

  async exportCsv(): Promise<void> {
    if (!this.pipeline) return;
    const name = `g-meter-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    const blob = new Blob([this.pipeline.log.toCsv()], { type: 'text/csv' });
    const file = new File([blob], name, { type: 'text/csv' });
    // Share sheet on phones (saves to Files / Drive); fall back to a download.
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'G Meter drive' }); return; } catch (e) {
        if ((e as DOMException).name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

function driveLive(p: Pipeline): DriveLive {
  const a = p.attitude;
  const r2d = 180 / Math.PI;
  const L = p.timers.launch;
  return {
    speedKmh: p.timers.hasFix ? p.timers.v * 3.6 : null,
    headingDeg: p.heading.deg,
    rollDeg: a.init ? a.roll * r2d : null,
    pitchDeg: a.init ? a.pitch * r2d : null,
    gradePct: a.init ? gradePct(a.pitch) : null,
    smoothNow: recentScore(p.smooth),
    extras: p.extras(),
    distanceM: p.distanceM,
    phase: timerPhase(p.timers),
    launchElapsedS: L && p.timers.prevT !== null ? (p.timers.prevT - L.t0) / 1000 : null,
    lastLaunch: p.timers.lastLaunch,
    lastStop: p.timers.lastStop,
  };
}

/** GPS speed change across a time window, or null without data either side. */
function speedChange(speeds: { t: number; v: number }[], from: number, to: number): number | null {
  const before = speeds.filter((s) => s.t <= from + 1000).at(-1);
  const after = speeds.filter((s) => s.t >= to - 1500).at(-1);
  return before && after && before !== after ? after.v - before.v : null;
}
