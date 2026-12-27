// Light, privacy-first local routing counters (Phase A - Free Mode).
// Everything lives in localStorage, resets at local midnight, and never leaves the machine.
//
// Outcome buckets (sum to `total`):
//   local        - handled fully locally (fast-path tools, classifier routes)
//   cache        - answered from the local response cache
//   freeCascade  - answered by the free-tier cloud cascade
//   escalated    - answered by Pro / BYOK cloud model
//
// `localModelUses` is a separate counter for local LLM sidecar calls
// (classification, short replies, memory extraction). Those calls do not add
// to `total` on their own; the outcome they produce is counted separately.

export const ROUTING_STATS_STORAGE_KEY = 'deskpet_routing_stats_v1';

const OUTCOME_KINDS = ['local', 'cache', 'freeCascade', 'escalated'];

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function freshStats() {
  return {
    date: localDateKey(),
    total: 0,
    local: 0,
    cache: 0,
    freeCascade: 0,
    escalated: 0,
    localModelUses: 0,
  };
}

function readRaw() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ROUTING_STATS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeRaw(value) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROUTING_STATS_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Ignore quota errors.
  }
}

export function loadRoutingStats() {
  const today = localDateKey();
  const stored = readRaw();
  if (!stored || stored.date !== today) {
    const fresh = freshStats();
    writeRaw(fresh);
    return { ...fresh };
  }
  const safeInt = (v) => Math.max(0, Math.floor(Number(v) || 0));
  return {
    date: today,
    total: safeInt(stored.total),
    local: safeInt(stored.local),
    cache: safeInt(stored.cache),
    freeCascade: safeInt(stored.freeCascade),
    escalated: safeInt(stored.escalated),
    localModelUses: safeInt(stored.localModelUses),
  };
}

/** Record one routing outcome. Unknown kinds are ignored. */
export function recordRouting(kind, count = 1) {
  const stats = loadRoutingStats();
  if (kind === 'localModel') {
    stats.localModelUses += Math.max(1, Math.floor(Number(count) || 1));
    writeRaw(stats);
    return stats;
  }
  if (!OUTCOME_KINDS.includes(kind)) return stats;
  const add = Math.max(1, Math.floor(Number(count) || 1));
  stats[kind] += add;
  stats.total += add;
  writeRaw(stats);
  return stats;
}

/** Record a local LLM sidecar call (does not change outcome `total`). */
export function recordLocalModelUse(source = 'unknown') {
  const stats = loadRoutingStats();
  stats.localModelUses += 1;
  writeRaw(stats);
  return stats;
}

export function resetRoutingStats() {
  const fresh = freshStats();
  writeRaw(fresh);
  return { ...fresh };
}

/** Adds percentages derived from the counters. */
export function summarizeRoutingStats(stats) {
  const s = stats || loadRoutingStats();
  const total = Math.max(0, s.total);
  const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return {
    ...s,
    localPercent: pct(s.local),
    cachePercent: pct(s.cache),
    freeCascadePercent: pct(s.freeCascade),
    escalatedPercent: pct(s.escalated),
    // Anything that did not use a cloud call at all.
    fullyLocalPercent: pct(s.local + s.cache),
  };
}

/** JSON string for the "Export stats" button. Contains no prompts or queries. */
export function exportRoutingStatsJSON() {
  const summary = summarizeRoutingStats();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      note: 'PIXO local routing counters. Contains no query text and is never uploaded.',
      stats: summary,
    },
    null,
    2
  );
}
