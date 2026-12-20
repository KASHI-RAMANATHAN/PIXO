// Smart drag-and-drop Pocket Stash (keeps the last 5 items in localStorage with auto-tagging).
// Phase 5: routine outputs are stored as structured log entries (task, time, status,
// outputPath) instead of free-text, while user drops/notes remain free-text.

import { isSafeHttpUrl } from './tauriBridge';

const STASH_KEY = 'deskpet_pocket_stash_v1';

/** Maximum number of stash items kept. Caps stash growth so localStorage does not
 * grow unbounded. Both free-text drops and structured routine logs share this cap.
 */
export const MAX_STASH = 50;

/** Separate cap for structured routine log entries — they are more verbose and we
 * want to keep the most recent ones visible.
 */
export const MAX_STRUCTURED_LOGS = 30;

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
      .filter((it) => it && (typeof it.value === 'string' || it.task))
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

/** Add a structured routine/output log entry to the stash.
 * Unlike addToStash (free-text), this carries explicit structured fields:
 *   task, time, status, outputPath, outputSnippet.
 * This is used for routine runs, scheduled tasks, and AI-route deliverable results.
 */
export function addStructuredStashLog(current, entry) {
  const item = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    task: String(entry.task || '').trim().slice(0, 200) || 'routine',
    time: typeof entry.time === 'number' ? entry.time : Date.now(),
    status: String(entry.status || 'completed').trim() || 'completed',
    outputPath: typeof entry.outputPath === 'string' ? entry.outputPath.trim().slice(0, 500) : '',
    outputSnippet: typeof entry.outputSnippet === 'string'
      ? entry.outputSnippet.trim().slice(0, 1200)
      : '',
    kind: 'log',
    tag: 'Note',
    createdAt: Date.now(),
  };
  // Deduplicate by (task + status + time) so duplicate runs don't flood the stash.
  const deduped = current.filter(
    (existing) =>
      !(existing.task === item.task &&
        existing.status === item.status &&
        Math.abs((existing.time || 0) - item.time) < 5000)
  );
  // Keep structured logs within their own cap, but they share the overall stash cap.
  const structuredLogs = deduped.filter((it) => it.kind === 'log');
  const otherItems = deduped.filter((it) => it.kind !== 'log');
  const nextLogs = [item, ...structuredLogs].slice(0, MAX_STRUCTURED_LOGS);
  const next = [...nextLogs, ...otherItems].slice(0, MAX_STASH);
  saveStash(next);
  return next;
}

export function formatStashForSummary(items) {
  return items
    .map((item, idx) => {
      if (item.kind === 'log') {
        const timeStr = item.time
          ? new Date(item.time).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '';
        const pathLine = item.outputPath ? ` → ${item.outputPath}` : '';
        return `${idx + 1}. [${item.tag}] ${item.task} (${item.status})${timeStr}${pathLine}`;
      }
      return `${idx + 1}. [${normalizeTag(item)}] ${String(item.value || '').trim()}`;
    })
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
