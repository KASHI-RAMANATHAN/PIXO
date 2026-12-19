// Module 3: Live Focus XP & Pixel Shop (localStorage only, zero tokens).
// Awards +10 XP every 5 minutes spent active in productive apps (VS Code, Figma, Docs, Terminal)
// and unlocks 4 free pixel desk props rendered beside the pet.

export const XP_STORAGE_KEY = 'deskpet_xp_v1';
export const XP_PER_INTERVAL = 10;
export const XP_INTERVAL_MS = 5 * 60 * 1000;

export const PIXEL_PROPS = [
  { id: 'coffee_mug', label: 'Coffee Mug', cost: 20 },
  { id: 'mini_cactus', label: 'Mini Cactus', cost: 30 },
  { id: 'pixel_headphones', label: 'Pixel Headphones', cost: 40 },
  { id: 'retro_lamp', label: 'Retro Lamp', cost: 50 },
];

const PRODUCTIVE_KEYWORDS = [
  'vscode', 'visual studio code', 'code', 'cursor', 'zed', 'intellij', 'webstorm',
  'pycharm', 'neovim', 'vim', 'terminal', 'iterm', 'alacritty', 'kitty', 'warp',
  'powershell', 'windowsterminal', 'cmd.exe', 'figma', 'google docs', 'docs',
  'notion', 'obsidian', 'word', 'linear', 'github',
];

function safeRead() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(XP_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeWrite(data) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(XP_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

export function isProductiveApp(appInfo) {
  if (!appInfo) return false;
  if (appInfo.category === 'coding' || appInfo.category === 'design') return true;
  const hay = `${appInfo.processName || ''} ${appInfo.windowTitle || ''}`.toLowerCase();
  return PRODUCTIVE_KEYWORDS.some((kw) => hay.includes(kw));
}

export function loadXpState() {
  const stored = safeRead();
  const validPropIds = new Set(PIXEL_PROPS.map((p) => p.id));
  const xp = Math.max(0, Math.floor(Number(stored?.xp) || 0));
  const totalXpEarned = Math.max(xp, Math.floor(Number(stored?.totalXpEarned) || 0));
  const productiveMs = Math.max(0, Math.floor(Number(stored?.productiveMs) || 0));
  const ownedPropIds = Array.isArray(stored?.ownedPropIds)
    ? stored.ownedPropIds.filter((id) => validPropIds.has(id))
    : [];
  const equippedPropIds = Array.isArray(stored?.equippedPropIds)
    ? stored.equippedPropIds.filter((id) => ownedPropIds.includes(id))
    : [];
  const lastProductiveApp = typeof stored?.lastProductiveApp === 'string' ? stored.lastProductiveApp : '';

  return {
    xp,
    totalXpEarned,
    productiveMs,
    ownedPropIds,
    equippedPropIds,
    lastProductiveApp,
  };
}

function saveXpState(state) {
  safeWrite(state);
  return state;
}

export function awardXp(amount = XP_PER_INTERVAL, appLabel = '') {
  const current = loadXpState();
  const add = Math.max(0, Math.round(Number(amount) || 0));
  const next = {
    ...current,
    xp: current.xp + add,
    totalXpEarned: current.totalXpEarned + add,
    lastProductiveApp: appLabel || current.lastProductiveApp,
  };
  return saveXpState(next);
}

/**
 * Accumulates active productive-app elapsed time and awards +10 XP for each 5-minute block.
 * Returns `{ state, awardedXp }` so callers can flash a small "+10 Focus XP" toast.
 */
export function recordProductiveTick(elapsedMs, appLabel = '') {
  const current = loadXpState();
  const addMs = Math.max(0, Math.round(Number(elapsedMs) || 0));
  let nextMs = current.productiveMs + addMs;
  let gained = 0;

  while (nextMs >= XP_INTERVAL_MS) {
    nextMs -= XP_INTERVAL_MS;
    gained += XP_PER_INTERVAL;
  }

  const next = {
    ...current,
    xp: current.xp + gained,
    totalXpEarned: current.totalXpEarned + gained,
    productiveMs: nextMs,
    lastProductiveApp: appLabel || current.lastProductiveApp,
  };
  saveXpState(next);
  return { state: next, awardedXp: gained };
}

/**
 * Buys an unowned free pixel prop with earned XP (and auto-equips it),
 * or toggles equip/unequip on an already-owned prop.
 */
export function buyOrToggleProp(propId) {
  const prop = PIXEL_PROPS.find((p) => p.id === propId);
  const current = loadXpState();
  if (!prop) return { ok: false, state: current, error: 'Unknown prop.' };

  const owned = current.ownedPropIds.includes(prop.id);
  if (owned) {
    const equipped = current.equippedPropIds.includes(prop.id);
    const equippedPropIds = equipped
      ? current.equippedPropIds.filter((id) => id !== prop.id)
      : [...current.equippedPropIds, prop.id];
    const next = saveXpState({ ...current, equippedPropIds });
    return {
      ok: true,
      action: equipped ? 'unequipped' : 'equipped',
      prop,
      state: next,
    };
  }

  if (current.xp < prop.cost) {
    return {
      ok: false,
      state: current,
      error: `Need ${prop.cost - current.xp} more Focus XP.`,
    };
  }

  const next = saveXpState({
    ...current,
    xp: current.xp - prop.cost,
    ownedPropIds: [...current.ownedPropIds, prop.id],
    equippedPropIds: [...current.equippedPropIds, prop.id],
  });
  return { ok: true, action: 'bought', prop, state: next };
}
