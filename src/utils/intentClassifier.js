// Intent Classifier (Phase A - Free Mode Solidification)
// Cheap local classifier: rules + aliases + memory + simple scoring.
// High-confidence local paths execute immediately; low confidence escalates to the cloud.
// Zero tokens by default and no network calls in this module.

import { getStore } from '../state/memoryStore';
import launcherRegistry from '../shared/launcherRegistry.json';

// Confidence needed before a query is handled locally without any LLM.
export const LOCAL_CONFIDENCE_THRESHOLD = 50;

// ---------------------------------------------------------------------------
// Word / phrase correction
// ---------------------------------------------------------------------------

// Canonical command verbs used to fix typos like "saerch" -> "search".
const COMMAND_WORDS = [
  'open', 'launch', 'start', 'run', 'find', 'search', 'locate', 'grep', 'inside',
  'compress', 'resize', 'shrink', 'optimize', 'coffee', 'caffeine', 'eyedropper',
  'summarize', 'summarise', 'tldr', 'write', 'draft', 'create', 'mail', 'email',
  'google', 'youtube', 'github', 'mute', 'pick', 'show',
];

const AI_INDICATORS = [
  /\b(what|why|how|when|who|which|explain|describe|define|meaning)\b/i,
  /\b(can you|help me|i need you to|please do|write|draft|make|code|implement|debug|fix|generate|design|plan|research)\b/i,
  /\?\s*$/,
  /\b(rewrite|improve|translate|summarise|summarize|tldr)\b/i,
];

const CONJUNCTION_AI_RE = /\band\s+(?:write|draft|make|create|build|tell|explain|summarize|translate|fix)\b/i;

const LOCAL_FILE_EXT_RE = /\.(pdf|txt|docx?|py|js|ts|jsx|tsx|css|html|json|md|xml|yaml|yml|exe|dll|bin|zip|tar|gz|rar|7z|gif|jpg|jpeg|png|webp|bmp|svg|ico|mp3|mp4|mov|avi|mkv|webm|wav|ogg|flac|ttf|otf|woff|woff2|eot|csv|sqlite)$/i;
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z]{2,})+(\/.*)?$/i;

// Optimal string alignment distance: counts an adjacent transposition as one edit
// (so "saerch" -> "search" and "opne" -> "open" are one edit away).
function levenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const d = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i += 1) d[i][0] = i;
  for (let j = 0; j <= m; j += 1) d[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[n][m];
}

