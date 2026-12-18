/**
 * Mount sanity check. For a car following a curve at speed v with yaw rate ω, the lateral
 * (centripetal) acceleration is v·ω. That estimate comes from GPS + gyro and does not
 * depend on the accelerometer at all, so if the accelerometer's lateral reading disagrees
 * with it, the phone is moving relative to the car (loose holder) or the calibration is off.
 */
import { G0 } from './vec3';

export interface MountSample {
  /** Lateral g from the accelerometer, low-passed. */ lat: number;
  /** m/s from GPS. */ speed: number;
  /** rad/s from the gyro, anticlockwise positive, low-passed the same way. */ yaw: number;
}

export interface MountCheck {
  status: 'ok' | 'loose' | 'insufficient';
  /** RMS of (measured − expected) lateral g over the window, around its mean (so steady road camber is ignored). */ residualRms: number;
  /** Mean of (measured − expected): camber, or a slightly tilted calibration. */ bias: number;
  /** Pearson correlation between measured and expected, or null without enough cornering. */ correlation: number | null;
  n: number;
}

export interface MountCheckConfig { minSpeed: number; minSamples: number; maxResidual: number; minCorrelation: number; minExcitation: number }
export const DEFAULT_MOUNT_CHECK: MountCheckConfig = {
  minSpeed: 5, // m/s ≈ 18 km/h; below this GPS speed is too noisy
  minSamples: 30,
  maxResidual: 0.1, // g
  minCorrelation: 0.5,
  minExcitation: 0.06, // g of std-dev in expected lateral before correlation is meaningful
};

export const expectedLateral = (speed: number, yaw: number): number => (speed * yaw) / G0;

export function mountCheck(window: readonly MountSample[], cfg: MountCheckConfig = DEFAULT_MOUNT_CHECK): MountCheck {
  const m: number[] = [];
  const e: number[] = [];
  for (const s of window) {
    if (s.speed >= cfg.minSpeed && Number.isFinite(s.lat) && Number.isFinite(s.yaw)) {
      m.push(s.lat);
      e.push(expectedLateral(s.speed, s.yaw));
    }
  }
  const n = m.length;
  if (n < cfg.minSamples) return { status: 'insufficient', residualRms: 0, bias: 0, correlation: null, n };

  let bias = 0;
  for (let i = 0; i < n; i++) bias += m[i] - e[i];
  bias /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (m[i] - e[i] - bias) ** 2;
  const residualRms = Math.sqrt(ss / n);

  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const mm = mean(m), me = mean(e);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (m[i] - mm) * (e[i] - me);
    sxx += (m[i] - mm) ** 2;
    syy += (e[i] - me) ** 2;
  }
  const excited = Math.sqrt(syy / n) >= cfg.minExcitation;
  const correlation = excited && sxx > 0 ? sxy / Math.sqrt(sxx * syy) : null;

  const loose = residualRms > cfg.maxResidual || (correlation !== null && correlation < cfg.minCorrelation);
  return { status: loose ? 'loose' : 'ok', residualRms, bias, correlation, n };
}
