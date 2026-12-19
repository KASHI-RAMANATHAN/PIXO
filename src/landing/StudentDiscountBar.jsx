import React, { useState } from 'react';
import { resolveProxyUrl } from '../utils/aiClient';

const PERSONAL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'rediffmail.com',
  'zoho.com',
  'gmx.com',
  'yandex.com',
  'mail.com',
  'tutanota.com',
  'fastmail.com',
]);

const ACADEMIC_SUFFIXES = [
  '.edu',
  '.ac.in',
  '.edu.in',
  '.ac.uk',
  '.edu.au',
  '.ac.jp',
  '.edu.sg',
  '.edu.cn',
  '.edu.hk',
  '.edu.ca',
  '.ac.nz',
  '.edu.my',
  '.edu.ph',
  '.ac.za',
  '.edu.br',
  '.edu.pk',
  '.ac.kr',
  '.edu.tw',
  '.ernet.in',
  '.res.in',
];

function validateAcademicEmailClient(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, email: '', error: 'Enter a valid college or university email address.' };
  }
  const domain = email.split('@')[1] || '';
  if (PERSONAL_DOMAINS.has(domain)) {
    return {
      ok: false,
      email,
      error: `Personal emails (${domain}) aren't eligible. Use your college email (.edu, .ac.in, .edu.in, .ac.uk, etc.).`,
    };
  }
  const matchesSuffix =
    ACADEMIC_SUFFIXES.some((sfx) => domain.endsWith(sfx)) ||
    /\.(edu|ac)\.[a-z]{2}$/.test(domain);
  if (!matchesSuffix) {
    return {
      ok: false,
      email,
      error: 'Please enter a recognized academic email ending in .edu, .ac.in, .edu.in, .ac.uk, etc.',
    };
  }
  return { ok: true, email, domain };
}

function toSafeCheckoutHref(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

export default function StudentDiscountBar({ onStudentVerified }) {
  const [expanded, setExpanded] = useState(false);
  const [step, setStep] = useState('email'); // 'email' | 'otp' | 'verified'
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [verifiedData, setVerifiedData] = useState(null);

  const handleSendOtp = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    const check = validateAcademicEmailClient(email);
    if (!check.ok) {
      setErrorMsg(check.error);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(resolveProxyUrl('/student/send-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: check.email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Could not send verification code. Try again.');
        setBusy(false);
        return;
      }
      setEmail(check.email);
      setOtpToken(String(data.otpToken || ''));
      setPreviewMode(Boolean(data.previewMode));
      setInfoMsg(data.message || `Sent 6-digit OTP to ${check.email}.`);
      setStep('otp');
    } catch {
      setErrorMsg('Network error reaching verification service. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanedOtp = otp.replace(/\D/g, '').slice(0, 6);
    if (cleanedOtp.length !== 6) {
      setErrorMsg('Enter the 6-digit code sent to your college email.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(resolveProxyUrl('/student/verify-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          otp: cleanedOtp,
          otpToken,
          returnUrl: typeof window !== 'undefined' ? window.location.href : '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.verified) {
        setErrorMsg(data?.error || 'Invalid verification code. Please check and retry.');
        setBusy(false);
        return;
      }
      const safeUrl = toSafeCheckoutHref(data.checkoutUrl);
      const verifiedPayload = {
        verified: true,
        email: data.email || email,
        discountCode: data.discountCode || 'STUDENT50',
        lockedDiscount: true,
        previewMode: Boolean(data.previewMode),
        checkoutUrl: safeUrl,
      };
      setVerifiedData(verifiedPayload);
      setStep('verified');
      onStudentVerified?.(verifiedPayload);
    } catch {
      setErrorMsg('Could not verify code right now. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`student-bar ${expanded ? 'student-bar--open' : ''}`}>
      <button
        type="button"
        className="student-bar__toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="student-bar__headline">
          <span className="student-bar__tag">EDU</span>
          <span>Student? Get 50% Off Pro (₹129/mo or $2.49/mo)</span>
        </span>
        <span className="student-bar__action">
          {verifiedData ? 'STUDENT VERIFIED • 50% OFF' : expanded ? 'Hide' : 'Verify .edu / .ac.in'}
        </span>
      </button>

      {expanded && (
        <div className="student-bar__body">
          {step === 'email' && (
            <form className="student-bar__form" onSubmit={handleSendOtp}>
              <div className="student-bar__step-head">
                <span className="student-bar__step">STEP 1 · ACADEMIC EMAIL CHECK</span>
                <span className="student-bar__hint">.edu, .ac.in, .edu.in, .ac.uk accepted</span>
              </div>
              <div className="student-bar__row">
                <input
                  type="email"
                  className="student-bar__input"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="name@university.edu or rollno@college.ac.in"
                  aria-label="College or university email"
                  required
                />
                <button type="submit" className="dl-modal__btn dl-modal__btn--primary student-bar__btn" disabled={busy}>
                  {busy ? 'Sending…' : 'Send Code'}
                </button>
              </div>
            </form>
          )}

          {step === 'otp' && (
            <form className="student-bar__form" onSubmit={handleVerifyOtp}>
              <div className="student-bar__step-head">
                <span className="student-bar__step">STEP 2 · ENTER 6-DIGIT OTP</span>
                <button
                  type="button"
                  className="student-bar__text-btn"
                  onClick={() => {
                    setStep('email');
                    setOtp('');
                    setErrorMsg('');
                  }}
                >
                  Change email
                </button>
              </div>
              {infoMsg && <p className="student-bar__info">{infoMsg}</p>}
              {previewMode && (
                <div className="student-bar__dev-hint">
                  <span>Dev preview code: <code>123456</code></span>
                  <button
                    type="button"
                    className="student-bar__text-btn"
                    onClick={() => setOtp('123456')}
                  >
                    Fill 123456
                  </button>
                </div>
              )}
              <div className="student-bar__row">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  className="student-bar__input student-bar__input--otp"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit OTP"
                  aria-label="6-digit student verification code"
                  required
                />
                <button type="submit" className="dl-modal__btn dl-modal__btn--primary student-bar__btn" disabled={busy}>
                  {busy ? 'Verifying…' : 'Verify & Unlock 50% Off'}
                </button>
              </div>
            </form>
          )}

          {step === 'verified' && verifiedData && (
            <div className="student-bar__verified">
              <div className="student-bar__verified-top">
                <span className="student-verified-badge">STUDENT VERIFIED • 50% OFF APPLIED</span>
                <span className="student-bar__hint">
                  Code <code>{verifiedData.discountCode}</code> locked for {verifiedData.email}
                </span>
              </div>
              <div className="student-bar__row">
                {verifiedData.checkoutUrl && (
                  <a
                    href={verifiedData.checkoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dl-modal__btn dl-modal__btn--primary"
                  >
                    Continue to Dodo Checkout ($2.49/mo · ₹129/mo)
                  </a>
                )}
                <button
                  type="button"
                  className="dl-modal__btn"
                  onClick={() => onStudentVerified?.(verifiedData)}
                >
                  View Install &amp; Key Steps
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="student-bar__error" role="alert">
              {errorMsg}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
