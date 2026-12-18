import { useRef } from 'react';
import type { Pipeline } from '../lib/pipeline';
import { C, NUM_FONT, NUM_STRETCH, useCanvasSize, useFrame } from './hooks';

const MAX_G = 1.25; // dot clamps here; the outer ring is 1 g
const SECTORS = 72; // 5° bins for the g-g envelope

/**
 * The g-g diagram. Screen up = accelerating, down = braking, left = turning left.
 * Layers: rings and axes · the session's grip envelope (max g reached in every direction)
 * · peak ticks on each axis · the 3 s trail · the live dot.
 */
export function FrictionCircle({ pipeline, running, reduced, active = true }: { pipeline: Pipeline | null; running: boolean; reduced: boolean; active?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);
  const env = useRef({ p: null as Pipeline | null, epoch: -1, lastT: -Infinity, bins: new Float32Array(SECTORS) });
  const bg = useRef<{ canvas: HTMLCanvasElement; version: number } | null>(null);

  useFrame(() => {
    if (!active) return; // off-screen page: save the battery
    const c = ref.current;
    const { w, h, dpr, version } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    const s = Math.min(w, h);
    const cx = w / 2, cy = h / 2;
    // 1 g ring radius: leave room for the 1.25 g bezel (+6 px) and the axis labels outside it.
    const R = (s / 2 - 14 - Math.max(22, s * 0.06)) / MAX_G;
    const px = (lat: number) => cx - lat * R; // lat > 0 = left
    const py = (lon: number) => cy - lon * R; // lon > 0 = accelerating = up

    if (!bg.current || bg.current.version !== version) bg.current = { canvas: drawStatic(w, h, dpr, cx, cy, R), version };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(bg.current.canvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const p = pipeline;
    // --- envelope -------------------------------------------------------
    const e = env.current;
    if (e.p !== p || (p && e.epoch !== p.peaksEpoch)) {
      e.p = p; e.epoch = p?.peaksEpoch ?? -1; e.lastT = -Infinity; e.bins.fill(0);
    }
    if (p) {
      const tr = p.trail;
      for (let i = 0; i < tr.size; i++) {
        const t = tr.get(0, i);
        if (t <= e.lastT) continue;
        const lat = tr.get(1, i), lon = tr.get(2, i);
        const g = Math.min(MAX_G, Math.hypot(lat, lon));
        if (g < 0.05) continue;
        const a = Math.atan2(lon, -lat); // screen angle
        const k = ((Math.round((a / (2 * Math.PI)) * SECTORS) % SECTORS) + SECTORS) % SECTORS;
        if (g > e.bins[k]) e.bins[k] = g;
      }
      if (tr.size) e.lastT = tr.last(0);
    }
    if (e.bins.some((b) => b > 0)) {
      // Smooth across empty neighbours so the envelope reads as a shape, not spokes.
      ctx.beginPath();
      for (let k = 0; k <= SECTORS; k++) {
        const i = k % SECTORS;
        const g = Math.max(e.bins[i], 0.6 * Math.max(e.bins[(i + 1) % SECTORS], e.bins[(i + SECTORS - 1) % SECTORS]));
        const a = (i / SECTORS) * 2 * Math.PI;
        const x = cx + Math.cos(a) * g * R, y = cy - Math.sin(a) * g * R;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(63,224,255,0.07)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(63,224,255,0.45)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    if (!p) { drawDot(ctx, cx, cy, false); return; }

    // --- peak ticks on the axes ------------------------------------------
    const pk = p.peaks;
    ctx.fillStyle = C.text;
    const tick = (x: number, y: number, horiz: boolean) => {
      ctx.beginPath();
      if (horiz) { ctx.rect(x - 1.5, y - 7, 3, 14); } else { ctx.rect(x - 7, y - 1.5, 14, 3); }
      ctx.fill();
    };
    if (pk.left > 0.02) tick(px(Math.min(MAX_G, pk.left)), cy, true);
    if (pk.right > 0.02) tick(px(-Math.min(MAX_G, pk.right)), cy, true);
    if (pk.accel > 0.02) tick(cx, py(Math.min(MAX_G, pk.accel)), false);
    if (pk.brake > 0.02) tick(cx, py(-Math.min(MAX_G, pk.brake)), false);

    // --- 3 s trail ------------------------------------------------------
    const tr = p.trail;
    if (tr.size > 1) {
      const now = tr.last(0);
      const win = p.trailWindowMs;
      ctx.lineCap = 'round';
      let prevX = NaN, prevY = NaN;
      for (let i = 0; i < tr.size; i++) {
        const t = tr.get(0, i);
        const age = now - t;
        if (age > win) continue;
        const { x, y } = clampXY(px(tr.get(1, i)), py(tr.get(2, i)), cx, cy, MAX_G * R);
        if (!Number.isNaN(prevX)) {
          const f = 1 - age / win;
          ctx.strokeStyle = reduced ? 'rgba(63,224,255,0.35)' : `rgba(63,224,255,${(0.05 + 0.6 * f * f).toFixed(3)})`;
          ctx.lineWidth = reduced ? 2 : 1 + 3 * f;
          ctx.beginPath(); ctx.moveTo(prevX, prevY); ctx.lineTo(x, y); ctx.stroke();
        }
        prevX = x; prevY = y;
      }
    }
    const { x, y } = clampXY(px(p.lat), py(p.lon), cx, cy, MAX_G * R);
    drawDot(ctx, x, y, running);
  }, reduced ? 100 : 0);

  return <canvas ref={ref} className="circle-canvas" aria-hidden="true" />;
}

function clampXY(x: number, y: number, cx: number, cy: number, r: number) {
  const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
  return d <= r ? { x, y } : { x: cx + (dx / d) * r, y: cy + (dy / d) * r };
}

function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, live: boolean) {
  ctx.save();
  if (live) {
    ctx.fillStyle = 'rgba(63,224,255,0.18)';
    ctx.beginPath(); ctx.arc(x, y, 18, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = live ? C.cyan : C.off;
  if (live) { ctx.shadowColor = C.cyan; ctx.shadowBlur = 14; }
  ctx.beginPath(); ctx.arc(x, y, 8.5, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = C.bg; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

/** Bezel, rings, crosshair, ticks and labels — redrawn only on resize. */
function drawStatic(w: number, h: number, dpr: number, cx: number, cy: number, R: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);

  // Machined bezel: a faint radial wash and a crisp outer edge just beyond 1.25 g.
  const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.3);
  g.addColorStop(0, '#0F161F'); g.addColorStop(1, '#070A0E');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R * MAX_G + 6, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = C.line; ctx.lineWidth = 1;
  ctx.stroke();

  // Degree ticks around the 1 g ring, like a compass card.
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180;
    const major = d % 45 === 0;
    const r0 = R * MAX_G + 6 - (major ? 10 : 5);
    ctx.strokeStyle = major ? '#3E5163' : '#1E2935';
    ctx.lineWidth = major ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * (R * MAX_G + 6), cy + Math.sin(a) * (R * MAX_G + 6));
    ctx.stroke();
  }

  // Crosshair
  ctx.strokeStyle = C.line; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - R * MAX_G, cy); ctx.lineTo(cx + R * MAX_G, cy);
  ctx.moveTo(cx, cy - R * MAX_G); ctx.lineTo(cx, cy + R * MAX_G);
  ctx.stroke();

  // Rings
  for (const r of [0.25, 0.5, 0.75, 1]) {
    ctx.strokeStyle = r === 1 ? '#4E6274' : C.ring;
    ctx.lineWidth = r === 1 ? 2 : 1;
    ctx.setLineDash(r === 1 ? [] : [2, 4]);
    ctx.beginPath(); ctx.arc(cx, cy, R * r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setLineDash([]);

  // HUD frame: four cyan arcs just outside the bezel, broken at the axes, with a soft glow.
  const hud = R * MAX_G + 11;
  ctx.save();
  ctx.strokeStyle = 'rgba(63,224,255,0.55)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(63,224,255,0.6)'; ctx.shadowBlur = 8;
  for (let q = 0; q < 4; q++) {
    const a0 = (q * Math.PI) / 2 + 0.16, a1 = ((q + 1) * Math.PI) / 2 - 0.16;
    ctx.beginPath(); ctx.arc(cx, cy, hud, a0, a1); ctx.stroke();
  }
  // The 1 g ring glows faintly: it is the line that matters.
  ctx.strokeStyle = 'rgba(63,224,255,0.35)'; ctx.lineWidth = 1; ctx.shadowBlur = 6;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  // Ring labels along the 45° diagonal, upper-right
  ctx.font = `500 ${NUM_STRETCH} ${Math.max(12, R * 0.075)}px ${NUM_FONT}`;
  ctx.fillStyle = C.faint;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const r of [0.25, 0.5, 0.75, 1]) {
    const a = -Math.PI / 4;
    ctx.fillText(r === 1 ? '1 g' : String(r).replace(/^0/, ''), cx + Math.cos(a) * R * r + 4, cy + Math.sin(a) * R * r - 6);
  }

  // Axis labels, sitting outside the bezel
  const lab = Math.max(12, R * 0.08);
  ctx.font = `600 ${NUM_STRETCH} ${lab}px ${NUM_FONT}`;
  ctx.fillStyle = C.muted;
  ctx.textAlign = 'center';
  const edge = R * MAX_G + 14;
  ctx.textBaseline = 'bottom'; ctx.fillText('ACCEL', cx, cy - edge - 4);
  ctx.textBaseline = 'top'; ctx.fillText('BRAKE', cx, cy + edge + 4);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right'; ctx.fillText('L', cx - edge - 6, cy);
  ctx.textAlign = 'left'; ctx.fillText('R', cx + edge + 6, cy);
  return c;
}
