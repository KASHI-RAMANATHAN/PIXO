// Superpower 1: System Vitals Mood Engine (0 AI tokens)
// Listens for Rust's `"system-vitals"` event (emitted every 10s by sysinfo background loop)
// with a lightweight browser-preview fallback using Battery Status API when available.

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

function getListen() {
  if (typeof window === 'undefined') return null;
  const hasCallback = typeof window.__TAURI_INTERNALS__?.transformCallback === 'function';
  const listen = window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen;
  return hasCallback && typeof listen === 'function' ? listen : null;
}

/**
 * Derives organic pet reaction mood from vitals:
 * - 'sweat' if CPU > 85% or RAM > 90%
 * - 'yawn' if battery < 15% and unplugged
 * - 'charging' when freshly plugged in
 * - 'calm' otherwise
 * @param {{ cpuPercent?: number, ramPercent?: number, batteryPercent?: number | null, isCharging?: boolean, hasBattery?: boolean, mood?: string }} vitals
 * @param {boolean | null} [prevCharging]
 */
export function deriveMoodFromVitals(vitals, prevCharging = null) {
  if (!vitals) return 'calm';
  const cpu = Number(vitals.cpuPercent) || 0;
  const ram = Number(vitals.ramPercent) || 0;
  const bat = vitals.batteryPercent == null ? null : Number(vitals.batteryPercent);
  const charging = Boolean(vitals.isCharging);
  const hasBattery = Boolean(vitals.hasBattery ?? bat !== null);

  if (cpu > 85 || ram > 90) return 'sweat';
  if (hasBattery && bat !== null && bat < 15 && !charging) return 'yawn';
  if (vitals.mood === 'charging' || (prevCharging === false && charging)) return 'charging';
  return 'calm';
}

export async function fetchSystemVitals() {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke('get_system_vitals');
      return {
        cpuPercent: Number(res?.cpuPercent) || 0,
        ramPercent: Number(res?.ramPercent) || 0,
        batteryPercent: res?.batteryPercent ?? null,
        isCharging: Boolean(res?.isCharging),
        hasBattery: Boolean(res?.hasBattery),
        mood: typeof res?.mood === 'string' ? res.mood : deriveMoodFromVitals(res),
        simulated: false,
      };
    } catch {
      // fall through
    }
  }

  let batteryPercent = null;
  let isCharging = false;
  let hasBattery = false;
  if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
    try {
      const batt = await navigator.getBattery();
      hasBattery = true;
      batteryPercent = Math.round((Number(batt.level) || 0) * 100);
      isCharging = Boolean(batt.charging);
    } catch {
      // ignore unsupported permission
    }
  }

  // Phase 7: in a browser preview (no Tauri backend), CPU and RAM are not
  // observable. We return null so the UI can show "—" instead of fake numbers.
  // The Battery Status API may still provide a real battery percent.
  const base = {
    cpuPercent: null,
    ramPercent: null,
    batteryPercent,
    isCharging,
    hasBattery,
    simulated: true,
  };
  return { ...base, mood: deriveMoodFromVitals(base) };
}

/**
 * Subscribes to `"system-vitals"` events (native Tauri) or polls browser battery every 10s.
 * @param {(vitals: { cpuPercent: number, ramPercent: number, batteryPercent: number | null, isCharging: boolean, hasBattery: boolean, mood: string }) => void} onVitals
 */
export function subscribeSystemVitals(onVitals) {
  let active = true;
  let prevCharging = null;
  let unlistenFn = null;
  let pollTimer = null;

  const emitNormalized = (raw) => {
    if (!active || !raw) return;
    const mood = deriveMoodFromVitals(raw, prevCharging);
    prevCharging = Boolean(raw.isCharging);
    onVitals({
      cpuPercent: Number(raw.cpuPercent) || 0,
      ramPercent: Number(raw.ramPercent) || 0,
      batteryPercent: raw.batteryPercent ?? null,
      isCharging: Boolean(raw.isCharging),
      hasBattery: Boolean(raw.hasBattery ?? raw.batteryPercent != null),
      mood,
    });
  };

  const listen = getListen();
  if (listen) {
    void fetchSystemVitals().then(emitNormalized);
    Promise.resolve(
      listen('system-vitals', (event) => {
        emitNormalized(event?.payload);
      })
    )
      .then((unlisten) => {
        if (!active && typeof unlisten === 'function') unlisten();
        else if (typeof unlisten === 'function') unlistenFn = unlisten;
      })
      .catch(() => {});
  } else {
    void fetchSystemVitals().then(emitNormalized);
    pollTimer = window.setInterval(() => {
      void fetchSystemVitals().then(emitNormalized);
    }, 10_000);
  }

  return () => {
    active = false;
    if (typeof unlistenFn === 'function') {
      try {
        unlistenFn();
      } catch {
        // ignore
      }
    }
    if (pollTimer !== null) window.clearInterval(pollTimer);
  };
}
