// Small local response cache for repeated route questions (zero tokens on repeat).
// Only plain `answer` results are cached. Anything with actions/side effects is not.
// Stored in localStorage with a short TTL and a fixed size cap.

export const ROUTE_CACHE_STORAGE_KEY = 'deskpet_route_cache_v1';
const MAX_ENTRIES = 30;
const TTL_MS = 10 * 60 * 1000; // 10 minutes

function normalizeQuery(query) {
  return String(query || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function readEntries() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(ROUTE_CACHE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeEntries(entries) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROUTE_CACHE_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // Ignore quota errors.
  }
}

/** Returns the cached answer for this query, or null when missing/expired. */
export function getCachedRouteAnswer(query) {
  const key = normalizeQuery(query);
  if (!key || key.length < 4) return null;
  const now = Date.now();
  const entries = readEntries().filter((e) => e && now - (e.ts || 0) < TTL_MS);
  const hit = entries.find((e) => e.key === key);
  return hit ? { reply: hit.reply, ts: hit.ts, type: 'answer' } : null;
}

/** Cache a plain answer result (only called for `type === 'answer'`). */
export function setCachedRouteAnswer(query, answer) {
  const key = normalizeQuery(query);
  const reply = typeof answer === 'string' ? answer : String(answer?.reply || '');
  if (!key || key.length < 4 || !reply.trim()) return;
  const now = Date.now();
  const entries = readEntries().filter((e) => e && e.key !== key && now - (e.ts || 0) < TTL_MS);
  entries.unshift({ key, reply: reply.trim().slice(0, 2000), ts: now });
  writeEntries(entries);
}

export function clearRouteCache() {
  writeEntries([]);
}
