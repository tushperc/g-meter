import { useRef } from 'react';
import type { DriveLive } from '../engine/controller';
import { compassPoint } from '../lib/heading';
import { SPILL_G } from '../lib/smoothness';
import { C, NUM_FONT, NUM_STRETCH, useCanvasSize, useFrame } from './hooks';
import { duration } from './format';

type Live = { lat: number; lon: number };

const sec = (s: number | null) => (s === null ? '–.–' : s.toFixed(1));
const int = (x: number | null) => (x === null ? '––' : String(Math.round(x)));
const sign = (x: number) => (x > 0.05 ? '+' : x < -0.05 ? '−' : '');

export function DrivePage({ d, live, reduced, active }: { d: DriveLive | null; live: Live; reduced: boolean; active: boolean }) {
  const x = d?.extras;
  return (
    <div className="drive">
      {/* Speed & heading */}
      <section className="panel p-speed" aria-label="Speed and heading">
        <div className="speed-dial">
          <SpeedArc kmh={d?.speedKmh ?? null} maxKmh={x?.maxSpeedKmh ?? 0} reduced={reduced} active={active} />
          <div className="speed-num"><b>{int(d?.speedKmh ?? null)}</b><span>km/h</span></div>
        </div>
          <div className="speed-side">
            <div><span>Max</span><b>{x ? Math.round(x.maxSpeedKmh) : '––'}</b></div>
            <div><span>Avg moving</span><b>{int(x?.avgMovingKmh ?? null)}</b></div>
            <div><span>Moving</span><b>{x ? duration(x.movingMs) : '0:00'}</b></div>
          </div>
        <HeadingTape deg={d?.headingDeg ?? null} reduced={reduced} active={active} />
      </section>

      {/* Smoothness */}
      <section className="panel p-smooth" aria-label="Smoothness">
        <h3>Smoothness</h3>
        <Cup live={live} reduced={reduced} active={active} />
        <div className="stat-big"><b>{int(d?.smoothNow ?? null)}</b><span>now</span></div>
        <dl className="mini">
          <div><dt>Trip</dt><dd>{int(x?.smoothScore ?? null)}</dd></div>
          <div><dt>Spills</dt><dd>{x?.spills ?? 0}</dd></div>
        </dl>
      </section>

      {/* Roll & pitch */}
      <section className="panel p-att" aria-label="Roll and pitch">
        <h3>Roll &amp; pitch</h3>
        <Attitude roll={d?.rollDeg ?? null} pitch={d?.pitchDeg ?? null} active={active} />
        <dl className="mini">
          <div><dt>Roll</dt><dd>{d?.rollDeg != null ? `${sign(d.rollDeg)}${Math.abs(d.rollDeg).toFixed(1)}°` : '––'}</dd></div>
          <div><dt>Grade</dt><dd>{d?.gradePct != null ? `${sign(d.gradePct)}${Math.abs(d.gradePct).toFixed(1)}%` : '––'}</dd></div>
          <div><dt>Max</dt><dd>{x ? `${x.maxRollDeg.toFixed(0)}° / ${x.maxGradePct.toFixed(0)}%` : '––'}</dd></div>
        </dl>
      </section>

      {/* Timers */}
      <section className="panel p-timers" aria-label="Performance timers">
        <h3>Timers <span className={`phase phase-${d?.phase ?? 'waiting'}`}>{phaseText(d)}</span></h3>
        <table className="timers">
          <thead><tr><th scope="col"></th><th scope="col">Last</th><th scope="col">Best</th></tr></thead>
          <tbody>
            <tr><th scope="row">0–60 km/h</th><td>{sec(d?.lastLaunch?.t60 ?? null)} s</td><td>{sec(x?.best.t60 ?? null)} s</td></tr>
            <tr><th scope="row">0–100 km/h</th><td>{sec(d?.lastLaunch?.t100 ?? null)} s</td><td>{sec(x?.best.t100 ?? null)} s</td></tr>
            <tr><th scope="row">402 m</th>
              <td>{sec(d?.lastLaunch?.qmTime ?? null)} s</td>
              <td>{sec(x?.best.qm ?? null)} s{x?.best.qmKmh ? <small> @{Math.round(x.best.qmKmh)}</small> : null}</td></tr>
            <tr><th scope="row">100–0 km/h</th><td>–</td><td>{x?.best.stop100 != null ? `${x.best.stop100.toFixed(0)} m` : '–'}</td></tr>
          </tbody>
        </table>
        <p className="last-stop">
          {d?.lastStop
            ? <>Last stop: <b>{Math.round(d.lastStop.fromKmh)}→{d.lastStop.toStop ? 0 : '…'}</b> km/h in <b>{d.lastStop.distM.toFixed(0)} m</b>, peak {d.lastStop.peakG.toFixed(2)} g</>
            : 'Stops from above 30 km/h are measured automatically.'}
        </p>
      </section>
    </div>
  );
}

