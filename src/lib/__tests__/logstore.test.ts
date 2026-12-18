import { describe, it, expect } from 'vitest';
import { LogStore, LOG_COLUMNS, type LogRowValues } from '../logstore';

const row = (i: number): LogRowValues => ({
  t_s: i * 0.04, lateral_g: 0.1234, longitudinal_g: -0.5, vertical_peak_g: 0.61, speed_kmh: 36,
  latitude: 51.5 + i * 1e-6, longitude: -0.12, bump: i % 1000 === 0 ? 1 : 0,
  heading_deg: 359.6, roll_deg: -1.2, pitch_deg: 3.45, smooth_score: i < 2 ? null : 88,
});

describe('LogStore', () => {
  it('round-trips rows across chunk boundaries and formats CSV', () => {
    const s = new LogStore();
    for (let i = 0; i < 20000; i++) s.push(row(i));
    expect(s.length).toBe(20000);
    expect(s.count('bump')).toBe(20);
    expect(s.get(19999, 'latitude')).toBeCloseTo(51.519999, 9); // double precision kept
    const lines = s.toCsv().trim().split('\n');
    expect(lines[0]).toBe(LOG_COLUMNS.join(','));
    expect(lines.length).toBe(20001);
    expect(lines[1]).toBe('0.000,0.123,-0.500,0.610,36.0,51.500000,-0.120000,1,0,-1.2,3.5,');
    expect(lines[10001].split(',')[5]).toBe('51.510000');
  });
});
