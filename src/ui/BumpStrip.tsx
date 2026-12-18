import { useRef } from 'react';
import type { Pipeline } from '../lib/pipeline';
import { C, NUM_FONT, NUM_STRETCH, useCanvasSize, useFrame } from './hooks';

const WINDOW_MS = 10_000;
const RANGE_G = 1.2;
const THRESH = 0.5;

/** Raw vertical g, last 10 s, newest on the right. Dashed lines at ±0.5 g; counted hits are marked. */
export function BumpStrip({ pipeline, reduced, active = true }: { pipeline: Pipeline | null; reduced: boolean; active?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(ref);

  useFrame(() => {
    if (!active) return; // off-screen page: save the battery
    const c = ref.current;
    const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const mid = h / 2;
    const yOf = (g: number) => mid - (Math.max(-RANGE_G, Math.min(RANGE_G, g)) / RANGE_G) * (h / 2 - 3);

    ctx.strokeStyle = C.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    ctx.setLineDash([3, 4]); ctx.strokeStyle = '#2E3C4C';
    ctx.beginPath();
    ctx.moveTo(0, yOf(THRESH)); ctx.lineTo(w, yOf(THRESH));
    ctx.moveTo(0, yOf(-THRESH)); ctx.lineTo(w, yOf(-THRESH));
    ctx.stroke(); ctx.setLineDash([]);
    ctx.font = `500 ${NUM_STRETCH} 11px ${NUM_FONT}`; ctx.fillStyle = C.faint; ctx.textBaseline = 'bottom';
    ctx.fillText('0.5 g', 4, yOf(THRESH) - 1);

    const p = pipeline;
    if (!p || p.strip.size < 2) return;
    const s = p.strip;
    const now = s.last(0);
    const xOf = (t: number) => w - ((now - t) / WINDOW_MS) * w;
    ctx.strokeStyle = C.muted; ctx.lineWidth = 1.25;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < s.size; i++) {
      const t = s.get(0, i);
      if (now - t > WINDOW_MS) continue;
      const x = xOf(t), y = yOf(s.get(1, i));
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = C.cyan;
    for (let i = 0; i < p.hits.size; i++) {
      const t = p.hits.get(0, i);
      if (now - t > WINDOW_MS) continue;
      const x = xOf(t);
      ctx.fillRect(x - 1, 0, 2, h);
    }
  }, reduced ? 250 : 0);

  return <canvas ref={ref} className="strip-canvas" aria-hidden="true" />;
}
