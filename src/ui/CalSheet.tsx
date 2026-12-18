import { useEffect, useRef } from 'react';
import type { Cal } from '../engine/controller';

interface Props {
  cal: Cal;
  flipped: boolean;
  onSkip: () => void;
  onCancel: () => void;
  onClose: () => void;
  onFlip: () => void;
}

/** Bottom sheet that walks through the two calibration steps. */
export function CalSheet({ cal, flipped, onSkip, onCancel, onClose, onFlip }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [cal.step]);
  if (cal.step === 'idle') return null;

  return (
    <section className="sheet" role="dialog" aria-labelledby="sheet-title">
      {cal.step === 'zero' && (
        <>
          <p className="sheet-step">Step 1 of 2 · Zero</p>
          <h2 id="sheet-title" ref={heading} tabIndex={-1}>Hold still</h2>
          <p>Car parked, phone in its holder. Recording gravity and the mount angle.</p>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(cal.progress * 100)} aria-label="Zeroing">
            <span style={{ transform: `scaleX(${cal.progress})` }} />
          </div>
          <div className="sheet-actions"><button className="btn" onClick={onCancel}>Cancel</button></div>
        </>
      )}
      {cal.step === 'forward' && (
        <>
          <p className="sheet-step">Step 2 of 2 · Forward</p>
          <h2 id="sheet-title" ref={heading} tabIndex={-1}>Drive straight, then brake firmly</h2>
          <p>A clear stop on a level, straight road — about 0.3 g, like stopping for a light. This tells the app which way is forward.</p>
          <div className="meter" aria-label={`Deceleration seen: ${cal.peak.toFixed(2)} g of 0.20 g needed`}>
            <div className="meter-bar"><span style={{ transform: `scaleX(${Math.min(1, cal.peak / 0.3)})` }} /><i style={{ left: `${(0.2 / 0.3) * 100}%` }} /></div>
            <span className="meter-num">{cal.peak.toFixed(2)} g</span>
          </div>
          <div className="sheet-actions">
            <button className="btn" onClick={onCancel}>Cancel</button>
            <button className="btn" onClick={onSkip}>Skip (dash mount)</button>
          </div>
        </>
      )}
      {cal.step === 'done' && (
        <>
          <p className="sheet-step">Calibrated</p>
          <h2 id="sheet-title" ref={heading} tabIndex={-1}>Ready</h2>
          <p>{cal.message}</p>
          <p className="sheet-small">Check: in a left turn the dot should move left. If it moves right, flip it.</p>
          <div className="sheet-actions">
            <button className="btn" onClick={onFlip} aria-pressed={flipped}>Flip L/R{flipped ? ' (on)' : ''}</button>
            <button className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </>
      )}
      {cal.step === 'error' && (
        <>
          <p className="sheet-step warn">Can’t do that yet</p>
          <h2 id="sheet-title" ref={heading} tabIndex={-1}>Calibration</h2>
          <p>{cal.message}</p>
          <div className="sheet-actions"><button className="btn btn-primary" onClick={onClose}>OK</button></div>
        </>
      )}
    </section>
  );
}
