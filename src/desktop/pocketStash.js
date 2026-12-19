// Smart drag-and-drop Pocket Stash (keeps the last 5 items in localStorage with auto-tagging).

import { isSafeHttpUrl } from './tauriBridge';

const STASH_KEY = 'deskpet_pocket_stash_v1';
const MAX_STASH = 5;

function detectAutoTag(value, explicitKind) {
  const trimmed = String(value || '').trim();
  if (explicitKind === 'file') return 'File';
  if (explicitKind === 'url' || isSafeHttpUrl(trimmed)) return 'Link';

  // Local file path / extension check
  if (
    /^([a-zA-Z]:\\|\/|~\/)/.test(trimmed) ||
    (!trimmed.includes(' ') && /\.[a-zA-Z0-9]{2,5}$/.test(trimmed))
  ) {
    return 'File';
  }

  // Code snippet heuristic
  const codePattern =
    /(^\s*(import|export|const|let|var|function|def|class|fn|SELECT|FROM)\b)|[{};()=>]|::|\b(TypeError|SyntaxError|ReferenceError|Traceback)\b|\bat\s+[\w.$]+\s*\(/m;
  if (codePattern.test(trimmed)) return 'Code';

  return 'Note';
}

export function normalizeTag(item) {
  if (!item) return 'Note';
  if (item.tag === 'Code' || item.tag === 'Link' || item.tag === 'File' || item.tag === 'Note') {
    return item.tag;
  }
  if (item.kind === 'url') return 'Link';
  if (item.kind === 'file') return 'File';
  return detectAutoTag(item.value, item.kind);
}

export function loadStash() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(STASH_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .slice(0, MAX_STASH)
      .filter((it) => it && typeof it.value === 'string')
      .map((it) => ({ ...it, tag: normalizeTag(it) }));
  } catch {
    return [];
  }
}

export function saveStash(items) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STASH_KEY, JSON.stringify(items.slice(0, MAX_STASH)));
  } catch {
    // storage unavailable
  }
}

export function classifyStashItem(value) {
  const trimmed = String(value || '').trim();
  if (isSafeHttpUrl(trimmed)) return 'url';
  if (/^([a-zA-Z]:\\|\/|~\/)/.test(trimmed) || (!trimmed.includes(' ') && /\.[a-zA-Z0-9]{2,5}$/.test(trimmed))) {
    return 'file';
  }
  return 'text';
}

export function addToStash(current, rawValue, explicitKind) {
  const value = String(rawValue || '').trim().slice(0, 1200);
  if (!value) return current;
  const kind = explicitKind || classifyStashItem(value);
  const item = {
    id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    value,
    kind,
    tag: detectAutoTag(value, kind),
    createdAt: Date.now(),
  };
  const deduped = current.filter((existing) => existing.value !== value);
  const next = [item, ...deduped].slice(0, MAX_STASH);
  saveStash(next);
  return next;
}

export function removeFromStash(current, id) {
  const next = current.filter((item) => item.id !== id);
  saveStash(next);
  return next;
}

export function formatStashForSummary(items) {
  return items
    .map((item, idx) => `${idx + 1}. [${normalizeTag(item)}] ${String(item.value || '').trim()}`)
    .join('\n\n');
}

export function extractDropPayload(dataTransfer) {
  if (!dataTransfer) return null;

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    const file = dataTransfer.files[0];
    const value = file.path || file.name;
    if (value) return { value: String(value), kind: 'file' };
  }

  const uri = dataTransfer.getData('text/uri-list');
  if (uri) {
    const first = uri.split('\n').find((line) => line && !line.startsWith('#'));
    if (first && first.trim()) {
      return { value: first.trim(), kind: isSafeHttpUrl(first.trim()) ? 'url' : 'text' };
    }
  }

  const text = dataTransfer.getData('text/plain');
  if (text && text.trim()) {
    return { value: text.trim(), kind: classifyStashItem(text) };
  }

  return null;
}
