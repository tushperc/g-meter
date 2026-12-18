import { describe, it, expect } from 'vitest';
import { initialHeading, headingGyroStep, headingGpsStep, angleDiff, wrap360, compassPoint } from '../heading';

describe('heading fusion', () => {
  it('angle maths wraps correctly', () => {
    expect(angleDiff(10, 350)).toBe(20);
    expect(angleDiff(350, 10)).toBe(-20);
    expect(wrap360(-90)).toBe(270);
    expect(compassPoint(44)).toBe('NE');
    expect(compassPoint(359)).toBe('N');
  });

  it('waits for GPS to initialise, and ignores course when slow', () => {
    let s = headingGyroStep(initialHeading(), 0.01, 0.2);
    expect(s.deg).toBeNull();
    s = headingGpsStep(s, 90, 1.0);
    expect(s.deg).toBeNull();
    s = headingGpsStep(s, 90, 15);
    expect(s.deg).toBe(90);
  });

  it('a left turn (positive yaw) decreases compass heading, at the gyro rate', () => {
    let s = headingGpsStep(initialHeading(), 90, 20);
    for (let i = 0; i < 100; i++) s = headingGyroStep(s, 0.01, (30 * Math.PI) / 180); // 30°/s for 1 s
    expect(s.deg!).toBeCloseTo(60, 6);
  });

  it('GPS corrections pull a drifting gyro back, across north', () => {
    let s = headingGpsStep(initialHeading(), 350, 20);
    const biasRad = (2 * Math.PI) / 180; // gyro bias 2°/s
    for (let sec = 0; sec < 20; sec++) {
      for (let i = 0; i < 100; i++) s = headingGyroStep(s, 0.01, biasRad);
      s = headingGpsStep(s, 10, 20); // car actually heading 010°
    }
    // Steady-state error with gain 0.5 and 2°/s bias is about 2°
    expect(Math.abs(angleDiff(s.deg!, 10))).toBeLessThan(2.5);
  });

  it('rejects absurd gyro gaps', () => {
    const s = { deg: 100 };
    expect(headingGyroStep(s, 3, 1)).toBe(s);
  });
});
