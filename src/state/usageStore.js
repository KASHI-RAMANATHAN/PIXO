// Lightweight usage tracker, Pro license activation, and optional BYOK storage.
// All state lives strictly in localStorage with automatic local-midnight reset.

export const USAGE_STORAGE_KEY = 'deskpet_usage_v1';
export const TOKEN_USAGE_STORAGE_KEY = 'deskpet_token_usage_v1';
export const BUILD_USAGE_STORAGE_KEY = 'deskpet_build_usage_v1';
export const PRO_STORAGE_KEY = 'deskpet_pro_v1';
export const BYOK_STORAGE_KEY = 'deskpet_byok_v1';

export const FREE_DAILY_LIMIT = 10;
export const FREE_DAILY_BUILDS = 1;
export const FREE_DAILY_TOKEN_LIMIT = 25000;
export const FREE_MAX_INPUT_CHARS = 1500;
export const FREE_MAX_SCREEN_CHARS = 6000;
export const PRO_MAX_SCREEN_CHARS = 12000;
export const PRO_OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
export const ALL_SHELL_IDS = ['bitbot', 'mochicat', 'sprout', 'kurobear'];
export const ALL_VIBE_IDS = ['bestie', 'hype', 'silent'];
const DODO_VALIDATE_URL = 'https://live.dodopayments.com/licenses/validate';
const DODO_INSTANCE_STORAGE_KEY = 'deskpet_dodo_instance_v1';

