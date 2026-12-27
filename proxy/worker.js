/**
 * Pixo Zero-Dependency Cloudflare Worker Proxy
 *
 * Environment Secrets (set in Cloudflare Workers -> Settings -> Variables & Secrets):
 *   - GEMINI_API_KEY               (required for Google Gemini requests)
 *   - GROQ_API_KEY                 (optional; first fallback for /api/agent/*)
 *   - OPENROUTER_API_KEY           (optional; used for openrouter/free 429 fallback)
 *   - DODO_PAYMENTS_API_KEY        (required for live /student/verify-otp & /dodo/checkout sessions)
 *   - DODO_PRO_PRODUCT_ID          (Dodo product ID for Pro Monthly Pass)
 *   - DODO_PRO_LIFETIME_PRODUCT_ID (optional Dodo product ID for Pro Lifetime Pass)
 *   - DODO_WEBHOOK_SECRET          (optional; whsec_... secret from Dodo Webhooks for signature verification)
 *   - RESEND_API_KEY               (optional; sends real 6-digit student verification emails)
 *   - RESEND_FROM_EMAIL            (optional sender, e.g. "Pixo <onboarding@resend.dev>")
 */

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DODO_VALIDATE_URL = 'https://live.dodopayments.com/licenses/validate';
const DODO_CHECKOUTS_URL = 'https://live.dodopayments.com/checkouts';
const RESEND_API_URL = 'https://api.resend.com/emails';

const MODEL_QUICK = 'gemini-3.5-flash-lite';
const MODEL_HEAVY = 'gemini-3.8-flash';
const MODEL_HEAVY_FALLBACK = 'gemini-4-hydrogen';
const MODEL_QUOTA_2 = 'gemini-3.1-flash-lite';
const MODEL_QUOTA_3 = 'gemma-4-31b-it';
const MODEL_OPENROUTER_FREE = 'openrouter/free';

const HEAVY_TASKS = new Set(['build', 'build_plan', 'build_file', 'fix_code', 'error_fix']);

const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com',
  'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'aol.com',
  'rediffmail.com', 'zoho.com', 'gmx.com', 'yandex.com', 'mail.com',
  'tutanota.com', 'fastmail.com',
]);

const ACADEMIC_SUFFIXES = [
  '.edu', '.ac.in', '.edu.in', '.ac.uk', '.edu.au', '.ac.jp',
  '.edu.sg', '.edu.cn', '.edu.hk', '.edu.ca', '.ac.nz', '.edu.my',
  '.edu.ph', '.ac.za', '.edu.br', '.edu.pk', '.ac.kr', '.edu.tw',
  '.ernet.in', '.res.in',
];

const MAX_BODY_BYTES = 64 * 1024;
const MAX_PROMPT_CHARS = 16000;
const MAX_SYSTEM_CHARS = 4000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const DEFAULT_FREE_LIMIT = 20;
const LICENSE_CACHE_TTL_MS = 5 * 60 * 1000;
const AI_ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const AI_ROUTE_CACHE_MAX_ENTRIES = 500;
const AI_ROUTE_CACHE_VERSION = 'route-v2';

const rateBuckets = new Map();
const otpVerifyFailures = new Map();
const licenseCache = new Map();
let ephemeralSecretBytes = null;

function getOtpSecretBytes(env) {
  const configured = String(env?.OTP_SIGNING_SECRET || env?.DODO_PAYMENTS_API_KEY || '').trim();
  if (configured) return new TextEncoder().encode(configured);
  if (!ephemeralSecretBytes) ephemeralSecretBytes = crypto.getRandomValues(new Uint8Array(32));
  return ephemeralSecretBytes;
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padLen = (4 - (str.length % 4)) % 4;
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const binary = atob(normalized);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function verifyDodoWebhookSignature(request, rawBody, env) {
  const secret = String(env?.DODO_WEBHOOK_SECRET || '').trim();
  if (!secret) return false;

  const webhookId = request.headers.get('webhook-id') || '';
  const webhookTimestamp = request.headers.get('webhook-timestamp') || '';
  const webhookSignature = request.headers.get('webhook-signature') || '';
  if (!webhookId || !webhookTimestamp || !webhookSignature) return false;

  // Reject replay attacks older than 5 minutes
  const tsSec = Number(webhookTimestamp);
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 300) {
    return false;
  }

  const rawKey = secret.startsWith('whsec_') ? fromBase64Url(secret.slice(6)) : new TextEncoder().encode(secret);
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signedContent = new TextEncoder().encode(`${webhookId}.${webhookTimestamp}.${rawBody}`);
  const expectedSigBytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, signedContent));
  let expectedB64 = '';
  for (let i = 0; i < expectedSigBytes.length; i += 1) expectedB64 += String.fromCharCode(expectedSigBytes[i]);
  expectedB64 = btoa(expectedB64);

  const signatures = webhookSignature.split(' ').map((part) => part.replace(/^v1,/, '').trim());
  return signatures.some((sig) => sig === expectedB64);
}

async function signOtpToken(email, otp, exp, env) {
  const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
  const payloadStr = JSON.stringify({ email, exp, salt });
  const payloadB64 = toBase64Url(new TextEncoder().encode(payloadStr));
  const key = await crypto.subtle.importKey('raw', getOtpSecretBytes(env), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const message = new TextEncoder().encode(`${salt}|${email}|${otp}|${exp}`);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  return `${payloadB64}.${toBase64Url(sig)}`;
}

async function verifyOtpToken(token, email, otp, env) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return false;
    const [payloadB64, sigB64] = parts;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    if (!payload || payload.email !== email || typeof payload.exp !== 'number' || typeof payload.salt !== 'string') return false;
    if (Date.now() > payload.exp) return false;

    const key = await crypto.subtle.importKey('raw', getOtpSecretBytes(env), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const sigBytes = fromBase64Url(sigB64);
    const message = new TextEncoder().encode(`${payload.salt}|${email}|${otp}|${payload.exp}`);
    return await crypto.subtle.verify('HMAC', key, sigBytes, message);
  } catch {
    return false;
  }
}

function validateAcademicEmail(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase().slice(0, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, email: '', error: 'Enter a valid college or university email address.' };
  }
  const domain = email.split('@')[1] || '';
  if (PERSONAL_EMAIL_DOMAINS.has(domain)) {
    return {
      ok: false,
      email,
      error: `Personal emails (${domain}) aren't eligible. Use your college email (.edu, .ac.in, .edu.in, .ac.uk, etc.).`,
    };
  }
  const hasKnownSuffix =
    ACADEMIC_SUFFIXES.some((sfx) => domain.endsWith(sfx)) ||
    /\.(edu|ac)\.[a-z]{2}$/.test(domain);
  if (!hasKnownSuffix) {
    return {
      ok: false,
      email,
      error: 'Use an official academic email ending in .edu, .ac.in, .edu.in, .ac.uk, or another recognized university domain.',
    };
  }
  return { ok: true, email, domain };
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

