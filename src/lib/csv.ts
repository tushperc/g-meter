export interface LogRow {
  /** seconds since start */ t: number;
  lat: number; lon: number;
  /** largest |vertical g| in the raw samples of this row's interval */ vertPeak: number;
  speed: number | null;
  gpsLat: number | null; gpsLon: number | null;
  bump: boolean;
}

export const CSV_HEADER = 't_s,lateral_g,longitudinal_g,vertical_peak_g,speed_kmh,latitude,longitude,bump';

const f = (x: number | null, d: number) => (x === null || !Number.isFinite(x) ? '' : x.toFixed(d));

export function toCsv(rows: readonly LogRow[]): string {
  const lines = [CSV_HEADER];
  for (const r of rows) {
    lines.push([
      f(r.t, 3), f(r.lat, 3), f(r.lon, 3), f(r.vertPeak, 3),
      f(r.speed === null ? null : r.speed * 3.6, 1),
      f(r.gpsLat, 6), f(r.gpsLon, 6), r.bump ? '1' : '0',
    ].join(','));
  }
  return lines.join('\n') + '\n';
}
