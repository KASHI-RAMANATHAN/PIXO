import React from 'react';

/**
 * Inline Command Pill upgrade prompt shown when:
 * - Free daily 25k AI fuel hits 0 (`reason === 'limit'`)
 * - Input / document exceeds the 6,000-char free single-call limit (`reason === 'large_file'`)
 * - User clicks a Pro-locked feature like JD Matcher, Full PDF TL;DR, or locked shells/vibes (`reason === 'pro_feature'`)
 *
 * @param {{
 *   upgradePrompt: { reason: 'limit' | 'large_file' | 'pro_feature', feature?: string } | null,
 *   isPro?: boolean,
 *   onDismiss: () => void,
 *   onComparePricing: () => void,
 *   onOpenProActivation: () => void,
 * }} props
 */
export function ProGateModal({
  upgradePrompt,
  isPro = false,
  onDismiss,
  onComparePricing,
  onOpenProActivation,
}) {
  if (!upgradePrompt || isPro) return null;

  const isLimit = upgradePrompt.reason === 'limit';
  const isLargeFile = upgradePrompt.reason === 'large_file';

  const title = isLimit
    ? 'Daily 25k AI fuel depleted'
    : isLargeFile
      ? 'Large multi-page file requires Pro'
      : `${upgradePrompt.feature || 'Pro Feature'} requires Pro`;

  const copy = isLimit
    ? 'Your 25,000 free daily AI tokens reset at midnight. All Offline Rust Tools (find, grep, Panic Clean, Coffee Mode, compress, eyedropper, local TL;DR) still work right now.'
    : isLargeFile
      ? 'Free tier handles up to 6,000 chars per call. Upgrade to Pro or add a BYOK key for full multi-page PDFs & large repos—all Offline Rust Tools still work right now.'
      : `Unlock ${upgradePrompt.feature || 'all shells, vibes, JD Matcher & unlimited fuel'} with Pro Pass. All Offline Rust Tools still work right now.`;

  return (
    <div className="dp-upgrade-card" role="region" aria-label="Fuel Empty or Pro Required">
      <div className="dp-upgrade-head">
        <span className="dp-upgrade-title">{title}</span>
        <button
          type="button"
          className="dp-icon-btn"
          aria-label="Dismiss Pro notice"
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
      <p className="dp-upgrade-copy">{copy}</p>
      <div className="dp-row">
        <button
          type="button"
          className="dp-btn dp-btn--sm"
          onClick={onComparePricing}
        >
          Compare Free vs. Pro
        </button>
        <button
          type="button"
          className="dp-btn dp-btn--accent dp-btn--sm"
          onClick={onOpenProActivation}
        >
          Enter License Key / BYOK
        </button>
      </div>
    </div>
  );
}
