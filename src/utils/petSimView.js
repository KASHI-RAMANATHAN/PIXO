// Pure view helpers for the local Rust pet simulation (`pixo://pet-state`).
// Zero network/LLM: this only normalizes the read-only snapshot and derives local UI copy.

const ACTIVITY_LABELS = {
  idle: 'idle',
  engaged: 'engaged',
  resting: 'resting',
  sleeping: 'sleeping',
  bored: 'bored',
  listening: 'vibing',
  coding: 'coding',
  creating: 'creating',
};

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function toTimestamp(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function sanitizeActivity(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return cleaned || 'idle';
}

export function normalizePetSimState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const circadianRaw = raw.circadian && typeof raw.circadian === 'object' ? raw.circadian : {};
  return {
    version: Number.isFinite(Number(raw.version)) ? Number(raw.version) : 1,
    energy: clampNumber(raw.energy, 0, 100, 78),
    focus: clampNumber(raw.focus, 0, 100, 55),
    mood: clampNumber(raw.mood, 0, 100, 65),
    boredom: clampNumber(raw.boredom, 0, 100, 12),
    activity: sanitizeActivity(raw.activity),
    moodLabel: typeof raw.moodLabel === 'string' && raw.moodLabel ? raw.moodLabel : 'calm',
    lastInteractionMs: toTimestamp(raw.lastInteractionMs),
    lastSessionMs: toTimestamp(raw.lastSessionMs),
    lastTickMs: toTimestamp(raw.lastTickMs),
    dayKey: Number.isFinite(Number(raw.dayKey)) ? Number(raw.dayKey) : 0,
    timeOfDay: typeof raw.timeOfDay === 'string' && raw.timeOfDay ? raw.timeOfDay : 'afternoon',
    circadian: {
      phase: typeof circadianRaw.phase === 'string' && circadianRaw.phase ? circadianRaw.phase : 'afternoon',
      energyDrainMultiplier: clampNumber(circadianRaw.energyDrainMultiplier, 0, 3, 1),
      focusGainMultiplier: clampNumber(circadianRaw.focusGainMultiplier, 0, 3, 1),
      boredomGainMultiplier: clampNumber(circadianRaw.boredomGainMultiplier, 0, 3, 1),
      moodBias: clampNumber(circadianRaw.moodBias, -100, 100, 0),
    },
  };
}

/**
 * Derives local animation/status presentation from a normalized PetSimState.
 * @param {ReturnType<typeof normalizePetSimState>} sim
 */
export function getPetSimStatus(sim) {
  if (!sim) return null;
  const activity = sanitizeActivity(sim.activity);
  const label = ACTIVITY_LABELS[activity] || activity;
  const energy = Math.round(clampNumber(sim.energy, 0, 100, 0));
  const focus = Math.round(clampNumber(sim.focus, 0, 100, 0));
  const boredom = Math.round(clampNumber(sim.boredom, 0, 100, 0));
  const moodLabel = String(sim.moodLabel || 'calm');

  let tone = 'calm';
  if (activity === 'sleeping') tone = 'sleeping';
  else if (activity === 'bored' || boredom >= 68) tone = 'bored';
  else if (activity === 'coding' || activity === 'creating') tone = 'focused';
  else if (energy < 30) tone = 'tired';

  return {
    activity,
    label,
    tone,
    energy,
    focus,
    boredom,
    moodLabel,
    chip: `${label} · ${energy}%`,
    actorClass: `dp-actor--sim-${activity}`,
    title: `Local pet sim · Energy ${energy}% · Focus ${focus}% · Mood ${moodLabel} · Boredom ${boredom}% · ${sim.timeOfDay || 'day'}`,
  };
}
