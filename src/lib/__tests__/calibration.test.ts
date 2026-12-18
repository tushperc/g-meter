import { describe, it, expect } from 'vitest';
import { analyseStill, zeroFromStill, estimateForward } from '../calibration';
import { AWKWARD, reading, trueUp, rng, gauss } from './synth';
import type { Vec3 } from '../vec3';

const n = gauss(rng(7));
const idle = (sd: number, count = 300): Vec3[] =>
  Array.from({ length: count }, () => {
    const r = reading(AWKWARD, 0, 0);
    return [r[0] + n() * sd, r[1] + n() * sd, r[2] + n() * sd];
  });

describe('zero step', () => {
  it('accepts an idling engine (0.1 m/s² jitter)', () => {
    const a = analyseStill(idle(0.1));
    expect(a.still).toBe(true);
    expect(a.plausible).toBe(true);
  });

  it('rejects a car that is moving or a phone being handled', () => {
    const z = zeroFromStill(idle(1.0), trueUp(AWKWARD));
    expect(z).toEqual({ ok: false, reason: 'moving' });
  });

  it('rejects too few samples and implausible gravity', () => {
    expect(zeroFromStill(idle(0.05, 5), null)).toEqual({ ok: false, reason: 'too-few-samples' });
    const tiny = Array.from({ length: 50 }, (): Vec3 => [0, 0, 2]);
    expect(zeroFromStill(tiny, null)).toEqual({ ok: false, reason: 'implausible' });
  });

  it('gravity estimate is accurate under noise', () => {
    const z = zeroFromStill(idle(0.15), trueUp(AWKWARD));
    if (!z.ok) throw new Error();
    const t = reading(AWKWARD, 0, 0);
    for (let i = 0; i < 3; i++) expect(z.mount.gravity[i]).toBeCloseTo(t[i], 1);
  });
});

describe('forward step', () => {
  const z = zeroFromStill(idle(0.05), trueUp(AWKWARD));
  if (!z.ok) throw new Error();
  const mount = z.mount;

  it('finds forward from a noisy braking ramp, ignoring the cruise before it', () => {
    const raw: Vec3[] = [];
    for (let i = 0; i < 300; i++) raw.push(reading(AWKWARD, n() * 0.03, n() * 0.03)); // cruising
    for (let i = 0; i < 100; i++) raw.push(reading(AWKWARD, -0.5 * Math.min(1, i / 30) + n() * 0.03, n() * 0.03));
    const f = estimateForward(raw, mount)!;
    expect(f).not.toBeNull();
    // forward should equal the phone's view of car +x
    const truth: Vec3 = [AWKWARD.x[0], AWKWARD.y[0], AWKWARD.z[0]];
    const c = f.forward[0] * truth[0] + f.forward[1] * truth[1] + f.forward[2] * truth[2];
    expect(c).toBeGreaterThan(0.995);
    expect(f.confidence).toBeGreaterThan(0.9);
    expect(f.peakG).toBeGreaterThan(0.45);
  });

  it('flips when GPS says the driver accelerated instead', () => {
    const raw = Array.from({ length: 60 }, () => reading(AWKWARD, 0.4, 0));
    const truth: Vec3 = [AWKWARD.x[0], AWKWARD.y[0], AWKWARD.z[0]];
    const asBrake = estimateForward(raw, mount)!;
    const asAccel = estimateForward(raw, mount, +4)!;
    const d = (v: Vec3) => v[0] * truth[0] + v[1] * truth[1] + v[2] * truth[2];
    expect(d(asBrake.forward)).toBeLessThan(-0.99);
    expect(d(asAccel.forward)).toBeGreaterThan(0.99);
    // GPS noise of +1 m/s is not enough to overrule "brake"
    expect(d(estimateForward(raw, mount, 1)!.forward)).toBeLessThan(-0.99);
  });

  it('returns null when nothing happened', () => {
    expect(estimateForward(idle(0.05), mount)).toBeNull();
  });
});
