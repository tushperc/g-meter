/**
 * Device frame → car frame.
 *
 * Device axes follow the W3C DeviceMotion spec: x to the right of the screen,
 * y towards the top of the screen, z out of the screen.
 *
 * The car frame is right-handed: forward, left, up. Signs used everywhere in the app:
 *   longitudinal  > 0  accelerating,     < 0  braking
 *   lateral       > 0  car accelerating to the LEFT (left-hand turn), < 0 to the right
 *   vertical      > 0  pushed up (e.g. hitting a bump)
 * These are the car's accelerations, not the "felt" force on the occupant.
 */
import { G0, type Vec3, cross, dot, normalize, reject, norm, sub, scale } from './vec3';

/** Rotation from device to car frame. Each row is a car axis written in device coordinates. */
export interface CarFrame {
  forward: Vec3;
  left: Vec3;
  up: Vec3;
}

/** Everything calibration stores: the frame plus the resting gravity reading to subtract. */
export interface Mount {
  frame: CarFrame;
  /** accelerationIncludingGravity at rest, in device coordinates and in the app's sign convention (points up). */
  gravity: Vec3;
  /** +1 if the browser reports accelerationIncludingGravity per spec (up at rest), -1 if it is inverted. */
  accelSign: 1 | -1;
}

export interface CarAccel {
  /** g */ lon: number;
  /** g */ lat: number;
  /** g */ vert: number;
}

/** Build an orthonormal car frame from the "up" direction and a rough forward direction. */
export function buildFrame(up: Vec3, forwardHint: Vec3): CarFrame {
  const u = normalize(up);
  const fh = reject(forwardHint, u);
  if (norm(fh) < 1e-6) throw new Error('Forward hint is parallel to gravity');
  const forward = normalize(fh);
  const left = cross(u, forward);
  return { forward, left, up: u };
}

/**
 * Before the "drive and brake" step we don't know which way is forward.
 * Guess: for a phone standing up in a dash/vent holder the screen faces the driver,
 * so forward is -z. For a phone lying flat, forward is the top of the phone (+y).
 */
export function provisionalForward(up: Vec3): Vec3 {
  const minusZ = reject([0, 0, -1], normalize(up));
  if (norm(minusZ) > 0.5) return minusZ;
  return reject([0, 1, 0], normalize(up));
}

/**
 * Convert one raw accelerationIncludingGravity sample (m/s², device frame, as the browser reported it)
 * into car-frame linear acceleration in g, with the calibrated gravity removed.
 */
export function toCar(raw: Vec3, mount: Mount): CarAccel {
  const a = sub(scale(raw, mount.accelSign), mount.gravity);
  return {
    lon: dot(a, mount.frame.forward) / G0,
    lat: dot(a, mount.frame.left) / G0,
    vert: dot(a, mount.frame.up) / G0,
  };
}

/** Yaw rate of the car in rad/s, positive anticlockwise seen from above (turning left). */
export function yawRate(rotationRateDeg: Vec3, frame: CarFrame): number {
  return (dot(rotationRateDeg, frame.up) * Math.PI) / 180;
}

/**
 * Car-body angular rates in rad/s from a device rotation-rate vector (deg/s).
 *   roll  > 0  right side going down
 *   pitch > 0  nose going up
 *   yaw   > 0  turning left (anticlockwise from above)
 * Rotating about +left tips the nose down, hence the minus sign on pitch.
 */
export function bodyRates(rotationRateDeg: Vec3, frame: CarFrame): { roll: number; pitch: number; yaw: number } {
  const k = Math.PI / 180;
  return {
    roll: dot(rotationRateDeg, frame.forward) * k,
    pitch: -dot(rotationRateDeg, frame.left) * k,
    yaw: dot(rotationRateDeg, frame.up) * k,
  };
}

/**
 * DeviceMotionEvent.rotationRate is {alpha, beta, gamma} = rotation about {z, x, y} in deg/s.
 * Re-order into an (x, y, z) vector.
 */
export function rotationRateVector(r: { alpha: number | null; beta: number | null; gamma: number | null }): Vec3 {
  return [r.beta ?? 0, r.gamma ?? 0, r.alpha ?? 0];
}

/**
 * "Up" in device coordinates predicted from DeviceOrientationEvent beta/gamma (degrees).
 * Spec rotation is Z(alpha)·X(beta)·Y(gamma); the third row of that matrix is earth-z in device axes,
 * and alpha (compass heading) does not affect it.
 */
export function upFromOrientation(betaDeg: number, gammaDeg: number): Vec3 {
  const b = (betaDeg * Math.PI) / 180;
  const g = (gammaDeg * Math.PI) / 180;
  return [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
}

/**
 * Some browsers report accelerationIncludingGravity with the opposite sign to the spec
 * (gravity reads "down" instead of "up"). Flipping every axis keeps all the maths self-consistent
 * except handedness, which would swap left and right. The orientation sensor's beta/gamma are
 * derived independently, so comparing the two tells us which convention we're getting.
 * Returns null when the two are too far apart to decide (e.g. the phone was moving).
 */
export function detectAccelSign(restingRaw: Vec3, orientationUp: Vec3): 1 | -1 | null {
  const c = dot(normalize(restingRaw), normalize(orientationUp));
  if (c > 0.7) return 1;
  if (c < -0.7) return -1;
  return null;
}
