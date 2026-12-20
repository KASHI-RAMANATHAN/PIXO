// Local memory store for PIXO Phase 2.
// React hook for reactive access to facts, episodes, outcomes, and search.
// Used by the STASH UI and by the local router for auto-injection.

import { rememberFact, searchMemory, listFacts, listEpisodes, listOutcomes,
         deleteFact, deleteEpisode, deleteOutcome, exportMemory, clearAllMemory,
         memoryPath, buildMemoryPrompt } from '../desktop/tauriBridge';
import { useState, useCallback, useEffect } from 'react';

// Non-React singleton for use outside components (localRouter, etc.)
let _store = null;
function getOrCreateStore() {
  if (!_store) {
    _store = createMemoryStore();
  }
  return _store;
}

function createMemoryStore() {
  // Mutable state (for use outside React components)
  const state = {
    facts: [],
    episodes: [],
    outcomes: [],
    loading: false,
    error: null,
    memoryPath: null,
  };
  const listeners = new Set();

  const notify = () => {
    for (const fn of listeners) fn();
  };

  return {
    // Getters
    get facts() { return state.facts; },
    get episodes() { return state.episodes; },
    get outcomes() { return state.outcomes; },
    get loading() { return state.loading; },
    get error() { return state.error; },
    get memoryPath() { return state.memoryPath; },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    async loadAll() {
      state.loading = true;
      state.error = null;
      try {
        const [f, e, o, p] = await Promise.all([
          listFacts(200),
          listEpisodes(200),
          listOutcomes(200),
          memoryPath(),
        ]);
        state.facts = f.facts || [];
        state.episodes = e.episodes || [];
        state.outcomes = o.outcomes || [];
        state.memoryPath = p.path || null;
      } catch (err) {
        state.error = String(err);
      } finally {
        state.loading = false;
        notify();
      }
    },

    async rememberFact(input) {
      try {
        const result = await rememberFact(input);
        if (result.ok !== false) {
          await this.loadAll();
        }
        return result;
      } catch (err) {
        state.error = String(err);
        notify();
        return { ok: false, error: String(err) };
      }
    },

    async search(query, limit) {
      try {
        const result = await searchMemory(query, limit || 20);
        return result;
      } catch (err) {
        return { hits: [], error: String(err) };
      }
    },

    async deleteFactById(id) {
      try {
        const result = await deleteFact(id);
        if (result.ok) {
          state.facts = state.facts.filter(f => f.id !== id);
          notify();
        }
        return result;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },

    async deleteEpisodeById(id) {
      try {
        const result = await deleteEpisode(id);
        if (result.ok) {
          state.episodes = state.episodes.filter(e => e.id !== id);
          notify();
        }
        return result;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },

    async deleteOutcomeById(id) {
      try {
        const result = await deleteOutcome(id);
        if (result.ok) {
          state.outcomes = state.outcomes.filter(o => o.id !== id);
          notify();
        }
        return result;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },

    async clearAll() {
      try {
        const result = await clearAllMemory();
        if (result.ok) {
          state.facts = [];
          state.episodes = [];
          state.outcomes = [];
          notify();
        }
        return result;
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },

    async export() {
      try {
        const result = await exportMemory();
        return result;
      } catch (err) {
        return { export: null, error: String(err) };
      }
    },

    async buildPrompt(query, limit) {
      try {
        const result = await buildMemoryPrompt(query, limit || 10);
        return result;
      } catch (err) {
        return { prompt: '', error: String(err) };
      }
    },
  };
}

/** React hook for the STASH UI — provides reactive state via useState. */
export function useMemoryStore() {
  const [facts, setFacts] = useState([]);
  const [episodes, setEpisodes] = useState([]);
  const [outcomes, setOutcomes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [memoryPath, setMemoryPath] = useState(null);

  const store = getOrCreateStore();

  // Keep React state in sync with the singleton store
  useEffect(() => {
    const unsub = store.subscribe(() => {
      setFacts(store.facts);
      setEpisodes(store.episodes);
      setOutcomes(store.outcomes);
      setLoading(store.loading);
      setError(store.error);
      setMemoryPath(store.memoryPath);
    });
    // Initial load
    store.loadAll();
    return unsub;
  }, []);

  return {
    facts,
    episodes,
    outcomes,
    loading,
    error,
    memoryPath,
    onRemember: useCallback((input) => store.rememberFact(input), []),
    onSearch: useCallback((query, limit) => store.search(query, limit), []),
    onDeleteFact: useCallback((id) => store.deleteFactById(id), []),
    onDeleteEpisode: useCallback((id) => store.deleteEpisodeById(id), []),
    onDeleteOutcome: useCallback((id) => store.deleteOutcomeById(id), []),
    onClearAll: useCallback(() => store.clearAll(), []),
    onExport: useCallback(() => store.export(), []),
    onBuildPrompt: useCallback((query, limit) => store.buildPrompt(query, limit), []),
  };
}

// Singleton access for non-React code (localRouter, etc.)
export function getStore() {
  return getOrCreateStore();
}

// Auto-injection hook: called by the localRouter BEFORE any cloud call.
// Returns a compact memory prompt string (empty if no relevant memory).
export async function injectMemoryPrompt(query) {
  const store = getStore();
  if (!query || query.trim().length === 0) return '';
  const result = await store.buildPrompt(query, 10);
  return result.prompt || '';
}

// Auto-extract rules (mirrored from Rust side for frontend visibility).
// These are called by the local router AFTER a successful action.
export function autoExtractFactFromAction(tool, query, answer, successful) {
  if (!successful) return null;
  const q = (query || '').trim();
  const a = (answer || '').trim();
  if (!q && !a) return null;

  // "open <app>" -> app preference fact
  if (tool === 'open' || tool === 'launch') {
    const lowered = q.toLowerCase();
    const alias = resolveAppAliasFromQuery(lowered);
    if (alias) {
      return {
        kind: 'app',
        slot: lowered,
        value: alias,
        text: `prefers to open ${lowered} via ${alias}`,
        importance: 60,
        confidence: 70,
      };
    }
    if (looksLikeFile(lowered)) {
      const stem = fileStemFromQuery(lowered);
      return {
        kind: 'file',
        slot: stem,
        value: lowered,
        text: `commonly opens ${stem}`,
        importance: 50,
        confidence: 60,
      };
    }
  }

  // "find <query>" -> search outcome fact
  if (tool === 'find' || tool === 'search') {
    if (a) {
      return {
        kind: 'search',
        slot: q.toLowerCase(),
        value: a.length > 60 ? a.slice(0, 60) : a,
        text: `found results for "${q}"`,
        importance: 40,
        confidence: 55,
      };
    }
  }

  return null;
}

function resolveAppAliasFromQuery(lowered) {
  const known = {
    'code': 'code',
    'vscode': 'code',
    'vs code': 'code',
    'cursor': 'cursor',
    'notepad': 'notepad',
    'textedit': 'textedit',
    'terminal': 'wt.exe',
    'powershell': 'pwsh',
    'pwsh': 'pwsh',
    'cmd': 'cmd.exe',
    'spotify': 'spotify',
    'steam': 'steam',
    'discord': 'discord',
    'slack': 'slack',
    'teams': 'teams',
    'zoom': 'zoom',
    'calculator': 'calc.exe',
    'calc': 'calc.exe',
    'paint': 'mspaint',
    'snipping': 'snippingtool',
    'explorer': 'explorer.exe',
  };
  if (known[lowered]) return known[lowered];
  // Levenshtein-1 fuzzy
  for (const [alias, exe] of Object.entries(known)) {
    if (alias.length >= lowered.length - 1 && alias.length <= lowered.length + 1) {
      if (levenshtein(lowered, alias) <= 1) return exe;
    }
  }
  return null;
}

function looksLikeFile(s) {
  const lower = s.toLowerCase();
  return lower.includes('.') || lower.startsWith('~/') || lower.startsWith('/') ||
         lower.includes('\\') || lower.includes(':');
}

function fileStemFromQuery(s) {
  let candidate = s.trim().replace(/^~\//, '').replace(/^\//, '');
  if (candidate.includes('.')) {
    candidate = candidate.rsplit('.', 1)[0];
  }
  if (candidate.includes('\\')) {
    candidate = candidate.rsplit('\\', 1)[1];
  }
  if (candidate.includes('/')) {
    candidate = candidate.rsplit('/', 1)[1];
  }
  return candidate.trim();
}

String.prototype.rsplit = function(sep, limit) {
  const parts = this.split(sep);
  if (limit === undefined) return parts.reverse();
  const result = [];
  for (let i = parts.length - 1; i >= 0 && result.length < limit; i--) {
    result.unshift(parts[i]);
  }
  return result;
};

function levenshtein(a, b) {
  const n = a.length, m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const prev = Array(m + 1).fill(0);
  const curr = Array(m + 1).fill(0);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    for (let j = 1; j <= m; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev.copyWithin(0, curr);
  }
  return prev[m];
}

export { levenshtein };
