import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { soundSynth } from '../engine/soundSynth';

const SNACK_ICONS = ['🍓', '🍵', '🍪', '⭐', '🍑'];

export function MiniGameModal({ petName, onClose, onFinish }) {
  const [started, setStarted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(15);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const [target, setTarget] = useState({ x: 50, y: 50, icon: '🍓' });

  function moveTarget() {
    setTarget({
      x: 14 + Math.random() * 72,
      y: 16 + Math.random() * 68,
      icon: SNACK_ICONS[Math.floor(Math.random() * SNACK_ICONS.length)],
    });
  }

  useEffect(() => {
    if (!started || done) return undefined;
    const id = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setDone(true);
          soundSynth.playFocusComplete();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [started, done]);

  function handleStart() {
    soundSynth.playClick();
    setScore(0);
    setTimeLeft(15);
    setDone(false);
    setStarted(true);
    moveTarget();
  }

  function handleCatch() {
    if (!started || done) return;
    soundSynth.playBoopChirp();
    setScore((s) => s + 1);
    moveTarget();
  }

  function handleClaim() {
    const coins = Math.max(8, score * 3);
    const vibe = Math.min(35, 10 + score * 2);
    onFinish({ coins, vibe, score });
    onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Snack Catch Mini-Game">
      <div className="modal-sheet modal-sheet-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">15s Snack Catch</h2>
            <p className="muted-text">Tap snacks to hype up {petName}</p>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close mini-game">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '0.9rem' }}>
          <span>Score: {score}</span>
          <span>Time: {timeLeft}s</span>
        </div>

        <div className="minigame-arena">
          {!started && !done && (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.85rem' }}>
              <p className="muted-text">Catch as many falling snacks as you can in 15 seconds!</p>
              <button type="button" className="btn btn-primary" onClick={handleStart}>
                Start 15s Round
              </button>
            </div>
          )}

          {started && !done && (
            <button
              type="button"
              className="minigame-snack"
              style={{ left: `${target.x}%`, top: `${target.y}%` }}
              onClick={handleCatch}
              aria-label="Catch snack"
            >
              {target.icon}
            </button>
          )}

          {done && (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', padding: '1rem', textAlign: 'center' }}>
              <h3 style={{ fontSize: '1.3rem' }}>Caught {score} snacks!</h3>
              <p className="muted-text">
                Reward: +{Math.max(8, score * 3)} Coins & +{Math.min(35, 10 + score * 2)}% Vibe
              </p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button type="button" className="btn" onClick={handleStart}>
                  Play Again
                </button>
                <button type="button" className="btn btn-primary" onClick={handleClaim}>
                  Claim Reward
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
