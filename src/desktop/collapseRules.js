// Tested decision table for menu / window collapse behavior.

export const COLLAPSE_DECISIONS = {
  // Clicking outside closes the command menu only; the pet window stays.
  blur: { menu: 'close', window: 'none' },
  // Clicking the pet opens the menu and expands the window.
  'pet-click': { menu: 'open', window: 'expand' },
  // Alt+Space toggles the menu; expand on open, collapse on close.
  'alt-space': { menu: 'toggle', window: 'toggle' },
  // Tray icon behaves like Alt+Space.
  tray: { menu: 'toggle', window: 'toggle' },
};

export function decideCollapse(event, options = {}) {
  const menuOpen = Boolean(options.menuOpen);
  const rule = COLLAPSE_DECISIONS[event] ?? { menu: 'none', window: 'none' };

  let nextMenuOpen = menuOpen;
  if (rule.menu === 'open') nextMenuOpen = true;
  else if (rule.menu === 'close') nextMenuOpen = false;
  else if (rule.menu === 'toggle') nextMenuOpen = !menuOpen;

  let windowAction = rule.window;
  if (windowAction === 'toggle') {
    windowAction = nextMenuOpen ? 'expand' : 'collapse';
  }

  return {
    event,
    menuAction: rule.menu,
    menuOpen: nextMenuOpen,
    windowAction,
    changed: nextMenuOpen !== menuOpen,
  };
}

export function createClickThroughHysteresis(stableSamples = 2) {
  const required = Math.max(1, Math.floor(Number(stableSamples) || 2));
  let current = null;
  let candidate = null;
  let streak = 0;

  /**
   * @param {boolean} desired
   * @param {(value: boolean) => void} [onChange]
   * @returns {boolean}
   */
  const sample = (desired, onChange) => {
    const next = Boolean(desired);
    if (current === null) {
      current = next;
      candidate = null;
      streak = 0;
      if (typeof onChange === 'function') onChange(current);
      return current;
    }
    if (next === current) {
      candidate = null;
      streak = 0;
      return current;
    }
    if (candidate === next) {
      streak += 1;
    } else {
      candidate = next;
      streak = 1;
    }
    if (streak >= required) {
      current = next;
      candidate = null;
      streak = 0;
      if (typeof onChange === 'function') onChange(current);
    }
    return current;
  };

  /** @param {boolean|null} [value] */
  const reset = (value = null) => {
    current = value === null || value === undefined ? null : Boolean(value);
    candidate = null;
    streak = 0;
  };

  const getCurrent = () => current;

  return { sample, reset, getCurrent, stableSamples: required };
}
