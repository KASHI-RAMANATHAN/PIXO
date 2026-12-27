// PIXO Intelligence Gateway (JS mirror of the Rust layer).
// Runs before every online model request. It only preprocesses: strips
// conversational filler, preserves intent/constraints/anchors, keeps relevant
// recent history and relevant memory, and builds a compact structured request.
// It never detects intent and never chooses tools.

import { prepareModelRequestNative } from '../desktop/tauriBridge';
import { getStore } from '../state/memoryStore';

export const GATEWAY_VERSION = 1;
const MAX_INPUT_CHARS = 4000;
const MAX_HISTORY_TURNS = 4;
const MAX_HISTORY_CHARS = 720;
const MAX_HISTORY_TURN_CHARS = 260;
const MAX_MEMORY_HITS = 3;
const MAX_MEMORY_CHARS = 420;
const MAX_MEMORY_ITEM_CHARS = 200;
const MAX_STATE_CONTENT_CHARS = 4000;
const MAX_STATE_ANSWER_CHARS = 2000;
const MAX_STATE_FIELD_CHARS = 600;
const MAX_CONSTRAINTS = 6;
const MAX_CONSTRAINT_CHARS = 260;

const LEADING_FILLER = [
  'thank you',
  'i would like you to',
  "i'd like you to",
  'i want you to',
  'i need you to',
  'could you',
  'would you',
  'can you',
  'will you',
  'please',
  'kindly',
  'thanks',
  'hello',
  'pixo',
  'hey',
  'hi',
  'yo',
  'okay',
  'ok',
  'pls',
];

const TRAILING_FILLER = ['please', 'pls', 'thanks', 'thank you', 'pixo', 'okay', 'ok'];

const CONSTRAINTS_MARKERS = [
  'only', 'without', 'except', "don't", 'do not', 'must', 'at least', 'at most',
  'no more', 'no less', 'exactly', 'named', 'called', 'titled', 'format',
  'extension', 'save', 'keep', 'preserve', 'include', 'tomorrow', 'today',
  'next week', 'before', 'after', 'first', 'then',
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'onto', 'then', 'than',
  'please', 'pixo', 'you', 'your', 'are', 'was', 'were', 'will', 'would', 'could',
  'should', 'can', 'have', 'has', 'had', 'not', 'but', 'all', 'any', 'our', 'out',
  'about', 'over', 'under', 'just', 'now', 'also', 'make', 'made', 'get', 'got',
  'use', 'using', 'its', 'it', 'they', 'them', 'their', 'there', 'here', 'what',
  'when', 'where', 'which', 'who', 'how', 'why',
]);

function truncateChars(text, max) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  return s.slice(0, max) + '... [truncated]';
}

function trimLeadingPunctuation(text) {
  return String(text || '').replace(/^[\s,:.\-!]+/, '');
}

