import { useEffect, useRef } from 'react';
import { HARD_G } from '../lib/stats';
import type { TripSummary } from '../engine/controller';
import type { Pt } from '../lib/track';
import { duration, km } from './format';
import { C } from './hooks';

export function Summary({ trip, path, onExport, onClose, canExport, exportLabel = 'Export CSV' }: {
  trip: TripSummary; path: readonly Pt[]; onExport: () => void; onClose: () => void; canExport: boolean; exportLabel?: string;
}) {
  const s = trip.base, x = trip.extras;
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Start at the top: showModal would otherwise focus (and scroll to) the first button at the bottom.
    title.current?.focus();
    d?.scrollTo(0, 0);
  }, []);
  const pk = s.peaks;
  return (
    <dialog ref={ref} className="summary" aria-labelledby="sum-title" onClose={onClose} onCancel={onClose}>
      <header>
        <h2 id="sum-title" ref={title} tabIndex={-1}>Drive summary</h2>
        <p className="sum-sub">{duration(s.durationMs)} · {km(s.distanceM)} km · moving {duration(x.movingMs)}</p>
      </header>

      {/* Peaks laid out like the friction circle: accel up, brake down, left and right */}
      <div className="cross" role="list" aria-label="Peak g in each direction">
        <div className="cross-cell c-top" role="listitem"><span className="k">Accel</span><span className="v">{pk.accel.toFixed(2)}</span></div>
        <div className="cross-cell c-left" role="listitem"><span className="k">Left</span><span className="v">{pk.left.toFixed(2)}</span></div>
        <div className="cross-mid" aria-hidden="true"><span>g</span></div>
        <div className="cross-cell c-right" role="listitem"><span className="k">Right</span><span className="v">{pk.right.toFixed(2)}</span></div>
        <div className="cross-cell c-bottom" role="listitem"><span className="k">Brake</span><span className="v">{pk.brake.toFixed(2)}</span></div>
      </div>

      {path.length > 1 && <PathThumb pts={path} />}

      <dl className="sum-rows">
        <div><dt>Max / avg speed</dt><dd>{Math.round(x.maxSpeedKmh)}<small> / {x.avgMovingKmh !== null ? Math.round(x.avgMovingKmh) : '–'} km/h</small></dd></div>
        <div><dt>Smoothness</dt><dd>{x.smoothScore ?? '–'}<small> /100 · {x.spills} spill{x.spills === 1 ? '' : 's'}</small></dd></div>
        <div><dt>Best 0–100 · 402 m</dt><dd>{x.best.t100 !== null ? `${x.best.t100.toFixed(1)} s` : '–'}<small> · {x.best.qm !== null ? `${x.best.qm.toFixed(1)} s` : '–'}</small></dd></div>
        <div><dt>Max roll · grade</dt><dd>{x.maxRollDeg.toFixed(0)}°<small> · {x.maxGradePct.toFixed(0)}%</small></dd></div>
        <div><dt>Bumps over 0.5 g</dt><dd>{s.bumps}{s.bumpsPerKm !== null && <small> · {s.bumpsPerKm.toFixed(1)}/km</small>}</dd></div>
        <div><dt>Time above {HARD_G} g</dt><dd>{duration(s.timeAboveMs)}<small> · {(s.timeAboveFraction * 100).toFixed(0)}%</small></dd></div>
        <div><dt>Max combined</dt><dd>{s.maxCombined.toFixed(2)} g</dd></div>
      </dl>

      <div className="sheet-actions">
        <button className="btn" onClick={onExport} disabled={!canExport}>{exportLabel}</button>
        <button className="btn btn-primary" onClick={() => ref.current?.close()}>Done</button>
      </div>
    </dialog>
  );
}

/** North-up thumbnail of the route. */
function PathThumb({ pts }: { pts: readonly Pt[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // The dialog opens in the parent's effect, after this one: wait a frame so the canvas has a size.
    const id = requestAnimationFrame(() => draw(ref.current, pts));
    return () => cancelAnimationFrame(id);
  }, [pts]);
  return <canvas ref={ref} className="sum-path" role="img" aria-label="Map of the route driven, north up" />;
}

function draw(c: HTMLCanvasElement | null, pts: readonly Pt[]) {
    if (!c) return;
    const r = c.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    c.width = r.width * dpr; c.height = r.height * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
    const pad = 14, k = Math.min((r.width - 2 * pad) / Math.max(1, maxX - minX), (r.height - 2 * pad) / Math.max(1, maxY - minY));
    const ox = (r.width - (maxX - minX) * k) / 2, oy = (r.height - (maxY - minY) * k) / 2;
    const X = (p: Pt) => ox + (p.x - minX) * k, Y = (p: Pt) => r.height - oy - (p.y - minY) * k;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = C.amber; ctx.lineWidth = 3;
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p)))); ctx.stroke();
    ctx.strokeStyle = C.text; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(X(pts[0]), Y(pts[0]), 5, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = C.amber; ctx.beginPath(); ctx.arc(X(pts[pts.length - 1]), Y(pts[pts.length - 1]), 5, 0, Math.PI * 2); ctx.fill();
}