export function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function safeReadJson(key) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeWriteJson(key, value) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function maskLicenseKey(key) {
  const clean = String(key || '').trim();
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

// === Daily Free Usage Tracker (10 asks/day, midnight local reset) ===

export function loadUsageState() {
  const today = getLocalDateKey();
  const stored = safeReadJson(USAGE_STORAGE_KEY);
  if (!stored || stored.date !== today) {
    const fresh = { date: today, used: 0 };
    safeWriteJson(USAGE_STORAGE_KEY, fresh);
    return {
      date: today,
      used: 0,
      limit: FREE_DAILY_LIMIT,
      remaining: FREE_DAILY_LIMIT,
    };
  }
  const used = Math.max(0, Math.min(FREE_DAILY_LIMIT, Math.floor(Number(stored.used) || 0)));
  return {
    date: today,
    used,
    limit: FREE_DAILY_LIMIT,
    remaining: Math.max(0, FREE_DAILY_LIMIT - used),
  };
}

export function consumeFreeAsk() {
  const current = loadUsageState();
  const nextUsed = Math.min(FREE_DAILY_LIMIT, current.used + 1);
  safeWriteJson(USAGE_STORAGE_KEY, { date: current.date, used: nextUsed });
  return {
    date: current.date,
    used: nextUsed,
    limit: FREE_DAILY_LIMIT,
    remaining: Math.max(0, FREE_DAILY_LIMIT - nextUsed),
  };
}

export function resetDailyUsage() {
  const today = getLocalDateKey();
  safeWriteJson(USAGE_STORAGE_KEY, { date: today, used: 0 });
  return { date: today, used: 0, limit: FREE_DAILY_LIMIT, remaining: FREE_DAILY_LIMIT };
}

// === Daily Free Mini-Build Tracker (1 build/day, up to 3 files, midnight local reset) ===

export function loadBuildUsageState() {
  const today = getLocalDateKey();
  const stored = safeReadJson(BUILD_USAGE_STORAGE_KEY);
  if (!stored || stored.date !== today) {
    const fresh = { date: today, used: 0 };
    safeWriteJson(BUILD_USAGE_STORAGE_KEY, fresh);
    return {
      date: today,
      used: 0,
      limit: FREE_DAILY_BUILDS,
      remaining: FREE_DAILY_BUILDS,
    };
  }
  const used = Math.max(0, Math.min(FREE_DAILY_BUILDS, Math.floor(Number(stored.used) || 0)));
  return {
    date: today,
    used,
    limit: FREE_DAILY_BUILDS,
    remaining: Math.max(0, FREE_DAILY_BUILDS - used),
  };
}

export function consumeFreeBuild() {
  const current = loadBuildUsageState();
  const nextUsed = Math.min(FREE_DAILY_BUILDS, current.used + 1);
  safeWriteJson(BUILD_USAGE_STORAGE_KEY, { date: current.date, used: nextUsed });
  return {
    date: current.date,
    used: nextUsed,
    limit: FREE_DAILY_BUILDS,
    remaining: Math.max(0, FREE_DAILY_BUILDS - nextUsed),
  };
}

// === Daily Free Token Fuel Pool (25,000 tokens/day, midnight local reset) ===

export function estimateTokens(text) {
  const str = String(text ?? '');
  if (!str) return 0;
  return Math.ceil(str.length / 4);
}

export function formatTokens(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (n >= 1000) {
    const k = n / 1000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return String(n);
}

export function isPro() {
  const pro = loadProState();
  const byok = loadByokState();
  return Boolean(pro.active || byok.active);
}

export function loadTokenUsageState() {
  const today = getLocalDateKey();
  const unlimited = isPro();
  const stored = safeReadJson(TOKEN_USAGE_STORAGE_KEY);
  if (!stored || stored.date !== today) {
    const fresh = { date: today, freeTokensUsed: 0 };
    safeWriteJson(TOKEN_USAGE_STORAGE_KEY, fresh);
    return {
      date: today,
      freeTokensUsed: 0,
      limit: FREE_DAILY_TOKEN_LIMIT,
      remaining: FREE_DAILY_TOKEN_LIMIT,
      percentRemaining: 100,
      isPro: unlimited,
    };
  }
  const freeTokensUsed = Math.max(
    0,
    Math.min(FREE_DAILY_TOKEN_LIMIT, Math.round(Number(stored.freeTokensUsed) || 0))
  );
  const remaining = Math.max(0, FREE_DAILY_TOKEN_LIMIT - freeTokensUsed);
  return {
    date: today,
    freeTokensUsed,
    limit: FREE_DAILY_TOKEN_LIMIT,
    remaining,
    percentRemaining: unlimited
      ? 100
      : Math.max(0, Math.min(100, Math.round((remaining / FREE_DAILY_TOKEN_LIMIT) * 100))),
    isPro: unlimited,
  };
}

export function canSpendTokens(estimated = 1) {
  if (isPro()) return true;
  const need = Math.max(1, Math.round(Number(estimated) || 0));
  const state = loadTokenUsageState();
  return state.freeTokensUsed + need <= FREE_DAILY_TOKEN_LIMIT;
}

export function recordTokens(count) {
  const current = loadTokenUsageState();
  const add = Math.max(0, Math.round(Number(count) || 0));
  if (isPro() || add === 0) return current;
  const nextUsed = Math.min(FREE_DAILY_TOKEN_LIMIT, current.freeTokensUsed + add);
  safeWriteJson(TOKEN_USAGE_STORAGE_KEY, { date: current.date, freeTokensUsed: nextUsed });
  const remaining = Math.max(0, FREE_DAILY_TOKEN_LIMIT - nextUsed);
  return {
    date: current.date,
    freeTokensUsed: nextUsed,
    limit: FREE_DAILY_TOKEN_LIMIT,
    remaining,
    percentRemaining: Math.max(0, Math.min(100, Math.round((remaining / FREE_DAILY_TOKEN_LIMIT) * 100))),
    isPro: false,
  };
}

export function getRemainingPercent() {
  if (isPro()) return 100;
  return loadTokenUsageState().percentRemaining;
}

/**
 * Caps AI input text for Free users at 1,500 characters; unlimited users pass through.
 */
export function capAiInput(rawText, isUnlimited = false) {
  const text = String(rawText || '');
  if (isUnlimited || text.length <= FREE_MAX_INPUT_CHARS) {
    return { text, truncated: false, originalLength: text.length };
  }
  return {
    text: text.slice(0, FREE_MAX_INPUT_CHARS),
    truncated: true,
    originalLength: text.length,
  };
}

/**
 * Caps extracted screen/PDF text at 6,000 chars for Free users (full 1-page read), or 12,000 chars for Pro/BYOK.
 */
export function capScreenInput(rawText, isUnlimited = false) {
  const text = String(rawText || '').trim();
  const maxChars = isUnlimited ? PRO_MAX_SCREEN_CHARS : FREE_MAX_SCREEN_CHARS;
  if (text.length <= maxChars) {
    return { text, truncated: false, originalLength: text.length, maxChars };
  }
  return {
    text: text.slice(0, maxChars).trimEnd(),
    truncated: true,
    originalLength: text.length,
    maxChars,
  };
}

// === Pro Pass State & Dodo Payments License Validation ===

export function loadProState() {
  const stored = safeReadJson(PRO_STORAGE_KEY);
  const emptyState = {
    active: false,
    isPro: false,
    tier: '',
    mode: '',
    plan: '',
    licenseKey: '',
    licenseKeyInstanceId: '',
    keyMasked: '',
    activatedAt: '',
    lastValidatedAt: '',
    graceUntil: 0,
    graceExpired: false,
    unlockedShells: [],
    unlockedVibes: [],
  };
  if (!stored || !stored.active) {
    return emptyState;
  }
  const licenseKey = typeof stored.licenseKey === 'string' ? stored.licenseKey : '';
  const licenseKeyInstanceId =
    typeof stored.licenseKeyInstanceId === 'string' ? stored.licenseKeyInstanceId : '';
  const lastValidatedAt =
    typeof stored.lastValidatedAt === 'string' && stored.lastValidatedAt
      ? stored.lastValidatedAt
      : typeof stored.activatedAt === 'string'
        ? stored.activatedAt
        : '';
  const validatedMs = Date.parse(lastValidatedAt);
  const storedGraceUntil = Number(stored.graceUntil);
  const graceUntil =
    Number.isFinite(storedGraceUntil) && storedGraceUntil > 0
      ? storedGraceUntil
      : Number.isFinite(validatedMs)
        ? validatedMs + PRO_OFFLINE_GRACE_MS
        : Date.now() + PRO_OFFLINE_GRACE_MS;
  if (Date.now() > graceUntil) {
    // Offline grace (7 days from last successful validation) expired — fail closed.
    return { ...emptyState, licenseKey, licenseKeyInstanceId, graceExpired: true };
  }
  return {
    active: true,
    isPro: true,
    tier: stored.tier === 'preview' ? 'preview' : 'pro',
    mode: stored.mode === 'preview' ? 'preview' : 'pro',
    plan: typeof stored.plan === 'string' && stored.plan ? stored.plan : (stored.mode === 'preview' ? 'preview' : 'pro'),
    licenseKey,
    licenseKeyInstanceId,
    keyMasked: typeof stored.keyMasked === 'string' ? stored.keyMasked : '',
    activatedAt: typeof stored.activatedAt === 'string' ? stored.activatedAt : '',
    lastValidatedAt,
    graceUntil,
    graceExpired: false,
    unlockedShells: Array.isArray(stored.unlockedShells) ? stored.unlockedShells : [...ALL_SHELL_IDS],
    unlockedVibes: Array.isArray(stored.unlockedVibes) ? stored.unlockedVibes : [...ALL_VIBE_IDS],
  };
}

export function getProLicenseKey() {
  const pro = loadProState();
  return pro.active ? pro.licenseKey : '';
}

export function getProLicenseInstanceId() {
  const pro = loadProState();
  if (pro.active && pro.licenseKeyInstanceId) return pro.licenseKeyInstanceId;
  if (typeof window === 'undefined') return '';
  try {
    return String(window.localStorage.getItem(DODO_INSTANCE_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function saveProUnlock(mode, rawKey, instanceId = '', plan = '') {
  const cleanKey = String(rawKey || '').trim();
  const cleanInstanceId = String(instanceId || '').trim();
  if (cleanInstanceId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DODO_INSTANCE_STORAGE_KEY, cleanInstanceId);
    } catch {
      // ignore storage quota errors
    }
  }
  const now = Date.now();
  const payload = {
    active: true,
    isPro: true,
    tier: mode === 'preview' ? 'preview' : 'pro',
    mode,
    plan: plan || (mode === 'preview' ? 'preview' : 'pro'),
    licenseKey: cleanKey,
    licenseKeyInstanceId: cleanInstanceId,
    keyMasked: maskLicenseKey(cleanKey),
    activatedAt: new Date(now).toISOString(),
    lastValidatedAt: new Date(now).toISOString(),
    graceUntil: now + PRO_OFFLINE_GRACE_MS,
    unlockedShells: [...ALL_SHELL_IDS],
    unlockedVibes: [...ALL_VIBE_IDS],
  };
  safeWriteJson(PRO_STORAGE_KEY, payload);
  return payload;
}

export function clearProState() {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PRO_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return {
    active: false,
    isPro: false,
    tier: '',
    mode: '',
    plan: '',
    licenseKey: '',
    licenseKeyInstanceId: '',
    keyMasked: '',
    activatedAt: '',
    unlockedShells: [],
    unlockedVibes: [],
  };
}

export async function activateProLicense(rawKey, instanceOrId = '') {
  const licenseKey = String(rawKey || '').trim();
  if (!licenseKey) {
    return { ok: false, error: 'Enter a license key first.' };
  }

  // No hardcoded bypass keys: every license must be validated by Dodo Payments
  // (creators use a server-side secret configured in the Worker, never in the client).

  const storedInstance = getProLicenseInstanceId();
  const candidateInstance =
    typeof instanceOrId === 'string' && /^lki_/i.test(instanceOrId.trim())
      ? instanceOrId.trim()
      : storedInstance;

  const requestBody = {
    license_key: licenseKey,
    license_key_instance_id: candidateInstance || undefined,
  };

  try {
    const res = await fetch(DODO_VALIDATE_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });
    const data = await res.json().catch(() => ({}));
    const isValid = Boolean(res.ok && data?.valid === true);

    if (!isValid) {
      const apiError =
        typeof data?.message === 'string' && data.message.trim()
          ? data.message.trim()
          : typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : 'Dodo Payments could not validate that license key.';
      return { ok: false, invalid: true, error: apiError };
    }

    const resolvedInstanceId =
      typeof data?.license_key_instance_id === 'string'
        ? data.license_key_instance_id.trim()
        : candidateInstance;
    const pro = saveProUnlock('pro', licenseKey, resolvedInstanceId);
    return {
      ok: true,
      pro,
      message: 'Active Pro Pass unlocked via Dodo Payments! Fuel caps removed, all shells & vibes active.',
    };
  } catch {
    // Offline grace: if Dodo is unreachable, a previously validated license keeps
    // working for 7 days from its last successful validation.
    const stored = safeReadJson(PRO_STORAGE_KEY);
    const sameKey = Boolean(stored?.active && String(stored.licenseKey || '').trim() === licenseKey);
    const lastValidated = Date.parse(String(stored?.lastValidatedAt || stored?.activatedAt || ''));
    const storedGraceUntil = Number(stored?.graceUntil);
    const graceUntil =
      Number.isFinite(storedGraceUntil) && storedGraceUntil > 0
        ? storedGraceUntil
        : Number.isFinite(lastValidated)
          ? lastValidated + PRO_OFFLINE_GRACE_MS
          : 0;
    if (sameKey && graceUntil > Date.now()) {
      const pro = loadProState();
      return {
        ok: true,
        offline: true,
        pro,
        message: 'Dodo Payments is unreachable — continuing on your 7-day offline grace period.',
      };
    }
    return {
      ok: false,
      error: 'Could not reach Dodo Payments. Check your connection and try again.',
    };
  }
}

/**
 * Background revalidation (called on app start when online).
 * Renews the 7-day offline grace on success, clears the license when Dodo says invalid,
 * and leaves the stored grace untouched on network failures.
 */
export async function revalidateProLicense() {
  const stored = safeReadJson(PRO_STORAGE_KEY);
  const licenseKey = typeof stored?.licenseKey === 'string' ? stored.licenseKey.trim() : '';
  if (!stored?.active || !licenseKey) return loadProState();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return loadProState();
  const res = await activateProLicense(licenseKey, stored.licenseKeyInstanceId || '');
  if (!res.ok && res.invalid) {
    clearProState();
  }
  return loadProState();
}

// === Optional Power User (BYOK) Key Storage (localStorage only) ===

export function detectByokProvider(rawKey) {
  const key = String(rawKey || '').trim();
  if (/^sk-or-/i.test(key)) return 'openrouter';
  if (/^gsk_/i.test(key)) return 'groq';
  return 'gemini';
}

function normalizeByokProvider(rawProvider, apiKey) {
  if (rawProvider === 'openrouter') return 'openrouter';
  if (rawProvider === 'gemini') return 'gemini';
  if (rawProvider === 'groq') return 'groq';
  return detectByokProvider(apiKey);
}

export function loadByokState() {
  const stored = safeReadJson(BYOK_STORAGE_KEY);
  const apiKey = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : '';
  if (!apiKey) {
    return { active: false, provider: 'gemini', apiKey: '', keyMasked: '' };
  }
  const provider = normalizeByokProvider(stored?.provider, apiKey);
  return {
    active: true,
    provider,
    apiKey,
    keyMasked: maskLicenseKey(apiKey),
  };
}

export function saveByokState(rawKey, forcedProvider) {
  const apiKey = String(rawKey || '').trim();
  if (!apiKey) return clearByokState();
  const detected = detectByokProvider(apiKey);
  const provider =
    forcedProvider === 'openrouter' || forcedProvider === 'gemini' || forcedProvider === 'groq'
      ? (detected === 'openrouter' ? 'openrouter' : forcedProvider)
      : detected;
  safeWriteJson(BYOK_STORAGE_KEY, { provider, apiKey });
  return {
    active: true,
    provider,
    apiKey,
    keyMasked: maskLicenseKey(apiKey),
  };
}

export function clearByokState() {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(BYOK_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return { active: false, provider: 'gemini', apiKey: '', keyMasked: '' };
}
