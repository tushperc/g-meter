import { G0, type Vec3, mean, norm, sub, scale, reject, normalize, dot } from './vec3';
import { type Mount, buildFrame, provisionalForward, detectAccelSign } from './frame';

export interface StillAnalysis {
  /** Mean raw reading, m/s², as reported. */
  gravityRaw: Vec3;
  /** RMS deviation from the mean, m/s². */
  noise: number;
  still: boolean;
  /** |g| within a sane range for a resting phone. */
  plausible: boolean;
}

/** Max RMS jitter (m/s²) we accept as "still". Idling engines sit around 0.05–0.15. */
export const STILL_NOISE_LIMIT = 0.35;

export function analyseStill(samples: readonly Vec3[]): StillAnalysis {
  if (samples.length < 10) {
    return { gravityRaw: [0, 0, 0], noise: Infinity, still: false, plausible: false };
  }
  const m = mean(samples);
  let ss = 0;
  for (const s of samples) { const d = sub(s, m); ss += dot(d, d); }
  const noise = Math.sqrt(ss / samples.length);
  const mag = norm(m);
  return { gravityRaw: m, noise, still: noise < STILL_NOISE_LIMIT, plausible: mag > 8.3 && mag < 11.3 };
}

export type ZeroResult =
  | { ok: true; mount: Mount; signSource: 'orientation' | 'default' | 'manual' }
  | { ok: false; reason: 'too-few-samples' | 'moving' | 'implausible' };

/**
 * Step 1 of calibration: the car is stationary and the phone is in its holder.
 * Records the gravity vector (which is also the "up" axis) and a provisional forward axis.
 * @param orientationUp  up vector from DeviceOrientation beta/gamma, if available, to detect the sign convention
 * @param manualSign     user override (Settings → "Flip left/right")
 */
export function zeroFromStill(
  samples: readonly Vec3[],
  orientationUp: Vec3 | null,
  manualSign?: 1 | -1,
): ZeroResult {
  const a = analyseStill(samples);
  if (samples.length < 10) return { ok: false, reason: 'too-few-samples' };
  if (!a.still) return { ok: false, reason: 'moving' };
  if (!a.plausible) return { ok: false, reason: 'implausible' };

  let accelSign: 1 | -1 = 1;
  let signSource: 'orientation' | 'default' | 'manual' = 'default';
  if (manualSign) {
    accelSign = manualSign;
    signSource = 'manual';
  } else if (orientationUp) {
    const s = detectAccelSign(a.gravityRaw, orientationUp);
    if (s) { accelSign = s; signSource = 'orientation'; }
  }
  const gravity = scale(a.gravityRaw, accelSign);
  const frame = buildFrame(gravity, provisionalForward(gravity));
  return { ok: true, mount: { frame, gravity, accelSign }, signSource };
}

export interface ForwardEstimate {
  forward: Vec3;
  /** 0..1 — how consistently the selected samples point the same way. */
  confidence: number;
  /** Peak horizontal deceleration seen, in g. */
  peakG: number;
  samplesUsed: number;
}

/** Horizontal acceleration (g) a sample must exceed to count as part of the braking event. */
export const BRAKE_THRESHOLD_G = 0.12;

/**
 * Step 2 of calibration: drive straight and brake firmly.
 * Takes raw readings recorded during the manoeuvre, removes gravity, keeps the horizontal part,
 * and averages the samples above the threshold. Braking pushes the car's acceleration backwards,
 * so forward is the opposite of that mean. If GPS says speed went *up* over the event, the driver
 * accelerated instead of braking, and the sign flips.
 */
export function estimateForward(
  raw: readonly Vec3[],
  mount: Mount,
  speedChange: number | null = null,
): ForwardEstimate | null {
  const up = mount.frame.up;
  const picked: Vec3[] = [];
  let peak = 0;
  for (const r of raw) {
    const h = reject(sub(scale(r, mount.accelSign), mount.gravity), up);
    const g = norm(h) / G0;
    if (g >= BRAKE_THRESHOLD_G) {
      picked.push(h);
      if (g > peak) peak = g;
    }
  }
  if (picked.length < 8) return null;
  const m = mean(picked);
  const unitMean = mean(picked.map((p) => normalize(p)));
  const confidence = norm(unitMean);
  if (norm(m) < 1e-6) return null;
  // Only overrule the user's "brake" instruction on a clear rise in GPS speed.
  const sign = speedChange !== null && speedChange > 1.5 ? 1 : -1;
  return { forward: scale(normalize(m), sign), confidence, peakG: peak, samplesUsed: picked.length };
}

/** Apply a forward estimate to a mount (keeps gravity and sign, re-derives left). */
export function withForward(mount: Mount, forward: Vec3): Mount {
  return { ...mount, frame: buildFrame(mount.frame.up, forward) };
}
