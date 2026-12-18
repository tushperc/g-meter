/**
 * The driven path: GPS fixes projected to a flat local map in metres
 * (x east, y north, equirectangular around the first fix — accurate to well under 1%
 * over a few hundred km), thinned so a long drive stays cheap to store and draw.
 */
import { haversine } from './geo';

export interface Pt { x: number; y: number }
export interface Origin { lat: number; lon: number; cosLat: number }

const R = 6371008.8;
export const makeOrigin = (lat: number, lon: number): Origin => ({ lat, lon, cosLat: Math.cos((lat * Math.PI) / 180) });

export function toLocal(o: Origin, lat: number, lon: number): Pt {
  return {
    x: ((lon - o.lon) * Math.PI / 180) * R * o.cosLat,
    y: ((lat - o.lat) * Math.PI / 180) * R,
  };
}

/** Compass bearing from a to b in degrees (0 = north, clockwise). */
export function bearing(a: Pt, b: Pt): number {
  return ((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360;
}

/** Perpendicular distance from p to segment ab. */
function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Ramer–Douglas–Peucker simplification (iterative, so a 20k-point track can't blow the stack). */
export function simplify(pts: readonly Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let max = 0, idx = -1;
    for (let k = i + 1; k < j; k++) {
      const d = segDist(pts[k], pts[i], pts[j]);
      if (d > max) { max = d; idx = k; }
    }
    if (idx >= 0 && max > eps) { keep[idx] = 1; stack.push([i, idx], [idx, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}

export interface TrackConfig { minSpacingM: number; maxAccuracyM: number; maxPoints: number; recentKeep: number }
export const DEFAULT_TRACK: TrackConfig = { minSpacingM: 4, maxAccuracyM: 30, maxPoints: 12000, recentKeep: 400 };

export class Track {
  origin: Origin | null = null;
  pts: Pt[] = [];
  /** Total simplification passes (each one coarser), for tests/diagnostics. */
  compactions = 0;
  constructor(readonly cfg: TrackConfig = DEFAULT_TRACK) {}

  /** Add a fix. Returns true if a point was appended. */
  add(lat: number, lon: number, accuracy: number): boolean {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || accuracy > this.cfg.maxAccuracyM) return false;
    if (!this.origin) this.origin = makeOrigin(lat, lon);
    const p = toLocal(this.origin, lat, lon);
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < this.cfg.minSpacingM) return false;
    this.pts.push(p);
    if (this.pts.length > this.cfg.maxPoints) this.compact();
    return true;
  }

  /** Simplify everything except the most recent stretch, with a tolerance that grows each pass. */
  private compact() {
    this.compactions++;
    const keep = this.cfg.recentKeep;
    const old = this.pts.slice(0, -keep);
    const eps = 2 * 2 ** (this.compactions - 1);
    this.pts = [...simplify(old, eps), ...this.pts.slice(-keep)];
  }

  get last(): Pt | null { return this.pts[this.pts.length - 1] ?? null; }

  bounds(): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (!this.pts.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of this.pts) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  }
}

/**
 * Map a local point to screen pixels.
 * north-up: north is screen-up. heading-up: the direction of travel is screen-up.
 * `anchor` is where `center` lands on screen; `scale` is pixels per metre.
 */
export function project(p: Pt, center: Pt, anchor: Pt, scale: number, mode: 'north' | 'heading', headingDeg: number): Pt {
  const dx = p.x - center.x, dy = p.y - center.y;
  if (mode === 'north') return { x: anchor.x + dx * scale, y: anchor.y - dy * scale };
  const h = (headingDeg * Math.PI) / 180;
  // Rotate the world anticlockwise by the heading so the travel direction points up.
  const rx = dx * Math.cos(h) - dy * Math.sin(h);
  const ry = dx * Math.sin(h) + dy * Math.cos(h);
  return { x: anchor.x + rx * scale, y: anchor.y - ry * scale };
}

/** A "nice" scale-bar length (1, 2, 5 × 10^n metres) near `targetM`. */
export function niceDistance(targetM: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1e-9, targetM)));
  const f = targetM / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

export { haversine };
