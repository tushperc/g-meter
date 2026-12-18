/** Where samples come from: the real sensors, or the synthetic demo feed (?demo). */
import type { Vec3 } from '../lib/vec3';
import type { Fix } from '../lib/geo';
import { type MotionSample, listenMotion, listenOrientation, watchGps, requestSensorPermission, motionSupport, type MotionSupport } from './sensors';
import { startDemo, demoStill, demoReading } from './demo';

export interface Source {
  support(): MotionSupport;
  permission(): Promise<'granted' | 'denied'>;
  motion(cb: (s: MotionSample) => void): () => void;
  orientation(): { up: () => Vec3 | null; stop: () => void };
  gps(cb: (f: Fix) => void, err: (m: string) => void): () => void;
  /** Demo only: what the fake car is doing. */
  setScenario?(s: 'still' | 'brake' | 'drive'): void;
}

export const realSource: Source = {
  support: motionSupport,
  permission: requestSensorPermission,
  motion: listenMotion,
  orientation: listenOrientation,
  gps: watchGps,
};

export function demoSource(): Source {
  let scenario: 'still' | 'brake' | 'drive' = 'drive';
  let scenarioStart = performance.now();
  let fixCb: ((f: Fix) => void) | null = null;
  return {
    support: () => 'ok',
    permission: async () => 'granted',
    setScenario(s) { scenario = s; scenarioStart = performance.now(); },
    motion(cb) {
      let stopDrive: (() => void) | null = null;
      const id = window.setInterval(() => {
        const now = performance.now();
        if (scenario === 'drive') return;
        const t = (now - scenarioStart) / 1000;
        const raw = scenario === 'still'
          ? demoStill()
          : demoReading(t > 1 && t < 2.6 ? -0.45 * Math.sin(((t - 1) / 1.6) * Math.PI) : 0, 0, 0);
        cb({ tMs: now, raw, rot: [0, 0, 0] });
      }, 1000 / 60);
      stopDrive = startDemo((s) => { if (scenario === 'drive') cb(s); }, (f) => { if (scenario === 'drive') fixCb?.(f); });
      return () => { clearInterval(id); stopDrive?.(); };
    },
    orientation: () => ({ up: () => [0, 1, 0], stop: () => {} }),
    gps(cb) { fixCb = cb; return () => { fixCb = null; }; },
  };
}