/** Remove conversational filler at the edges only. Core intent stays intact. */
export function stripFiller(input) {
  const original = String(input ?? '').trim();
  if (!original) return '';
  let current = original;
  for (let guard = 0; guard < 20; guard += 1) {
    const trimmed = current.trimStart();
    let changed = false;
    for (const phrase of LEADING_FILLER) {
      if (trimmed.length < phrase.length) continue;
      const prefix = trimmed.slice(0, phrase.length);
      if (prefix.toLowerCase() !== phrase) continue;
      const nextChar = trimmed.charAt(phrase.length);
      if (nextChar && !/[\s,:\-.!]/.test(nextChar)) continue;
      const rest = trimLeadingPunctuation(trimmed.slice(phrase.length));
      if (rest && rest !== trimmed) {
        current = rest;
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  for (let guard = 0; guard < 20; guard += 1) {
    const trimmed = current.trimEnd().replace(/[\s,.!?;:]+$/, '');
    let changed = false;
    for (const phrase of TRAILING_FILLER) {
      if (trimmed.length < phrase.length) continue;
      const suffix = trimmed.slice(trimmed.length - phrase.length).toLowerCase();
      if (suffix !== phrase) continue;
      const beforeChar = trimmed.charAt(trimmed.length - phrase.length - 1);
      if (beforeChar && !/[\s,!.]/.test(beforeChar)) continue;
      const prefix = trimmed
        .slice(0, trimmed.length - phrase.length)
        .replace(/[\s,.!?:;\-]+$/, '');
      if (prefix) {
        current = prefix;
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  const result = current.trim();
  return result || original;
}

function pushUnique(list, value, maxItems) {
  const clean = String(value || '').trim();
  if (!clean || list.length >= maxItems) return;
  if (!list.includes(clean)) list.push(clean);
}

function splitClauses(input) {
  const clauses = [];
  let current = '';
  const text = String(input || '');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] || '';
    const isBreak = ch === '\n' || ch === ';' || ((ch === '.' || ch === '?' || ch === '!') && /\s/.test(next));
    if (isBreak) {
      if (current.trim()) clauses.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) clauses.push(current.trim());
  return clauses;
}

/** Extract verbatim anchors (URLs, files, quotes, numbers) and constraint clauses. */
export function extractAnchors(input) {
  const text = String(input || '');
  const anchors = [];
  const quoteRe = /"([^"\n]{1,200})"|'([^'\n]{1,200})'|`([^`\n]{1,200})`/g;
  for (const match of text.matchAll(quoteRe)) {
    pushUnique(anchors, match[1] || match[2] || match[3] || '', 24);
  }
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    pushUnique(anchors, match[0], 24);
  }
  for (const match of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    pushUnique(anchors, match[0], 24);
  }
  for (const match of text.matchAll(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8}/g)) {
    const value = match[0].replace(/^[.,;:()]+|[.,;:()]+$/g, '');
    if (value.includes('.')) pushUnique(anchors, value, 24);
  }
  for (const match of text.matchAll(/\b\d+(?:[.:/-]\d+)*\b/g)) {
    pushUnique(anchors, match[0], 24);
  }

  const constraints = [];
  for (const clause of splitClauses(text)) {
    const lower = clause.toLowerCase();
    if (CONSTRAINTS_MARKERS.some((marker) => lower.includes(marker))) {
      pushUnique(constraints, truncateChars(clause, MAX_CONSTRAINT_CHARS), MAX_CONSTRAINTS);
    }
  }
  return { anchors, constraints };
}

export function extractTokens(text) {
  const tokens = new Set();
  for (const match of String(text || '').matchAll(/[a-zA-Z0-9]{3,}/g)) {
    const lower = match[0].toLowerCase();
    if (lower.length >= 3 && !STOPWORDS.has(lower)) tokens.add(lower);
  }
  return tokens;
}

function overlapCount(tokens, text) {
  let count = 0;
  for (const token of extractTokens(text)) {
    if (tokens.has(token)) count += 1;
  }
  return count;
}

/** Keep only the most relevant recent turns, capped in turns and chars. */
export function compactHistory(history, inputTokens) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const total = history.length;
  const picked = [];
  let usedChars = 0;
  for (let idx = total - 1; idx >= 0; idx -= 1) {
    if (picked.length >= MAX_HISTORY_TURNS) break;
    const turn = history[idx];
    if (!turn || typeof turn !== 'object') continue;
    const rawText = String(turn.text ?? turn.t ?? '').trim();
    if (!rawText) continue;
    const recencyRank = total - 1 - idx;
    const relevant = recencyRank < 2 || overlapCount(inputTokens, rawText) > 0;
    if (!relevant) continue;
    const roleValue = String(turn.role ?? turn.r ?? 'u').toLowerCase();
    const isAssistant = roleValue === 'a' || roleValue === 'assistant';
    const compactText = isAssistant
      ? truncateChars(rawText, MAX_HISTORY_TURN_CHARS)
      : truncateChars(stripFiller(rawText), MAX_HISTORY_TURN_CHARS);
    if (usedChars + compactText.length > MAX_HISTORY_CHARS && picked.length > 0) continue;
    usedChars += compactText.length;
    picked.push({ idx, turn: { r: isAssistant ? 'a' : 'u', t: compactText } });
  }
  picked.sort((a, b) => a.idx - b.idx);
  return picked.map((entry) => entry.turn);
}

