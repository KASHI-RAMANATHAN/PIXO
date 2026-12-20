// Intent Classifier (Phase 3)
// Cheap local classifier: rules + keywords + simple scoring.
// Uses memory-based typo corrections from historical data.
// High-confidence local paths execute immediately; low confidence escalates to AI.

import { getStore } from '../state/memoryStore';
import launcherRegistry from '../shared/launcherRegistry.json';

// ---------------------------------------------------------------------------
// Typo correction using memory history (corrections stored as facts)
// ---------------------------------------------------------------------------

/** Correct a single word using Levenshtein distance against known aliases + memory corrections. */
export function correctWord(word, knownAliases = {}) {
  const lower = word.toLowerCase().trim();
  if (!lower) return word;

  // Check exact match first (merged aliases passed in)
  if (knownAliases[lower]) return knownAliases[lower];

  // Check memory corrections (stored as facts with kind='correction')
  try {
    const store = getStore();
    const facts = store.facts || [];
    const corrections = facts.filter(f => f.kind === 'correction');
    for (const c of corrections) {
      if (c.slot === lower || c.value === lower) {
        return c.text || c.value;
      }
    }
  } catch {
    // Memory not available — fall back to no correction
  }

  // Levenshtein-1 fuzzy on known aliases
  for (const [alias, replacement] of Object.entries(knownAliases)) {
    if (alias.length >= lower.length - 1 && alias.length <= lower.length + 1) {
      if (levenshtein(lower, alias) <= 1) {
        return replacement;
      }
    }
  }

  return word;
}

/** Correct a full query string using word-level typo correction + prefix stripping. */
export function correctQuery(raw, knownAliases = {}) {
  const aliases = knownAliases || {};
  const merged = { ...launcherRegistry.appAliases, ...aliases };
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';

  // Strip common prefixes that don't change intent
  let cleaned = trimmed.toLowerCase().trim();
  cleaned = cleaned.replace(/^(please\s+|can you\s+|could you\s+|would you\s+|i want to\s+|open\s+)/i, '');

  // Word-level correction
  const words = cleaned.split(/\s+/);
  const corrected = words.map(w => correctWord(w, merged));
  return corrected.join(' ');
}

// ---------------------------------------------------------------------------
// Intent classification scoring
// ---------------------------------------------------------------------------

const LOCAL_INTENT_KEYWORDS = {
  // File operations (high confidence local)
  open: { local: true, score: 90, verbs: ['open', 'launch', 'go to', 'start', 'run'] },
  find: { local: true, score: 90, verbs: ['find', 'search for', 'look for', 'locate', 'where is'] },
  file: { local: true, score: 85, verbs: ['file', 'document', 'pdf', 'image', 'photo'] },

  // Web searches (local, opens browser)
  web: { local: true, score: 80, verbs: ['search', 'google', 'yt', 'youtube', 'gh', 'github'] },
  mail: { local: true, score: 75, verbs: ['mail', 'email', 'compose', 'send to'] },

  // Local utilities (high confidence)
  coffee: { local: true, score: 95, verbs: ['coffee', 'stay awake', 'keep awake', 'caffeine'] },
  compress: { local: true, score: 90, verbs: ['compress', 'resize', 'shrink', 'optimize'] },
  eyedropper: { local: true, score: 90, verbs: ['pick color', 'eyedropper', 'color picker', 'sample color'] },
  grep: { local: true, score: 85, verbs: ['grep', 'inside', 'search inside', 'content search'] },
  macro: { local: true, score: 85, verbs: ['mute', 'dark mode', 'kill port', 'git status'] },

  // Summarize (local if URL, AI if text)
  summarize: { local: false, score: 50, verbs: ['tldr', 'summarize', 'summarise', 'summary'] },

  // Notepad (AI for content, but local file creation)
  notepad: { local: false, score: 40, verbs: ['write', 'draft', 'create note', 'open notepad'] },

  // Code / build (AI needed)
  code: { local: false, score: 10, verbs: ['code', 'build', 'fix', 'debug', 'implement', 'write code'] },
  ai: { local: false, score: 5, verbs: ['explain', 'help me', 'what is', 'how to', 'why'] },
};

/** Classify a query into an intent with confidence score.
 * Returns { intent, local, score, matchedVerb, corrections }.
 * - local: true if this can be handled locally (0-token fast path)
 * - score: 0-100 confidence (higher = more confident)
 */
