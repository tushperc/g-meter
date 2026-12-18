import { describe, it, expect } from 'vitest';
import { Track, toLocal, makeOrigin, bearing, simplify, project, niceDistance, haversine } from '../track';

describe('track projection', () => {
  const o = makeOrigin(51.5, -0.12);
  it('local metres agree with great-circle distance', () => {
    const p = toLocal(o, 51.6, 0.05);
    expect(Math.hypot(p.x, p.y) / haversine(51.5, -0.12, 51.6, 0.05)).toBeCloseTo(1, 2);
    const n = toLocal(o, 51.501, -0.12);
    expect(n.x).toBeCloseTo(0, 6);
    expect(n.y).toBeCloseTo(111.2, 0);
  });
  it('bearing is compass-style', () => {
    expect(bearing({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(0, 9);
    expect(bearing({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(90, 9);
    expect(bearing({ x: 0, y: 0 }, { x: -10, y: -10 })).toBeCloseTo(225, 9);
  });
});

describe('Track', () => {
  it('skips poor fixes and points closer than the spacing', () => {
    const t = new Track();
    expect(t.add(51.5, 0, 5)).toBe(true);
    expect(t.add(51.50001, 0, 5)).toBe(false); // 1.1 m
    expect(t.add(51.5001, 0, 80)).toBe(false); // bad accuracy
    expect(t.add(51.5001, 0, 5)).toBe(true);
    expect(t.pts.length).toBe(2);
  });

  it('a 3-hour drive stays bounded and keeps its shape', () => {
    const t = new Track({ minSpacingM: 4, maxAccuracyM: 30, maxPoints: 3000, recentKeep: 200 });
    // 10 800 fixes at 25 m/s along a big wiggly route
    let lat = 51.5, lon = -0.12, h = 0;
    for (let i = 0; i < 10800; i++) {
      h += 0.02 * Math.sin(i / 300);
      lat += (25 * Math.cos(h)) / 111195;
      lon += (25 * Math.sin(h)) / (111195 * Math.cos((lat * Math.PI) / 180));
      t.add(lat, lon, 5);
    }
    expect(t.pts.length).toBeLessThanOrEqual(3000);
    expect(t.compactions).toBeGreaterThan(0);
    // the last point is exact
    const end = toLocal(t.origin!, lat, lon);
    expect(t.last!.x).toBeCloseTo(end.x, 6);
    // overall extent preserved within a few metres
    const b = t.bounds()!;
    expect(b.maxX - b.minX).toBeGreaterThan(1000);
  });
});

describe('simplify', () => {
  it('drops collinear points and keeps corners', () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0 }));
    const L = [...line, ...Array.from({ length: 50 }, (_, i) => ({ x: 49, y: i + 1 }))];
    const s = simplify(L, 0.5);
    expect(s).toEqual([{ x: 0, y: 0 }, { x: 49, y: 0 }, { x: 49, y: 50 }]);
  });
});

describe('project', () => {
  const c = { x: 100, y: 100 }, a = { x: 200, y: 300 };
  it('north-up: north is up the screen', () => {
    const p = project({ x: 100, y: 110 }, c, a, 2, 'north', 77);
    expect(p).toEqual({ x: 200, y: 280 });
  });
  it('heading-up: the point ahead is straight up, whatever the heading', () => {
    for (const h of [0, 45, 90, 200, 315]) {
      const r = (h * Math.PI) / 180;
      const ahead = { x: c.x + 10 * Math.sin(r), y: c.y + 10 * Math.cos(r) };
      const p = project(ahead, c, a, 1, 'heading', h);
      expect(p.x).toBeCloseTo(200, 9);
      expect(p.y).toBeCloseTo(290, 9);
      // and something to the right of travel is right on screen
      const right = { x: c.x + 10 * Math.sin(r + Math.PI / 2), y: c.y + 10 * Math.cos(r + Math.PI / 2) };
      expect(project(right, c, a, 1, 'heading', h).x).toBeCloseTo(210, 9);
    }
  });
  it('nice scale-bar lengths', () => {
    expect([0.9, 1.6, 3, 4, 8, 140, 7000].map(niceDistance)).toEqual([1, 2, 2, 5, 10, 100, 5000]);
  });
});
