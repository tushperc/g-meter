export const g2 = (v: number) => Math.abs(v).toFixed(2);

export function latLabel(lat: number): string {
  if (Math.abs(lat) < 0.02) return '';
  return lat > 0 ? 'L' : 'R';
}
export function lonLabel(lon: number): string {
  if (Math.abs(lon) < 0.02) return '';
  return lon > 0 ? 'ACC' : 'BRK';
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const km = (m: number) => (m >= 10_000 ? (m / 1000).toFixed(0) : (m / 1000).toFixed(1));
