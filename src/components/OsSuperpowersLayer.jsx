import React, { useEffect, useState } from 'react';

/**
 * Self-contained additive UI components for the 4 zero-token OS superpowers:
 * - VitalsMoodOverlay: organic sweat/fan (high CPU/RAM), yawn (low unplugged battery), charging spark
 * - DownloadWatchdogBubble: non-intrusive toast bubble with 1-click actions when ~/Downloads finishes a file
 * - EyedropperButton: crisp pixel dropper button inside the Command Pill
 */

/**
 * @param {{ mood?: string, petState?: string, vitals?: { cpuPercent?: number, ramPercent?: number, batteryPercent?: number | null } | null }} props
 */
export function VitalsMoodOverlay({ mood = 'calm', petState = 'idle', vitals = null }) {
  const [pulse, setPulse] = useState(0);

  useEffect(() => {
    if (mood === 'calm') return undefined;
    const id = window.setInterval(() => setPulse((p) => (p + 1) % 4), 380);
    return () => window.clearInterval(id);
  }, [mood]);

  // Only show ambient vitals reactions when pet isn't actively executing/coding/dragged
  if (petState !== 'idle' && petState !== 'listening') return null;
  if (mood !== 'sweat' && mood !== 'yawn' && mood !== 'charging') return null;

  const title =
    mood === 'sweat'
      ? `Running hot (CPU ${Math.round(vitals?.cpuPercent || 0)}% · RAM ${Math.round(vitals?.ramPercent || 0)}%)`
      : mood === 'yawn'
        ? `Sleepy battery (${vitals?.batteryPercent ?? '?'}%, unplugged)`
        : 'Plugged in & charging!';

  return (
    <div
      style={{
        position: 'absolute',
        top: '-10px',
        left: '50%',
        transform: 'translateX(-50%)',
        pointerEvents: 'none',
        zIndex: 4,
      }}
      title={title}
      aria-hidden="true"
    >
      {mood === 'sweat' && (
        <svg width="46" height="24" viewBox="0 0 23 12" shapeRendering="crispEdges">
          {/* Pixel sweat drop */}
          <rect x="2" y={pulse % 2 === 0 ? 3 : 4} width="2" height="3" fill="#38BDF8" />
          <rect x="2.5" y={pulse % 2 === 0 ? 2 : 3} width="1" height="1" fill="#E0F2FE" />
          {/* Tiny cooling fan spinning */}
          <rect x="16" y="4" width="5" height="5" fill="#141418" stroke="#242429" strokeWidth="0.6" />
          <rect
            x={pulse % 2 === 0 ? 17 : 18}
            y={pulse % 2 === 0 ? 6 : 4.6}
            width={pulse % 2 === 0 ? 3 : 1}
            height={pulse % 2 === 0 ? 1 : 3.8}
            fill="#B8FF3B"
          />
        </svg>
      )}

      {mood === 'yawn' && (
        <svg width="36" height="22" viewBox="0 0 18 11" shapeRendering="crispEdges">
          {/* Floating pixel Zzz */}
          <rect x="3" y={pulse % 2 === 0 ? 5 : 4} width="3" height="0.9" fill="#FFBE3D" />
          <rect x="4" y={pulse % 2 === 0 ? 6 : 5} width="1" height="0.9" fill="#FFBE3D" />
          <rect x="3" y={pulse % 2 === 0 ? 7 : 6} width="3" height="0.9" fill="#FFBE3D" />
          <rect x="10" y={pulse % 2 === 0 ? 2 : 1} width="4" height="1" fill="#F4F4F0" opacity="0.9" />
          <rect x="11.5" y={pulse % 2 === 0 ? 3 : 2} width="1.2" height="1" fill="#F4F4F0" opacity="0.9" />
          <rect x="10" y={pulse % 2 === 0 ? 4 : 3} width="4" height="1" fill="#F4F4F0" opacity="0.9" />
        </svg>
      )}

      {mood === 'charging' && (
        <svg width="26" height="24" viewBox="0 0 13 12" shapeRendering="crispEdges">
          <rect x="6" y={pulse % 2 === 0 ? 1 : 0.5} width="3" height="2" fill="#B8FF3B" />
          <rect x="4" y={pulse % 2 === 0 ? 3 : 2.5} width="5" height="2" fill="#FFBE3D" />
          <rect x="5" y={pulse % 2 === 0 ? 5 : 4.5} width="3" height="3" fill="#B8FF3B" />
          <rect x="4" y={pulse % 2 === 0 ? 8 : 7.5} width="2" height="2" fill="#F4F4F0" />
        </svg>
      )}
    </div>
  );
}

/**
 * Non-intrusive speech bubble triggered when ~/Downloads receives a finished file.
 * @param {{
 *   notice: { path: string, name: string, ext: string, isImage: boolean, headline: string, message: string } | null,
 *   style: React.CSSProperties,
 *   bubbleRef?: React.RefObject<HTMLDivElement | null>,
 *   onTldr: () => void,
 *   onPanicClean: () => void,
 *   onCompress: (path: string) => void,
 *   onOpen: (path: string) => void,
 *   onDismiss: () => void,
 * }} props
 */
export function DownloadWatchdogBubble({
  notice,
  style,
  bubbleRef,
  onTldr,
  onPanicClean,
  onCompress,
  onOpen,
  onDismiss,
}) {
  if (!notice) return null;

  return (
    <div
      ref={bubbleRef}
      className="dp-toast dp-toast--code"
      style={style}
      role="status"
      aria-live="polite"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="dp-toast-head">
        <span className="dp-local-badge">0 TOKENS • DOWNLOADED</span>
        <button
          type="button"
          className="dp-icon-btn"
          aria-label="Dismiss download alert"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
      <div className="dp-toast-text">{notice.message}</div>
      <div className="dp-row" style={{ marginTop: '6px' }}>
        {notice.isImage ? (
          <button
            type="button"
            className="dp-quick-chip dp-quick-chip--accent"
            onClick={() => onCompress(notice.path)}
          >
            Compress -min.jpg
          </button>
        ) : (
          <button
            type="button"
            className="dp-quick-chip dp-quick-chip--accent"
            onClick={onTldr}
          >
            0-Token TL;DR
          </button>
        )}
        <button type="button" className="dp-quick-chip" onClick={onPanicClean}>
          Panic Clean
        </button>
        <button type="button" className="dp-quick-chip" onClick={() => onOpen(notice.path)}>
          Open
        </button>
      </div>
    </div>
  );
}

/**
 * Compact pixel dropper trigger button for the Command Pill.
 * @param {{ onClick: () => void, disabled?: boolean }} props
 */
export function EyedropperButton({ onClick, disabled = false }) {
  return (
    <button
      type="button"
      className="dp-icon-btn"
      title="Pick screen pixel color (`pick color` / `eyedropper`)"
      aria-label="Pick screen pixel color"
      onClick={onClick}
      disabled={disabled}
      style={{ flexShrink: 0 }}
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M13.5 2.5a1.8 1.8 0 0 0-2.5 0L8.8 4.7l-.9-.9-1.1 1.1 1.2 1.2-4.6 4.6V13h2.3l4.6-4.6 1.2 1.2 1.1-1.1-.9-.9 2.2-2.2a1.8 1.8 0 0 0 0-2.9Z"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
