// Persistence adapter backed by localStorage.
// Kept behind async methods so Supabase Auth + Postgres can drop in without rewriting UI components.

const SESSION_KEY = 'pocketpal_session_v1';
const STATE_PREFIX = 'pocketpal_pet_v1_';

function safeParse(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function createInitialPetData(profile = {}) {
  const now = Date.now();
  return {
    name: String(profile.name || 'Mochi').trim().slice(0, 20) || 'Mochi',
    species: ['blob_cat', 'cyber_fox', 'pixel_spirit'].includes(profile.species) ? profile.species : 'blob_cat',
    furColor: profile.furColor || 'cream',
    hunger: 82,
    energy: 88,
    vibe: 86,
    coins: 95,
    gems: 20,
    xp: 0,
    level: 1,
    streakDays: 1,
    lastStreakDate: new Date(now).toISOString().slice(0, 10),
    focusSessionsCompleted: 0,
    equippedHat: 'hat_sprout',
    equippedGlasses: '',
    equippedAura: '',
    equippedPlant: 'plant_monstera',
    equippedWallpaper: 'default',
    unlockedItems: ['hat_sprout', 'plant_monstera', 'cream', 'peach', 'mint'],
    theme: 'cream',
    lastActiveAt: now,
  };
}

// Compute realistic offline vital decay based on elapsed time since last save.
export function applyOfflineDecay(pet) {
  if (!pet) return pet;
  const now = Date.now();
  const prev = Number(pet.lastActiveAt) || now;
  const elapsedMinutes = Math.max(0, Math.min(24 * 60, (now - prev) / 60000));

  if (elapsedMinutes < 1) {
    return { ...pet, lastActiveAt: now };
  }

  const hungerLoss = elapsedMinutes * 0.22;
  const energyLoss = elapsedMinutes * 0.14;
  const vibeLoss = elapsedMinutes * 0.16;

  // Update daily streak
  const today = new Date(now).toISOString().slice(0, 10);
  let streakDays = Number(pet.streakDays) || 1;
  if (pet.lastStreakDate && pet.lastStreakDate !== today) {
    const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
    streakDays = pet.lastStreakDate === yesterday ? streakDays + 1 : 1;
  }

  return {
    ...pet,
    hunger: Math.max(12, Math.round((Number(pet.hunger) || 80) - hungerLoss)),
    energy: Math.max(14, Math.round((Number(pet.energy) || 80) - energyLoss)),
    vibe: Math.max(15, Math.round((Number(pet.vibe) || 80) - vibeLoss)),
    streakDays,
    lastStreakDate: today,
    lastActiveAt: now,
  };
}

export const storageAdapter = {
  getSession() {
    if (typeof window === 'undefined') return null;
    return safeParse(window.localStorage.getItem(SESSION_KEY));
  },

  signInGuest(starterProfile) {
    const session = {
      userId: 'guest_demo',
      mode: 'guest',
      email: '',
      createdAt: Date.now(),
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    const existing = this.loadPetState(session.userId);
    const pet = existing ? applyOfflineDecay(existing) : createInitialPetData(starterProfile);
    this.savePetState(session.userId, pet);
    return { session, pet };
  },

  signInEmail(email, starterProfile) {
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 120);
    const userId = `user_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
    const session = {
      userId,
      mode: 'email',
      email: cleanEmail,
      createdAt: Date.now(),
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    const existing = this.loadPetState(userId);
    const pet = existing ? applyOfflineDecay(existing) : createInitialPetData(starterProfile);
    this.savePetState(userId, pet);
    return { session, pet };
  },

  signOut() {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(SESSION_KEY);
  },

  loadPetState(userId) {
    if (typeof window === 'undefined' || !userId) return null;
    return safeParse(window.localStorage.getItem(`${STATE_PREFIX}${userId}`));
  },

  savePetState(userId, petState) {
    if (typeof window === 'undefined' || !userId || !petState) return;
    const payload = { ...petState, lastActiveAt: Date.now() };
    window.localStorage.setItem(`${STATE_PREFIX}${userId}`, JSON.stringify(payload));
  },
};
