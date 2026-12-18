/** Thin, typed wrappers over the browser sensor APIs. Everything here touches the DOM; the maths lives in lib/. */
import type { Vec3 } from '../lib/vec3';
import { rotationRateVector, upFromOrientation } from '../lib/frame';
import type { Fix } from '../lib/geo';

type PermissionFn = () => Promise<'granted' | 'denied' | 'default'>;
type WithPermission = { requestPermission?: PermissionFn };

export type MotionSupport = 'ok' | 'insecure' | 'unsupported';

export function motionSupport(): MotionSupport {
  if (!window.isSecureContext) return 'insecure';
  if (typeof DeviceMotionEvent === 'undefined') return 'unsupported';
  return 'ok';
}

/**
 * iOS 13+ only fires devicemotion after DeviceMotionEvent.requestPermission(), which must be
 * called synchronously from a user gesture (a tap). Call this first thing in a click handler.
 * Orientation is requested too: calibration uses it to detect the accelerometer's sign convention.
 */
export async function requestSensorPermission(): Promise<'granted' | 'denied'> {
  const DM = (typeof DeviceMotionEvent !== 'undefined' ? DeviceMotionEvent : undefined) as unknown as WithPermission | undefined;
  const DO = (typeof DeviceOrientationEvent !== 'undefined' ? DeviceOrientationEvent : undefined) as unknown as WithPermission | undefined;
  try {
    // Kick off both requests inside the same gesture, before any await.
    const motion = DM?.requestPermission ? DM.requestPermission() : Promise.resolve('granted' as const);
    const orient = DO?.requestPermission ? DO.requestPermission().catch(() => 'denied' as const) : Promise.resolve('granted' as const);
    const [m] = await Promise.all([motion, orient]);
    return m === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export interface MotionSample { tMs: number; raw: Vec3; rot: Vec3 | null }

export function listenMotion(cb: (s: MotionSample) => void): () => void {
  const h = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    const r = e.rotationRate;
    cb({
      tMs: e.timeStamp,
      raw: [a.x, a.y, a.z],
      rot: r && (r.alpha !== null || r.beta !== null || r.gamma !== null) ? rotationRateVector(r) : null,
    });
  };
  window.addEventListener('devicemotion', h);
  return () => window.removeEventListener('devicemotion', h);
}

/** Collects DeviceOrientation and reports the latest up-vector it implies, or null if none arrived. */
export function listenOrientation(): { up: () => Vec3 | null; stop: () => void } {
  let sumB = 0, sumG = 0, n = 0;
  const h = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    sumB += e.beta; sumG += e.gamma; n++;
  };
  window.addEventListener('deviceorientation', h);
  return {
    up: () => (n ? upFromOrientation(sumB / n, sumG / n) : null),
    stop: () => window.removeEventListener('deviceorientation', h),
  };
}

export function watchGps(cb: (f: Fix) => void, onError: (msg: string) => void): () => void {
  if (!('geolocation' in navigator)) { onError('No GPS on this device'); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    (p) => cb({
      tMs: performance.now(),
      lat: p.coords.latitude, lon: p.coords.longitude,
      accuracy: p.coords.accuracy, speed: p.coords.speed, heading: p.coords.heading,
    }),
    (e) => onError(e.code === e.PERMISSION_DENIED ? 'Location denied — no speed, distance or mount check' : 'GPS unavailable'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

/** Screen Wake Lock that re-acquires itself when the page becomes visible again. */
export function holdWakeLock(): () => void {
  let lock: WakeLockSentinel | null = null;
  let active = true;
  const acquire = async () => {
    if (!active || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch { /* battery saver etc. */ }
  };
  const onVis = () => { if (document.visibilityState === 'visible') void acquire(); };
  document.addEventListener('visibilitychange', onVis);
  void acquire();
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', onVis);
    void lock?.release().catch(() => {});
    lock = null;
  };
}