/** Read dynamic aliases and learned corrections from local memory. */
export function getDynamicAliases() {
  const web = {};
  const apps = {};
  const corrections = {};
  try {
    const store = getStore();
    const facts = Array.isArray(store.facts) ? store.facts : [];
    for (const fact of facts) {
      if (!fact || typeof fact !== 'object') continue;
      const kind = String(fact.kind || '');
      const slot = String(fact.slot || '').toLowerCase().trim();
      const value = String(fact.value || '').trim();
      if (!slot || !value || slot.length > 40) continue;
      if (kind === 'correction') {
        corrections[slot] = value;
      } else if (kind === 'app_preference' || kind === 'app') {
        if (/^https?:\/\//i.test(value) || /^mailto:/i.test(value)) web[slot] = value;
        else apps[slot] = value;
      }
    }
  } catch {
    // Memory not available — use static aliases only.
  }
  return { web, apps, corrections };
}

/**
 * Correct a single word.
 * Returns the canonical word (alias key or command verb) — never the raw URL/exe —
 * so downstream resolvers can still look it up. Returns the original word if unsure.
 */
export function correctWord(word, knownAliases = {}) {
  const original = String(word ?? '');
  const lower = original.toLowerCase().trim();
  if (!lower) return original;

  const allAliases = { ...launcherRegistry.appAliases, ...(knownAliases || {}) };
  if (Object.prototype.hasOwnProperty.call(allAliases, lower)) return lower;

  const dynamic = getDynamicAliases();
  if (Object.prototype.hasOwnProperty.call(dynamic.corrections, lower)) {
    return dynamic.corrections[lower];
  }
  if (Object.prototype.hasOwnProperty.call(dynamic.apps, lower)) return lower;

  // Typo fix for command verbs (only words of length 4+ to avoid false positives).
  if (lower.length >= 4) {
    for (const verb of COMMAND_WORDS) {
      if (Math.abs(verb.length - lower.length) <= 1 && levenshtein(lower, verb) <= 1) {
        return verb;
      }
    }
  }

  // Fuzzy alias fix for single-word aliases (length 3+, distance 1).
  if (lower.length >= 3) {
    for (const alias of Object.keys(allAliases)) {
      if (alias.includes(' ') || alias.length < 3) continue;
      if (Math.abs(alias.length - lower.length) > 1) continue;
      if (levenshtein(lower, alias) <= 1) return alias;
    }
    for (const alias of Object.keys(dynamic.apps)) {
      if (alias.includes(' ') || alias.length < 3) continue;
      if (Math.abs(alias.length - lower.length) > 1) continue;
      if (levenshtein(lower, alias) <= 1) return alias;
    }
  }

  return original;
}

/** Correct a full query string with polite-prefix stripping + word-level typo fixes. */
export function correctQuery(raw, knownAliases = {}) {
  const aliases = knownAliases || {};
  let cleaned = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // Strip polite prefixes only. Keep real command verbs like "open".
  cleaned = cleaned
    .replace(/^(?:please|pls|kindly)\s+/i, '')
    .replace(/^(?:can|could|would)\s+you\s+(?:please\s+)?/i, '')
    .replace(/^(?:i\s+want\s+to|i\s+wanna|i['’]d\s+like\s+to|let['’]?s)\s+/i, '');

  const words = cleaned.split(' ');
  const corrected = words.map((w) => correctWord(w, aliases));
  return corrected.join(' ').trim();
}

function extractCorrections(raw, corrected) {
  const rawWords = String(raw || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const correctedWords = String(corrected || '').split(/\s+/).filter(Boolean);
  const corrections = [];
  for (let i = 0; i < Math.min(rawWords.length, correctedWords.length); i += 1) {
    if (rawWords[i] !== correctedWords[i]) {
      corrections.push({ from: rawWords[i], to: correctedWords[i], position: i });
    }
  }
  return corrections;
}

// ---------------------------------------------------------------------------
// Target resolution (web aliases, app aliases, files, URLs)
// ---------------------------------------------------------------------------

function findAliasKey(map, word) {
  const t = String(word || '').toLowerCase().trim();
  if (!t) return null;
  if (Object.prototype.hasOwnProperty.call(map, t)) return t;
  if (t.length >= 4) {
    for (const alias of Object.keys(map)) {
      if (alias.includes(' ') || alias.length < 4) continue;
      if (Math.abs(alias.length - t.length) > 1) continue;
      if (levenshtein(t, alias) <= 1) return alias;
    }
  }
  return null;
}

/** Resolve a target string to { kind, ... } or null. */
export function resolveTarget(target) {
  const t = String(target || '').toLowerCase().trim();
  if (!t) return null;

  const dynamic = getDynamicAliases();
  const webMap = { ...launcherRegistry.urlAliases, ...dynamic.web };
  const appMap = { ...launcherRegistry.appAliases, ...dynamic.apps };

  const webKey = findAliasKey(webMap, t);
  if (webKey) return { kind: 'web', url: webMap[webKey], label: webKey };

  const appKey = findAliasKey(appMap, t);
  if (appKey) return { kind: 'app', app: appMap[appKey], label: appKey };

  if (/^https?:\/\//i.test(t)) return { kind: 'web', url: t, label: t };
  if (/^www\./i.test(t)) return { kind: 'web', url: `https://${t}`, label: t };
  if (LOCAL_FILE_EXT_RE.test(t) || t.includes('/') || t.includes('\\')) {
    return { kind: 'file', path: t, label: t };
  }
  if (DOMAIN_RE.test(t)) return { kind: 'web', url: `https://${t}`, label: t };
  return null;
}

// ---------------------------------------------------------------------------
// Intent classification scoring
// ---------------------------------------------------------------------------

// Sorted longest-first at use time so "search for" beats "search".
const INTENTS = [
  {
    intent: 'open',
    local: true,
    score: 90,
    verbs: ['open', 'launch', 'start', 'run', 'go to'],
    takesTarget: true,
  },
  {
    intent: 'find',
    local: true,
    score: 88,
    verbs: ['find', 'look for', 'locate', 'where is'],
    takesTarget: true,
  },
  {
    intent: 'web',
    local: true,
    score: 80,
    verbs: ['yt', 'youtube', 'gh', 'github', 'search', 'google'],
    takesTarget: true,
  },
  {
    intent: 'mail',
    local: true,
    score: 78,
    verbs: ['mail', 'email', 'compose'],
    takesTarget: true,
  },
  { intent: 'coffee', local: true, score: 95, verbs: ['coffee', 'stay awake', 'keep awake', 'caffeine'] },
  { intent: 'compress', local: true, score: 90, verbs: ['compress', 'resize', 'shrink', 'optimize'], takesTarget: true },
  {
    intent: 'eyedropper',
    local: true,
    score: 92,
    verbs: ['pick color', 'pick colour', 'eyedropper', 'color picker', 'colour picker', 'sample color', 'sample colour'],
  },
  { intent: 'grep', local: true, score: 88, verbs: ['grep', 'search inside', 'inside', 'content search'], takesTarget: true },
  { intent: 'macro', local: true, score: 90, verbs: ['mute', 'dark mode', 'kill port', 'free port', 'git status'] },
  { intent: 'summarize', local: false, score: 35, verbs: ['tldr', 'summarize', 'summarise', 'summary'], takesTarget: true },
  { intent: 'notepad', local: false, score: 30, verbs: ['write', 'draft', 'create note'], takesTarget: true },
  { intent: 'code', local: false, score: 10, verbs: ['code', 'build', 'fix', 'debug', 'implement', 'refactor'], takesTarget: true },
  { intent: 'ai', local: false, score: 5, verbs: ['explain', 'help me', 'what is', 'how to', 'why', 'who', 'when', 'where'] },
];

function matchVerb(lower) {
  const candidates = [];
  for (const info of INTENTS) {
    for (const verb of info.verbs) candidates.push({ info, verb: verb.toLowerCase() });
  }
  candidates.sort((a, b) => b.verb.length - a.verb.length);

  for (const { info, verb } of candidates) {
    if (lower === verb) {
      return { info, verb, target: '' };
    }
    if (lower.startsWith(verb + ' ')) {
      return { info, verb, target: lower.slice(verb.length + 1).trim() };
    }
  }
  return null;
}

function stripLeadWord(target, word) {
  const re = new RegExp(`^${word}\\s+`, 'i');
  return target.replace(re, '').trim();
}

function unknownResult(rawQuery, corrected, corrections) {
  return {
    intent: 'unknown',
    local: false,
    score: 0,
    matchedVerb: null,
    raw: rawQuery,
    corrected,
    target: '',
    corrections,
  };
}

/**
 * Classify a query into an intent with a confidence score.
 * Returns { intent, local, score, matchedVerb, raw, corrected, target, corrections }.
 */
export function classifyIntent(rawQuery, knownAliases) {
  const trimmed = String(rawQuery || '').trim();
  if (trimmed.length < 2) return unknownResult(rawQuery, trimmed, []);

  const corrected = correctQuery(rawQuery, knownAliases);
  const lower = corrected.toLowerCase().trim();
  if (!lower) return unknownResult(rawQuery, corrected, []);

  const corrections = extractCorrections(trimmed, corrected);

  // 1. Alias-only input ("youtube", "code", "spotify") -> local open.
  const direct = resolveTarget(lower);
  if (direct) {
    const result = {
      intent: 'open',
      local: true,
      score: 92,
      matchedVerb: 'open',
      raw: rawQuery,
      corrected,
      target: lower,
      corrections,
    };
    // A bare command verb like "code" should still open its app alias,
    // but verbs with an argument ("open code") keep going to verb parsing.
    const bareVerb = matchVerb(lower);
    if (!bareVerb || !bareVerb.target) return result;
  }

  // 2. Verb-based match.
  let best = unknownResult(rawQuery, corrected, corrections);
  const matched = matchVerb(lower);

  if (matched) {
    const { info, verb, target } = matched;
    let score = info.score;
    let local = info.local;
    let finalTarget = target;

    if (info.intent === 'open') {
      const kind = resolveTarget(target);
      if (kind) {
        score = 92;
        local = true;
      } else if (CONJUNCTION_AI_RE.test(lower)) {
        score = 20;
        local = false;
      } else if (!target) {
        score = 40;
        local = false;
      } else {
        // Unknown target: still useful as a local file search (legacy behavior).
        score = 72;
        local = true;
      }
    } else if (info.intent === 'find') {
      if (!target) {
        score = 35;
        local = false;
      } else {
        finalTarget = stripLeadWord(target, 'for');
        score = 88;
        local = true;
      }
    } else if (info.intent === 'web') {
      const cleaned = stripLeadWord(target, 'for');
      if (!cleaned) {
        // Bare "youtube" / "github" etc. already handled by alias-only above;
        // bare "search" or "google" opens the search homepage.
        if (verb === 'search' || verb === 'google' || verb === 'yt' || verb === 'youtube' || verb === 'gh' || verb === 'github') {
          const key = verb === 'google' ? 'google' : verb === 'github' ? 'github' : verb === 'youtube' ? 'youtube' : verb;
          const kind = resolveTarget(key);
          if (kind) {
            return {
              intent: 'open',
              local: true,
              score: 90,
              matchedVerb: 'open',
              raw: rawQuery,
              corrected,
              target: key,
              corrections,
            };
          }
        }
        score = 45;
        local = false;
      } else {
        finalTarget = cleaned;
        score = 82;
        local = true;
      }
    } else if (info.intent === 'mail') {
      finalTarget = stripLeadWord(target, 'to');
      if (!finalTarget) {
        score = 35;
        local = false;
      } else {
        score = 80;
        local = true;
      }
    } else if (info.intent === 'compress' || info.intent === 'grep') {
      if (!finalTarget) {
        score = 40;
        local = false;
      }
    } else if (info.intent === 'summarize') {
      // Summarize stays on the existing fast-path / AI flow (URL summarize is
      // matched earlier by the token-map router, not by this classifier).
      local = false;
      score = 35;
    }

    best = {
      intent: info.intent,
      local,
      score,
      matchedVerb: verb,
      raw: rawQuery,
      corrected,
      target: finalTarget,
      corrections,
    };
  }

  // 3. AI penalty. Strong local commands (alias/verb with target) are kept local.
  const strongLocal = best.local && best.score >= 78 && Boolean(best.matchedVerb);
  if (!strongLocal && best.intent !== 'open') {
    for (const indicator of AI_INDICATORS) {
      if (indicator.test(lower)) {
        best.score = Math.max(0, best.score - 40);
        best.local = false;
        break;
      }
    }
  }
  if (!strongLocal && CONJUNCTION_AI_RE.test(lower)) {
    best.local = false;
    best.score = Math.min(best.score, 30);
  }

  // Open with an unknown target that contains AI-ish words should not run a file search.
  if (best.intent === 'open' && !strongLocal) {
    if (/\b(write|draft|create|build|explain|summarize|translate)\b/i.test(lower)) {
      best.local = false;
      best.score = Math.min(best.score, 25);
    }
  }

  if (best.score < 30 && !best.matchedVerb) {
    best.local = false;
  }

  return best;
}

// ---------------------------------------------------------------------------
// High-confidence local path resolver
// ---------------------------------------------------------------------------

/** True when the intent can execute locally without any LLM. */
export function isHighConfidenceLocal(intent) {
  return Boolean(intent && intent.local && intent.score >= LOCAL_CONFIDENCE_THRESHOLD);
}

function resolveMacroId(query) {
  const lower = String(query || '').toLowerCase();
  if (/mute|toggle.*audio/i.test(lower)) return 'toggle_mute';
  if (/dark.*mode/i.test(lower)) return 'toggle_dark_mode';
  if (/kill.*port|free.*port/i.test(lower)) return 'kill_port_3000';
  if (/git.*status/i.test(lower)) return 'git_status';
  return 'toggle_mute';
}

/** Returns a local route for a high-confidence intent, or null when it needs AI. */
export function resolveLocalRoute(intent, knownAliases = {}) {
  if (!isHighConfidenceLocal(intent)) return null;

  const dynamic = getDynamicAliases();
  const webMap = { ...launcherRegistry.urlAliases, ...dynamic.web };
  const appMap = { ...launcherRegistry.appAliases, ...dynamic.apps };
  const extra = knownAliases || {};
  for (const [key, value] of Object.entries(extra)) {
    if (/^https?:\/\//i.test(value) || /^mailto:/i.test(value)) webMap[key] = value;
    else appMap[key] = value;
  }

  const target = String(intent.target || '').trim();
  const label = target || intent.corrected;
  const verb = String(intent.matchedVerb || '').toLowerCase();

  if (intent.intent === 'open' || intent.intent === 'file') {
    const kind = resolveTarget(target);
    if (kind) {
      if (kind.kind === 'web') return { type: 'open_web', url: kind.url, label: kind.label };
      if (kind.kind === 'app') return { type: 'open_app', app: kind.app, label: kind.label };
      if (kind.kind === 'file') return { type: 'open_file', path: kind.path, label: kind.label };
    }
    const webKey = findAliasKey(webMap, target);
    if (webKey) return { type: 'open_web', url: webMap[webKey], label: webKey };
    const appKey = findAliasKey(appMap, target);
    if (appKey) return { type: 'open_app', app: appMap[appKey], label: appKey };
    if (LOCAL_FILE_EXT_RE.test(target)) return { type: 'open_file', path: target, label: target };
    return { type: 'find_file', query: target || intent.corrected, label };
  }

  if (intent.intent === 'find') {
    return { type: 'find_file', query: target || intent.corrected, label };
  }

  if (intent.intent === 'web') {
    const cleaned = stripLeadWord(target, 'for');
    if (!cleaned) return null;
    if (verb === 'yt' || verb === 'youtube') {
      return { type: 'local_web', query: `yt ${cleaned}`, label };
    }
    if (verb === 'gh' || verb === 'github') {
      return { type: 'local_web', query: `gh ${cleaned}`, label };
    }
    return { type: 'local_web', query: `search ${cleaned}`, label };
  }

  if (intent.intent === 'mail') {
    const cleaned = stripLeadWord(target, 'to');
    if (!cleaned) return null;
    return { type: 'mail', query: cleaned, label };
  }

  if (intent.intent === 'coffee') return { type: 'coffee', enabled: null };
  if (intent.intent === 'compress') return { type: 'compress', target };
  if (intent.intent === 'eyedropper') return { type: 'eyedropper' };
  if (intent.intent === 'grep') return { type: 'grep', keyword: target || intent.corrected };
  if (intent.intent === 'macro') return { type: 'macro', macroId: resolveMacroId(intent.corrected || intent.raw) };

  return null;
}

// ---------------------------------------------------------------------------
// Learning helpers
// ---------------------------------------------------------------------------

function persistFact(fact) {
  try {
    const store = getStore();
    return Promise.resolve(store.rememberFact(fact)).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/** Record a typo correction in memory (called when a corrected action runs). */
export function recordCorrection(from, to) {
  const cleanFrom = String(from || '').toLowerCase().trim();
  const cleanTo = String(to || '').toLowerCase().trim();
  if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;
  void persistFact({
    kind: 'correction',
    slot: cleanFrom,
    value: cleanTo,
    text: `corrected "${cleanFrom}" to "${cleanTo}"`,
    importance: 50,
    confidence: 80,
  });
}

/** Reinforce an alias after a successful local action. */
export function reinforceAlias(alias, executableOrUrl, success = true) {
  const cleanAlias = String(alias || '').toLowerCase().trim();
  const value = String(executableOrUrl || '').trim();
  if (!cleanAlias || !value) return;
  void persistFact({
    kind: 'app_preference',
    slot: cleanAlias,
    value,
    text: success
      ? `user opens "${cleanAlias}" -> ${value} (confirmed)`
      : `user tried "${cleanAlias}" -> ${value} (failed)`,
    importance: success ? 70 : 30,
    confidence: success ? 90 : 40,
  });
}

/** Lightweight alias lookup used by callers that already have an alias string. */
export function resolveAppAlias(raw, aliases = {}) {
  const merged = { ...launcherRegistry.appAliases, ...getDynamicAliases().apps, ...(aliases || {}) };
  const key = findAliasKey(merged, String(raw || '').toLowerCase().trim());
  if (!key) return null;
  return { alias: key, executable: merged[key] };
}