function buildCorsHeaders(request, env) {
  const rawAllowed = String(env?.ALLOWED_ORIGINS || '').trim();
  const origin = request.headers.get('Origin') || '';
  let allowOrigin = '*';

  if (rawAllowed && rawAllowed !== '*') {
    const allowedList = rawAllowed.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = allowedList.includes(origin) ? origin : allowedList[0] || '*';
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-pro-license-key, x-pro-license-instance-id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(payload, status, corsHeaders) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function getClientIp(request) {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

function checkFreeRateLimit(ip, env) {
  const maxReqs = Math.max(1, Number.parseInt(String(env?.FREE_RATE_LIMIT || DEFAULT_FREE_LIMIT), 10) || DEFAULT_FREE_LIMIT);
  const now = Date.now();

  if (rateBuckets.size > 5000) {
    for (const [key, stamps] of rateBuckets.entries()) {
      const fresh = stamps.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (fresh.length === 0) rateBuckets.delete(key);
      else rateBuckets.set(key, fresh);
    }
  }

  const hits = (rateBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (hits.length >= maxReqs) {
    rateBuckets.set(ip, hits);
    const oldest = hits[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  hits.push(now);
  rateBuckets.set(ip, hits);
  return { allowed: true, remaining: Math.max(0, maxReqs - hits.length), retryAfterSec: 0 };
}

function checkOtpFailureLock(key) {
  const now = Date.now();
  const rec = otpVerifyFailures.get(key);
  if (!rec || now - rec.firstAt > RATE_WINDOW_MS) return true;
  return rec.count < 5;
}

function recordOtpFailure(key) {
  const now = Date.now();
  const rec = otpVerifyFailures.get(key);
  if (!rec || now - rec.firstAt > RATE_WINDOW_MS) {
    otpVerifyFailures.set(key, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
    otpVerifyFailures.set(key, rec);
  }
}

async function validateProLicense(rawKey, rawInstanceId = '') {
  const licenseKey = String(rawKey || '').trim().slice(0, 128);
  const instanceId = String(rawInstanceId || '').trim().slice(0, 128);
  if (!licenseKey) return { present: false, valid: false };

  const cacheKey = `${licenseKey}::${instanceId}`;
  const now = Date.now();
  const cached = licenseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { present: true, valid: cached.valid, error: cached.error };
  }

  if (licenseCache.size > 1000) licenseCache.clear();

  try {
    const payload = {
      license_key: licenseKey,
      ...(instanceId ? { license_key_instance_id: instanceId } : {}),
    };
    const res = await fetch(DODO_VALIDATE_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    const valid = Boolean(res.ok && data?.valid === true);
    const error = valid
      ? ''
      : typeof data?.message === 'string' && data.message.trim()
        ? data.message.trim()
        : typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : 'Invalid or inactive Dodo Payments Pro license key.';

    licenseCache.set(cacheKey, {
      valid,
      error,
      expiresAt: now + (valid ? LICENSE_CACHE_TTL_MS : 60 * 1000),
    });
    return { present: true, valid, error };
  } catch {
    return { present: true, valid: false, error: 'Could not verify Dodo Payments license key right now.' };
  }
}

function sanitizeSafeReturnUrl(rawUrl, fallbackOrigin) {
  try {
    const parsed = new URL(String(rawUrl || fallbackOrigin || 'https://pixo.pages.dev'));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // fallback
  }
  return 'https://pixo.pages.dev/#pricing';
}

async function createDodoCheckout({ env, email = '', productId, studentVerified = false, returnUrl }) {
  const apiKey = String(env?.DODO_PAYMENTS_API_KEY || '').trim();
  const targetProductId = String(productId || env?.DODO_PRO_PRODUCT_ID || '').trim();
  if (!apiKey || !targetProductId) {
    const slug = studentVerified ? 'pixo-pro-student?discount=STUDENT50' : 'pixo-pro';
    return { ok: true, previewMode: true, checkoutUrl: `https://checkout.dodopayments.com/buy/${slug}` };
  }

  const checkoutEndpoint = apiKey.startsWith('dodo_test_')
    ? 'https://test.dodopayments.com/checkouts'
    : DODO_CHECKOUTS_URL;

  const payload = {
    product_cart: [{ product_id: targetProductId, quantity: 1 }],
    ...(email ? { customer: { email } } : {}),
    ...(studentVerified
      ? {
          discount_codes: ['STUDENT50'],
          feature_flags: { allow_discount_code: false },
          metadata: { student_verified: 'true', student_email: email, discount_code: 'STUDENT50' },
        }
      : {
          feature_flags: { allow_discount_code: true },
        }),
    return_url: sanitizeSafeReturnUrl(returnUrl),
  };

  const res = await fetch(checkoutEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  const checkoutUrl = String(data?.checkout_url || data?.url || '').trim();
  if (!res.ok || !checkoutUrl) {
    return {
      ok: false,
      error: typeof data?.message === 'string' ? data.message : 'Could not create Dodo Payments checkout session.',
    };
  }
  return { ok: true, previewMode: false, sessionId: String(data?.session_id || ''), checkoutUrl };
}

async function handleStudentSendOtp(request, env, body, corsHeaders) {
  const ip = getClientIp(request);
  const rl = checkFreeRateLimit(`otp:${ip}`, env);
  if (!rl.allowed) {
    return jsonResponse({ error: 'Too many verification requests. Try again in a few minutes.' }, 429, corsHeaders);
  }

  const check = validateAcademicEmail(body?.email);
  if (!check.ok) return jsonResponse({ error: check.error }, 400, corsHeaders);

  const resendKey = String(env?.RESEND_API_KEY || '').trim();
  const isPreview = !resendKey;
  const otp = isPreview ? '123456' : generateSixDigitOtp();
  const exp = Date.now() + OTP_TTL_MS;
  const otpToken = await signOtpToken(check.email, otp, exp, env);

  if (resendKey) {
    const fromEmail = String(env?.RESEND_FROM_EMAIL || 'Pixo <onboarding@resend.dev>').trim();
    const resendRes = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromEmail,
        to: [check.email],
        subject: 'Your Pixo Student 50% Off Verification Code',
        text: `Your 6-digit Pixo Student verification code is ${otp}. It expires in 10 minutes and unlocks 50% off Pro Pass (STUDENT50).`,
      }),
    });
    if (!resendRes.ok) {
      return jsonResponse({ error: 'Could not send verification email right now. Please try again.' }, 502, corsHeaders);
    }
    return jsonResponse(
      { ok: true, previewMode: false, otpToken, expiresInSec: 600, message: `6-digit verification code sent to ${check.email}.` },
      200,
      corsHeaders
    );
  }

  return jsonResponse(
    { ok: true, previewMode: true, devHintCode: '123456', otpToken, expiresInSec: 600, message: `Dev preview: enter code 123456 to verify ${check.email}.` },
    200,
    corsHeaders
  );
}

async function handleStudentVerifyOtp(request, env, body, corsHeaders) {
  const ip = getClientIp(request);
  const check = validateAcademicEmail(body?.email);
  if (!check.ok) return jsonResponse({ error: check.error }, 400, corsHeaders);

  const lockKey = `${ip}::${check.email}`;
  if (!checkOtpFailureLock(lockKey)) {
    return jsonResponse({ error: 'Too many incorrect OTP attempts. Request a new code in 10 minutes.' }, 429, corsHeaders);
  }

  const otp = String(body?.otp || '').trim();
  if (!/^\d{6}$/.test(otp)) {
    recordOtpFailure(lockKey);
    return jsonResponse({ error: 'Enter a valid 6-digit verification code.' }, 400, corsHeaders);
  }

  const resendKey = String(env?.RESEND_API_KEY || '').trim();
  const allowPreviewCode = !resendKey || String(env?.ALLOW_DEV_STUDENT_OTP || '') === 'true';
  const tokenValid = await verifyOtpToken(body?.otpToken, check.email, otp, env);
  const previewValid = allowPreviewCode && otp === '123456';

  if (!tokenValid && !previewValid) {
    recordOtpFailure(lockKey);
    return jsonResponse({ error: 'Invalid or expired 6-digit code. Check your email or request a fresh code.' }, 400, corsHeaders);
  }

  const checkout = await createDodoCheckout({
    env,
    email: check.email,
    productId: env?.DODO_PRO_PRODUCT_ID,
    studentVerified: true,
    returnUrl: body?.returnUrl || request.headers.get('Origin') || '',
  });
  if (!checkout.ok) return jsonResponse({ error: checkout.error }, 502, corsHeaders);

  return jsonResponse(
    {
      ok: true,
      verified: true,
      email: check.email,
      discountCode: 'STUDENT50',
      lockedDiscount: true,
      previewMode: checkout.previewMode,
      sessionId: checkout.sessionId || '',
      checkoutUrl: checkout.checkoutUrl,
      message: 'STUDENT VERIFIED • 50% OFF APPLIED (STUDENT50)',
    },
    200,
    corsHeaders
  );
}

function selectModel(taskType, isPro, requestedModel = '') {
  if (!isPro) return MODEL_QUICK;
  if (requestedModel === MODEL_HEAVY) return MODEL_HEAVY;
  const normalized = String(taskType || 'chat').trim().toLowerCase();
  return HEAVY_TASKS.has(normalized) ? MODEL_HEAVY : MODEL_QUICK;
}

function stripCodeFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json|[\w-]*)\s*\n?/i, '')
    .replace(/\n?\s*```$/, '')
    .trim();
}

function parseJsonSafe(rawText) {
  const cleaned = stripCodeFences(rawText);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    return null;
  }
}

/**
 * Parse typed JSON response: {t, r, s} or {type, reply, steps}
 * Handles both the new compact schema and legacy format.
 */
function parseTypedJson(rawText) {
  const cleaned = stripCodeFences(rawText);
  try {
    const obj = JSON.parse(cleaned);
    if (!obj || typeof obj !== 'object') return null;
    
    // New typed schema: {t: 'chat'|'act', r: '...', s: [...]}
    if (obj.t && typeof obj.t === 'string') {
      const type = obj.t === 'act' ? 'actions' : (obj.t === 'plan' ? 'plan' : 'answer');
      return { type, r: String(obj.r || ''), s: obj.s, reply: String(obj.r || '') };
    }
    
    // Legacy schema: {type, reply, steps}
    if (obj.type && typeof obj.type === 'string') {
      return obj;
    }
    
    return null;
  } catch {
    // Try to extract JSON object from text
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const obj = JSON.parse(cleaned.slice(start, end + 1));
        if (obj && typeof obj === 'object' && obj.t) {
          return { type: obj.t === 'act' ? 'actions' : 'answer', r: String(obj.r || ''), s: obj.s, reply: String(obj.r || '') };
        }
      } catch {}
    }
    return null;
  }
}

async function callGemini({ apiKey, model, prompt, systemPrompt, jsonMode = false, stream = false }) {
  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:${action}`;

  const generationConfig = { maxOutputTokens: model === MODEL_QUICK ? 1200 : 2800 };
  if (jsonMode) generationConfig.responseMimeType = 'application/json';

  const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig };
  if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };

  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
}