export function classifyIntent(rawQuery, knownAliases) {
  // Merge static aliases with any caller-provided overrides
  const aliases = knownAliases || {};
  const merged = { ...launcherRegistry.appAliases, ...aliases };
  
  // Skip classification for very short inputs (likely UI interaction, not commands)
  const trimmed = String(rawQuery || '').trim();
  if (trimmed.length < 2) {
    return { intent: 'unknown', local: false, score: 0, matchedVerb: null, raw: rawQuery, corrected: trimmed, corrections: [] };
  }
  const corrected = correctQuery(rawQuery, knownAliases);
  const lower = corrected.toLowerCase().trim();

  if (!lower) {
    return { intent: 'unknown', local: false, score: 0, raw, corrected, matchedVerb: null, corrections: [] };
  }

  let best = { intent: 'unknown', local: false, score: 0, matchedVerb: null, corrections: [] };

  for (const [intent, info] of Object.entries(LOCAL_INTENT_KEYWORDS)) {
    let score = 0;
    let matchedVerb = null;

    for (const verb of info.verbs) {
      // Exact verb match at start of query
      if (lower.startsWith(verb.toLowerCase() + ' ') || lower === verb.toLowerCase()) {
        score = Math.max(score, info.score);
        matchedVerb = verb;
      }

      // Verb appears as first word (tokenized)
      const firstWord = lower.split(/\s+/)[0];
      if (firstWord === verb.toLowerCase()) {
        score = Math.max(score, info.score - 5);
        matchedVerb = verb;
      }

      // Partial match for multi-word verbs
      if (verb.includes(' ') && lower.includes(verb.toLowerCase())) {
        score = Math.max(score, info.score - 10);
        matchedVerb = verb;
      }
    }

    if (score > best.score) {
      best = {
        intent,
        local: info.local,
        score,
        matchedVerb,
        raw: rawQuery,
        corrected,
        corrections: extractCorrections(rawQuery, corrected),
      };
    }
  }

  // Boost score if query matches a known alias (web app or app)
  if (merged[lower]) {
    best.score = Math.max(best.score, 90);
    best.intent = 'open';
    best.local = true;
    best.matchedVerb = 'open';
  }

  // Boost score for file extensions (likely file open/find)
  if (/\.[a-z0-9]{2,}$/i.test(lower)) {
    best.score = Math.max(best.score, 85);
    if (!best.matchedVerb) {
      best.intent = 'open';
      best.local = true;
      best.matchedVerb = 'open';
    }
  }

  // Penalize queries that clearly need AI (questions, explanations, generation)
  const aiIndicators = [
    /\b(what|why|how|when|where|who|which|explain|describe|define|meaning)\b/i,
    /\b(can you|help me|I need you to|please do|write|draft|create|build|make|code|implement|debug|fix)\b/i,
    /\?\b/,  // question mark
    /\b(summary|summarize|tldr|explain|rewrite|improve|optimize)\b/i,
  ];
  for (const indicator of aiIndicators) {
    if (indicator.test(lower)) {
      best.score = Math.max(0, best.score - 40);
      best.local = false;
    }
  }

  // If no verb matched at all and no clear local signal, keep it low-confidence
  if (best.score < 30 && !best.matchedVerb) {
    best.local = false;
  }

  return best;
}

/** Extract what corrections were applied (for learning). */
function extractCorrections(raw, corrected) {
  const rawWords = raw.toLowerCase().trim().split(/\s+/);
  const correctedWords = corrected.split(/\s+/);
  const corrections = [];

  for (let i = 0; i < Math.min(rawWords.length, correctedWords.length); i++) {
    if (rawWords[i] !== correctedWords[i]) {
      corrections.push({ from: rawWords[i], to: correctedWords[i], position: i });
    }
  }

  return corrections;
}

// ---------------------------------------------------------------------------
// Typo tolerance helpers
// ---------------------------------------------------------------------------

/** Simple Levenshtein distance. */
function levenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const prev = new Array(m + 1);
  const curr = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    for (let j = 1; j <= m; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= m; j++) prev[j] = curr[j];
  }
  return prev[m];
}

// ---------------------------------------------------------------------------
// Learning: record a correction when user confirms or rephrases
// ---------------------------------------------------------------------------

