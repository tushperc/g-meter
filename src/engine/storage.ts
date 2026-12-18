import type { Mount } from '../lib/frame';

const KEY = 'g-meter/mount/v1';

export interface StoredMount { mount: Mount; forwardSet: boolean; flipped: boolean; at: number }

export function loadMount(): StoredMount | null {
  try {
    const s = localStorage.getItem(KEY);
    if (!s) return null;
    const v = JSON.parse(s) as StoredMount;
    return v?.mount?.frame?.up?.length === 3 ? v : null;
  } catch { return null; }
}

export function saveMount(v: StoredMount): void {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ }
}

export function clearMount(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
