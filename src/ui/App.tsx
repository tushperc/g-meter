import { useMemo, useSyncExternalStore } from 'react';
import { Controller } from '../engine/controller';
import { realSource, demoSource } from '../engine/source';
import { FrictionCircle } from './FrictionCircle';
import { BumpStrip } from './BumpStrip';
import { CalSheet } from './CalSheet';
import { Summary } from './Summary';
import { useReducedMotion } from './hooks';
import { g2, latLabel, lonLabel, duration } from './format';

const isDemo = __DEMO_BUILD__ || new URLSearchParams(location.search).has('demo') || location.hash === '#demo';

export function App() {
  const ctl = useMemo(() => new Controller(isDemo ? demoSource() : realSource), []);
  const s = useSyncExternalStore(ctl.subscribe, ctl.getSnapshot);
  const reduced = useReducedMotion();
  const busy = s.cal.step === 'zero' || s.cal.step === 'forward';
  const pk = s.peaks;

  const a11ySummary = s.running
    ? `Lateral ${g2(s.lat)} g ${s.lat >= 0 ? 'left' : 'right'}, longitudinal ${g2(s.lon)} g ${s.lon >= 0 ? 'accelerating' : 'braking'}`
    : 'Stopped';

  return (
    <div className={`app ${s.running ? 'is-running' : ''}`}>
      <header className="top">
        <h1 className="mark">G<span>·</span>METER{isDemo && <em> demo</em>}</h1>
        <div className="top-stats">
          <span className="stat"><b>{s.speedKmh !== null ? s.speedKmh.toFixed(0) : '––'}</b> km/h</span>
          <span className="stat"><b>{s.running ? duration(s.elapsedMs) : '0:00'}</b></span>
          <span className={`chip ${s.calibrated ? (s.forwardSet ? 'ok' : 'part') : 'no'}`}>
            {s.calibrated ? (s.forwardSet ? 'CAL' : 'CAL · no brake test') : 'NOT ZEROED'}
          </span>
        </div>
      </header>

      {s.mountWarning && (
        <div className="banner" role="alert">
          <strong>Mount looks loose.</strong> Lateral g doesn’t match GPS speed × yaw rate. Tighten the holder, then Zero again.
        </div>
      )}
      {s.notice && (
        <div className="banner banner-info" role="status">
          {s.notice} <button className="link" onClick={() => ctl.clearNotice()}>Dismiss</button>
        </div>
      )}

      <main className="cluster">
        <div className="hero" role="img" aria-label={`Friction circle. ${a11ySummary}`}>
          <FrictionCircle pipeline={ctl.pipeline} running={s.running} reduced={reduced} />
          {!s.calibrated && !busy && (
            <ol className="hint">
              <li>Mount the phone firmly</li>
              <li>Park, engine on · tap <b>Zero</b></li>
              <li>Tap <b>Start</b></li>
            </ol>
          )}
        </div>

        <section className="readouts" aria-label="Live g">
          <div className="big">
            <span className="big-k">Lateral</span>
            <span className="big-v">{g2(s.lat)}</span>
            <span className="big-dir">{latLabel(s.lat)}</span>
          </div>
          <div className="big">
            <span className="big-k">Longitudinal</span>
            <span className="big-v">{g2(s.lon)}</span>
            <span className="big-dir">{lonLabel(s.lon)}</span>
          </div>
        </section>

        <section className="peaks" aria-label="Session peaks, g">
          <div><span>Left</span><b>{g2(pk.left)}</b></div>
          <div><span>Right</span><b>{g2(pk.right)}</b></div>
          <div><span>Brake</span><b>{g2(pk.brake)}</b></div>
          <div><span>Accel</span><b>{g2(pk.accel)}</b></div>
        </section>

        <section className="strip" aria-label={`Vertical g. ${s.bumps} bumps over 0.5 g`}>
          <div className="strip-head">
            <span>Vertical</span>
            <span><b>{s.bumps}</b> bumps{s.perKm !== null && <> · <b>{s.perKm.toFixed(1)}</b>/km</>}</span>
          </div>
          <BumpStrip pipeline={ctl.pipeline} reduced={reduced} />
        </section>
      </main>

      <nav className="controls" aria-label="Controls">
        <button className="btn" onClick={() => void ctl.zero()} disabled={s.running || busy}>Zero</button>
        {s.running
          ? <button className="btn btn-stop" onClick={() => ctl.stop()}>Stop</button>
          : <button className="btn btn-primary" onClick={() => void ctl.start()} disabled={busy}>Start</button>}
        <button className="btn" onClick={() => ctl.resetPeaks()} disabled={!s.running}>Reset peaks</button>
      </nav>

      <CalSheet
        cal={s.cal}
        flipped={s.flipped}
        onSkip={() => ctl.skipForward()}
        onCancel={() => ctl.cancelCalibration()}
        onClose={() => ctl.dismissCal()}
        onFlip={() => ctl.flipLateral()}
      />
      {s.summary && <Summary s={s.summary} canExport={s.hasLog} onExport={() => void (__DEMO_BUILD__ ? ctl.copyCsv() : ctl.exportCsv())} exportLabel={__DEMO_BUILD__ ? 'Copy CSV' : 'Export CSV'} onClose={() => ctl.closeSummary()} />}
    </div>
  );
}
