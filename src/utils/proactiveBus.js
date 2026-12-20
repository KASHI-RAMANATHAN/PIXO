// Proactive & Ambient Intelligence Event Bus (Phase 5)
// Local sensors publish events; rules react with visuals, bubbles, STASH logs,
// and optional salience-gated LLM phrasing. Zero-token by default.

import { addStructuredStashLog, loadStash } from '../desktop/pocketStash';

import { computeSalience } from './salienceGate';

// Speech queue is provided by the host (App.tsx) via setSpeechEnqueuer().
let _enqueueSpeech = null;
export function setSpeechEnqueuer(fn) { _enqueueSpeech = fn; }
export function getSpeechEnqueuer() { return _enqueueSpeech; }

// ---------------------------------------------------------------------------
// Event bus: simple pub/sub
// ---------------------------------------------------------------------------

const listeners = new Map(); // topic -> Set<handler>

export function subscribe(topic, handler) {
  if (!listeners.has(topic)) listeners.set(topic, new Set());
  listeners.get(topic).add(handler);
  return () => listeners.get(topic)?.delete(handler);
}

export function publish(topic, event) {
  const subs = listeners.get(topic);
  if (!subs) return;
  for (const handler of subs) {
    try { handler(event); } catch { /* best-effort */ }
  }
}

// Convenience: publish to multiple topics
export function broadcast(topics, event) {
  for (const t of topics) publish(t, event);
}

// Common event topics
export const TOPICS = {
  FOCUS_CHANGED: 'focus:changed',
  MEDIA_CHANGED: 'media:changed',
  VITALS_CHANGED: 'vitals:changed',
  WINDOW_FOCUS: 'window:focus',
  APP_SWITCHED: 'app:switched',
  TIMER_TICK: 'timer:tick',
  LOCKED_IN_START: 'locked-in:start',
  LOCKED_IN_END: 'locked-in:end',
  CODE_FIX_DONE: 'code-fix:done',
  PROJECT_SCAFFOLD_DONE: 'project-scaffold:done',
  NOTEPAD_SAVED: 'notepad:saved',
  MEMORY_UPDATED: 'memory:updated',
  STASH_UPDATED: 'stash:updated',
  PET_STATE_CHANGED: 'pet:state-changed',
  TIME_OF_DAY: 'time-of-day',
  SCROLL_SESSION: 'scroll:session',
  GRIPE_LOGGED: 'gripe:logged',
};

// ---------------------------------------------------------------------------
// Rule engine: reacts to events with local actions
// ---------------------------------------------------------------------------

/** A rule: { id, topics, condition, action, throttleMs }.
 * condition(event, state) => boolean
 * action(event, state) => void
 */

const rules = [];

export function addRule(rule) {
  rules.push(rule);
}

export function removeRule(id) {
  const idx = rules.findIndex(r => r.id === id);
  if (idx >= 0) rules.splice(idx, 1);
}

/** Evaluate all rules against an event. */
export function evaluateRules(event, state = {}) {
  for (const rule of rules) {
    if (!rule.topics.includes(event.topic)) continue;
    if (rule.throttleMs) {
      const last = rule._lastFire;
      if (last && Date.now() - last < rule.throttleMs) continue;
    }
    if (rule.condition(event, state)) {
      rule._lastFire = Date.now();
      try { rule.action(event, state); } catch { /* best-effort */ }
    }
  }
}

// ---------------------------------------------------------------------------
// Default rules (zero-token, local-only)
// ---------------------------------------------------------------------------

let stashState = loadStash();

/** Update internal stash reference from outside */
export function refreshStash() {
  stashState = loadStash();
}

/** Get current stash (for rules that need it) */
export function getStash() {
  return stashState;
}