/** Record a typo correction in memory (called when user confirms a corrected action). */
export function recordCorrection(from, to) {
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return;
  try {
    const store = getStore();
    store.rememberFact({
      kind: 'correction',
      slot: from.toLowerCase().trim(),
      value: to.toLowerCase().trim(),
      text: `corrected "${from}" to "${to}"`,
      importance: 50,
      confidence: 80,
    });
  } catch {
    // Memory not available — silently ignore
  }
}

// ---------------------------------------------------------------------------
// High-confidence local path resolver
// ---------------------------------------------------------------------------

/** Returns true if the intent is high-confidence enough to execute locally without AI. */
export function isHighConfidenceLocal(intent) {
  return intent.local && intent.score >= 60;
}

/** Returns the local route for a high-confidence intent, or null if it needs AI. */
export function resolveLocalRoute(intent, knownAliases = {}) {
  const aliases = knownAliases || {};
  const merged = { ...launcherRegistry.appAliases, ...aliases };
  if (!isHighConfidenceLocal(intent)) return null;

  const verb = intent.matchedVerb || '';
  const corrected = intent.corrected;

  // Map intents to local routes
  if (intent.intent === 'open' || intent.intent === 'file') {
    const alias = merged[corrected] || null;
    if (alias) {
      return { type: 'open_web', url: alias, label: corrected };
    }
    // Try as app alias (from launcher registry)
    const appAlias = resolveAppAlias(corrected, merged);
    if (appAlias) {
      return { type: 'open_app', app: appAlias.executable, label: corrected };
    }
    // Try as file
    if (corrected.includes('.') && /\.[a-z0-9]{2,}$/i.test(corrected)) {
      return { type: 'open_file', path: corrected, label: corrected };
    }
    // Fall back to file search
    return { type: 'find_file', query: corrected, label: corrected };
  }

  if (intent.intent === 'find') {
    return { type: 'find_file', query: corrected, label: corrected };
  }

  if (intent.intent === 'web') {
    // Handle yt, gh, search, mail via matchLocalCommand
    return { type: 'local_web', query: corrected, label: corrected };
  }

  if (intent.intent === 'mail') {
    return { type: 'mail', query: corrected, label: corrected };
  }

  if (intent.intent === 'coffee') {
    return { type: 'coffee', enabled: null };
  }

  if (intent.intent === 'compress') {
    return { type: 'compress', target: corrected };
  }

  if (intent.intent === 'eyedropper') {
    return { type: 'eyedropper' };
  }

  if (intent.intent === 'grep') {
    return { type: 'grep', keyword: corrected };
  }

  if (intent.intent === 'macro') {
    return { type: 'macro', macroId: resolveMacroId(corrected) };
  }

  return null;
}

function resolveMacroId(query) {
  const lower = query.toLowerCase();
  if (/mute|toggle.*audio/i.test(lower)) return 'toggle_mute';
  if (/dark.*mode/i.test(lower)) return 'toggle_dark_mode';
  if (/kill.*port|free.*port/i.test(lower)) return 'kill_port_3000';
  if (/git.*status/i.test(lower)) return 'git_status';
  return 'toggle_mute';
}

function resolveAppAlias(raw, aliases = {}) {
  const merged = { ...launcherRegistry.appAliases, ...aliases };
  const normalized = raw.toLowerCase().trim();
  if (merged[normalized]) return { alias: normalized, executable: merged[normalized] };
  return null;
}

// Learning: reinforce an alias when a local action succeeds.
// Increases the importance score of the fact in memory.
export function reinforceAlias(alias, executableOrUrl, success = true) {
  if (!alias || !executableOrUrl) return;
  try {
    const store = getStore();
    const text = success
      ? `user opens "${alias}" -> ${executableOrUrl} (confirmed)`
      : `user tried "${alias}" -> ${executableOrUrl} (failed)`;
    store.rememberFact({
      kind: 'app_preference',
      slot: alias.toLowerCase().trim(),
      value: executableOrUrl,
      text,
      importance: success ? 70 : 30,
      confidence: success ? 90 : 40,
    });
  } catch {
    // Memory not available — silently ignore
  }
}

export {
  classifyIntent,
  isHighConfidenceLocal,
  resolveLocalRoute,
  recordCorrection,
  reinforceAlias,
  correctQuery,
  correctWord,
};
