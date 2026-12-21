// Wall-clock-deadline focus timer helpers.
// The remaining time always comes from a deadline timestamp, not from interval counting.
// A large wall-vs-monotonic mismatch (manual clock change) shifts the deadline so the
// countdown keeps the same real remaining time. Suspend/resume re-reads the deadline.

export function remainingSeconds(deadlineMs, nowMs) {
  if (!Number.isFinite(deadlineMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

export function createCountdownClock({
  now = () => Date.now(),
  monotonic = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now(),
} = {}) {
  let deadlineMs = null;
  let lastWall = now();
  let lastMono = monotonic();

  const syncClockChange = () => {
    const wall = now();
    const mono = monotonic();
    const wallDelta = wall - lastWall;
    const monoDelta = mono - lastMono;
    if (
      deadlineMs !== null &&
      Math.abs(wallDelta) > 2000 &&
      Math.abs(wallDelta - monoDelta) > 2000 &&
      Math.abs(monoDelta) < 5000
    ) {
      // The OS clock jumped while the app was awake. Shift the deadline by the jump
      // so the real-time countdown does not grow or shrink.
      deadlineMs += wallDelta - monoDelta;
    }
    lastWall = wall;
    lastMono = mono;
    return wall;
  };

  return {
    start(durationSec) {
      lastWall = now();
      lastMono = monotonic();
      deadlineMs = lastWall + Math.max(0, Number(durationSec) || 0) * 1000;
      return deadlineMs;
    },
    stop() {
      deadlineMs = null;
    },
    isActive() {
      return deadlineMs !== null;
    },
    tick() {
      const wall = syncClockChange();
      if (deadlineMs === null) return null;
      return remainingSeconds(deadlineMs, wall);
    },
    remaining() {
      if (deadlineMs === null) return null;
      return remainingSeconds(deadlineMs, now());
    },
    realign() {
      // Called after resume/visibility change: resync baseline and recompute.
      lastWall = now();
      lastMono = monotonic();
      return deadlineMs === null ? null : remainingSeconds(deadlineMs, lastWall);
    },
  };
}

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function previousLocalDateKey(date = new Date()) {
  const prev = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  return localDateKey(prev);
}

export function loadLocalFocusStreak(storage, key, nowDate = new Date()) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return { count: 0, lastDate: '' };
    if (raw.trim().startsWith('{')) {
      const data = JSON.parse(raw);
      const count = Number(data?.count);
      const lastDate = typeof data?.lastDate === 'string' ? data.lastDate : '';
      if (!Number.isFinite(count) || count < 0) return { count: 0, lastDate: '' };
      if (lastDate && lastDate !== localDateKey(nowDate) && lastDate !== previousLocalDateKey(nowDate)) {
        return { count: 0, lastDate };
      }
      return { count: Math.floor(count), lastDate };
    }
    // Legacy numeric streak value: keep it, but move to the dated format.
    const num = Number(raw);
    return { count: Number.isFinite(num) && num > 0 ? Math.floor(num) : 0, lastDate: '' };
  } catch {
    return { count: 0, lastDate: '' };
  }
}

export function recordLocalFocusStreak(storage, key, current, nowDate = new Date()) {
  const today = localDateKey(nowDate);
  const yKey = previousLocalDateKey(nowDate);
  const lastDate = typeof current?.lastDate === 'string' ? current.lastDate : '';
  let count = Number(current?.count) || 0;
  if (lastDate === today) {
    return { count, lastDate: today };
  }
  count = lastDate === yKey ? count + 1 : 1;
  const next = { count, lastDate: today };
  try {
    storage?.setItem(key, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
