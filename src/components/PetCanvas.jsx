import { useEffect, useRef, useState } from 'react';
import {
  createPetEngineState,
  getStateLabel,
  PET_STATES,
  resizeEngineBounds,
  stepPetEngine,
  tossBall,
  transitionState,
} from '../engine/petStateMachine';
import { soundSynth } from '../engine/soundSynth';
import { getTimeOfDay } from '../lib/catalog';
import { PetSprite } from './PetSprite';

function RoomPlant({ variant }) {
  if (variant === 'plant_cactus') {
    return (
      <svg width="46" height="62" viewBox="0 0 46 62" aria-hidden="true">
        <rect x="17" y="12" width="12" height="30" rx="6" fill="#4ADE80" stroke="#1A1917" strokeWidth="2" />
        <rect x="9" y="22" width="8" height="10" rx="4" fill="#2D6A4F" stroke="#1A1917" strokeWidth="2" />
        <rect x="29" y="18" width="8" height="10" rx="4" fill="#2D6A4F" stroke="#1A1917" strokeWidth="2" />
        <circle cx="23" cy="11" r="4" fill="#F4A6A6" stroke="#1A1917" strokeWidth="1.5" />
        <polygon points="10,40 36,40 32,60 14,60" fill="#D97757" stroke="#1A1917" strokeWidth="2" />
      </svg>
    );
  }
  if (variant === 'plant_bonsai') {
    return (
      <svg width="64" height="66" viewBox="0 0 64 66" aria-hidden="true">
        <path d="M32 48 C30 34 20 34 22 22" fill="none" stroke="#6B4F3A" strokeWidth="6" strokeLinecap="round" />
        <ellipse cx="22" cy="18" rx="14" ry="9" fill="#2D6A4F" stroke="#1A1917" strokeWidth="2" />
        <ellipse cx="42" cy="24" rx="12" ry="8" fill="#4ADE80" stroke="#1A1917" strokeWidth="2" />
        <rect x="14" y="48" width="36" height="14" rx="3" fill="#475569" stroke="#1A1917" strokeWidth="2" />
      </svg>
    );
  }
  return (
    <svg width="56" height="66" viewBox="0 0 56 66" aria-hidden="true">
      <path d="M28 44 C14 34 6 24 10 12 C20 12 28 22 28 34" fill="#2D6A4F" stroke="#1A1917" strokeWidth="2" />
      <path d="M28 44 C42 32 48 22 44 10 C34 12 28 20 28 34" fill="#3C8D69" stroke="#1A1917" strokeWidth="2" />
      <path d="M28 44 C24 26 22 14 28 6 C34 14 32 26 28 44" fill="#4ADE80" stroke="#1A1917" strokeWidth="2" />
      <polygon points="14,42 42,42 37,64 19,64" fill="#C97C5D" stroke="#1A1917" strokeWidth="2" />
    </svg>
  );
}