async function callOpenRouterFree({ apiKey, prompt, systemPrompt, jsonMode = false, stream = false }) {
  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: prompt });

  const payload = { model: MODEL_OPENROUTER_FREE, messages, max_tokens: 1400, stream: Boolean(stream) };
  if (jsonMode) payload.response_format = { type: 'json_object' };

  return fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'X-Title': 'Pixo Proxy' },
    body: JSON.stringify(payload),
  });
}

function streamGeminiAsSse(upstreamRes, meta, corsHeaders) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const transformed = new ReadableStream({
    async start(controller) {
      const reader = upstreamRes.body.getReader();
      let buffer = '';
      try {
        controller.enqueue(encoder.encode(`event: meta\ndata: ${JSON.stringify(meta)}\n\n`));
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const parsed = JSON.parse(raw);
              const parts = parsed?.candidates?.[0]?.content?.parts;
              const delta = Array.isArray(parts)
                ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
                : '';
              if (delta) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`));
            } catch {
              // ignore malformed partial SSE chunk
            }
          }
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      } catch {
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: 'Stream interrupted.' })}\n\n`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(transformed, {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}

function streamOpenRouterAsSse(upstreamRes, meta, corsHeaders) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const transformed = new ReadableStream({
    async start(controller) {
      const reader = upstreamRes.body.getReader();
      let buffer = '';
      try {
        controller.enqueue(encoder.encode(`event: meta\ndata: ${JSON.stringify(meta)}\n\n`));
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const raw = trimmed.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const parsed = JSON.parse(raw);
              const delta = parsed?.choices?.[0]?.delta?.content || '';
              if (delta) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta })}\n\n`));
            } catch {
              // ignore partial frame
            }
          }
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      } catch {
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: 'Stream interrupted.' })}\n\n`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(transformed, {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}

function buildRouteInstructions(pathname, body) {
  if (pathname === '/api/pet/assist') {
    const mode = String(body?.mode || 'auto').slice(0, 32);
    const petName = String(body?.petName || 'Pixo').slice(0, 24) || 'Pixo';
    const command = String(body?.command || '').slice(0, 600);
    const targetRole = String(body?.targetRole || '').slice(0, 2400);
    const contextText = String(body?.contextText || '').slice(0, 12000);
    const isFixCode = mode === 'fix_code';
    const isNotepadMode = mode === 'write_in_notepad';
    const isAtsMode = mode === 'ats_audit' || (mode === 'screen_read' && Boolean(body?.isResume));
    const systemPrompt = isFixCode
      ? [
          `You are ${petName}, a concise code-fixing engine.`,
          'Analyze the provided error trace or broken function and return ONLY the corrected code block inside `fixSnippet` (no markdown fences).',
          'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
        ].join('\n')
      : isNotepadMode
        ? [
            `You are ${petName}, a creative writer and notes assistant.`,
            'Write the COMPLETE requested song, poem, note, checklist, or draft as clean plain text (ready for a .txt file) inside `fixSnippet` with NO markdown fences.',
            'Return strictly valid JSON with keys: kind ("action"), headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
      : isAtsMode
        ? [
            `You are ${petName}, a sharp ATS resume reviewer and technical career coach.`,
            targetRole ? `Match this resume directly against the Target Job Description: "${targetRole}".` : 'Audit this resume for general tech ATS compatibility.',
            'Audit ATS formatting, weak passive action verbs, missing quantifiable impact metrics, and keyword gaps.',
            'Put 3 crisp fixes in `bullets` and 3-4 ready-to-paste improved "• ..." bullets in `fixSnippet` (no markdown fences).',
            'Return strictly valid JSON with keys: kind ("ats_audit"), headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
        : [
            `You are ${petName}, a tiny expressive pixel desktop pet companion.`,
            'If asked for code, a function, regex, SQL, or fix, put clean runnable code inside `fixSnippet` with NO markdown fences and keep `bullets` short.',
            'Otherwise answer the user question or summarize into up to 3 crisp bullets. Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n');
    const prompt = [
      `Mode: ${mode}`,
      targetRole ? `Target Role / JD: ${targetRole}` : '',
      command ? `User request: ${command}` : 'User request: Summarize the provided content into 3 plain-English bullets.',
      contextText ? `\nContent:\n${contextText}` : '',
    ].filter(Boolean).join('\n');
    return { prompt, systemPrompt, taskType: isFixCode ? 'fix_code' : String(body?.taskType || 'chat'), jsonMode: true };
  }

  if (pathname === '/api/pet/build-plan') {
    const idea = String(body?.idea || '').slice(0, 600);
    return {
      prompt: `Project idea: ${idea}`,
      systemPrompt: [
        'Design a clean, runnable multi-file starter architecture with 5 to 10 cohesive files.',
        'Return strictly valid JSON with keys: projectName, folderSlug, summary, files ([{ path, purpose, estimatedTokens }]).',
      ].join('\n'),
      taskType: 'build',
      jsonMode: true,
    };
  }

  if (pathname === '/api/pet/build-file') {
    const idea = String(body?.idea || '').slice(0, 600);
    const filePath = String(body?.filePath || '').slice(0, 90);
    const purpose = String(body?.purpose || '').slice(0, 140);
    const allFiles = Array.isArray(body?.allFiles) ? body.allFiles.slice(0, 12) : [];
    return {
      prompt: [
        `Project idea: ${idea}`,
        `Target file: ${filePath}`,
        `File purpose: ${purpose}`,
        allFiles.length ? `All project files: ${allFiles.join(', ')}` : '',
      ].join('\n'),
      systemPrompt: [
        'Write complete, clean, runnable code for one file in a multi-file project.',
        'Return strictly valid JSON with keys: path, code, summary (put raw source code in `code` with NO markdown fences).',
      ].join('\n'),
      taskType: 'build',
      jsonMode: true,
    };
  }

  return {
    prompt: String(body?.prompt || '').trim(),
    systemPrompt: String(body?.systemPrompt || '').trim(),
    taskType: String(body?.taskType || 'chat').trim(),
    jsonMode: Boolean(body?.jsonMode),
  };
}

async function handleAiPlan(request, env, body, corsHeaders) {
  const prompt = String(body?.prompt || '').trim().slice(0, 1000);
  const context = String(body?.context || '').trim().slice(0, 12000);
  if (!prompt) {
    return jsonResponse({ error: 'Missing prompt.' }, 400, corsHeaders);
  }

  const systemInstruction = [
    'You are a tool planner for a desktop pet assistant.',
    'Map the user request into an ordered list of executable steps.',
    'Allowed tools: find_file, open_path, read_file, read_screen, summarize, chat.',
    'Return strictly valid JSON with keys: steps (array of { tool, arg }), finalInstruction (string).',
    'Use find_file to locate files by name, open_path to open a file/folder, read_file to extract text from a file, read_screen to read the active screen/document, summarize to summarize gathered text, and chat for direct answers.',
    'Chain steps when needed: find_file -> read_file -> summarize/chat.',
    'For a simple conversational question, return one chat step.',
    'Keep args short and concrete.',
  ].join('\n');
  const userPrompt = `User request: ${prompt}\nContext: ${context || '(none)'}`;

  const geminiKey = String(env?.GEMINI_API_KEY || '').trim();
  const openrouterKey = String(env?.OPENROUTER_API_KEY || '').trim();
  const allowedTools = new Set(['find_file', 'open_path', 'read_file', 'read_screen', 'summarize', 'chat']);

  async function tryGemini() {
    if (!geminiKey) throw new Error('No Gemini key');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 800, temperature: 0.2 },
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}`);
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
      if (!text.trim()) throw new Error('Empty Gemini response');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  async function tryOpenRouter() {
    if (!openrouterKey) throw new Error('No OpenRouter key');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openrouterKey}`, 'X-Title': 'Pixo Planner' },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          response_format: { type: 'json_object' },
          max_tokens: 800,
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
      const data = await res.json();
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!text) throw new Error('Empty OpenRouter response');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  let rawText = '';
  try {
    rawText = await tryGemini();
  } catch {
    try {
      rawText = await tryOpenRouter();
    } catch {
      rawText = '';
    }
  }

  const parsed = rawText ? parseJsonSafe(rawText) : null;
  const steps = Array.isArray(parsed?.steps)
    ? parsed.steps.map((s) => ({
        tool: allowedTools.has(String(s?.tool || '').trim()) ? String(s.tool).trim() : 'chat',
        arg: String(s?.arg || '').trim().slice(0, 500),
      }))
    : [{ tool: 'chat', arg: prompt }];
  if (steps.length === 0) steps.push({ tool: 'chat', arg: prompt });
  const finalInstruction =
    typeof parsed?.finalInstruction === 'string' && parsed.finalInstruction.trim()
      ? parsed.finalInstruction.trim().slice(0, 500)
      : prompt;

  return jsonResponse({ steps, finalInstruction }, 200, corsHeaders);
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildAiRouteCacheKey(prompt, context) {
  const normalized = [
    AI_ROUTE_CACHE_VERSION,
    String(prompt || '').trim().replace(/\s+/g, ' '),
    String(context || '').trim().replace(/\s+/g, ' '),
  ].join('\n');
  return `pixo:route:${await sha256Hex(normalized)}`;
}

function aiRouteCacheGet(cache, key) {
  if (!cache || typeof cache.get !== 'function') return null;
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  // LRU touch
  cache.delete(key);
  cache.set(key, entry);
  return entry.data;
}

function aiRouteCacheSet(cache, key, data) {
  if (!cache || typeof cache.set !== 'function') return;
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { data, expiresAt: Date.now() + AI_ROUTE_CACHE_TTL_MS });
  while (cache.size > AI_ROUTE_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

// ---------------------------------------------------------------------------
// Online-LLM-first agent endpoints (/api/agent/plan, /select, /generate)
// Provider chain: Gemini -> Groq -> OpenRouter, with optional BYOK override.
// ---------------------------------------------------------------------------

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const AGENT_TOOL_ARGS = {
  open_app: { app: true },
  open_url: { url: true },
  open_path: { path: true },
  find_file: { query: true },
  read_file: { path: true },
  read_screen: {},
  read_clipboard: {},
  read_page: { url: false },
  write_notepad: { content: true, filename: false },
  write_file: { path: true, content: true, overwrite: false, openInVscode: false },
  scaffold_project: { projectName: true, files: true },
  open_in_vscode: { path: false },
  deliverable: { kind: true, filename: true, content: true },
  web_search: { query: true, limit: false },
  pick_best: { items: true, criterion: true },
  generate: { instruction: true, input: false },
  run_macro: { macroId: true },
};
const AGENT_FORBIDDEN_TOOLS = new Set(['shell', 'exec', 'execute', 'run_command', 'run_shell', 'terminal', 'bash', 'cmd', 'powershell', 'eval', 'write_system']);
const AGENT_PLANNER_PROMPT = [
  'You are PIXO, an online desktop agent. Turn the user request into one JSON plan.',
  'Return ONLY JSON: {"say":"short reply","do":[{"tool":"...",...args}]}.',
  'Rules:',
  '- Use only the listed tools. Never invent tools or shell commands.',
  '- "do" is an ordered list. Use [] for a plain answer.',
  '- Copy filenames, URLs, names, numbers, and constraints exactly. Keep all requested items.',
  '- Follow-ups use state refs: {{state.lastAnswer}}, {{state.lastCreatedFile}}, {{state.lastFileContent}}, {{state.lastUrl}}, {{state.lastNote}}, {{step0.text}}, {{step0.items}}, {{step0.path}}, {{last.text}}, {{last.url}}.',
  '- When text is needed (song, plan, code, summary, reply), write complete content directly in the step. Use generate only when the source text is known only at run time (screen, clipboard, file, webpage).',
  '- Never guess screen/page content: read it first, then reference it.',
  '- Do not ask the user questions in the plan. PIXO asks permission before sensitive or destructive steps.',
  '- If the request is a question or chat, return a direct answer with "do": [].',
  'Tools:',
  'open_app{app}',
  'open_url{url}',
  'open_path{path}',
  'find_file{query}',
  'read_file{path}',
  'read_screen{}',
  'read_clipboard{}',
  'read_page{url?}',
  'write_notepad{filename?,content}',
  'write_file{path,content,overwrite?,openInVscode?}',
  'scaffold_project{projectName,files:[{path,content}]}',
  'open_in_vscode{path?}',
  'deliverable{kind(csv|slides|doc|md),filename,content}',
  'web_search{query,limit?}',
  'pick_best{items,criterion}',
  'generate{instruction,input?}',
  'run_macro{macroId(git_status|toggle_dark_mode|toggle_mute|kill_port_3000|empty_trash)}',
  'Examples:',
  'Open VS Code and create a React component called Header -> {"say":"Opening VS Code and creating Header.","do":[{"tool":"open_app","app":"vscode"},{"tool":"write_file","path":"Header.jsx","content":"..."}]}',
  'Write a song about rain and save it in Notepad -> {"say":"Writing the song and saving it in Notepad.","do":[{"tool":"write_notepad","filename":"rain_song","content":"..."}]}',
  'Make an exam study plan for next week and save it -> {"say":"Creating your study plan.","do":[{"tool":"deliverable","kind":"md","filename":"exam_study_plan","content":"..."}]}',
  'Find free alternatives to Notion and open the best result -> {"say":"Searching for free alternatives.","do":[{"tool":"web_search","query":"free alternatives to Notion"},{"tool":"pick_best","items":"{{step0.items}}","criterion":"best free alternative to Notion"},{"tool":"open_url","url":"{{last.url}}"}]}',
  'Summarise this webpage and save the important points -> {"say":"Reading the page.","do":[{"tool":"read_screen"},{"tool":"generate","instruction":"Summarise the important points as short bullets","input":"{{step0.text}}"},{"tool":"write_notepad","filename":"webpage_summary","content":"{{last.text}}"}]}',
  'If "repair" is present, fix every listed error and return the complete corrected plan.',
].join('\n');
const AGENT_PLANNER_SCHEMA = {
  type: 'object',
  properties: {
    say: { type: 'string' },
    do: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tool: { type: 'string', enum: Object.keys(AGENT_TOOL_ARGS) },
          app: { type: 'string' }, url: { type: 'string' }, path: { type: 'string' },
          query: { type: 'string' }, filename: { type: 'string' }, content: { type: 'string' },
          projectName: { type: 'string' }, criterion: { type: 'string' },
          instruction: { type: 'string' }, input: { type: 'string' }, items: { type: 'string' },
          kind: { type: 'string', enum: ['csv', 'slides', 'doc', 'md'] },
          macroId: { type: 'string', enum: ['git_status', 'toggle_dark_mode', 'toggle_mute', 'kill_port_3000', 'empty_trash'] },
          limit: { type: 'number' }, overwrite: { type: 'boolean' }, openInVscode: { type: 'boolean' },
          files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
        },
        required: ['tool'],
      },
    },
  },
  required: ['say'],
};

function normalizeAndValidateAgentPlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Plan is not a JSON object');
  const reply = typeof raw.say === 'string' ? raw.say : typeof raw.reply === 'string' ? raw.reply : '';
  const rawSteps = Array.isArray(raw.do) ? raw.do : Array.isArray(raw.steps) ? raw.steps : [];
  if (rawSteps.length > 10) throw new Error('Too many steps');
  const steps = rawSteps.map((step, index) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error(`steps[${index}] is not an object`);
    let src = step;
    if (step.args && typeof step.args === 'object' && !Array.isArray(step.args)) {
      const { args, ...rest } = step;
      src = { ...rest, ...args };
    }
    const tool = String(src.tool || '').trim();
    if (AGENT_FORBIDDEN_TOOLS.has(tool)) throw new Error(`Forbidden tool: ${tool}`);
    const spec = AGENT_TOOL_ARGS[tool];
    if (!spec) throw new Error(`Unknown tool: ${tool || '(empty)'}`);
    const clean = { tool };
    for (const key of Object.keys(src)) {
      if (key === 'tool') continue;
      if (!(key in spec)) throw new Error(`Unknown arg ${key} for ${tool}`);
      clean[key] = src[key];
    }
    for (const [arg, required] of Object.entries(spec)) {
      if (required && (clean[arg] === undefined || clean[arg] === null || clean[arg] === '')) {
        throw new Error(`Missing arg ${arg} for ${tool}`);
      }
    }
    return clean;
  });
  return { type: steps.length > 0 ? 'actions' : 'answer', reply: String(reply).slice(0, 500), steps };
}

function compactAgentPrepared(prepared) {
  const src = prepared && typeof prepared === 'object' ? prepared : {};
  const out = { v: 1, input: String(src.input || '').slice(0, 4000), now: String(src.now || '').slice(0, 32) };
  if (Array.isArray(src.anchors)) out.anchors = src.anchors.slice(0, 24);
  if (Array.isArray(src.constraints)) out.constraints = src.constraints.slice(0, 8);
  if (Array.isArray(src.history)) out.history = src.history.slice(-6);
  if (Array.isArray(src.memory)) out.memory = src.memory.slice(0, 5);
  if (src.state && typeof src.state === 'object') {
    const st = {};
    for (const k of ['lastCreatedFile', 'lastUrl', 'lastNote', 'lastTask', 'lastAnswer', 'lastFileContent']) {
      if (typeof src.state[k] === 'string' && src.state[k]) st[k] = src.state[k].slice(0, k === 'lastFileContent' ? 4000 : 2000);
    }
    if (Array.isArray(src.state.createdFiles)) st.createdFiles = src.state.createdFiles.slice(-5);
    if (Array.isArray(src.state.openedUrls)) st.openedUrls = src.state.openedUrls.slice(-5);
    if (Object.keys(st).length) out.state = st;
  }
  return out;
}

async function callAgentProvider({ provider, apiKey, model, systemPrompt, userPrompt, responseSchema, maxTokens, temperature }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    let res;
    if (provider === 'gemini') {
      const gen = { responseMimeType: 'application/json', maxOutputTokens: maxTokens, temperature };
      if (responseSchema) gen.responseSchema = responseSchema;
      res = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: gen,
        }),
        signal: controller.signal,
      });
    } else {
      const url = provider === 'groq' ? GROQ_API_URL : OPENROUTER_API_URL;
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...(provider === 'openrouter' ? { 'X-Title': 'PIXO Agent' } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
          response_format: { type: 'json_object' },
          temperature,
          max_tokens: maxTokens,
        }),
        signal: controller.signal,
      });
    }
    if (!res.ok) {
      const err = new Error(`${provider} request failed (${res.status})`);
      err.status = res.status;
      err.code = res.status === 429 ? 'rate_limited' : res.status === 401 || res.status === 403 ? 'auth' : 'upstream';
      throw err;
    }
    const data = await res.json();
    let text = '';
    let inTok = 0;
    let outTok = 0;
    let totalTok = 0;
    if (provider === 'gemini') {
      const parts = data?.candidates?.[0]?.content?.parts;
      text = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim() : '';
      inTok = Number(data?.usageMetadata?.promptTokenCount) || 0;
      outTok = Number(data?.usageMetadata?.candidatesTokenCount) || 0;
      totalTok = Number(data?.usageMetadata?.totalTokenCount) || 0;
    } else {
      text = String(data?.choices?.[0]?.message?.content || '').trim();
      inTok = Number(data?.usage?.prompt_tokens) || 0;
      outTok = Number(data?.usage?.completion_tokens) || 0;
      totalTok = Number(data?.usage?.total_tokens) || 0;
    }
    if (!text) {
      const err = new Error(`${provider} returned an empty response`);
      err.code = 'invalid_response';
      throw err;
    }
    const estimatedIn = Math.max(1, Math.ceil((systemPrompt.length + userPrompt.length) / 4));
    const estimatedOut = Math.max(1, Math.ceil(text.length / 4));
    const actual = inTok > 0 || outTok > 0;
    const usage = {
      inputTokens: inTok > 0 ? inTok : estimatedIn,
      outputTokens: outTok > 0 ? outTok : estimatedOut,
      totalTokens: totalTok > 0 ? totalTok : (inTok > 0 ? inTok : estimatedIn) + (outTok > 0 ? outTok : estimatedOut),
      estimated: !(inTok > 0 && outTok > 0),
    };
    return { text, usage, provider, model };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error(`${provider} timed out`);
      timeoutErr.code = 'timeout';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function runAgentChain({ systemPrompt, userPrompt, responseSchema, maxTokens, temperature, env, byok, decode }) {
  const chain = [];
  const seen = new Set();
  if (byok && byok.apiKey && ['gemini', 'groq', 'openrouter'].includes(byok.provider)) {
    chain.push({ provider: byok.provider, apiKey: byok.apiKey, model: String(env?.[`PIXO_${byok.provider.toUpperCase()}_MODEL`] || (byok.provider === 'gemini' ? MODEL_QUICK : byok.provider === 'groq' ? 'llama-3.3-70b-versatile' : MODEL_OPENROUTER_FREE)) });
    seen.add(byok.provider);
  }
  const serverModels = {
    gemini: String(env?.PIXO_GEMINI_MODEL || env?.GEMINI_MODEL || MODEL_QUICK),
    groq: String(env?.PIXO_GROQ_MODEL || env?.GROQ_MODEL || 'llama-3.3-70b-versatile'),
    openrouter: String(env?.PIXO_OPENROUTER_MODEL || env?.OPENROUTER_MODEL || MODEL_OPENROUTER_FREE),
  };
  const serverKeys = {
    gemini: String(env?.GEMINI_API_KEY || '').trim(),
    groq: String(env?.GROQ_API_KEY || '').trim(),
    openrouter: String(env?.OPENROUTER_API_KEY || '').trim(),
  };
  for (const p of ['gemini', 'groq', 'openrouter']) {
    if (seen.has(p) || !serverKeys[p]) continue;
    chain.push({ provider: p, apiKey: serverKeys[p], model: serverModels[p] });
  }
  if (chain.length === 0) {
    return { ok: false, status: 503, error: 'Online AI is not configured. Set GEMINI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY).', code: 'not_configured', attempts: [] };
  }
  const attempts = [];
  for (const c of chain) {
    try {
      const res = await callAgentProvider({ provider: c.provider, apiKey: c.apiKey, model: c.model, systemPrompt, userPrompt, responseSchema, maxTokens, temperature });
      let parsed;
      try {
        parsed = decode(res.text);
      } catch (decodeErr) {
        attempts.push({ provider: c.provider, model: c.model, ok: false, code: 'invalid_response', error: String(decodeErr?.message || 'Invalid response').slice(0, 160) });
        continue;
      }
      attempts.push({ provider: c.provider, model: c.model, ok: true });
      return { ok: true, parsed, provider: res.provider, model: res.model, usage: res.usage, attempts };
    } catch (err) {
      attempts.push({ provider: c.provider, model: c.model, ok: false, status: err?.status, code: err?.code || 'provider_error', error: String(err?.message || 'provider failed').slice(0, 160) });
    }
  }
  const allRate = attempts.length > 0 && attempts.every((a) => a.code === 'rate_limited' || a.status === 429);
  return {
    ok: false,
    status: allRate ? 429 : 502,
    code: allRate ? 'rate_limited' : 'providers_failed',
    error: allRate ? 'All online AI providers are rate-limited right now. Try again in a moment.' : 'Online AI providers could not complete that request right now.',
    attempts,
  };
}

