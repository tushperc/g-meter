import { describe, it, expect } from 'vitest';
import { updatePeaks, emptyPeaks, peaksOf } from '../peaks';
import { lowpass } from '../filter';

describe('peaks', () => {
  it('tracks each direction separately as positive magnitudes', () => {
    const p = peaksOf([
      { lat: 0.2, lon: 0.1 },
      { lat: -0.55, lon: -0.3 },
      { lat: 0.48, lon: 0.25 },
      { lat: -0.1, lon: -0.82 },
    ]);
    expect(p).toEqual({ left: 0.48, right: 0.55, accel: 0.25, brake: 0.82 });
  });

  it('returns the same object when nothing changed', () => {
    const p = updatePeaks(emptyPeaks(), 0.3, -0.2);
    expect(updatePeaks(p, 0.1, -0.1)).toBe(p);
    expect(updatePeaks(p, 0.31, -0.1)).not.toBe(p);
  });

  it('ignores non-finite input', () => {
    const p = emptyPeaks();
    expect(updatePeaks(p, NaN, 1)).toBe(p);
    expect(updatePeaks(p, Infinity, 0)).toBe(p);
  });

  it('a one-sample pothole spike does not become a record corner once filtered', () => {
    const fs = 100;
    const lat = Array.from({ length: 300 }, (_, i) => (i === 150 ? 1.5 : 0.2));
    const raw = peaksOf(lat.map((l) => ({ lat: l, lon: 0 })));
    const filtered = peaksOf(lowpass(lat, 5, fs).map((l) => ({ lat: l, lon: 0 })));
    expect(raw.left).toBe(1.5);
    expect(filtered.left).toBeLessThan(0.4);
  });
});
