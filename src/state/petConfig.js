// Centralized pet identity & settings store persisted in localStorage.
// Supports zero-setup startup customization via executable filename (Tauri)
// or URL query parameters (?name=Pookie&type=mochicat&vibe=hype).

export const PET_CONFIG_STORAGE_KEY = 'deskpet_identity_v1';

export const PET_TYPES = [
  { id: 'bitbot', label: 'Bit-Bot', desc: 'CRT monitor bot · huge eyes' },
  { id: 'mochicat', label: 'Mochi-Cat', desc: 'black cat · lime pupils' },
  { id: 'sprout', label: 'Sprout', desc: 'forest ghost · bouncy leaf' },
  { id: 'kurobear', label: 'Kuro-Bear', desc: 'sleepy bear · headphones' },
];

export const VIBE_OPTIONS = [
  { id: 'bestie', label: 'Bestie', desc: 'warm, lowercase, supportive' },
  { id: 'hype', label: 'Hype', desc: 'energetic, loud, playful' },
  { id: 'silent', label: 'Silent', desc: 'minimal 2-4 word confirmations' },
];

export const DEFAULT_PET_CONFIG = {
  petType: 'bitbot',
  petName: 'Bit',
  vibe: 'bestie',
  devPackEnabled: false,
};

const VALID_PET_TYPES = new Set(['bitbot', 'mochicat', 'sprout', 'kurobear']);
const VALID_VIBES = new Set(['bestie', 'hype', 'silent']);

export function sanitizePetName(raw, fallback = DEFAULT_PET_CONFIG.petName) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^\w\s-]/g, '').trim().slice(0, 20);
  return cleaned || fallback;
}

export function sanitizePetType(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return VALID_PET_TYPES.has(lower) ? lower : null;
}

export function sanitizeVibe(raw) {
  const lower = String(raw || '').trim().toLowerCase();
  return VALID_VIBES.has(lower) ? lower : null;
}

/**
 * Parses executable filenames like:
 *   DeskPet-Pookie-mochicat-hype.exe
 *   DeskPet_Momo_sprout_silent
 *   Pookie-kurobear-bestie.app
 */
export function parseExeFilenameConfig(exeName) {
  if (typeof exeName !== 'string' || !exeName.trim()) return null;
  const base = exeName
    .split(/[\\/]/)
    .pop()
    .replace(/\.(exe|app|dmg|appimage|bin)$/i, '')
    .trim();

  const parts = base.split(/[-_]+/).filter(Boolean);
  if (parts.length < 2) return null;

  // Drop leading "DeskPet" / "PocketPal" / "Pet" prefix if present
  const head = parts[0].toLowerCase();
  const tokens =
    head === 'deskpet' || head === 'pocketpal' || head === 'pet'
      ? parts.slice(1)
      : parts;

  if (tokens.length === 0) return null;

  const parsed = {};
  const remaining = [];

  for (const token of tokens) {
    const maybeType = sanitizePetType(token);
    const maybeVibe = sanitizeVibe(token);
    if (!parsed.petType && maybeType) {
      parsed.petType = maybeType;
    } else if (!parsed.vibe && maybeVibe) {
      parsed.vibe = maybeVibe;
    } else {
      remaining.push(token);
    }
  }

  if (remaining.length > 0) {
    parsed.petName = sanitizePetName(remaining.join(' '));
  }

  return Object.keys(parsed).length > 0 ? parsed : null;
}

export function parseUrlQueryConfig(search) {
  const query =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!query) return null;

  const params = new URLSearchParams(query);
  const parsed = {};

  const rawName = params.get('name') || params.get('petName');
  const rawType = params.get('type') || params.get('petType') || params.get('pet');
  const rawVibe = params.get('vibe');

  if (rawName) parsed.petName = sanitizePetName(rawName);
  const safeType = sanitizePetType(rawType);
  if (safeType) parsed.petType = safeType;
  const safeVibe = sanitizeVibe(rawVibe);
  if (safeVibe) parsed.vibe = safeVibe;

  return Object.keys(parsed).length > 0 ? parsed : null;
}

export function loadPetConfig() {
  if (typeof window === 'undefined') return { ...DEFAULT_PET_CONFIG };
  try {
    const raw = window.localStorage.getItem(PET_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PET_CONFIG };
    const stored = JSON.parse(raw);
    return {
      petType: sanitizePetType(stored?.petType) || DEFAULT_PET_CONFIG.petType,
      petName: sanitizePetName(stored?.petName, DEFAULT_PET_CONFIG.petName),
      vibe: sanitizeVibe(stored?.vibe) || DEFAULT_PET_CONFIG.vibe,
      devPackEnabled: Boolean(stored?.devPackEnabled),
    };
  } catch {
    return { ...DEFAULT_PET_CONFIG };
  }
}

export function hasStoredPetConfig() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem(PET_CONFIG_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function savePetConfig(config) {
  const normalized = {
    petType: sanitizePetType(config?.petType) || DEFAULT_PET_CONFIG.petType,
    petName: sanitizePetName(config?.petName, DEFAULT_PET_CONFIG.petName),
    vibe: sanitizeVibe(config?.vibe) || DEFAULT_PET_CONFIG.vibe,
    devPackEnabled: Boolean(config?.devPackEnabled),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PET_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

/**
 * Resolves initial configuration on launch:
 * 1. Explicit URL query params (?name=Pookie&type=mochicat&vibe=hype) override immediately.
 * 2. On first launch with no saved config, parses Tauri executable filename.
 * 3. Otherwise restores persisted localStorage config (or defaults).
 */
export function resolveStartupPetConfig(exeFilename = '') {
  const isFirstRun = !hasStoredPetConfig();
  const base = loadPetConfig();
  const urlOverride = parseUrlQueryConfig();
  const exeOverride = isFirstRun ? parseExeFilenameConfig(exeFilename) : null;

  if (!urlOverride && !exeOverride) {
    return base;
  }

  return savePetConfig({
    ...base,
    ...(exeOverride || {}),
    ...(urlOverride || {}),
  });
}

export function getPetTypeMeta(petType) {
  return PET_TYPES.find((p) => p.id === petType) || PET_TYPES[0];
}