function readWorkerByok(request) {
  const key = String(request.headers.get('x-byok-key') || '').trim().slice(0, 256);
  const provider = String(request.headers.get('x-byok-provider') || '').trim().toLowerCase();
  if (key.length < 16 || !['gemini', 'groq', 'openrouter'].includes(provider)) return null;
  return { provider, apiKey: key };
}

async function handleAgentEndpoint(request, env, body, corsHeaders, kind) {
  const byok = readWorkerByok(request);
  if (kind === 'plan') {
    const reqObj = body?.request;
    if (!reqObj || typeof reqObj !== 'object' || !String(reqObj.input || '').trim()) {
      return jsonResponse({ error: 'Missing prepared request.', code: 'bad_request' }, 400, corsHeaders);
    }
    const payload = { request: compactAgentPrepared(reqObj) };
    if (body?.repair && typeof body.repair === 'object') payload.repair = body.repair;
    const result = await runAgentChain({
      systemPrompt: AGENT_PLANNER_PROMPT,
      userPrompt: JSON.stringify(payload),
      responseSchema: AGENT_PLANNER_SCHEMA,
      maxTokens: 1600,
      temperature: 0.2,
      env,
      byok,
      decode: (text) => normalizeAndValidateAgentPlan(parseJsonSafe(text)),
    });
    if (!result.ok) {
      return jsonResponse({ error: result.error, code: result.code, attempts: result.attempts }, result.status || 502, corsHeaders);
    }
    return jsonResponse({
      type: result.parsed.type,
      reply: result.parsed.reply,
      steps: result.parsed.steps,
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    }, 200, corsHeaders);
  }
  if (kind === 'select') {
    const criterion = String(body?.criterion || '').trim().slice(0, 300);
    const items = Array.isArray(body?.items) ? body.items.filter((i) => i && i.url).slice(0, 8) : [];
    if (!criterion || items.length === 0) {
      return jsonResponse({ error: 'Provide a criterion and at least one result.', code: 'bad_request' }, 400, corsHeaders);
    }
    const prompt = JSON.stringify({ goal: criterion, results: items.map((it, i) => ({ i, title: String(it.title || '').slice(0, 140), url: String(it.url).slice(0, 400), snippet: String(it.snippet || '').slice(0, 220) })) });
    const result = await runAgentChain({
      systemPrompt: 'Pick the single best search result for the goal. Return ONLY JSON: {"index":<0-based index>,"reason":"short reason"}.',
      userPrompt: prompt,
      responseSchema: { type: 'object', properties: { index: { type: 'integer' }, reason: { type: 'string' } }, required: ['index', 'reason'] },
      maxTokens: 100,
      temperature: 0,
      env,
      byok,
      decode: (text) => {
        const raw = parseJsonSafe(text);
        const index = Number(raw?.index);
        if (!Number.isInteger(index) || index < 0 || index >= items.length) throw new Error('Selected index is out of range');
        return { index, reason: typeof raw?.reason === 'string' ? raw.reason.slice(0, 160) : '' };
      },
    });
    if (!result.ok) {
      return jsonResponse({ error: result.error, code: result.code, attempts: result.attempts }, result.status || 502, corsHeaders);
    }
    const chosen = items[result.parsed.index];
    return jsonResponse({
      index: result.parsed.index,
      reason: result.parsed.reason,
      url: chosen.url,
      title: String(chosen.title || ''),
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    }, 200, corsHeaders);
  }
  // generate
  const instruction = String(body?.instruction || '').trim().slice(0, 600);
  if (!instruction) return jsonResponse({ error: 'Missing instruction.', code: 'bad_request' }, 400, corsHeaders);
  const input = typeof body?.input === 'string' ? body.input.slice(0, 12000) : JSON.stringify(body?.input ?? '').slice(0, 12000);
  const result = await runAgentChain({
    systemPrompt: 'You are PIXO. Complete the instruction using the provided input. Return ONLY JSON: {"text":"complete result"}. Follow the instruction exactly. Keep all important details. Output clean plain text.',
    userPrompt: JSON.stringify({ instruction, input }),
    responseSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    maxTokens: 1400,
    temperature: 0.3,
    env,
    byok,
    decode: (text) => {
      const raw = parseJsonSafe(text);
      const out = typeof raw?.text === 'string' ? raw.text : '';
      if (!out.trim()) throw new Error('Model returned empty text');
      return { text: out.slice(0, 60000) };
    },
  });
  if (!result.ok) {
    return jsonResponse({ error: result.error, code: result.code, attempts: result.attempts }, result.status || 502, corsHeaders);
  }
  return jsonResponse({ text: result.parsed.text, provider: result.provider, model: result.model, usage: result.usage, attempts: result.attempts }, 200, corsHeaders);
}

