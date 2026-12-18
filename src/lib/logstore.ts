/**
 * Columnar, chunked storage for the 25 Hz drive log. A 3-hour drive is ~270k rows;
 * as JS objects that's tens of MB of garbage-collected heap, as Float32 chunks it's ~13 MB.
 */
export const LOG_COLUMNS = [
  't_s', 'lateral_g', 'longitudinal_g', 'vertical_peak_g', 'speed_kmh', 'latitude', 'longitude', 'bump',
  'heading_deg', 'roll_deg', 'pitch_deg', 'smooth_score',
] as const;
export type LogColumn = (typeof LOG_COLUMNS)[number];
export type LogRowValues = Record<LogColumn, number | null>;

const DECIMALS: Record<LogColumn, number> = {
  t_s: 3, lateral_g: 3, longitudinal_g: 3, vertical_peak_g: 3, speed_kmh: 1, latitude: 6, longitude: 6,
  bump: 0, heading_deg: 0, roll_deg: 1, pitch_deg: 1, smooth_score: 0,
};
// Coordinates need double precision (Float32 is only ~1 m at 51°); everything else is fine in Float32.
const DOUBLE = new Set<LogColumn>(['t_s', 'latitude', 'longitude']);
const CHUNK = 8192;

export class LogStore {
  private chunks: Array<Record<LogColumn, Float32Array | Float64Array>> = [];
  length = 0;

  push(row: LogRowValues): void {
    const i = this.length % CHUNK;
    if (i === 0) {
      const c = {} as Record<LogColumn, Float32Array | Float64Array>;
      for (const k of LOG_COLUMNS) c[k] = DOUBLE.has(k) ? new Float64Array(CHUNK) : new Float32Array(CHUNK);
      this.chunks.push(c);
    }
    const c = this.chunks[this.chunks.length - 1];
    for (const k of LOG_COLUMNS) c[k][i] = row[k] === null ? NaN : (row[k] as number);
    this.length++;
  }

  get(i: number, k: LogColumn): number | null {
    const v = this.chunks[Math.floor(i / CHUNK)][k][i % CHUNK];
    return Number.isNaN(v) ? null : v;
  }

  /** Count rows where column `k` is non-zero. */
  count(k: LogColumn): number {
    let n = 0;
    for (let i = 0; i < this.length; i++) if (this.get(i, k)) n++;
    return n;
  }

  toCsv(): string {
    const lines: string[] = [LOG_COLUMNS.join(',')];
    for (let i = 0; i < this.length; i++) {
      const cells: string[] = [];
      for (const k of LOG_COLUMNS) {
        const v = this.get(i, k);
        if (v === null) cells.push('');
        else if (k === 'heading_deg') cells.push(String(Math.round(v) % 360));
        else cells.push(v.toFixed(DECIMALS[k]));
      }
      lines.push(cells.join(','));
    }
    return lines.join('\n') + '\n';
  }
}