/** Keep only memory hits relevant to the current request. */
export function selectMemory(candidates, inputTokens) {
  const scored = [];
  (Array.isArray(candidates) ? candidates : []).forEach((raw, idx) => {
    const clean = String(raw ?? '').trim().replace(/\s*\n\s*/g, ' ');
    if (clean.length < 8) return;
    const score = overlapCount(inputTokens, clean);
    if (score === 0 && inputTokens.size > 0) return;
    scored.push({ score, idx, text: truncateChars(clean, MAX_MEMORY_ITEM_CHARS) });
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const out = [];
  let usedChars = 0;
  for (const entry of scored) {
    if (out.length >= MAX_MEMORY_HITS) break;
    if (usedChars + entry.text.length > MAX_MEMORY_CHARS && out.length > 0) break;
    if (!out.includes(entry.text)) {
      usedChars += entry.text.length;
      out.push(entry.text);
    }
  }
  return out;
}

/** Project task state into a compact whitelist for follow-up resolution. */
export function compactState(state) {
  if (!state || typeof state !== 'object') return undefined;
  const out = {};
  const readString = (key, max) => {
    const value = typeof state[key] === 'string' ? state[key].trim() : '';
    return value ? truncateChars(value, max) : '';
  };
  for (const [key, max] of [
    ['lastCreatedFile', MAX_STATE_FIELD_CHARS],
    ['lastUrl', MAX_STATE_FIELD_CHARS],
    ['lastNote', MAX_STATE_FIELD_CHARS],
    ['lastTask', MAX_STATE_FIELD_CHARS],
    ['lastProvider', MAX_STATE_FIELD_CHARS],
  ]) {
    const value = readString(key, max);
    if (value) out[key] = value;
  }
  const lastAnswer = readString('lastAnswer', MAX_STATE_ANSWER_CHARS);
  if (lastAnswer) out.lastAnswer = lastAnswer;
  const lastFileContent = readString('lastFileContent', MAX_STATE_CONTENT_CHARS);
  if (lastFileContent) out.lastFileContent = lastFileContent;
  if (Array.isArray(state.createdFiles) && state.createdFiles.length) {
    out.createdFiles = state.createdFiles.slice(-5).map((item) => truncateChars(String(item), 300));
  }
  if (Array.isArray(state.openedUrls) && state.openedUrls.length) {
    out.openedUrls = state.openedUrls.slice(-5).map((item) => truncateChars(String(item), 500));
  }
  return Object.keys(out).length ? out : undefined;
}

/** Collect local memory candidates from the local store (facts, episodes, search hits). */
export async function collectMemoryCandidates(input) {
  const candidates = [];
  try {
    const store = getStore();
    try {
      const res = await store.search(input, 6);
      for (const hit of res?.hits || []) {
        candidates.push(String(hit?.text ?? hit?.value ?? ''));
      }
    } catch {
      // Search bridge may be unavailable in browser preview.
    }
    for (const fact of store.facts || []) {
      candidates.push(String(fact?.text ?? fact?.value ?? ''));
    }
    for (const episode of store.episodes || []) {
      const text = [episode?.verb, episode?.query, episode?.target, episode?.result]
        .filter(Boolean)
        .join(' ');
      if (text) candidates.push(text);
    }
  } catch {
    // Memory is optional. Gateway still works without it.
  }
  return candidates;
}

function resolveNowString(now) {
  if (typeof now === 'number' && Number.isFinite(now)) {
    return new Date(now).toISOString().slice(0, 10);
  }
  if (now instanceof Date && !Number.isNaN(now.getTime())) {
    return now.toISOString().slice(0, 10);
  }
  if (typeof now === 'string' && now.trim()) return now.trim().slice(0, 32);
  return new Date().toISOString().slice(0, 10);
}

/** Local JS gateway (used outside Tauri and in tests). */
export function prepareModelRequestLocal({
  input,
  history = [],
  state = null,
  memoryHits = [],
  memoryCandidates = [],
  now = null,
} = {}) {
  const rawInput = String(input ?? '').trim();
  const clipped = truncateChars(rawInput, MAX_INPUT_CHARS);
  const cleaned = stripFiller(clipped);
  const { anchors, constraints } = extractAnchors(cleaned);
  const tokens = extractTokens(cleaned);
  const historySource = Array.isArray(history) && history.length ? history : Array.isArray(state?.turns) ? state.turns : [];
  const compactedHistory = compactHistory(historySource, tokens);
  const sourceCandidates = [...(memoryHits || []), ...(memoryCandidates || [])];
  const memory = selectMemory(sourceCandidates, tokens);
  const projectedState = compactState(state?.activeTask && typeof state.activeTask === 'object' ? state.activeTask : state);

  const prepared = {
    v: GATEWAY_VERSION,
    input: cleaned,
    ...(anchors.length ? { anchors } : {}),
    ...(constraints.length ? { constraints } : {}),
    ...(compactedHistory.length ? { history: compactedHistory } : {}),
    ...(memory.length ? { memory } : {}),
    ...(projectedState ? { state: projectedState } : {}),
    now: resolveNowString(now),
  };
  const preparedChars = JSON.stringify(prepared).length;
  prepared.stats = {
    rawChars: rawInput.length,
    preparedChars,
    historyTurnsKept: compactedHistory.length,
    memoryHitsKept: memory.length,
  };
  return prepared;
}

/**
 * Run the Rust gateway command inside Tauri, with the JS mirror as fallback.
 * Returns the compact prepared request for the online planner.
 */
export async function prepareModelRequest({
  input,
  state = null,
  history = [],
  memoryHits = null,
  memoryCandidates = null,
  now = null,
} = {}) {
  const sourceHistory = Array.isArray(history) && history.length ? history : Array.isArray(state?.turns) ? state.turns : [];
  const taskState = state?.activeTask && typeof state.activeTask === 'object' ? state.activeTask : state;
  const candidates = memoryHits
    ? memoryHits
    : memoryCandidates
      ? memoryCandidates
      : await collectMemoryCandidates(input);

  try {
    const native = await prepareModelRequestNative({
      input: String(input ?? ''),
      history: sourceHistory,
      state: taskState || undefined,
      memoryHits: memoryHits || undefined,
      nowMs: typeof now === 'number' ? now : Date.now(),
    });
    if (native && typeof native.input === 'string' && native.now) {
      return native;
    }
  } catch {
    // Fall through to the JS mirror.
  }

  return prepareModelRequestLocal({
    input,
    history: sourceHistory,
    state,
    memoryCandidates: candidates,
    now,
  });
}
