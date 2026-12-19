// Module 1: Coffee Mode (keep_awake) — prevents OS/display sleep with zero AI tokens.

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

let browserWakeLock = null;

/**
 * Toggles OS keep-awake (Tauri `toggle_keep_awake`) or browser Screen Wake Lock fallback.
 * @param {boolean} enabled
 */
export async function setKeepAwake(enabled) {
  const next = Boolean(enabled);
  const invoke = getInvoke();

  if (invoke) {
    try {
      const active = await invoke('toggle_keep_awake', { enabled: next });
      return { ok: true, active: Boolean(active), simulated: false };
    } catch (err) {
      return { ok: false, active: false, simulated: false, error: String(err || 'Could not toggle Coffee Mode.') };
    }
  }

  // Browser preview fallback using Screen Wake Lock API when available
  if (typeof navigator !== 'undefined' && navigator.wakeLock?.request) {
    try {
      if (next) {
        if (!browserWakeLock) {
          browserWakeLock = await navigator.wakeLock.request('screen');
        }
      } else if (browserWakeLock) {
        await browserWakeLock.release();
        browserWakeLock = null;
      }
    } catch {
      // Preview tabs may disallow wake lock; still track UI state cleanly
    }
  }

  return { ok: true, active: next, simulated: true };
}
