import React, { useEffect } from 'react';

const OFFLINE_TOOLS = [
  'find / grep',
  'Panic Clean (+ Manifest & Undo)',
  'Image Compression',
  'Pixel Eyedropper',
  'Tracking-Link Stripper',
  'Coffee Mode',
  'Quick Notes',
  '3-Bullet Page TL;DR',
  'Brown Noise & Rain',
];

export default function SafetyDocsModal({ open, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="dl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Security, Privacy and Local-First Architecture"
      onClick={onClose}
    >
      <div className="safety-modal" onClick={(e) => e.stopPropagation()}>
        <div className="safety-modal__head">
          <div>
            <span className="dl-modal__eyebrow">SECURITY, PRIVACY &amp; LOCAL-FIRST ARCHITECTURE</span>
            <h3 className="dl-modal__title">Local-first by design. Zero snooping.</h3>
            <p className="safety-modal__sub">
              Engineered as a &lt; 10 MB native Tauri v2 (Rust) binary with strict boundaries on what the companion can and cannot touch.
            </p>
          </div>
          <button
            type="button"
            className="safety-modal__close"
            onClick={onClose}
            aria-label="Close Security and Architecture Docs"
          >
            Close
          </button>
        </div>

        <div className="safety-modal__grid">
          <section className="safety-card">
            <span className="safety-card__index">01.</span>
            <h4 className="safety-card__title">Zero Background Snooping</h4>
            <ul className="safety-card__list">
              <li>
                <strong>No Screen Recording or Screenshots:</strong> Never captures, records, or uploads screen images. When you explicitly click <strong>Read Screen / ATS Check</strong>, Rust reads plain text via native OS accessibility APIs (<code>UIAutomation</code> / <code>AXUIElement</code>) or your active clipboard.
              </li>
              <li>
                <strong>No Keylogging:</strong> Keyboard hooks are never used to record typing. Pressing <code>Alt+Space</code> only registers the summon hotkey with the OS.
              </li>
              <li>
                <strong>Zero Telemetry or Tracking:</strong> No analytics SDKs, ad trackers, or background usage beacons inside the binary.
              </li>
            </ul>
          </section>

          <section className="safety-card">
            <span className="safety-card__index">02.</span>
            <h4 className="safety-card__title">True Offline Execution (Rust Core)</h4>
            <ul className="safety-card__list">
              <li>
                <strong>80%+ 100% Offline:</strong> Runs natively in compiled Rust on your CPU with zero internet and zero LLM tokens.
              </li>
              <li>
                <strong>Scoped File &amp; Content Search:</strong> Parallel <code>find</code> and <code>grep</code> strictly scoped to <code>~/Desktop</code>, <code>~/Downloads</code>, and <code>~/Documents</code>.
              </li>
              <li>
                <strong>Safe Panic Clean:</strong> Organizes loose files into dated folders with a full manifest log and <strong>1-click Undo</strong>—nothing is ever permanently deleted.
              </li>
            </ul>
            <div className="safety-tools-list">
              {OFFLINE_TOOLS.map((tool) => (
                <span key={tool} className="safety-tool-item">
                  {tool}
                </span>
              ))}
            </div>
          </section>

          <section className="safety-card">
            <span className="safety-card__index">03.</span>
            <h4 className="safety-card__title">Click-Through Overlay Safety</h4>
            <ul className="safety-card__list">
              <li>
                <strong>Zero Window Borders:</strong> Rendered on a hardware-accelerated transparent layer where only the 64×64 pixel sprite and active Command Pill receive pointer events.
              </li>
              <li>
                <strong>99% Untouched Screen:</strong> Using Tauri&apos;s <code>set_ignore_cursor_events</code>, all clicks outside the pet pass directly through to your underlying apps, browser, and games.
              </li>
            </ul>
          </section>

          <section className="safety-card">
            <span className="safety-card__index">04.</span>
            <h4 className="safety-card__title">Credential &amp; API Key Isolation</h4>
            <ul className="safety-card__list">
              <li>
                <strong>No Embedded Master Keys:</strong> The compiled binary contains zero hardcoded LLM provider keys.
              </li>
              <li>
                <strong>Pro Pass:</strong> Authenticates via a Dodo Payments license key against a stateless proxy that discards prompts immediately after streaming.
              </li>
              <li>
                <strong>BYOK (Bring Your Own Key):</strong> Optional personal API keys stay strictly on your local machine and go directly from your device to Google AI Studio or OpenRouter.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
