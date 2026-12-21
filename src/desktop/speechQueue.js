// Priority speech-bubble queue for the desktop pet.
// Priorities: alert > say > toast.
// Features: dedupe, max queued items, TTL auto-dismiss, text length cap.

export const SPEECH_PRIORITY = {
  toast: 1,
  say: 2,
  alert: 3,
};

export const SPEECH_KINDS = ['alert', 'say', 'toast'];

export const DEFAULT_MAX_QUEUED = 3;
export const DEFAULT_MAX_TEXT_LENGTH = 180;

export const DEFAULT_TTL_MS = {
  alert: 12000,
  say: 3600,
  toast: 3200,
};

export function truncateSpeechText(raw, maxLength = DEFAULT_MAX_TEXT_LENGTH) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const limit = Math.max(1, Math.floor(Number(maxLength) || DEFAULT_MAX_TEXT_LENGTH));
  if (text.length <= limit) return text;
  if (limit === 1) return '…';
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

export function normalizeSpeechText(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function priorityRank(kind) {
  return SPEECH_PRIORITY[kind] ?? SPEECH_PRIORITY.toast;
}

function sortEntries(entries) {
  entries.sort((a, b) => {
    const rank = priorityRank(b.priority) - priorityRank(a.priority);
    if (rank !== 0) return rank;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.seq - b.seq;
  });
}

export function createSpeechQueue(options = {}) {
  const maxQueued = Math.max(0, Math.floor(options.maxQueued ?? DEFAULT_MAX_QUEUED));
  const maxLength = Math.max(1, Math.floor(options.maxLength ?? DEFAULT_MAX_TEXT_LENGTH));
  const entries = [];
  let seq = 0;

  const prune = (now) => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].expiresAt <= now) {
        entries.splice(i, 1);
      }
    }
  };

  const enforceLimit = () => {
    sortEntries(entries);
    // The active item is entries[0]; keep at most `maxQueued` waiting items.
    while (entries.length > maxQueued + 1) {
      // Drop the lowest-priority, oldest waiting entry (last after sorting).
      entries.pop();
    }
  };

  const enqueue = (item = {}, now = Date.now()) => {
    prune(now);
    const priority = SPEECH_KINDS.includes(item.priority) ? item.priority : 'toast';
    const text = truncateSpeechText(item.text, maxLength);
    const ttlMs = Math.max(1, Math.floor(Number(item.ttlMs) || DEFAULT_TTL_MS[priority] || 3200));
    const expiresAt = now + ttlMs;
    const normalized = normalizeSpeechText(text);

    // Replace an existing entry with the same explicit id.
    if (item.id != null) {
      const byIdIndex = entries.findIndex((entry) => entry.id === item.id);
      if (byIdIndex !== -1) {
        const byId = entries[byIdIndex];
        const replacement = {
          ...byId,
          ...item,
          priority,
          text,
          ttlMs,
          expiresAt,
          updatedAt: now,
        };
        entries[byIdIndex] = replacement;
        sortEntries(entries);
        enforceLimit();
        return { item: replacement, deduped: false, replaced: true };
      }
    }

    // Dedupe identical text anywhere in the queue: refresh its TTL and keep
    // the higher priority. Build a new object so React sees the refresh.
    const duplicateIndex = entries.findIndex(
      (entry) => normalizeSpeechText(entry.text) === normalized
    );
    if (duplicateIndex !== -1) {
      const duplicate = entries[duplicateIndex];
      const updated = {
        ...duplicate,
        expiresAt: Math.max(duplicate.expiresAt, expiresAt),
        updatedAt: now,
        priority:
          priorityRank(priority) > priorityRank(duplicate.priority) ? priority : duplicate.priority,
      };
      entries[duplicateIndex] = updated;
      sortEntries(entries);
      return { item: updated, deduped: true, replaced: false };
    }

    seq += 1;
    const entry = {
      ...item,
      id: item.id ?? `speech-${seq}`,
      priority,
      text,
      ttlMs,
      createdAt: now,
      updatedAt: now,
      expiresAt,
      seq,
    };
    entries.push(entry);
    enforceLimit();
    sortEntries(entries);
    return { item: entry, deduped: false, replaced: false };
  };

  const tick = (now = Date.now()) => {
    prune(now);
    sortEntries(entries);
    return entries[0] ?? null;
  };

  const getActive = (now = Date.now()) => tick(now);

  const snapshot = (now = Date.now()) => {
    prune(now);
    sortEntries(entries);
    return {
      active: entries[0] ?? null,
      queued: entries.slice(1),
      size: entries.length,
    };
  };

  const dismiss = (id, now = Date.now()) => {
    prune(now);
    const index = entries.findIndex((entry) => entry.id === id);
    if (index === -1) return entries[0] ?? null;
    entries.splice(index, 1);
    sortEntries(entries);
    return entries[0] ?? null;
  };

  const clear = () => {
    entries.length = 0;
  };

  return { enqueue, getActive, tick, snapshot, dismiss, clear };
}
