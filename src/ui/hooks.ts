import { useEffect, useRef, useState } from 'react';

export function useReducedMotion(): boolean {
  const q = '(prefers-reduced-motion: reduce)';
  const [reduced, set] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const h = () => set(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return reduced;
}

/** Keeps a canvas's backing store matched to its CSS size × devicePixelRatio. */
export function useCanvasSize(ref: React.RefObject<HTMLCanvasElement | null>) {
  const size = useRef({ w: 0, h: 0, dpr: 1, version: 0 });
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      size.current = { w: r.width, h: r.height, dpr, version: size.current.version + 1 };
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** requestAnimationFrame loop, optionally throttled (reduced motion). */
export function useFrame(draw: () => void, minIntervalMs = 0) {
  const cb = useRef(draw);
  cb.current = draw;
  useEffect(() => {
    let id = 0, last = 0;
    const loop = (t: number) => {
      if (t - last >= minIntervalMs) { last = t; cb.current(); }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [minIntervalMs]);
}

export const C = {
  bg: '#05070A',
  panel: '#0B1017',
  line: '#1B2531',
  ring: '#2B3949',
  text: '#E9F1F7',
  muted: '#9FB0BF',
  faint: '#7F91A1',
  cyan: '#3FE0FF',
  red: '#FF5A5F',
  green: '#59F0A8',
  off: '#4A5866',
};
/** Canvas font shorthand puts the stretch before the size: `${w} ${NUM_STRETCH} ${px}px ${NUM_FONT}`. */
export const NUM_STRETCH = 'semi-condensed';
export const NUM_FONT = '"Saira Variable", "Saira", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