// Rule 1: Locked In started — pet goes into focus mode visually
addRule({
  id: 'locked-in-start',
  topics: [TOPICS.LOCKED_IN_START],
  throttleMs: 15_000,
  condition: () => true,
            action: (event, state) => {
            publish(TOPICS.PET_STATE_CHANGED, { newState: 'focus', source: 'locked-in' });
            // Quiet bubble: short focus confirmation
            getSpeechEnqueuer()?.({
      text: 'locked in ✦',
      vibe: 'silent',
      bubbleType: 'quiet',
    });
    // STASH log
    stashState = addStructuredStashLog(stashState, {
      task: 'Locked In session started',
      status: 'active',
      time: Date.now(),
      outputSnippet: `Focus mode activated.`,
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 2: Locked In ended — offer break suggestion if long session
addRule({
  id: 'locked-in-end',
  topics: [TOPICS.LOCKED_IN_END],
  throttleMs: 30_000,
  condition: (event, state) => {
    const duration = event.durationMs || 0;
    return duration > 15 * 60 * 1000; // >15 minutes
  },
            action: (event, state) => {
            const durationMin = Math.round((event.durationMs || 0) / 60000);
            getSpeechEnqueuer()?.({
      text: `that was ${durationMin} min of deep focus. take a breath?`,
      vibe: 'bestie',
      bubbleType: 'suggestion',
    });
    stashState = addStructuredStashLog(stashState, {
      task: 'Locked In session ended',
      status: 'completed',
      time: Date.now(),
      outputSnippet: `Deep focus session: ${durationMin} minutes. Suggested break.`,
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 3: Prolonged coding session without break — gentle nudge
addRule({
  id: 'coding-break-nudge',
  topics: [TOPICS.TIMER_TICK],
  throttleMs: 10 * 60 * 1000, // every 10 minutes while coding
  condition: (event, state) => {
    const codingMs = state.codingSessionMs || 0;
    return codingMs > 45 * 60 * 1000 && !state.breakOffered; // >45 min coding
  },
  action: (event, state) => {
                getSpeechEnqueuer()?.({
      text: 'you have been coding a while. stretch break?',
      vibe: 'bestie',
      bubbleType: 'suggestion',
    });
    // Mark break offered so we don't spam
    state.breakOffered = true;
    stashState = addStructuredStashLog(stashState, {
      task: 'Break suggestion',
      status: 'suggested',
      time: Date.now(),
      outputSnippet: `Coding session exceeded 45 min. Break suggested.`,
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 4: Successful code fix — visual celebration + STASH log
addRule({
  id: 'code-fix-celebrate',
  topics: [TOPICS.CODE_FIX_DONE],
  throttleMs: 5_000,
  condition: (event) => event.success !== false,
  action: (event, state) => {
    publish(TOPICS.PET_STATE_CHANGED, { newState: 'happy', source: 'code-fix' });
                getSpeechEnqueuer()?.({
      text: 'fixed it! ✓',
      vibe: 'hype',
      bubbleType: 'success',
    });
    stashState = addStructuredStashLog(stashState, {
      task: 'Code fix',
      status: 'fixed',
      time: Date.now(),
      outputSnippet: event.description || 'Code fix applied successfully.',
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 5: Project scaffold completed — celebration + log
addRule({
  id: 'project-scaffold-celebrate',
  topics: [TOPICS.PROJECT_SCAFFOLD_DONE],
  throttleMs: 5_000,
  condition: (event) => event.success !== false,
  action: (event, state) => {
    publish(TOPICS.PET_STATE_CHANGED, { newState: 'happy', source: 'scaffold' });
                getSpeechEnqueuer()?.({
      text: `scaffolded ${event.projectName || 'project'}!`,
      vibe: 'hype',
      bubbleType: 'success',
    });
    stashState = addStructuredStashLog(stashState, {
      task: 'Project scaffold',
      status: 'scaffolded',
      time: Date.now(),
      outputSnippet: `Project: ${event.projectName || 'unknown'}. Files: ${event.fileCount || 0}.`,
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 6: Notepad saved — gentle confirmation
addRule({
  id: 'notepad-saved',
  topics: [TOPICS.NOTEPAD_SAVED],
  throttleMs: 3_000,
  condition: () => true,
  action: (event, state) => {
                getSpeechEnqueuer()?.({
      text: `saved ${event.filename || 'note'}.`,
      vibe: 'silent',
      bubbleType: 'quiet',
    });
    stashState = addStructuredStashLog(stashState, {
      task: 'Notepad saved',
      status: 'saved',
      time: Date.now(),
      outputPath: event.path || '',
      outputSnippet: event.filename || 'note saved',
    });
    publish(TOPICS.STASH_UPDATED, stashState);
  },
});

// Rule 7: Time-of-day greeting (morning / evening)
addRule({
  id: 'time-of-day-greeting',
  topics: [TOPICS.TIME_OF_DAY],
  throttleMs: 2 * 60 * 60 * 1000, // once per 2 hours max
  condition: (event) => {
    const hour = event.hour;
    return (hour >= 6 && hour < 12) || (hour >= 18 && hour < 22);
  },
  action: (event, state) => {
    const hour = event.hour;
    const isMorning = hour >= 6 && hour < 12;
    const greeting = isMorning
      ? 'morning. ready to build something?'
      : 'evening. winding down?';
                getSpeechEnqueuer()?.({
      text: greeting,
      vibe: 'bestie',
      bubbleType: 'ambient',
    });
  },
});

// Rule 8: Window regained focus after being away — check for relevant STASH items
addRule({
  id: 'window-focus-stash-surface',
  topics: [TOPICS.WINDOW_FOCUS],
  throttleMs: 30_000,
  condition: (event) => event.focused === true,
  action: (event, state) => {
    // Surface recent STASH logs that are still relevant
    const recentLogs = getStash()
      .filter(item => item.kind === 'log')
      .sort((a, b) => (b.time || 0) - (a.time || 0))
      .slice(0, 3);
    if (recentLogs.length > 0) {
      const lastLog = recentLogs[0];
      if (lastLog.task && lastLog.status === 'completed') {
                    getSpeechEnqueuer()?.({
          text: `last thing: ${lastLog.task}. still relevant?`,
          vibe: 'bestie',
          bubbleType: 'suggestion',
        });
      }
    }
  },
});

// Rule 9: Media changed (song played) — pet reacts
addRule({
  id: 'media-react',
  topics: [TOPICS.MEDIA_CHANGED],
  throttleMs: 15_000,
  condition: (event) => event.playing === true && event.title,
  action: (event, state) => {
                getSpeechEnqueuer()?.({
      text: `now playing: ${event.title || 'something'}`,
      vibe: 'bestie',
      bubbleType: 'ambient',
    });
  },
});

// ---------------------------------------------------------------------------
// Proactive suggestion engine (optional salience-gated LLM phrasing)
// ---------------------------------------------------------------------------

/** Generate a proactive suggestion using salience-gated LLM if available.
 * Falls back to a static suggestion if:
 * - Salience is too low
 * - Budget is exhausted
 * - Worker is unreachable
 * - User has proactive suggestions disabled
 */
export async function generateProactiveSuggestion(context) {
  const { query, focusActive, lastAction, stashItems } = context;

  // 1. Check if user has proactive suggestions enabled (default: true)
  const proactiveEnabled = window.__PIXOProactiveEnabled !== false;

  if (!proactiveEnabled) {
    return null;
  }

  // 2. Build a suggestion query from context
  let suggestionQuery = '';
  if (focusActive && (context.codingSessionMs || 0) > 45 * 60 * 1000) {
    suggestionQuery = 'Suggest a short break activity for someone who has been coding for over 45 minutes.';
  } else if (lastAction === 'code_fix') {
    suggestionQuery = 'Give a short encouraging remark for a successful code fix.';
  } else if (stashItems && stashItems.length > 0) {
    const recent = stashItems
      .filter(i => i.kind === 'log')
      .sort((a, b) => (b.time || 0) - (a.time || 0))
      .slice(0, 2);
    if (recent.length > 0) {
      suggestionQuery = `Surface a relevant reminder based on recent activity: ${recent.map(i => i.task).join('; ')}`;
    }
  }

  if (!suggestionQuery) return null;

  // 3. Check salience — only call if high-value
  const salience = computeSalience(suggestionQuery, { focusActive });
  if (salience.score < 50) return null; // Proactive suggestions need higher bar

  // 4. Attempt salience-gated cloud call
  try {
    const { salienceGateCall } = await import('./salienceGate');
    const result = await salienceGateCall({
      query: suggestionQuery,
      context: { focusActive },
      petName: window.__PIXOPetName || 'Bit',
      vibe: window.__PIXOVibe || 'bestie',
      estimatedTokens: 100,
    });
    if (result.called && result.result) {
      return {
        text: result.result.reply || result.result.steps?.[0]?.reply || 'Done.',
        source: 'llm',
        salience: salience.score,
      };
    }
  } catch {
    // Fall back to static
  }

  return null;
}

// ---------------------------------------------------------------------------
// Static fallback suggestions (zero-token, always available)
// ---------------------------------------------------------------------------

const STATIC_SUGGESTIONS = [
  { trigger: 'coding_long', text: 'take a 5-min break. stretch, hydrate, look away from screen.', vibe: 'bestie' },
  { trigger: 'code_fix', text: 'nice work. that fix cleaned things up.', vibe: 'hype' },
  { trigger: 'focus_end_long', text: 'deep focus session done. time to reset.', vibe: 'bestie' },
  { trigger: 'morning', text: 'new day. what are you building today?', vibe: 'hype' },
  { trigger: 'evening', text: 'wrapping up? good work today.', vibe: 'bestie' },
  { trigger: 'media_playing', text: 'nice tune. keeping the vibe going.', vibe: 'bestie' },
  { trigger: 'stash_relevant', text: 'got something on your mind from earlier?', vibe: 'bestie' },
];

export function getStaticSuggestion(trigger) {
  return STATIC_SUGGESTIONS.find(s => s.trigger === trigger) || null;
}

// ---------------------------------------------------------------------------
// Proactive manager: ties events → rules → suggestions → visuals
// ---------------------------------------------------------------------------

let proactiveState = {
  codingSessionMs: 0,
  codingSessionStart: null,
  breakOffered: false,
  lastMediaTitle: '',
  lastFocusTime: null,
  proactiveEnabled: true,
  suggestionCooldown: 0,
};

export function getProactiveState() {
  return proactiveState;
}

export function setProactiveEnabled(enabled) {
  proactiveState.proactiveEnabled = enabled;
  window.__PIXOProactiveEnabled = enabled;
}

/** Called when coding session starts/stops */
export function updateCodingSession(active, ms = 0) {
  if (active) {
    proactiveState.codingSessionStart = Date.now();
    proactiveState.codingSessionMs = ms || 0;
    proactiveState.breakOffered = false;
  } else {
    const duration = Date.now() - (proactiveState.codingSessionStart || Date.now());
    proactiveState.codingSessionMs = 0;
    proactiveState.codingSessionStart = null;
    // Publish end event for rules
    publish(TOPICS.LOCKED_IN_END, { durationMs: duration, reason: 'coding-ended' });
  }
}

/** Tick: called periodically to update proactive state */
export function tickProactive(dtMs = 1000) {
  if (proactiveState.codingSessionStart) {
    proactiveState.codingSessionMs += dtMs;
  }
  // Evaluate timer-based rules
  evaluateRules({ topic: TOPICS.TIMER_TICK, dtMs, state: proactiveState }, proactiveState);
}

/** Fire time-of-day event */
export function fireTimeOfDay() {
  const now = new Date();
  const hour = now.getHours();
  publish(TOPICS.TIME_OF_DAY, { hour, time: now });
}

// ---------------------------------------------------------------------------
// Sensor adapters: connect existing sensors to the event bus
// ---------------------------------------------------------------------------

/** Connect window focus events to the bus */
export function connectWindowFocus() {
  if (typeof window === 'undefined') return;
  window.addEventListener('focus', () => {
    publish(TOPICS.WINDOW_FOCUS, { focused: true, time: Date.now() });
    proactiveState.lastFocusTime = Date.now();
  });
  window.addEventListener('blur', () => {
    publish(TOPICS.WINDOW_FOCUS, { focused: false, time: Date.now() });
  });
}

/** Connect media status changes to the bus (called from external subscriber) */
export function connectMediaStatus(subscribeFn) {
  if (typeof subscribeFn !== 'function') return;
  subscribeFn((status) => {
    const playing = Boolean(status?.playing);
    const title = status?.title || '';
    if (playing !== (proactiveState.lastMediaTitle ? true : false) || title !== proactiveState.lastMediaTitle) {
      proactiveState.lastMediaTitle = title;
      publish(TOPICS.MEDIA_CHANGED, { playing, title, app: status?.app || '' });
    }
  });
}

/** Connect system vitals to the bus */
export function connectVitals(subscribeFn) {
  if (typeof subscribeFn !== 'function') return;
  subscribeFn((vitals) => {
    publish(TOPICS.VITALS_CHANGED, { vitals, time: Date.now() });
  });
}

/** Connect app switch events (from active window polling) */
export function connectAppSwitch(publishFn) {
  // This is called when the active app changes
  // publishFn is the function that publishes to the bus
  return (appInfo) => {
    if (appInfo) {
      publish(TOPICS.APP_SWITCHED, {
        processName: appInfo.processName || '',
        windowTitle: appInfo.windowTitle || '',
        time: Date.now(),
      });
    }
  };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export {
  subscribe,
  publish,
  broadcast,
  TOPICS,
  addRule,
  removeRule,
  evaluateRules,
  getStaticSuggestion,
  getProactiveState,
  setProactiveEnabled,
  updateCodingSession,
  tickProactive,
  fireTimeOfDay,
  connectWindowFocus,
  connectMediaStatus,
  connectVitals,
  connectAppSwitch,
  generateProactiveSuggestion,
  refreshStash,
  getStash,
};