async function handleWebSearchEndpoint(request, env, body, corsHeaders) {
  const query = String(body?.query || '').trim().slice(0, 300);
  if (!query) return jsonResponse({ ok: false, error: 'Missing search query.', items: [] }, 400, corsHeaders);
  const limit = Math.max(1, Math.min(8, Number(body?.limit) || 5));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PIXO/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) return jsonResponse({ ok: false, error: `Search failed (${res.status}).`, items: [] }, 502, corsHeaders);
    const html = await res.text();
    const items = [];
    const seen = new Set();
    const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    for (const m of html.matchAll(re)) {
      let href = String(m[1] || '').replace(/&amp;/g, '&');
      if (href.startsWith('//')) href = `https:${href}`;
      const uddg = href.match(/[?&]uddg=([^&]+)/i);
      if (uddg) { try { href = decodeURIComponent(uddg[1]); } catch {} }
      let url = '';
      try {
        const parsed = new URL(href);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') url = parsed.toString();
      } catch {}
      if (!url || seen.has(url)) continue;
      const title = String(m[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!title) continue;
      const after = html.slice(m.index + m[0].length, m.index + m[0].length + 2500);
      const sm = after.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i);
      const snippet = sm ? String(sm[1]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280) : '';
      items.push({ title, url, snippet });
      seen.add(url);
      if (items.length >= limit) break;
    }
    if (items.length === 0) return jsonResponse({ ok: false, error: 'No search results found.', items: [] }, 200, corsHeaders);
    return jsonResponse({ ok: true, items }, 200, corsHeaders);
  } catch {
    return jsonResponse({ ok: false, error: 'Search service is unavailable right now.', items: [] }, 502, corsHeaders);
  } finally {
    clearTimeout(timer);
  }
}

