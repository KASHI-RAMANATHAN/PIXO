// Module 4: Auto-Mute on Call (call_watchdog)
// Detects Zoom, Google Meet, Microsoft Teams, or Discord activity and pauses
// Web Audio brown-noise/rain/lo-fi soundscapes so audio never bleeds into the mic.

const CALL_APP_PATTERNS = [
  { label: 'Google Meet', re: /meet\.google\.com|google meet|\bmeet\s*-\s*/i },
  { label: 'Zoom', re: /\bzoom\b|caphost/i },
  { label: 'Microsoft Teams', re: /microsoft teams|\bteams\b|ms-teams/i },
  { label: 'Discord', re: /\bdiscord\b/i },
];

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

export function detectCallFromText(text) {
  const str = String(text || '');
  if (!str) return null;
  for (const entry of CALL_APP_PATTERNS) {
    if (entry.re.test(str)) return entry.label;
  }
  return null;
}

/**
 * Checks whether Zoom, Meet, Teams, or Discord is active / in a call.
 */
export async function checkCallStatus() {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke('check_call_active');
      return {
        inCall: Boolean(res?.inCall),
        appName: typeof res?.appName === 'string' ? res.appName : '',
        activeApp: typeof res?.activeApp === 'string' ? res.activeApp : '',
        windowTitle: typeof res?.windowTitle === 'string' ? res.windowTitle : '',
      };
    } catch {
      // fall through
    }
  }

  // Browser fallback: inspect document title or mediaDevices active audio inputs
  if (typeof document !== 'undefined') {
    const label = detectCallFromText(document.title);
    if (label) {
      return { inCall: true, appName: label, activeApp: 'Browser', windowTitle: document.title };
    }
  }

  return { inCall: false, appName: '', activeApp: '', windowTitle: '' };
}

/**
 * Stateful watchdog helper wrapping soundSynth so brown noise / rain automatically
 * mute when a call starts and resume cleanly when the call ends.
 */
export function createCallWatchdog(soundSynth) {
  let mutedForCall = false;
  let lastAppName = '';

  return {
    applyCallStatus(inCall, appName = '') {
      const active = Boolean(inCall);
      if (active) {
        lastAppName = appName || 'Call';
        if (!mutedForCall) {
          mutedForCall = true;
          soundSynth.setMuted(true);
        }
        return { onAir: true, appName: lastAppName, changedToOnAir: true };
      }

      if (mutedForCall) {
        mutedForCall = false;
        soundSynth.setMuted(false);
        const endedApp = lastAppName;
        lastAppName = '';
        return { onAir: false, appName: '', endedApp, changedToIdle: true };
      }

      return { onAir: false, appName: '' };
    },
    isMutedForCall() {
      return mutedForCall;
    },
    reset() {
      if (mutedForCall) {
        mutedForCall = false;
        soundSynth.setMuted(false);
      }
      lastAppName = '';
    },
  };
}