function phaseText(d: DriveLive | null): string {
  if (!d) return 'Start a drive';
  switch (d.phase) {
    case 'armed': return 'Ready — go';
    case 'launch': return `Timing ${sec(d.launchElapsedS)} s`;
    case 'braking': return 'Measuring stop';
    default: return d.speedKmh !== null && d.speedKmh < 2 ? 'Hold still…' : 'Stop to arm';
  }
}

/**
 * Segmented 240° speed arc, like a digital cluster: lit segments up to the speed, a white
 * marker at the trip's max. The scale grows from 160 to 240 km/h once the car goes past 150.
 */
function SpeedArc({ kmh, maxKmh, reduced, active }: { kmh: number | null; maxKmh: number; reduced: boolean; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const shown = useRef(0);
  const vals = useRef({ kmh, maxKmh }); vals.current = { kmh, maxKmh };
  useFrame(() => {
    if (!active) return;
    const c = ref.current; const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const { kmh: v, maxKmh: vmax } = vals.current;
    const target = v ?? 0;
    shown.current = reduced ? target : shown.current + (target - shown.current) * 0.18;
    const scale = Math.max(vmax, target) > 150 ? 240 : 160;
    const SEG = 48, A0 = (150 * Math.PI) / 180, SWEEP = (240 * Math.PI) / 180;
    const r = Math.min(w / 2 - 8, h * 0.58), cx = w / 2, cy = h * 0.6;
    const thick = Math.max(10, r * 0.13);
    const lit = (shown.current / scale) * SEG;
    const gap = 0.012;
    for (let i = 0; i < SEG; i++) {
      const a0 = A0 + (i / SEG) * SWEEP + gap, a1 = A0 + ((i + 1) / SEG) * SWEEP - gap;
      const on = i < Math.floor(lit) || (i < lit && lit - i > 0.5);
      ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.arc(cx, cy, r - thick, a1, a0, true); ctx.closePath();
      if (on && v !== null) {
        // Brightness ramps along the lit arc; the leading segment glows.
        const lead = i >= Math.floor(lit) - 1;
        ctx.fillStyle = lead ? '#BDF5FF' : `rgba(63,224,255,${(0.45 + 0.55 * (i / Math.max(1, lit))).toFixed(3)})`;
        if (lead && !reduced) { ctx.shadowColor = C.cyan; ctx.shadowBlur = 14; }
      } else ctx.fillStyle = C.line;
      ctx.fill(); ctx.shadowBlur = 0;
    }
    // Scale ticks and numbers inside the arc
    ctx.fillStyle = C.faint; ctx.font = `600 ${NUM_STRETCH} 12px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const step = scale === 160 ? 20 : 40;
    for (let k = 0; k <= scale; k += step) {
      const a = A0 + (k / scale) * SWEEP;
      ctx.fillText(String(k), cx + Math.cos(a) * (r - thick - 14), cy + Math.sin(a) * (r - thick - 14));
    }
    // Trip max marker
    if (vmax > 1) {
      const a = A0 + Math.min(1, vmax / scale) * SWEEP;
      ctx.strokeStyle = C.text; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * (r + 5), cy + Math.sin(a) * (r + 5)); ctx.lineTo(cx + Math.cos(a) * (r - thick - 3), cy + Math.sin(a) * (r - thick - 3)); ctx.stroke();
    }
  }, reduced ? 250 : 33);
  return <canvas ref={ref} className="speed-arc" aria-hidden="true" />;
}

/** Aircraft-style heading tape: the strip slides under a fixed pointer. */
function HeadingTape({ deg, reduced, active }: { deg: number | null; reduced: boolean; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const shown = useRef<number | null>(null);
  useFrame(() => {
    if (!active) return;
    const c = ref.current; const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    // Ease towards the target the short way round, so the tape glides rather than jumps at 1 Hz.
    if (deg !== null) {
      if (shown.current === null || reduced) shown.current = deg;
      else { const diff = ((deg - shown.current + 540) % 360) - 180; shown.current = (shown.current + diff * 0.15 + 360) % 360; }
    }
    const hd = shown.current;
    const pxPerDeg = w / 120; // 120° visible
    const mid = w / 2;
    ctx.fillStyle = '#0B1017'; ctx.fillRect(0, 0, w, h);
    if (hd !== null) {
      for (let a = Math.floor((hd - 70) / 5) * 5; a <= hd + 70; a += 5) {
        const x = mid + (a - hd) * pxPerDeg;
        const n = ((a % 360) + 360) % 360;
        const major = n % 45 === 0;
        ctx.strokeStyle = major ? C.muted : n % 15 === 0 ? '#3E5163' : '#22303D';
        ctx.lineWidth = major ? 2 : 1;
        ctx.beginPath(); ctx.moveTo(x, h); ctx.lineTo(x, h - (major ? 16 : n % 15 === 0 ? 10 : 6)); ctx.stroke();
        if (major) {
          ctx.fillStyle = n === 0 ? C.red : C.text;
          ctx.font = `700 ${NUM_STRETCH} 15px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.fillText(compassPoint(n), x, 4);
        } else if (n % 15 === 0 && Math.abs(x - mid) > 40) { // keep clear of the readout box
          ctx.fillStyle = C.faint; ctx.font = `500 ${NUM_STRETCH} 12px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.fillText(String(n), x, 6);
        }
      }
    }
    // Fixed pointer with the numeric heading
    ctx.fillStyle = C.cyan;
    ctx.beginPath(); ctx.moveTo(mid - 7, h); ctx.lineTo(mid + 7, h); ctx.lineTo(mid, h - 10); ctx.closePath(); ctx.fill();
    ctx.fillStyle = C.bg; ctx.fillRect(mid - 24, 2, 48, 20);
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 1.5; ctx.strokeRect(mid - 24, 2, 48, 20);
    ctx.fillStyle = C.cyan; ctx.font = `700 ${NUM_STRETCH} 16px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(hd === null ? '–––' : String(Math.round(hd) % 360).padStart(3, '0'), mid, 12.5);
  }, reduced ? 250 : 33);
  return <canvas ref={ref} className="tape" role="img" aria-label={deg === null ? 'Heading unknown until moving' : `Heading ${compassPoint(deg)}, ${Math.round(deg)} degrees`} />;
}

/** A cup of water seen from behind: the surface tilts with lateral g and slops at 0.35 g. */
function Cup({ live, reduced, active }: { live: Live; reduced: boolean; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const tilt = useRef(0);
  const liveRef = useRef(live); liveRef.current = live;
  useFrame(() => {
    if (!active) return;
    const c = ref.current; const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const { lat, lon } = liveRef.current;
    const g = Math.hypot(lat, lon);
    // The water surface stays perpendicular to the felt force: tan(angle) = lateral g.
    // A turn LEFT pushes the water to the RIGHT wall (rises on the right).
    const target = Math.atan(Math.max(-0.8, Math.min(0.8, lat)));
    tilt.current += reduced ? target - tilt.current : (target - tilt.current) * 0.2;
    const cw = Math.min(w * 0.62, h * 0.72), ch = cw * 1.05;
    const cx = w / 2, top = (h - ch) / 2 + 4, bot = top + ch;
    const half = (y: number) => cw / 2 - ((y - top) / ch) * cw * 0.14; // tapered cup
    const level = top + ch * 0.3 + Math.abs(lon) * ch * 0.15; // fore/aft slosh (seen from behind) lowers the level a little
    const slope = Math.tan(tilt.current);
    // Water polygon, clipped to the cup.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - half(top), top); ctx.lineTo(cx + half(top), top); ctx.lineTo(cx + half(bot), bot); ctx.lineTo(cx - half(bot), bot); ctx.closePath();
    ctx.clip();
    const spill = g > SPILL_G;
    ctx.fillStyle = spill ? 'rgba(255,90,95,0.75)' : 'rgba(63,224,255,0.55)';
    ctx.beginPath();
    // Canvas y grows downwards: positive slope (left turn) lifts the right-hand side.
    ctx.moveTo(cx - cw, level + slope * cw);
    ctx.lineTo(cx + cw, level - slope * cw);
    ctx.lineTo(cx + cw, bot + 2); ctx.lineTo(cx - cw, bot + 2); ctx.closePath();
    ctx.fill();
    ctx.restore();
    // Cup outline
    ctx.strokeStyle = C.text; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(cx - half(top), top); ctx.lineTo(cx - half(bot), bot); ctx.lineTo(cx + half(bot), bot); ctx.lineTo(cx + half(top), top); ctx.stroke();
    // Handle
    ctx.beginPath(); ctx.arc(cx + half(top + ch * 0.45) + 6, top + ch * 0.45, ch * 0.18, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    if (spill) {
      ctx.fillStyle = C.red;
      const side = lat > 0 ? 1 : -1;
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(cx + side * (half(top) + 6 + i * 7), top - 6 + i * 9, 3, 0, Math.PI * 2); ctx.fill(); }
    }
  }, reduced ? 250 : 33);
  return <canvas ref={ref} className="cup" aria-hidden="true" />;
}

/** Car seen from behind (roll) and from the side (pitch). */
function Attitude({ roll, pitch, active }: { roll: number | null; pitch: number | null; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const vals = useRef({ roll, pitch }); vals.current = { roll, pitch };
  useFrame(() => {
    if (!active) return;
    const c = ref.current; const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const { roll: r, pitch: p } = vals.current;
    const cell = w / 2;
    const draw = (cx: number, angleDeg: number | null, kind: 'rear' | 'side') => {
      const cy = h * 0.52, s = Math.min(cell * 0.38, h * 0.36);
      // horizon line
      ctx.strokeStyle = '#22303D'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(cx - s * 1.3, cy + s * 0.55); ctx.lineTo(cx + s * 1.3, cy + s * 0.55); ctx.stroke(); ctx.setLineDash([]);
      ctx.save(); ctx.translate(cx, cy + s * 0.55);
      // Exaggerate small angles ×2 so 3° of body roll is visible; the number gives the truth.
      const a = ((angleDeg ?? 0) * 2 * Math.PI) / 180;
      ctx.rotate(kind === 'rear' ? a : -a);
      ctx.strokeStyle = angleDeg === null ? '#4A5866' : C.text; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.beginPath();
      if (kind === 'rear') {
        // rear view: body, cabin, wheels
        ctx.rect(-s, -s * 0.75, 2 * s, s * 0.5);
        ctx.moveTo(-s * 0.7, -s * 0.75); ctx.lineTo(-s * 0.5, -s * 1.2); ctx.lineTo(s * 0.5, -s * 1.2); ctx.lineTo(s * 0.7, -s * 0.75);
        ctx.stroke();
        ctx.fillStyle = angleDeg === null ? '#4A5866' : C.cyan;
        ctx.fillRect(-s * 0.95, -s * 0.25, s * 0.35, s * 0.25); ctx.fillRect(s * 0.6, -s * 0.25, s * 0.35, s * 0.25);
      } else {
        // side view, nose to the right
        ctx.moveTo(-s * 1.2, -s * 0.2); ctx.lineTo(-s * 1.2, -s * 0.65); ctx.lineTo(-s * 0.6, -s * 0.7); ctx.lineTo(-s * 0.3, -s * 1.1);
        ctx.lineTo(s * 0.45, -s * 1.1); ctx.lineTo(s * 0.8, -s * 0.7); ctx.lineTo(s * 1.25, -s * 0.6); ctx.lineTo(s * 1.25, -s * 0.2); ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = angleDeg === null ? '#4A5866' : C.cyan;
        for (const wx of [-s * 0.7, s * 0.75]) { ctx.beginPath(); ctx.arc(wx, -s * 0.15, s * 0.2, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.restore();
      ctx.fillStyle = C.faint; ctx.font = `600 ${NUM_STRETCH} 12px ${NUM_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(kind === 'rear' ? 'ROLL' : 'PITCH', cx, h - 1);
    };
    draw(cell / 2, r, 'rear');
    draw(cell * 1.5, p, 'side');
  }, 100);
  return <canvas ref={ref} className="att" aria-hidden="true" />;
}
