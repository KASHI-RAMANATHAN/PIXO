import React, { useEffect, useState } from 'react';
import { resolveProxyUrl } from '../utils/aiClient';

const PLANS = {
  monthly: {
    id: 'monthly',
    label: 'Monthly Pass',
    usd: '$4.99/mo',
    inr: '₹249/mo',
    caption: 'Billed monthly · Cancel anytime',
    dodoFallbackUrl: import.meta.env.VITE_DODO_CHECKOUT_MONTHLY_URL || 'https://checkout.dodopayments.com',
    razorpayUrl: import.meta.env.VITE_RAZORPAY_MONTHLY_URL || 'https://razorpay.com/payment-links',
  },
  lifetime: {
    id: 'lifetime',
    label: 'Lifetime Pass',
    usd: '$19 once',
    inr: '₹999 once',
    caption: 'One-time unlock · Keep Pro Pass forever',
    dodoFallbackUrl: import.meta.env.VITE_DODO_CHECKOUT_LIFETIME_URL || 'https://checkout.dodopayments.com',
    razorpayUrl: import.meta.env.VITE_RAZORPAY_LIFETIME_URL || 'https://razorpay.com/payment-links',
  },
};

function sanitizeExternalUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // ignore
  }
  return '';
}

export default function ProCheckoutModal({
  open,
  onClose,
  petSummary,
  studentSession = null,
  onDownloadInstaller,
}) {
  const [billing, setBilling] = useState('monthly'); // 'monthly' | 'lifetime'
  const [dodoState, setDodoState] = useState({ busy: false, url: '', error: '' });
  const [selectedGateway, setSelectedGateway] = useState(null); // null | 'dodo' | 'razorpay'

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setSelectedGateway(null);
      setDodoState({ busy: false, url: '', error: '' });
    } else if (studentSession?.verified && studentSession?.checkoutUrl) {
      setBilling('monthly');
      setDodoState({ busy: false, url: sanitizeExternalUrl(studentSession.checkoutUrl), error: '' });
    }
  }, [open, studentSession]);

  if (!open) return null;

  const isStudent = Boolean(studentSession?.verified);
  const plan = PLANS[billing];
  const petName = petSummary?.petName || 'Bit';
  const petType = petSummary?.petType || 'bitbot';
  const vibe = petSummary?.vibe || 'bestie';
  const filename = petSummary?.filename || 'DeskPet-Bit-bitbot-bestie.exe';

  const handlePrepareDodoCheckout = async () => {
    if (isStudent && dodoState.url) {
      setSelectedGateway('dodo');
      return;
    }
    setDodoState({ busy: true, url: '', error: '' });
    try {
      const res = await fetch(resolveProxyUrl('/dodo/checkout'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: billing,
          returnUrl: typeof window !== 'undefined' ? window.location.href : '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      const safe = sanitizeExternalUrl(data?.checkoutUrl) || plan.dodoFallbackUrl;
      setDodoState({ busy: false, url: safe, error: '' });
      setSelectedGateway('dodo');
    } catch {
      setDodoState({ busy: false, url: plan.dodoFallbackUrl, error: '' });
      setSelectedGateway('dodo');
    }
  };

  return (
    <div
      className="dl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Pro Pass Checkout"
      onClick={onClose}
    >
      <div className="pro-checkout" onClick={(e) => e.stopPropagation()}>
        <div className="safety-modal__head">
          <div>
            <span className="dl-modal__eyebrow">
              {isStudent ? 'STUDENT PRO PASS · 50% OFF' : 'PRO PASS · DODO CHECKOUT'}
            </span>
            <h3 className="dl-modal__title">
              {isStudent ? `Unlock ${petName} Student Pro` : `Unlock ${petName} Pro`}
            </h3>
            <p className="safety-modal__sub">
              Bundle ready: <code>{filename}</code> ({petType} · {vibe})
            </p>
          </div>
          <button
            type="button"
            className="safety-modal__close"
            onClick={onClose}
            aria-label="Close Pro Checkout"
          >
            Close
          </button>
        </div>

        {isStudent ? (
          <div className="pro-checkout__student-card">
            <span className="student-verified-badge">STUDENT VERIFIED • 50% OFF APPLIED</span>
            <div className="pro-checkout__summary-row">
              <span>Student Monthly Pass (Code {studentSession.discountCode || 'STUDENT50'} locked)</span>
              <strong>$2.49/mo · ₹129/mo</strong>
            </div>
            <p className="pro-checkout__caption">
              Verified for <strong>{studentSession.email}</strong> · Discount code is pre-applied and locked at checkout.
            </p>
          </div>
        ) : (
          <div className="pro-checkout__toggle" role="tablist" aria-label="Billing interval">
            <button
              type="button"
              role="tab"
              aria-selected={billing === 'monthly'}
              className={`pro-checkout__tab ${billing === 'monthly' ? 'pro-checkout__tab--active' : ''}`}
              onClick={() => {
                setBilling('monthly');
                setDodoState({ busy: false, url: '', error: '' });
              }}
            >
              <span>Monthly</span>
              <strong>$4.99 / ₹249</strong>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={billing === 'lifetime'}
              className={`pro-checkout__tab ${billing === 'lifetime' ? 'pro-checkout__tab--active' : ''}`}
              onClick={() => {
                setBilling('lifetime');
                setDodoState({ busy: false, url: '', error: '' });
              }}
            >
              <span>Lifetime</span>
              <strong>$19 / ₹999</strong>
            </button>
          </div>
        )}

        {/* Selected plan summary */}
        <div className="pro-checkout__summary">
          {!isStudent && (
            <>
              <div className="pro-checkout__summary-row">
                <span>{plan.label}</span>
                <strong>
                  {plan.usd} · {plan.inr}
                </strong>
              </div>
              <p className="pro-checkout__caption">{plan.caption}</p>
            </>
          )}
          <ul className="pro-checkout__perks">
            <li>Unlimited AI asks, multi-file VS Code builds &amp; gemini-3.8-flash</li>
            <li>Full multi-page PDF checks &amp; Side-by-Side JD Matcher</li>
            <li>All 4 shells (Bit-Bot, Mochi-Cat, Sprout, Kuro-Bear) &amp; vibes</li>
          </ul>
        </div>

        {/* Payment Gateways: Dodo Payments (Card / UPI / Global) + Razorpay fallback */}
        <div className="pro-checkout__gateways">
          {isStudent && dodoState.url ? (
            <a
              href={dodoState.url}
              target="_blank"
              rel="noopener noreferrer"
              className="dl-modal__btn dl-modal__btn--primary"
              onClick={() => setSelectedGateway('dodo')}
            >
              Pay with Dodo Payments ($2.49/mo · ₹129/mo)
            </a>
          ) : dodoState.url ? (
            <a
              href={dodoState.url}
              target="_blank"
              rel="noopener noreferrer"
              className="dl-modal__btn dl-modal__btn--primary"
              onClick={() => setSelectedGateway('dodo')}
            >
              Open Dodo Checkout ({plan.usd}) ↗
            </a>
          ) : (
            <button
              type="button"
              className="dl-modal__btn dl-modal__btn--primary"
              disabled={dodoState.busy}
              onClick={handlePrepareDodoCheckout}
            >
              {dodoState.busy ? 'Creating Dodo Session…' : `Pay via Dodo Payments (${plan.usd})`}
            </button>
          )}
          <a
            href={plan.razorpayUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="dl-modal__btn"
            onClick={() => setSelectedGateway('razorpay')}
          >
            Pay via Razorpay UPI / Card ({isStudent ? '₹129/mo' : plan.inr})
          </a>
        </div>

        {selectedGateway && (
          <div className="pro-checkout__notice" role="status">
            {selectedGateway === 'dodo' && dodoState.url
              ? 'Dodo Payments checkout session is ready above. Complete checkout to receive your license key immediately.'
              : 'Checkout opened in a new tab. Download your personalized installer below while your license key arrives by email.'}
          </div>
        )}

        {/* Instant Post-Payment Download & License Key Instructions */}
        <div className="pro-checkout__steps">
          <span className="pro-checkout__steps-title">INSTANT POST-PAYMENT INSTALL &amp; ACTIVATION</span>
          <ol className="pro-checkout__steps-list">
            <li>Complete payment via Dodo Payments — your Pro License Key arrives immediately by email.</li>
            <li>
              Download your pre-configured bundle (<code>{filename}</code>) below.
            </li>
            <li>
              Press <code>Alt+Space</code> → open <strong>Settings</strong> → paste your Dodo License Key and click <strong>Activate</strong>.
            </li>
          </ol>
          <div className="dl-modal__actions">
            <button
              type="button"
              className="dl-modal__btn dl-modal__btn--primary"
              onClick={() => onDownloadInstaller?.()}
            >
              Download {filename}
            </button>
            <button type="button" className="dl-modal__btn" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
