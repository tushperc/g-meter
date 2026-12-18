import { useRef, useState } from 'react';
import type { Pipeline } from '../lib/pipeline';
import { project, niceDistance, type Pt } from '../lib/track';
import { compassPoint } from '../lib/heading';
import { C, NUM_FONT, NUM_STRETCH, useCanvasSize, useFrame } from './hooks';

type Mode = 'heading' | 'north';
/** Radius of the outer range ring, in metres. 0 = fit the whole trip. */
const ZOOMS = [150, 300, 600, 1200, 2500, 5000, 10000, 25000, 0];
const KEY = 'g-meter/path/v1';

function loadPrefs(): { mode: Mode; zoom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { mode: v.mode === 'north' ? 'north' : 'heading', zoom: ZOOMS.includes(v.zoom) ? v.zoom : 600 };
  } catch { return { mode: 'heading', zoom: 600 }; }
}

const fmtDist = (m: number) => (m >= 1000 ? `${+(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);

/**
 * Path HUD: the GPS trail with an arrow at the car. Range rings echo the friction circle.
 * Heading-up keeps the arrow pointing up and turns the world (like car navigation);
 * north-up keeps north at the top and turns the arrow.
 */
export function PathView({ pipeline, reduced, speedKmh, headingDeg, distanceM, active }: {
  pipeline: Pipeline | null; reduced: boolean; speedKmh: number | null; headingDeg: number | null; distanceM: number; active: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const [prefs, setPrefs] = useState(loadPrefs);
  const save = (p: { mode: Mode; zoom: number }) => {
    setPrefs(p);
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ }
  };
  const zi = ZOOMS.indexOf(prefs.zoom);

  useFrame(() => {
    if (!active) return;
    const c = ref.current;
    const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const pts = pipeline?.track.pts ?? [];
    const car: Pt | null = pipeline?.track.last ?? null;
    const heading = pipeline?.heading.deg ?? 0;
    const mode = prefs.mode;
    // Heading-up: the trail is behind the car, so sit the car in the upper third and let the trail hang below it.
    const anchor = mode === 'heading' ? { x: w / 2, y: h * 0.38 } : { x: w / 2, y: h / 2 };
    const maxR = Math.min(w, h) * 0.46;

    // Scale: either a fixed range or fit the whole trip.
    let rangeM = prefs.zoom;
    let center = car ?? { x: 0, y: 0 };
    let anchorPx = anchor;
    if (rangeM === 0) {
      const b = pipeline?.track.bounds();
      if (b) {
        center = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
        rangeM = Math.max(100, Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 * 1.1);
      } else rangeM = 600;
      anchorPx = { x: w / 2, y: h / 2 };
    }
    const scale = maxR / rangeM;
    const fit = prefs.zoom === 0;
    const effMode: Mode = fit ? 'north' : mode; // a whole-trip overview is always north-up
    const P = (p: Pt) => project(p, center, anchorPx, scale, effMode, heading);

    // Range rings around the car (or the trip centre when fitting)
    const ringM = niceDistance(rangeM / 2);
    ctx.lineWidth = 1;
    for (let k = 1; k * ringM <= rangeM * 1.6; k++) {
      ctx.strokeStyle = k % 2 ? '#18222D' : '#2B3949';
      ctx.setLineDash([2, 5]);
      ctx.beginPath(); ctx.arc(anchorPx.x, anchorPx.y, k * ringM * scale, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = `500 ${NUM_STRETCH} 12px ${NUM_FONT}`;
    ctx.fillStyle = C.faint;
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(fmtDist(ringM), anchorPx.x + ringM * scale * 0.7071 + 4, anchorPx.y - ringM * scale * 0.7071 - 2);

    if (pts.length > 1) {
      // Whole trail, muted; the most recent ~150 points in amber, brightening towards the car.
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = '#4E6274'; ctx.lineWidth = 3;
      ctx.beginPath();
      pts.forEach((p, i) => { const q = P(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      ctx.stroke();
      const recent = Math.min(pts.length - 1, 150);
      for (let i = pts.length - recent; i < pts.length; i++) {
        const a = P(pts[i - 1]), b = P(pts[i]);
        const f = 1 - (pts.length - 1 - i) / recent;
        ctx.strokeStyle = `rgba(63,224,255,${(0.25 + 0.75 * f).toFixed(3)})`;
        ctx.lineWidth = 3 + 2 * f;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      // Start marker
      const s0 = P(pts[0]);
      ctx.strokeStyle = C.text; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s0.x, s0.y, 6, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = C.muted; ctx.font = `600 ${NUM_STRETCH} 12px ${NUM_FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText('START', s0.x + 10, s0.y);
    }

    // The car: an arrow. In heading-up it always points up; in north-up it points along the heading.
    if (car) {
      const q = P(car);
      const ang = effMode === 'heading' ? 0 : (heading * Math.PI) / 180;
      ctx.save();
      ctx.translate(q.x, q.y); ctx.rotate(ang);
      if (!reduced) { ctx.fillStyle = 'rgba(63,224,255,0.16)'; ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill(); }
      ctx.beginPath();
      ctx.moveTo(0, -18); ctx.lineTo(12, 13); ctx.lineTo(0, 6); ctx.lineTo(-12, 13); ctx.closePath();
      ctx.fillStyle = C.cyan; ctx.fill();
      ctx.strokeStyle = C.bg; ctx.lineWidth = 2; ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = C.muted; ctx.font = `500 16px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(pipeline ? 'Waiting for GPS…' : 'Start a drive to draw your path', w / 2, h / 2);
    }

    // North pointer, top-right: rotates in heading-up mode.
    const nx = w - 30, ny = 30;
    const na = effMode === 'heading' ? (-heading * Math.PI) / 180 : 0;
    ctx.save(); ctx.translate(nx, ny); ctx.rotate(na);
    ctx.strokeStyle = '#2B3949'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, 19, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(5, -3); ctx.lineTo(-5, -3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = C.text; ctx.font = `700 ${NUM_STRETCH} 13px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, 6);
    ctx.restore();
  }, reduced ? 250 : 33);

  const label = `Path view, ${prefs.zoom === 0 ? 'whole trip' : `${fmtDist(prefs.zoom)} range`}, ${prefs.mode === 'heading' ? 'heading up' : 'north up'}. ${
    headingDeg !== null ? `Heading ${compassPoint(headingDeg)} ${Math.round(headingDeg)} degrees.` : ''} Distance ${fmtDist(distanceM)}.`;

  return (
    <div className="path">
      <div className="path-map" role="img" aria-label={label}>
        <canvas ref={ref} className="path-canvas" aria-hidden="true" />
      </div>
      <div className="path-readout" aria-hidden="true">
        <div><b>{speedKmh !== null ? Math.round(speedKmh) : '––'}</b><span>km/h</span></div>
        <div><b>{headingDeg !== null ? compassPoint(headingDeg) : '––'}</b><span>{headingDeg !== null ? `${String(Math.round(headingDeg) % 360).padStart(3, '0')}°` : 'heading'}</span></div>
        <div><b>{fmtDist(distanceM).split(' ')[0]}</b><span>{fmtDist(distanceM).split(' ')[1]}</span></div>
      </div>
      <div className="path-tools">
        <button className="btn btn-sm" onClick={() => save({ ...prefs, mode: prefs.mode === 'heading' ? 'north' : 'heading' })}
          aria-label={`Orientation: ${prefs.mode === 'heading' ? 'heading up' : 'north up'}. Switch.`} disabled={prefs.zoom === 0}>
          {prefs.mode === 'heading' ? 'Heading ↑' : 'North ↑'}
        </button>
        <div className="zoom" role="group" aria-label="Zoom">
          <button className="btn btn-sm" aria-label="Zoom in" disabled={zi <= 0} onClick={() => save({ ...prefs, zoom: ZOOMS[Math.max(0, zi - 1)] })}>+</button>
          <span className="zoom-val" aria-live="polite">{prefs.zoom === 0 ? 'Trip' : fmtDist(prefs.zoom)}</span>
          <button className="btn btn-sm" aria-label="Zoom out" disabled={zi >= ZOOMS.length - 1} onClick={() => save({ ...prefs, zoom: ZOOMS[Math.min(ZOOMS.length - 1, zi + 1)] })}>−</button>
        </div>
        <button className="btn btn-sm" aria-pressed={prefs.zoom === 0} onClick={() => save({ ...prefs, zoom: prefs.zoom === 0 ? 600 : 0 })}>
          {prefs.zoom === 0 ? 'Follow' : 'Whole trip'}
        </button>
      </div>
    </div>
  );
}
