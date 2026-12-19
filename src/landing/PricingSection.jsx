import React from 'react';
import StudentDiscountBar from './StudentDiscountBar';

const FREE_SPECS = [
  'All 12+ Zero-Token Offline Rust tools unlimited (find, grep, Panic Clean, Coffee Mode, Eyedropper, Compress, Notes, Local TL;DR)',
  '25,000 daily free AI fuel tokens (auto-resets at midnight)',
  'Single-page screen / resume check (up to 6,000 chars)',
  'Starter pet shell (Bit-Bot) + Bestie vibe',
  'Optional personal BYOK slot (Gemini / OpenRouter)',
];

const PRO_SPECS = [
  'Unlimited AI asks & multi-file VS Code project builds',
  'Full multi-page PDF reads & Side-by-Side Job Description (JD) ATS Matcher',
  'Priority gemini-3.8-flash coding engine',
  'All 4 pixel pet shells (Bit-Bot, Mochi-Cat, Sprout, Kuro-Bear)',
  'All personality vibes (Bestie, Hype, Silent)',
  'Zero API key setup required',
];

export default function PricingSection({
  displayName = 'Bit',
  ext = 'exe',
  selectedPlatform = 'windows',
  onSelectPlatform,
  onDownloadFree,
  onOpenProCheckout,
  onOpenStudentCheckout,
  onOpenSafetyDocs,
}) {
  return (
    <section id="pricing" className="pricing-sec" aria-label="Free vs Pro Pass comparison">
      <div className="pricing-sec__head">
        <span className="adopt__slot">04. PRICING &amp; TIERS</span>
        <h2 className="adopt__title">Free forever locally. Pro when you scale.</h2>
        <p className="adopt__sub">
          Every offline Rust superpower stays free forever with zero account. Upgrade only if you want unlimited cloud coding, full multi-page PDF audits, and zero-setup Pro fuel.
        </p>
      </div>

      <div className="pricing-grid">
        <article className="pricing-card">
          <div className="pricing-card__top">
            <span className="pricing-card__kicker">FREE TIER</span>
            <div className="pricing-card__price">
              <strong>$0</strong>
              <span>Forever</span>
            </div>
          </div>
          <p className="pricing-card__summary">
            Full local Rust desktop engine plus daily AI fuel for quick summaries, fixes, and single-page ATS checks.
          </p>
          <ul className="pricing-card__list">
            {FREE_SPECS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="pricing-card__foot">
            <div className="os-toggle" role="group" aria-label="Choose download platform">
              <button
                type="button"
                className={`os-toggle__btn ${selectedPlatform !== 'macos' ? 'os-toggle__btn--active' : ''}`}
                aria-pressed={selectedPlatform !== 'macos'}
                onClick={() => onSelectPlatform?.('windows')}
              >
                Windows (.exe)
              </button>
              <button
                type="button"
                className={`os-toggle__btn ${selectedPlatform === 'macos' ? 'os-toggle__btn--active' : ''}`}
                aria-pressed={selectedPlatform === 'macos'}
                onClick={() => onSelectPlatform?.('macos')}
              >
                macOS (.dmg)
              </button>
            </div>
            <button type="button" className="dl-modal__btn" onClick={onDownloadFree}>
              Download {displayName}.{ext} (Free)
            </button>
          </div>
        </article>

        <article className="pricing-card pricing-card--pro">
          <div className="pricing-card__top">
            <span className="pricing-card__kicker pricing-card__kicker--lime">PRO PASS</span>
            <div className="pricing-card__price">
              <strong>$4.99</strong>
              <span>/mo or ₹249/mo · Lifetime $19</span>
            </div>
          </div>
          <p className="pricing-card__summary">
            Zero-setup unlimited AI fuel, multi-page resume &amp; JD matching, priority coding models, and every shell &amp; vibe unlocked.
          </p>
          <ul className="pricing-card__list">
            {PRO_SPECS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="pricing-card__foot">
            <button
              type="button"
              className="dl-modal__btn dl-modal__btn--primary"
              onClick={onOpenProCheckout}
            >
              Get Pro Pass — Checkout
            </button>
            <button type="button" className="pricing-card__docs-link" onClick={onOpenSafetyDocs}>
              Read Safety &amp; Architecture Docs
            </button>
          </div>
        </article>
      </div>

      <StudentDiscountBar onStudentVerified={onOpenStudentCheckout} />
    </section>
  );
}
