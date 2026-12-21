import React, { useEffect, useState } from 'react';
import {
  SPRITES,
  PALETTE,
  LEAF_ROWS,
  HEADPHONE_ROWS,
} from '../landing/pixelSprites';

/**
 * Unified 16x16 pixel-grid pet renderer using the EXACT landing page designs:
 * - bitbot   (Bit-Bot)
 * - mochicat (Mochi-Cat)
 * - sprout   (Sprout)
 * - kurobear (Kuro-Bear)
 *
 * Layered with smooth cursor eye-shift, blinking, bounce, Headphones (Locked In),
 * executing pixel progress bar, success sparkles, and alert '!' badge.
 */
export function PetSprite({
  petType = 'bitbot',
  petName = 'Bit',
  state = 'idle',
  lookX = 0,
  lookY = 0,
  progress = 0,
  size = 128,
  facing = 1,
  focusHeadphones = false,
  speechText = '',
  simActivity = '',
  simEnergy = 100,
  simFocus = 0,
  simBoredom = 0,
  simMoodLabel = '',
}) {
  const [blinking, setBlinking] = useState(false);
  const [tick, setTick] = useState(0);
  const [speechVisible, setSpeechVisible] = useState(false);

  useEffect(() => {
    if (speechText) {
      setSpeechVisible(true);
      const timer = setTimeout(() => setSpeechVisible(false), 4000);
      return () => clearTimeout(timer);
    }
  }, [speechText]);

  const safeType = SPRITES[petType] ? petType : 'bitbot';
  const sprite = SPRITES[safeType];
  const simEnergyValue = Number.isFinite(Number(simEnergy)) ? Number(simEnergy) : 100;
  const simFocusValue = Number.isFinite(Number(simFocus)) ? Number(simFocus) : 0;
  const simBoredomValue = Number.isFinite(Number(simBoredom)) ? Number(simBoredom) : 0;
  const isSimSleeping = simActivity === 'sleeping';
  const isSimBored = simActivity === 'bored' || simBoredomValue >= 68;
  const isSimFocused =
    simActivity === 'coding' || simActivity === 'creating' || simActivity === 'listening' || simFocusValue >= 70;
  const isSimTired = simEnergyValue < 28;

  // Organic periodic blink
  useEffect(() => {
    if (isSimSleeping || (state !== 'idle' && state !== 'listening')) {
      setBlinking(false);
      return;
    }
    let timer;
    const schedule = () => {
      const wait = safeType === 'kurobear' ? 2300 + Math.random() * 2100 : 2800 + Math.random() * 2800;
      timer = window.setTimeout(() => {
        setBlinking(true);
        timer = window.setTimeout(() => {
          setBlinking(false);
          schedule();
        }, 125);
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [state, safeType, isSimSleeping]);

  // Subtle retro pixel clock
  useEffect(() => {
    const ms = isSimSleeping
      ? 520
      : state === 'executing' || state === 'coding' || state === 'thinking' || state === 'running' || state === 'editing' || state === 'review'
        ? 110
        : state === 'alert' || state === 'failed'
          ? 150
          : isSimBored
            ? 175
            : 260;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 12), ms);
    return () => window.clearInterval(id);
  }, [state, isSimSleeping, isSimBored]);

  const isListening = state === 'listening';
  const isCoding = state === 'coding';
  const isExecuting = state === 'executing';
  const isSuccess = state === 'success';
  const isAlert = state === 'alert';
  const isDragged = state === 'dragged';
  const isThinking = state === 'thinking';
  const isRunning = state === 'running';
  const isEditing = state === 'editing';
  const isReview = state === 'review';
  const isFailed = state === 'failed';

  // Determine glow color based on state
  const glowColor = isThinking || isRunning || isEditing || isReview
    ? '#B8FF3B'
    : isFailed
      ? '#FFBE3D'
      : isSuccess
        ? '#B8FF3B'
        : isListening
          ? '#B8FF3B'
          : isCoding
            ? '#B8FF3B'
            : 'transparent';

  const isAgentActive = isThinking || isRunning || isEditing || isReview || isFailed || isSuccess;

  // Micro pixel shift for expressive cursor tracking inside the 16x16 grid
  const shiftX = Math.max(-0.45, Math.min(0.45, lookX * 0.45)) * (facing < 0 ? -1 : 1);
  const shiftY = Math.max(-0.35, Math.min(0.35, lookY * 0.35));

  const bodyBobY = isDragged
    ? 0
    : isExecuting || isCoding
      ? (tick % 2 === 0 ? -0.45 : 0)
      : isSuccess
        ? (tick % 2 === 0 ? -0.75 : 0)
        : isThinking || isRunning || isEditing || isReview
          ? (tick % 3 === 0 ? -0.4 : 0)
          : isFailed
            ? (tick % 2 === 0 ? -0.3 : 0)
            : (tick % 4 < 2 ? 0 : -0.35);

  const leafLiftY = tick % 4 < 2 ? 0 : -0.65;
  const simBobY = isSimSleeping
    ? tick % 2 === 0 ? 0.12 : 0.18
    : isSimBored
      ? tick % 2 === 0 ? -0.6 : 0.1
      : isSimFocused && tick % 3 === 0
        ? -0.35
        : 0;
  const alertBounce = tick % 2 === 0 ? 0 : -0.6;
  const clampedProgress = Math.max(8, Math.min(100, Math.round(progress || ((tick * 12) % 92) + 8)));
  const progressWidth = (clampedProgress / 100) * 10;

  // Render exact rows from landing/pixelSprites.jsx, optionally blinking eye pixels
  const eyeRowIndex = safeType === 'bitbot' ? 7 : safeType === 'mochicat' ? 7 : safeType === 'sprout' ? 4 : 6;
  const bodyRects = [];
  const eyeGlintRects = [];

  sprite.rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const fill = PALETTE[ch];
      if (!fill) return;

      // Identify interactive eye-pupil pixels so they smoothly track the cursor & blink
      const isBitbotEye = safeType === 'bitbot' && (y === 6 || y === 7) && (ch === 'W' || ch === 'l' || ch === 'L');
      const isMochiEye = safeType === 'mochicat' && (y === 7 || y === 8) && ch === 'L';
      const isSproutEye = safeType === 'sprout' && y === 4 && ch === 'D';
      const isKuroEye = safeType === 'kurobear' && y === 6 && ch === 'D';
      const isEye = isBitbotEye || isMochiEye || isSproutEye || isKuroEye;

      if (isEye && blinking) {
        if (y === eyeRowIndex) {
          eyeGlintRects.push(
            <rect key={`b-${x}-${y}`} x={x} y={y + 0.35} width="1.02" height="0.35" fill={PALETTE.L} />
          );
        } else {
          // Fill upper white row of Bit-Bot with dark body while blinking
          bodyRects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={PALETTE.K} />);
        }
        return;
      }

      if (isEye) {
        const pupilColor =
          isAlert && (ch === 'l' || ch === 'L')
            ? '#FFBE3D'
            : isSuccess && (ch === 'l' || ch === 'L' || ch === 'D')
              ? '#B8FF3B'
              : fill;
        const dx = ch === 'W' ? 0 : shiftX;
        const dy = ch === 'W' ? 0 : shiftY;
        eyeGlintRects.push(
          <rect
            key={`e-${x}-${y}`}
            x={x + dx}
            y={y + dy}
            width="1.02"
            height="1.02"
            fill={pupilColor}
          />
        );
        if (ch !== 'W') {
          // Preserve dark eye socket behind shifted pupil
          const socketColor = safeType === 'sprout' ? PALETTE.W : PALETTE.K;
          bodyRects.push(<rect key={`s-${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={socketColor} />);
        }
        return;
      }

      // Skip Sprout static leaf pixels if animating floating leaf separately
      if (safeType === 'sprout' && y === 0) return;

      bodyRects.push(
        <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={fill} />
      );
    });
  });

  // Render optional Sprout animated bouncing leaf overlay
  const leafRects = [];
  if (safeType === 'sprout') {
    LEAF_ROWS.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const fill = PALETTE[ch];
        if (fill) {
          leafRects.push(
            <rect key={`leaf-${x}-${y}`} x={x + 4} y={y - 2 + leafLiftY} width="1.02" height="1.02" fill={fill} />
          );
        }
      });
    });
  }

  // Render exact landing-page headphones overlay when Locked In focus mode is active
  const headphoneRects = [];
  if (focusHeadphones && safeType !== 'kurobear') {
    HEADPHONE_ROWS.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        const fill = PALETTE[ch];
        if (fill) {
          const glow = ch === 'L' ? (tick % 2 === 0 ? '#B8FF3B' : '#F4F4F0') : fill;
          headphoneRects.push(
            <rect key={`hp-${x}-${y}`} x={x} y={y + 2} width="1.02" height="1.02" fill={glow} />
          );
        }
      });
    });
  }

  return (
    <svg
      className={`pet-pixel-svg${isSimSleeping ? ' pet-pixel-svg--sleeping' : ''}${isSimTired ? ' pet-pixel-svg--tired' : ''}${isSimFocused ? ' pet-pixel-svg--focused' : ''}`}
      data-sim-activity={simActivity || undefined}
      width={size}
      height={size}
      viewBox="0 -2 16 18"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`${petName} (${sprite.name}, ${state}${simMoodLabel ? `, ${simMoodLabel}` : ''})`}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        imageRendering: 'pixelated',
        transform: facing < 0 ? 'scaleX(-1)' : undefined,
      }}
    >
      {/* Subtle contact shadow */}
      {!isDragged && (
        <rect x="3.5" y="13.5" width="9" height="0.9" fill="#000000" opacity="0.45" />
      )}

      {/* Main sprite body */}
      <g transform={`translate(0, ${bodyBobY + simBobY})`}>
        {bodyRects}
        {eyeGlintRects}
        {leafRects}
        {headphoneRects}

        {/* Tiny pixel coding glasses overlay when pet is in coding state */}
        {isCoding && (
          <g transform={`translate(0, ${safeType === 'sprout' ? -2 : safeType === 'kurobear' ? -0.6 : 0})`}>
            {/* Left frame */}
            <rect x="3.5" y="5.6" width="3.7" height="2.9" fill="#B8FF3B" opacity="0.22" />
            <rect x="3.2" y="5.4" width="4.2" height="0.5" fill="#F4F4F0" />
            <rect x="3.2" y="8.2" width="4.2" height="0.5" fill="#F4F4F0" />
            <rect x="3.2" y="5.4" width="0.5" height="3.3" fill="#F4F4F0" />
            <rect x="6.9" y="5.4" width="0.5" height="3.3" fill="#F4F4F0" />
            {/* Bridge */}
            <rect x="7.4" y="6.3" width="1.2" height="0.55" fill="#B8FF3B" />
            {/* Right frame */}
            <rect x="8.8" y="5.6" width="3.7" height="2.9" fill="#B8FF3B" opacity="0.22" />
            <rect x="8.6" y="5.4" width="4.2" height="0.5" fill="#F4F4F0" />
            <rect x="8.6" y="8.2" width="4.2" height="0.5" fill="#F4F4F0" />
            <rect x="8.6" y="5.4" width="0.5" height="3.3" fill="#F4F4F0" />
            <rect x="12.3" y="5.4" width="0.5" height="3.3" fill="#F4F4F0" />
            {/* Animated glare pixel */}
            <rect x={tick % 4 < 2 ? 4.2 : 5.2} y="6.1" width="0.7" height="0.7" fill="#B8FF3B" />
            <rect x={tick % 4 < 2 ? 9.6 : 10.6} y="6.1" width="0.7" height="0.7" fill="#B8FF3B" />
          </g>
        )}

        {/* Listening glow / agent active glow */}
        {(isListening || isAgentActive) && (
          <rect
            x="7"
            y="-0.8"
            width="2"
            height="0.6"
            fill="#B8FF3B"
            opacity={tick % 2 === 0 ? 0.95 : 0.3}
          />
        )}
      </g>

      {/* Executing / coding sparks */}
      {(isExecuting || isCoding) && (
        <g>
          <rect x={tick % 2 === 0 ? 1 : 2} y={tick % 3 === 0 ? 3 : 5} width="0.9" height="0.9" fill="#B8FF3B" />
          <rect x={tick % 2 === 0 ? 14 : 13} y={tick % 3 === 1 ? 3 : 6} width="0.9" height="0.9" fill="#F4F4F0" />
          <rect x="14.2" y="9" width="0.8" height="0.8" fill="#B8FF3B" />
          {isCoding && (
            <>
              <rect x={tick % 3 === 0 ? 0.6 : 1.4} y="8.5" width="0.85" height="0.85" fill="#FFBE3D" />
              <rect x="1.2" y={tick % 2 === 0 ? 1.4 : 2.1} width="0.7" height="0.7" fill="#B8FF3B" />
            </>
          )}
        </g>
      )}

      {/* Success lime sparkles */}
      {isSuccess && (
        <g>
          <rect x="1.5" y={2 + (tick % 2) * 0.4} width="0.9" height="0.9" fill="#B8FF3B" />
          <rect x="13.5" y={1.5 + ((tick + 1) % 2) * 0.4} width="0.9" height="0.9" fill="#B8FF3B" />
          <rect x="14" y="6.5" width="0.7" height="0.7" fill="#F4F4F0" />
        </g>
      )}

      {/* Alert bouncing pixel '!' badge */}
      {isAlert && (
        <g transform={`translate(${facing < 0 ? 0.4 : 12.6}, ${-0.6 + alertBounce})`}>
          <rect x="0" y="0" width="2.8" height="4.2" fill="#0A0A0B" />
          <rect x="0.3" y="0.3" width="2.2" height="3.6" fill="#FFBE3D" />
          <rect x="1.05" y="0.7" width="0.7" height="1.6" fill="#0A0A0B" />
          <rect x="1.05" y="2.8" width="0.7" height="0.7" fill="#0A0A0B" />
        </g>
      )}

      {/* Failed indicator (red '!' badge) */}
      {isFailed && (
        <g transform={`translate(${facing < 0 ? 0.4 : 12.6}, ${-0.6 + (tick % 2 === 0 ? 0 : -0.3)})`}>
          <rect x="0" y="0" width="2.8" height="4.2" fill="#0A0A0B" />
          <rect x="0.3" y="0.3" width="2.2" height="3.6" fill="#FF4444" />
          <rect x="1.05" y="0.7" width="0.7" height="1.6" fill="#0A0A0B" />
          <rect x="1.05" y="2.8" width="0.7" height="0.7" fill="#0A0A0B" />
        </g>
      )}

      {/* Pixel progress bar right under feet during executing or coding */}
      {(isExecuting || isCoding) && (
        <g transform="translate(2.5, 14.3)">
          <rect x="0" y="0" width="11" height="1.4" fill="#0A0A0B" stroke="#242429" strokeWidth="0.25" />
          <rect x="0.5" y="0.35" width={progressWidth} height="0.7" fill="#B8FF3B" />
        </g>
      )}

      {/* Local simulation reactions: sleepy Zzz / bored fidget dots (0 tokens) */}
      {isSimSleeping && (
        <g className="pet-sim-zzz">
          <rect x="11.8" y="0.8" width="2.4" height="0.55" fill="#F4F4F0" opacity="0.9" />
          <rect x="13.6" y="1.35" width="0.6" height="0.7" fill="#F4F4F0" opacity="0.9" />
          <rect x="11.8" y="2.05" width="2.4" height="0.55" fill="#F4F4F0" opacity="0.9" />
          <rect x="9.8" y="-1.4" width="1.8" height="0.45" fill="#B8FF3B" opacity="0.8" />
          <rect x="11.0" y="-0.95" width="0.5" height="0.5" fill="#B8FF3B" opacity="0.8" />
          <rect x="9.8" y="-0.5" width="1.8" height="0.45" fill="#B8FF3B" opacity="0.8" />
        </g>
      )}
      {isSimBored && (
        <g className="pet-sim-bored-dots">
          <rect x="12.2" y="0.2" width="0.8" height="0.8" fill="#FFBE3D" />
          <rect x="13.6" y="-0.4" width="0.8" height="0.8" fill="#FFBE3D" opacity="0.75" />
          <rect x="14.8" y="-1.0" width="0.8" height="0.8" fill="#FFBE3D" opacity="0.5" />
        </g>
      )}

      {/* Speech bubble for agent messages */}
      {speechVisible && speechText && (
        <g transform="translate(4, -10)">
          {/* Bubble background */}
          <rect x="0" y="0" width="8" height="4" fill="#0A0A0B" stroke="#B8FF3B" strokeWidth="0.2" />
          {/* Tail pointing down to pet */}
          <polygon points="3,4 5,4 4,6" fill="#0A0A0B" stroke="#B8FF3B" strokeWidth="0.2" />
          {/* Text placeholder pixels - show dots for long text */}
          <rect x="1" y="1.5" width="0.6" height="0.6" fill="#B8FF3B" />
          <rect x="2.5" y="1.5" width="0.6" height="0.6" fill="#B8FF3B" />
          <rect x="4" y="1.5" width="0.6" height="0.6" fill="#B8FF3B" />
          <rect x="5.5" y="1.5" width="0.6" height="0.6" fill="#B8FF3B" opacity="0.5" />
        </g>
      )}
    </svg>
  );
}
