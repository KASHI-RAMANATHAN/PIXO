import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { soundSynth } from '../engine/soundSynth';

const PRESETS = [
  { label: '15m', seconds: 15 * 60, coins: 25, xp: 35 },
  { label: '25m', seconds: 25 * 60, coins: 45, xp: 60 },
  { label: '45m', seconds: 45 * 60, coins: 85, xp: 110 },
  { label: '10s demo', seconds: 10, coins: 15, xp: 20 },
];

function formatClock(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function FocusTimer({ onRunningChange, onComplete }) {
  const [presetIdx, setPresetIdx] = useState(1);
  const [remaining, setRemaining] = useState(PRESETS[1].seconds);
  const [running, setRunning] = useState(false);

  const activePreset = PRESETS[presetIdx];

  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  useEffect(() => {
    if (!running) return undefined;
    const id = window.setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setRunning(false);
          soundSynth.playFocusComplete();
          onComplete?.({ coins: activePreset.coins, xp: activePreset.xp, label: activePreset.label });
          return activePreset.seconds;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, activePreset, onComplete]);

  function selectPreset(idx) {
    setRunning(false);
    setPresetIdx(idx);
    setRemaining(PRESETS[idx].seconds);
    soundSynth.playClick();
  }

  function handleToggle() {
    soundSynth.playClick();
    setRunning((r) => !r);
  }

  function handleReset() {
    soundSynth.playClick();
    setRunning(false);
    setRemaining(activePreset.seconds);
  }

  return (
    <section className="card panel">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">Focus Companion</h3>
          <p className="panel-sub">Start a session & your pet wears headphones</p>
        </div>
        <span className="small-meta mono">+{activePreset.coins}c</span>
      </div>

      <div className="preset-row">
        {PRESETS.map((p, idx) => (
          <button
            key={p.label}
            type="button"
            className={`preset-btn ${presetIdx === idx ? 'is-active' : ''}`}
            onClick={() => selectPreset(idx)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="timer-display">
        <div className="timer-clock">{formatClock(remaining)}</div>
        <p className="timer-status">
          {running ? 'Studying together right now...' : 'Ready for a calm sprint'}
        </p>
      </div>

      <div className="timer-controls">
        <button type="button" className="btn btn-primary" onClick={handleToggle}>
          {running ? <Pause size={15} /> : <Play size={15} />}
          {running ? 'Pause' : 'Start Focus'}
        </button>
        <button type="button" className="btn btn-icon" onClick={handleReset} aria-label="Reset timer">
          <RotateCcw size={15} />
        </button>
      </div>
    </section>
  );
}