async function handleAiRoute(request, env, body, corsHeaders) {
  const prompt = String(body?.prompt || '').trim().slice(0, 1000);
  const context = String(body?.context || '').trim().slice(0, 3500);
  if (!prompt) {
    return jsonResponse({ error: 'Missing prompt.' }, 400, corsHeaders);
  }

  // 10-minute TTL + LRU cache for identical read-only prompt/context pairs.
  // Uses Web Crypto (crypto.subtle) so it runs in Cloudflare Workers; keys are hashed.
  const routeCache = env && env._cache instanceof Map ? env._cache : null;
  const cacheKey = await buildAiRouteCacheKey(prompt, context);
  const cachedAnswer = aiRouteCacheGet(routeCache, cacheKey);
  if (cachedAnswer) {
    return jsonResponse(cachedAnswer, 200, { ...corsHeaders, 'X-Cache': 'HIT' });
  }

  // Compact system instruction under 100 tokens - schema handles enforcement
  const systemInstruction = [
    'You are Pixo, a desktop pet router. Return valid JSON ONLY.',
    'type: "chat" for answers, "act" for multi-step actions.',
    'For chat: { "t": "chat", "r": "<reply>" }',
    'For actions: { "t": "act", "r": "<confirmation>", "s": [{"tool":"open","a":"<url>"}, {"tool":"find","a":"<file>"}, {"tool":"read","a":"<path>"}, {"tool":"notepad","a":"<file>","c":"<content>"}, {"tool":"code","a":"<project>","c":"<files>"}, {"tool":"web","a":"<query>"}, {"tool":"deliverable","a":"<kind>","c":"<content>"}] }',
    'Reply concisely. Show article summary + open URL step for web research.',
  ].join('\n');

  // Typed JSON schema for Gemini responseMimeType
  const responseSchema = {
    type: 'object',
    properties: {
      t: { type: 'string', enum: ['chat', 'act'], description: 'chat=answer, act=multi-step action' },
      r: { type: 'string', description: 'reply text shown in chat' },
      s: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            tool: { type: 'string', enum: ['open', 'find', 'read', 'notepad', 'code', 'web', 'deliverable'], description: 'action tool' },
            a: { type: 'string', description: 'argument (url, file, path, query, kind)' },
            c: { type: 'string', description: 'optional content for notepad/code/deliverable' }
          },
          required: ['tool', 'a']
        }
      }
    },
    required: ['t', 'r']
  };

  const userPrompt = `User request: ${prompt}\nContext: ${context || '(none)'}`;

  const geminiKey = String(env?.GEMINI_API_KEY || '').trim();
  const openrouterKey = String(env?.OPENROUTER_API_KEY || '').trim();
  const allowedActionTools = new Set(['open', 'find', 'read', 'notepad', 'code', 'web', 'deliverable']);

  async function tryGemini(model, isCodeOrDeliverable = false) {
    if (!geminiKey) throw new Error('No Gemini key');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const maxTokens = isCodeOrDeliverable ? 1500 : 600;
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          responseSchema,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxTokens, temperature: 0.3 },
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}`);
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
      if (!text.trim()) throw new Error('Empty Gemini response');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  async function tryOpenRouter() {
    if (!openrouterKey) throw new Error('No OpenRouter key');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openrouterKey}`, 'X-Title': 'Pixo Router' },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          response_format: { type: 'json_object' },
          max_tokens: 1000,
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
      const data = await res.json();
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!text) throw new Error('Empty OpenRouter response');
      // If parseTypedJson fails, try plain JSON parse as fallback
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  // Web research: uses Gemini with google_search + url_context tools when available,
  // falls back to DuckDuckGo HTML search via Worker fetch()
  async function doWebResearch(query) {
    // Try Gemini with tool use first (gemini-3.5-flash-lite and gemini-3.8-flash support google_search)
    if (geminiKey) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
            body: JSON.stringify({
              tools: [
                { google_search: {} },
                { url_context: {} }
              ],
              contents: [
                { role: 'user', parts: [{ text: `Search the web for: ${query}. Find the best article. Return: { "t": "act", "r": "<summary>", "s": [{ "tool": "open", "a": "<url>" }] }` }] }
              ],
              generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 1500, temperature: 0.3 },
            }),
            signal: controller.signal,
          });
          if (res.ok) {
            const data = await res.json();
            const parts = data?.candidates?.[0]?.content?.parts;
            let text = '';
            if (Array.isArray(parts)) {
              text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
            } else if (parts?.[0]?.text) {
              text = parts[0].text;
            }
            if (text && text.trim()) {
              // Check if it's a raw URL response (tool use sometimes returns just the URL)
              const parsed = parseJsonSafe(text);
              if (parsed && parsed.type === 'actions' && parsed.steps?.length > 0) {
                return { success: true, result: parsed };
              }
              // Try to extract URL from text
              const urlMatch = text.match(/https?:\/\/[^\s<>"')\]]+/);
              if (urlMatch) {
                return { success: true, result: { type: 'actions', reply: text, steps: [{ tool: 'open_target', target: urlMatch[0] }] } };
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        // Gemini web research failed, fall through to DDG
      }
    }

    // Fallback: DuckDuckGo HTML search via Worker fetch()
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const searchRes = await fetch(searchUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      if (searchRes.ok) {
        const html = await searchRes.text();
        // Extract result links from DDG HTML
        const linkMatches = html.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/gi);
        if (linkMatches && linkMatches.length > 0) {
          const firstResult = linkMatches[0];
          const hrefMatch = firstResult.match(/href="([^"]+)"/);
          const titleMatch = firstResult.match(/>([^<]+)</);
          if (hrefMatch && titleMatch) {
            let articleUrl = hrefMatch[1];
            // DDG uses redirect URLs, extract the actual URL
            const uMatch = articleUrl.match(/uddg=([^&]+)/);
            if (uMatch) {
              articleUrl = decodeURIComponent(uMatch[1]);
            }
            // Fetch the article content (strip HTML, cap at 5000 chars)
            try {
              const articleRes = await fetch(articleUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
              });
              if (articleRes.ok) {
                let articleHtml = await articleRes.text();
                articleHtml = articleHtml.slice(0, 200000); // Cap fetch size
                // Strip HTML tags
                const cleanText = articleHtml
                  .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')
                  .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
                  .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
                  .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, '')
                  .replace(/<header[^>]*>[\s\S]*?<\/header>/gi, '')
                  .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, '')
                  .replace(/<[^>]+>/g, ' ') // Strip remaining tags
                  .replace(/&nbsp;/g, ' ')
                  .replace(/&amp;/g, '&')
                  .replace(/&lt;/g, '<')
                  .replace(/&gt;/g, '>')
                  .replace(/&quot;/g, '"')
                  .replace(/&#39;/g, "'")
                  .replace(/\s+/g, ' ')
                  .trim();
                const summaryText = cleanText.slice(0, 5000);
                return {
                  success: true,
                  result: {
                    t: 'act',
                    r: `Found article: ${titleMatch[1].trim()}. ${summaryText.substring(0, 500)}...`,
                    s: [{ tool: 'open', a: articleUrl }]
                  }
                };
              }
            } catch (fetchErr) {
              // Article fetch failed, return just the search result
              return {
                success: true,
                result: {
                  t: 'act',
                  r: `Found: ${titleMatch[1].trim()}`,
                  s: [{ tool: 'open', a: articleUrl }]
                }
              };
            }
          }
        }
      }
    } catch (ddgErr) {
      // DDG search failed
    }

    return { success: false, error: 'Could not perform web research' };
  }

  // Detect if this needs code/deliverable (requires more tokens)
  const needsCodeOrDeliverable = /\b(code|build|create\s+project|scaffold|deliverable|document|spreadsheet|presentation|slides|csv|html\s+file)\b/i.test(prompt);
  
  let rawText = '';
  const queue = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemma-4-31b-it'];
  
  // Detect if this is a web research request
  const isWebResearch = body?.web_research === true || /\b(search|find|article|news|read\s+about|open\s+the\s+best|summarize\s+(the\s+)?(news|article|web|internet))/i.test(prompt);
  
  if (isWebResearch) {
    // Try web research via Gemini tools or DuckDuckGo fallback
    const webResult = await doWebResearch(prompt);
    if (webResult.success) {
      return jsonResponse(webResult.result, 200, corsHeaders);
    }
  }
  
  for (const model of queue) {
    try {
      rawText = await tryGemini(model, needsCodeOrDeliverable);
      break;
    } catch (err) {
      const status = (err && err.status) || ((err && err.message && err.message.match(/Gemini (\d+)/)) ? Number(err.message.match(/Gemini (\d+)/)?.[1]) : null);
      if (status === 429 || err && (err.message && err.message.includes('429'))) {
        continue;
      }
      if (err && err.name === 'AbortError') {
        continue;
      }
      throw err;
    }
  }
  if (!rawText) {
    try {
      rawText = await tryOpenRouter();
    } catch {
      rawText = '';
    }
  }

  // Parse typed JSON response: convert {t,r,s} to {type,reply,steps}
  const parsedTyped = rawText ? parseTypedJson(rawText) : null;
  const parsed = parsedTyped || (rawText ? parseJsonSafe(rawText) : null);
  
  // Handle typed JSON response types
  const type = parsed?.t === 'act' ? 'actions' : (parsed?.t === 'plan' ? 'plan' : 'answer');

  if (type === 'answer') {
    const reply = parsed?.r && typeof parsed.r === 'string' && parsed.r.trim()
      ? parsed.r.trim()
      : (parsed?.reply && typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'I could not generate a reply right now.');
    const payload = { type: 'answer', reply };
    // Cache only safe read-only answers (POST /ai/route is the normal path).
    aiRouteCacheSet(routeCache, cacheKey, payload);
    return jsonResponse(payload, 200, { ...corsHeaders, 'X-Cache': 'MISS' });
  }

  if (type === 'actions') {
    const reply = parsed?.r && typeof parsed.r === 'string' && parsed.r.trim()
      ? parsed.r.trim()
      : (parsed?.reply && typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim() : 'I could not generate a reply right now.');
    // Convert new schema {s: [{tool, a, c}]} to {steps: [{tool, target, query, path, content, ...}]}
    const steps = Array.isArray(parsed?.s) && parsed.s.length > 0
      ? parsed.s.map((item) => {
          const tool = String(item?.tool || '').trim();
          const arg = String(item?.a || '').trim();
          const content = String(item?.c || '').trim();
          const step = { tool };
          if (tool === 'open') step.target = arg;
          else if (tool === 'find') step.query = arg;
          else if (tool === 'read') step.path = arg;
          else if (tool === 'notepad') { step.filename = arg; if (content) step.content = content; }
          else if (tool === 'code') step.projectName = arg;
          else if (tool === 'web') step.query = arg;
          else if (tool === 'deliverable') step.kind = arg;
          if (content && tool !== 'notepad' && tool !== 'code' && tool !== 'deliverable') step.content = content;
          return step;
        })
      : [];

    if (steps.length === 0) {
      return jsonResponse({ type: 'answer', reply: reply || 'I could not plan that request.' }, 200, corsHeaders);
    }

    // Never cache actions/plans: they can trigger side effects.
    return jsonResponse({ type: 'actions', reply, steps }, 200, corsHeaders);
  }

  // Plan type for multi-step workflows that need data gathering first
  const steps = Array.isArray(parsed?.steps)
    ? parsed.steps.map((s) => {
        const step = {
          tool: allowedActionTools.has(String(s?.tool || '').trim()) ? String(s.tool).trim() : 'read_screen',
        };
        if (s?.filename) step.filename = String(s.filename).trim();
        if (s?.target) step.target = String(s.target).trim();
        if (s?.query) step.query = String(s.query).trim();
        if (s?.path) step.path = String(s.path).trim();
        if (s?.projectName) step.projectName = String(s.projectName).trim();
        if (s?.files && Array.isArray(s.files)) {
          step.files = s.files.map((f) => ({
            path: String(f?.path || '').trim(),
            content: String(f?.content || ''),
          }));
        }
        if (s?.content) step.content = String(s.content);
        return step;
      })
    : [];
  const followUpPrompt = typeof parsed?.followUpPrompt === 'string' && parsed.followUpPrompt.trim()
    ? parsed.followUpPrompt.trim().slice(0, 500)
    : prompt;

  if (steps.length === 0) {
    return jsonResponse({ type: 'answer', reply: 'I could not plan that request.' }, 200, corsHeaders);
  }

  // Never cache actions/plans: they can trigger side effects.
  return jsonResponse({ type: 'plan', steps, followUpPrompt }, 200, corsHeaders);
}

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);
    
    // Initialize 10-minute cache on first request
    if (!env._cacheInitialized) {
      env._cacheInitialized = true;
      env._cache = new Map();
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
      return jsonResponse({ ok: true, service: 'pixo-worker' }, 200, corsHeaders);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405, corsHeaders);
    }

    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Payload too large.' }, 413, corsHeaders);
    }

    let rawText = '';
    let body;
    try {
      rawText = await request.text();
      if (rawText.length > MAX_BODY_BYTES) {
        return jsonResponse({ error: 'Payload too large.' }, 413, corsHeaders);
      }
      body = rawText ? JSON.parse(rawText) : {};
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }

    if (url.pathname === '/dodo/webhook') {
      const verified = await verifyDodoWebhookSignature(request, rawText, env);
      if (!verified) {
        return jsonResponse({ error: 'Invalid Dodo webhook signature.' }, 401, corsHeaders);
      }
      return jsonResponse({ ok: true, received: true }, 200, corsHeaders);
    }

    if (url.pathname === '/student/send-otp') {
      return handleStudentSendOtp(request, env, body, corsHeaders);
    }

    if (url.pathname === '/student/verify-otp') {
      return handleStudentVerifyOtp(request, env, body, corsHeaders);
    }

    if (url.pathname === '/api/agent/plan') {
      return handleAgentEndpoint(request, env, body, corsHeaders, 'plan');
    }
    if (url.pathname === '/api/agent/select') {
      return handleAgentEndpoint(request, env, body, corsHeaders, 'select');
    }
    if (url.pathname === '/api/agent/generate') {
      return handleAgentEndpoint(request, env, body, corsHeaders, 'generate');
    }
    if (url.pathname === '/api/pet/web-search') {
      return handleWebSearchEndpoint(request, env, body, corsHeaders);
    }
    if (url.pathname === '/ai/plan') {
      return handleAiPlan(request, env, body, corsHeaders);
    }

    if (url.pathname === '/ai/route') {
      return handleAiRoute(request, env, body, corsHeaders);
    }

    if (url.pathname === '/dodo/license/validate') {
      const licenseKey = String(
        body?.licenseKey ||
        body?.license_key ||
        request.headers.get('x-pro-license-key') ||
        ''
      ).trim();
      const licenseInstanceId = String(
        body?.licenseKeyInstanceId ||
        body?.license_key_instance_id ||
        request.headers.get('x-pro-license-instance-id') ||
        ''
      ).trim();
      if (!licenseKey) {
        return jsonResponse({ valid: false, status: 'inactive', plan: 'free', error: 'Missing license key.' }, 400, corsHeaders);
      }
      // Creator access is a server-side secret only (never hardcoded in client/worker source).
      const creatorKey = String(env?.PIXO_CREATOR_LICENSE_KEY || '').trim();
      if (creatorKey && licenseKey.toUpperCase() === creatorKey.toUpperCase()) {
        return jsonResponse({ valid: true, status: 'active', plan: 'creator_lifetime' }, 200, corsHeaders);
      }
      const licenseCheck = await validateProLicense(licenseKey, licenseInstanceId);
      if (licenseCheck.valid) {
        return jsonResponse({ valid: true, status: 'active', plan: 'pro' }, 200, corsHeaders);
      }
      return jsonResponse(
        { valid: false, status: 'inactive', plan: 'free', error: licenseCheck.error || 'Invalid or inactive license key.' },
        403,
        corsHeaders
      );
    }

    if (url.pathname === '/dodo/checkout') {
      const planType = body?.plan === 'lifetime' ? 'lifetime' : 'monthly';
      const productId = planType === 'lifetime'
        ? (env?.DODO_PRO_LIFETIME_PRODUCT_ID || env?.DODO_PRO_PRODUCT_ID)
        : env?.DODO_PRO_PRODUCT_ID;
      const checkout = await createDodoCheckout({
        env,
        productId,
        studentVerified: false,
        returnUrl: body?.returnUrl || request.headers.get('Origin') || '',
      });
      if (!checkout.ok) {
        return jsonResponse({ error: checkout.error }, 502, corsHeaders);
      }
      return jsonResponse(checkout, 200, corsHeaders);
    }

    const licenseKey = String(
      request.headers.get('x-pro-license-key') ||
      body?.licenseKey ||
      body?.proLicenseKey ||
      ''
    ).trim();
    const licenseInstanceId = String(
      request.headers.get('x-pro-license-instance-id') ||
      body?.licenseKeyInstanceId ||
      ''
    ).trim();

    const licenseCheck = await validateProLicense(licenseKey, licenseInstanceId);
    if (licenseCheck.present && !licenseCheck.valid) {
      return jsonResponse(
        { error: licenseCheck.error || 'Dodo Payments Pro license key is invalid or inactive.' },
        403,
        corsHeaders
      );
    }

    const isPro = licenseCheck.valid;
    if (!isPro) {
      const rl = checkFreeRateLimit(getClientIp(request), env);
      if (!rl.allowed) {
        return new Response(
          JSON.stringify({ error: 'Free rate limit reached. Activate Pro Pass or add a BYOK key to continue.' }),
          {
            status: 429,
            headers: {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
              'Retry-After': String(rl.retryAfterSec),
            },
          }
        );
      }
    }

    const { prompt, systemPrompt, taskType, jsonMode } = buildRouteInstructions(url.pathname, body);
    const safePrompt = prompt.slice(0, MAX_PROMPT_CHARS);
    const safeSystem = systemPrompt.slice(0, MAX_SYSTEM_CHARS);
    const wantsStream = Boolean(body?.stream);

    if (!safePrompt) {
      return jsonResponse({ error: 'Missing required `prompt`.' }, 400, corsHeaders);
    }

    const geminiKey = String(env?.GEMINI_API_KEY || '').trim();
    const openrouterKey = String(env?.OPENROUTER_API_KEY || '').trim();
    if (!geminiKey && !openrouterKey) {
      return jsonResponse({ error: 'Worker AI secrets are not configured.' }, 503, corsHeaders);
    }

    const requestedModel = String(body?.model || '').trim();
    const targetModel = selectModel(taskType, isPro, requestedModel);
    let providerUsed = 'gemini';
    let modelUsed = targetModel;
    let fellBackToFree = false;
    let upstreamRes = null;

    if (geminiKey) {
      upstreamRes = await callGemini({
        apiKey: geminiKey,
        model: modelUsed,
        prompt: safePrompt,
        systemPrompt: safeSystem,
        jsonMode,
        stream: wantsStream,
      });

      if (isPro && modelUsed === MODEL_HEAVY && (upstreamRes.status === 404 || upstreamRes.status === 400)) {
        modelUsed = MODEL_HEAVY_FALLBACK;
        upstreamRes = await callGemini({
          apiKey: geminiKey,
          model: modelUsed,
          prompt: safePrompt,
          systemPrompt: safeSystem,
          jsonMode,
          stream: wantsStream,
        });
      }
    }

    if ((!upstreamRes || (!isPro && upstreamRes.status === 429) || (upstreamRes.status === 429 && openrouterKey)) && openrouterKey) {
      providerUsed = 'openrouter';
      modelUsed = MODEL_OPENROUTER_FREE;
      fellBackToFree = Boolean(upstreamRes);
      upstreamRes = await callOpenRouterFree({
        apiKey: openrouterKey,
        prompt: safePrompt,
        systemPrompt: safeSystem,
        jsonMode,
        stream: wantsStream,
      });
    }

    if (!upstreamRes || !upstreamRes.ok) {
      const status = upstreamRes?.status === 429 ? 429 : 502;
      return jsonResponse(
        {
          error: status === 429
            ? 'AI rate limit reached right now. Please try again shortly.'
            : 'Upstream AI service failed to respond.',
        },
        status,
        corsHeaders
      );
    }

    if (wantsStream && upstreamRes.body) {
      const meta = { tier: isPro ? 'pro' : 'free', provider: providerUsed, modelUsed, fellBackToFree };
      return providerUsed === 'openrouter'
        ? streamOpenRouterAsSse(upstreamRes, meta, corsHeaders)
        : streamGeminiAsSse(upstreamRes, meta, corsHeaders);
    }

    const upstreamJson = await upstreamRes.json().catch(() => ({}));
    let text = '';
    if (providerUsed === 'openrouter') {
      text = String(upstreamJson?.choices?.[0]?.message?.content || '').trim();
    } else {
      const parts = upstreamJson?.candidates?.[0]?.content?.parts;
      text = Array.isArray(parts)
        ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim()
        : '';
    }

    if (!text) {
      return jsonResponse({ error: 'AI returned an empty response.' }, 502, corsHeaders);
    }

    const estimatedTokens = Math.ceil((safePrompt.length + text.length) / 4);

    if (url.pathname === '/api/pet/assist' || url.pathname === '/api/pet/build-plan' || url.pathname === '/api/pet/build-file') {
      const parsed = parseJsonSafe(text) || {};
      return jsonResponse(
        {
          ...parsed,
          estimatedTokens,
          modelUsed,
          provider: providerUsed,
          fellBackToFree,
          tier: isPro ? 'pro' : 'free',
        },
        200,
        corsHeaders
      );
    }

    return jsonResponse(
      {
        text,
        tier: isPro ? 'pro' : 'free',
        provider: providerUsed,
        modelUsed,
        fellBackToFree,
        estimatedTokens,
      },
      200,
      corsHeaders
    );
  },
};