export function PetCanvas({
  pet,
  isStudying,
  lampOff,
  rainActive,
  speech,
  onPetInteract,
  onBallCaught,
  onToggleLamp,
  onOpenMiniGame,
  onOpenShare,
}) {
  const stageRef = useRef(null);
  const actorRef = useRef(null);
  const ballRef = useRef(null);
  const simRef = useRef(createPetEngineState({ width: 640, height: 410 }));
  const dragRef = useRef({ active: false, pointerId: null, startX: 0, startY: 0, lastX: 0, lastY: 0, lastTime: 0, moved: false });
  const latestPropsRef = useRef({ pet, isStudying, lampOff, onBallCaught });
  latestPropsRef.current = { pet, isStudying, lampOff, onBallCaught };

  const [renderState, setRenderState] = useState(PET_STATES.WANDERING);
  const [lookVec, setLookVec] = useState({ x: 0, y: 0 });
  const [walkPhase, setWalkPhase] = useState(0);
  const [particles, setParticles] = useState([]);
  const [ballVisible, setBallVisible] = useState(false);

  const timeInfo = getTimeOfDay();

  function spawnParticles(x, y, glyph = '♥', color = '#F472B6', count = 3) {
    const idBase = Date.now() + Math.random();
    const next = Array.from({ length: count }).map((_, idx) => ({
      id: `${idBase}_${idx}`,
      x: x + (Math.random() - 0.5) * 44,
      y: y - 56 + (Math.random() - 0.5) * 20,
      dx: `${(Math.random() - 0.5) * 52}px`,
      glyph,
      color,
    }));
    setParticles((prev) => [...prev.slice(-14), ...next]);
    window.setTimeout(() => {
      const ids = new Set(next.map((p) => p.id));
      setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
    }, 980);
  }

  // Keep stage dimensions synchronized
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      resizeEngineBounds(simRef.current, rect.width, rect.height);
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);

  // Main requestAnimationFrame loop driving autonomous state machine & physics
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let frameTick = 0;

    const loop = (now) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      frameTick += 1;

      const { pet: p, isStudying: studying, lampOff: dark, onBallCaught: ballCb } = latestPropsRef.current;
      const sim = simRef.current;

      stepPetEngine(sim, dt, {
        vitals: { hunger: p.hunger, energy: p.energy, vibe: p.vibe },
        lampOff: dark,
        isStudying: studying,
        onBounce: (impact) => {
          soundSynth.playBounce(impact);
        },
        onBallCatch: () => {
          soundSynth.playCoin();
          spawnParticles(sim.x, sim.y, '✦', '#F59E0B', 4);
          ballCb?.();
        },
        onStateChange: (nextState) => {
          setRenderState(nextState);
        },
      });

      // Imperatively move DOM actor at 60fps for zero-jank transforms
      if (actorRef.current) {
        actorRef.current.style.transform = `translate3d(${sim.x.toFixed(1)}px, ${sim.y.toFixed(1)}px, 0) scale(${(sim.facing * sim.scaleX).toFixed(3)}, ${sim.scaleY.toFixed(3)})`;
      }

      if (sim.ball && sim.ball.active) {
        if (!ballVisible) setBallVisible(true);
        if (ballRef.current) {
          ballRef.current.style.transform = `translate3d(${sim.ball.x.toFixed(1)}px, ${sim.ball.y.toFixed(1)}px, 0) rotate(${sim.ball.rot.toFixed(1)}deg)`;
        }
      } else if (ballVisible) {
        setBallVisible(false);
      }

      // Throttle React-level eye gaze & foot animation updates (~15Hz)
      if (frameTick % 4 === 0) {
        setWalkPhase(sim.walkPhase);
        if (sim.pointerActive && sim.pointerX !== null && sim.pointerY !== null) {
          const dx = (sim.pointerX - sim.x) * sim.facing;
          const dy = sim.pointerY - (sim.y - 60);
          setLookVec({
            x: Math.max(-2.6, Math.min(2.6, dx / 48)),
            y: Math.max(-2, Math.min(2, dy / 62)),
          });
        } else {
          setLookVec({ x: 0, y: 0 });
        }
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [ballVisible]);

  // Listen for global toss trigger via custom event from StatusDock
  useEffect(() => {
    const handleTossEvent = () => handleTossBall();
    window.addEventListener('pocketpal:toss-ball', handleTossEvent);
    return () => window.removeEventListener('pocketpal:toss-ball', handleTossEvent);
  });

  function handleTossBall() {
    soundSynth.playToyThrow();
    tossBall(simRef.current);
    setBallVisible(true);
    setRenderState(simRef.current.state);
  }

  function handleStagePointerMove(e) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const sim = simRef.current;
    sim.pointerX = px;
    sim.pointerY = py;
    sim.pointerActive = true;

    if (dragRef.current.active && e.pointerId === dragRef.current.pointerId) {
      const now = performance.now();
      const dt = Math.max(8, now - dragRef.current.lastTime) / 1000;
      const moveDist = Math.hypot(px - dragRef.current.startX, py - dragRef.current.startY);
      if (moveDist > 6) dragRef.current.moved = true;
      sim.vx = Math.max(-780, Math.min(780, (px - dragRef.current.lastX) / dt));
      sim.vy = Math.max(-680, Math.min(680, (py - dragRef.current.lastY) / dt));
      sim.x = Math.max(sim.minX, Math.min(sim.maxX, px));
      sim.y = Math.max(92, Math.min(sim.floorY, py + 42));
      dragRef.current.lastX = px;
      dragRef.current.lastY = py;
      dragRef.current.lastTime = now;
    }
  }

  function handleStagePointerLeave() {
    simRef.current.pointerActive = false;
  }

  function handlePetPointerDown(e) {
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: px,
      startY: py,
      lastX: px,
      lastY: py,
      lastTime: performance.now(),
      moved: false,
    };
    simRef.current.state = PET_STATES.DRAGGING;
    simRef.current.scaleX = 0.92;
    simRef.current.scaleY = 1.08;
    setRenderState(PET_STATES.DRAGGING);
  }

  function handlePetPointerUp(e) {
    if (!dragRef.current.active || e.pointerId !== dragRef.current.pointerId) return;
    e.stopPropagation();
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    const sim = simRef.current;

    if (!wasMoved) {
      // Quick click = Pet / Boop!
      if (!lampOff) {
        soundSynth.playPetPurr();
        window.setTimeout(() => soundSynth.playBoopChirp(), 140);
        transitionState(sim, PET_STATES.HAPPY_JUMP, 1.15);
        setRenderState(PET_STATES.HAPPY_JUMP);
        spawnParticles(sim.x, sim.y, '♥', '#F472B6', 4);
        onPetInteract?.();
      } else {
        soundSynth.playSleepChime();
        spawnParticles(sim.x, sim.y, 'z', '#C4B5FD', 2);
      }
    } else {
      // Released after drag -> gravity drop with fling velocity!
      soundSynth.playJump();
      sim.state = PET_STATES.FALLING;
      setRenderState(PET_STATES.FALLING);
    }
  }

  function handleFloorClick(e) {
    if (lampOff || isStudying) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const sim = simRef.current;
    sim.targetX = Math.max(sim.minX, Math.min(sim.maxX, px));
    transitionState(sim, PET_STATES.WANDERING, 4.0);
    setRenderState(PET_STATES.WANDERING);
    soundSynth.playClick();
  }

  const wallpaperKey = (pet.equippedWallpaper || 'default').replace('wall_', '');
  const windowClass =
    timeInfo.period === 'night' || lampOff
      ? 'window-sky-night'
      : timeInfo.period === 'evening'
        ? 'window-sky-evening'
        : 'window-sky-day';

  return (
    <div className="pet-viewport-wrap">
      <div
        ref={stageRef}
        className="pet-stage"
        data-wallpaper={wallpaperKey}
        onPointerMove={handleStagePointerMove}
        onPointerLeave={handleStagePointerLeave}
        onClick={handleFloorClick}
      >
        {/* Background Room Props */}
        <div className={`stage-window ${windowClass}`}>
          {timeInfo.period === 'night' || lampOff ? (
            <svg viewBox="0 0 180 110" width="100%" height="100%" aria-hidden="true">
              <circle cx="132" cy="28" r="14" fill="#FEF3C7" />
              <circle cx="138" cy="24" r="12" fill="#18203A" />
              <circle cx="38" cy="24" r="2" fill="#FFFFFF" opacity="0.85" />
              <circle cx="72" cy="36" r="1.5" fill="#FFFFFF" opacity="0.7" />
              <circle cx="102" cy="18" r="2" fill="#FFFFFF" opacity="0.8" />
            </svg>
          ) : (
            <svg viewBox="0 0 180 110" width="100%" height="100%" aria-hidden="true">
              <circle cx="138" cy="28" r="15" fill={timeInfo.period === 'evening' ? '#FDE68A' : '#FFFBEB'} opacity="0.95" />
              <ellipse cx="48" cy="36" rx="22" ry="9" fill="#FFFFFF" opacity="0.72" />
              <ellipse cx="62" cy="32" rx="16" ry="8" fill="#FFFFFF" opacity="0.8" />
            </svg>
          )}
          {rainActive && <div className="window-rain" />}
          <div className="window-mullion-v" />
          <div className="window-mullion-h" />
        </div>

        {/* Desk Prop */}
        <div className="stage-desk">
          <svg width="128" height="92" viewBox="0 0 128 92" aria-hidden="true">
            <rect x="26" y="4" width="58" height="36" rx="5" fill="#1A1917" />
            <rect x="31" y="9" width="48" height="26" rx="2" fill={isStudying ? '#4ADE80' : '#334155'} opacity="0.88" />
            <rect x="50" y="40" width="10" height="8" fill="#475569" />
            <rect x="4" y="48" width="120" height="10" rx="3" fill="#B58B61" stroke="#1A1917" strokeWidth="2" />
            <rect x="14" y="58" width="8" height="34" fill="#936E4A" stroke="#1A1917" strokeWidth="2" />
            <rect x="106" y="58" width="8" height="34" fill="#936E4A" stroke="#1A1917" strokeWidth="2" />
          </svg>
        </div>

        {/* Upgradeable Desk Plant */}
        <div className="stage-plant">
          <RoomPlant variant={pet.equippedPlant} />
        </div>

        {/* Rug */}
        <div className="stage-rug" />
        <div className="stage-baseboard" />
        <div className="stage-floor" />

        {/* Room Lamp Dim Overlay */}
        <div className={`lamp-overlay ${lampOff ? 'is-dark' : ''}`} />

        {/* Interactive Desk Lamp Switch */}
        <button
          type="button"
          className="stage-lamp-btn"
          onClick={(e) => {
            e.stopPropagation();
            onToggleLamp?.();
          }}
          title={lampOff ? 'Turn lamp on & wake pet' : 'Turn lamp off for sleep mode'}
          aria-label={lampOff ? 'Turn lamp on' : 'Turn lamp off'}
        >
          <svg width="56" height="84" viewBox="0 0 56 84" aria-hidden="true">
            {!lampOff && <polygon points="10,28 46,28 56,82 0,82" fill="rgba(253,230,138,0.22)" />}
            <polygon points="16,10 40,10 46,30 10,30" fill={lampOff ? '#475569' : '#FDE68A'} stroke="#1A1917" strokeWidth="2" />
            <rect x="26" y="30" width="4" height="44" fill="#64748B" stroke="#1A1917" strokeWidth="1.5" />
            <ellipse cx="28" cy="76" rx="14" ry="5" fill="#1A1917" />
          </svg>
        </button>

        {/* Top Viewport HUD */}
        <div className={`stage-hud ${lampOff ? 'is-dark' : ''}`}>
          <div className="stage-identity">
            <img className="stage-logo" src="/PIXO.svg" alt="PIXO" width={20} height={20} />
            <span className="stage-name">{pet.name}</span>
            <span className="stage-state-label">{getStateLabel(renderState)}</span>
          </div>
          {speech && <div className="stage-speech">{speech}</div>}
        </div>

        {/* Toy Ball */}
        {ballVisible && (
          <div ref={ballRef} className="toy-ball">
            <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
              <circle cx="15" cy="15" r="13" fill="#D97757" stroke="#1A1917" strokeWidth="2.2" />
              <path d="M5 10 Q15 16 25 10" fill="none" stroke="#FFFDF9" strokeWidth="2.4" />
              <circle cx="11" cy="8" r="2.2" fill="#FFFFFF" opacity="0.7" />
            </svg>
          </div>
        )}

        {/* Floating Heart / Sparkle Particles */}
        {particles.map((pt) => (
          <span
            key={pt.id}
            className="stage-particle"
            style={{
              left: `${pt.x}px`,
              top: `${pt.y}px`,
              color: pt.color,
              '--dx': pt.dx,
            }}
          >
            {pt.glyph}
          </span>
        ))}

        {/* Autonomous Layered SVG Pet */}
        <div
          ref={actorRef}
          className={`pet-actor ${renderState === PET_STATES.DRAGGING ? 'is-dragging' : ''}`}
          onPointerDown={handlePetPointerDown}
          onPointerUp={handlePetPointerUp}
          onClick={(e) => e.stopPropagation()}
        >
          <PetSprite
            species={pet.species}
            furColor={pet.furColor}
            state={renderState}
            equippedHat={pet.equippedHat}
            equippedGlasses={pet.equippedGlasses}
            equippedAura={pet.equippedAura}
            lookX={lookVec.x}
            lookY={lookVec.y}
            isStudying={isStudying}
            walkOffset={walkPhase}
          />
        </div>
      </div>

      {/* Room Toolbar */}
      <div className="stage-toolbar">
        <div className="toolbar-group">
          <button type="button" className="btn btn-sm" onClick={handleTossBall} disabled={lampOff}>
            Toss Ball
          </button>
          <button type="button" className="btn btn-sm" onClick={onToggleLamp}>
            {lampOff ? 'Lamp On' : 'Sleep Lamp'}
          </button>
          <button type="button" className="btn btn-sm" onClick={onOpenMiniGame} disabled={lampOff}>
            15s Snack Catch
          </button>
          <button type="button" className="btn btn-sm" onClick={onOpenShare}>
            Share Pet Card
          </button>
        </div>
        <span className="stage-tip">Click to pet · drag & fling · tap floor to call</span>
      </div>
    </div>
  );
}
