// Context-Aware Local Context Package (Phase 3)
// Assembles a compact package of local context BEFORE any cloud call.
// Zero cloud dependency — all data comes from local state and memory.

import { useChatStore } from '../chat/useChatStore';
import { getStore, injectMemoryPrompt } from '../state/memoryStore';
import { getActiveApp, getMediaStatus } from '../desktop/tauriBridge';

// Pet state is read from a global store if available; falls back gracefully.
function readPetState() {
  try {
    // Try to read from window global (set by App.tsx) or skip
    if (typeof window !== 'undefined' && window.__PIXOPetState) {
      const ps = window.__PIXOPetState;
      return {
        name: ps.petName || '',
        level: ps.level || 1,
        focusActive: ps.focusActive || false,
        focusSecondsLeft: ps.focusSecondsLeft || 0,
        streak: ps.streak || 0,
        vibe: ps.vibe || 'bestie',
        productiveApp: ps.lastProductiveApp || '',
      };
    }
  } catch {
    // Global not available — skip
  }
  return null;
}

const MAX_CHAT_TURNS = 3;
const MAX_CHAT_CHARS = 800;

/** Assemble a local context package for the given query/command.
 * Returns a plain object that the caller can serialize or pass to the AI.
 */
export async function assembleContextPackage(query = '', command = '') {
  const package_ = {
    query,
    command,
    timestamp: Date.now(),
    pet: null,
    memory: null,
    outcomes: null,
    foreground: null,
    media: null,
    chat: null,
  };

  // 1. Pet state + activity mode (from global if set by App.tsx)
  package_.pet = readPetState();

  // 2. Relevant memories (top-k via FTS5)
  if (query && query.trim()) {
    try {
      const prompt = await injectMemoryPrompt(query, 10);
      package_.memory = prompt || null;
    } catch {
      package_.memory = null;
    }
  }

  // 3. Recent tool outcomes (from memory store)
  try {
    const store = getStore();
    const outcomes = store.outcomes || [];
    if (outcomes.length > 0) {
      package_.outcomes = outcomes
        .sort((a, b) => (b.last_ms || 0) - (a.last_ms || 0))
        .slice(0, 5)
        .map(o => ({
          tool: o.tool,
          query: o.query,
          answer: o.answer,
          successful: o.successful,
          count: o.count,
        }));
    }
  } catch {
    package_.outcomes = null;
  }

  // 4. Foreground app / media status (Tauri only)
  try {
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      const app = await getActiveApp();
      if (app) {
        package_.foreground = {
          processName: app.processName || '',
          windowTitle: app.windowTitle || '',
        };
      }
      const media = await getMediaStatus();
      if (media && media.playing) {
        package_.media = {
          app: media.app,
          title: media.title,
        };
      }
    }
  } catch {
    // Foreground info is optional
  }

  // 5. Last few chat turns (summarized if long)
  try {
    const chat = useChatStore();
    if (chat && chat.history && chat.history.length > 0) {
      const recent = chat.history.slice(-MAX_CHAT_TURNS);
      let text = recent.map(t => `[${t.role}]: ${t.text || ''}`).join('\n');
      if (text.length > MAX_CHAT_CHARS) {
        text = text.slice(0, MAX_CHAT_CHARS) + '... [truncated]';
      }
      package_.chat = text || null;
    }
  } catch {
    package_.chat = null;
  }

  return package_;
}

/** Lightweight local context string for prepending to LLM prompts.
 * Returns a compact string with the most salient local context.
 */
export async function buildLocalContextString(query = '', command = '', prebuiltPetSnippet = '') {
  const pkg = await assembleContextPackage(query, command);
  const parts = [];

  // Pet state (from prebuilt snippet or from state)
  if (prebuiltPetSnippet) {
    parts.push(prebuiltPetSnippet);
  } else if (pkg.pet) {
    parts.push(`Pet: ${pkg.pet.name} (Lv.${pkg.pet.level}, ${pkg.pet.vibe}), ${pkg.pet.focusActive ? `focus ${Math.round(pkg.pet.focusSecondsLeft/60)}m left` : 'idle'}, streak ${pkg.pet.streak}d`);
  }

  // Memory (already compact from injectMemoryPrompt)
  if (pkg.memory) {
    parts.push(pkg.memory);
  }

  // Recent successful outcomes
  if (pkg.outcomes && pkg.outcomes.length > 0) {
    const good = pkg.outcomes.filter(o => o.successful).slice(0, 3);
    if (good.length > 0) {
      parts.push(`Recent local wins: ${good.map(o => `${o.tool} ${o.query}`).join('; ')}`);
    }
  }

  // Foreground app
  if (pkg.foreground) {
    parts.push(`Foreground: ${pkg.foreground.processName || pkg.foreground.windowTitle || 'unknown'}`);
  }

  // Media playing
  if (pkg.media) {
    parts.push(`Media: ${pkg.media.app} — ${pkg.media.title}`);
  }

  // Recent chat
  if (pkg.chat) {
    parts.push(`Recent chat:\n${pkg.chat}`);
  }

  return parts.join('\n\n');
}

export { assembleContextPackage, buildLocalContextString };
