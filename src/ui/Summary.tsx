import { useEffect, useRef } from 'react';
import type { DriveSummary } from '../lib/stats';
import { HARD_G } from '../lib/stats';
import { duration, km } from './format';

export function Summary({ s, onExport, onClose, canExport, exportLabel = 'Export CSV' }: { s: DriveSummary; onExport: () => void; onClose: () => void; canExport: boolean; exportLabel?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const pk = s.peaks;
  return (
    <dialog ref={ref} className="summary" aria-labelledby="sum-title" onClose={onClose} onCancel={onClose}>
      <header>
        <h2 id="sum-title">Drive summary</h2>
        <p className="sum-sub">{duration(s.durationMs)} · {km(s.distanceM)} km</p>
      </header>

      {/* Peaks laid out like the friction circle: accel up, brake down, left and right */}
      <div className="cross" role="list" aria-label="Peak g in each direction">
        <div className="cross-cell c-top" role="listitem"><span className="k">Accel</span><span className="v">{pk.accel.toFixed(2)}</span></div>
        <div className="cross-cell c-left" role="listitem"><span className="k">Left</span><span className="v">{pk.left.toFixed(2)}</span></div>
        <div className="cross-mid" aria-hidden="true"><span>g</span></div>
        <div className="cross-cell c-right" role="listitem"><span className="k">Right</span><span className="v">{pk.right.toFixed(2)}</span></div>
        <div className="cross-cell c-bottom" role="listitem"><span className="k">Brake</span><span className="v">{pk.brake.toFixed(2)}</span></div>
      </div>

      <dl className="sum-rows">
        <div><dt>Bumps over 0.5 g</dt><dd>{s.bumps}{s.bumpsPerKm !== null && <small> · {s.bumpsPerKm.toFixed(1)}/km</small>}</dd></div>
        <div><dt>Time above {HARD_G} g</dt><dd>{duration(s.timeAboveMs)}<small> · {(s.timeAboveFraction * 100).toFixed(0)}%</small></dd></div>
        <div><dt>Max combined</dt><dd>{s.maxCombined.toFixed(2)} g</dd></div>
      </dl>

      <div className="sheet-actions">
        <button className="btn" onClick={onExport} disabled={!canExport}>{exportLabel}</button>
        <button className="btn btn-primary" onClick={() => ref.current?.close()}>Done</button>
      </div>
    </dialog>
  );
}
