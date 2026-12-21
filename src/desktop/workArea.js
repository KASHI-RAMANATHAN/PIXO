// Per-monitor work-area geometry, bubble placement and position persistence.
// Work areas come from the OS monitor work_area (so auto-hide taskbars and
// mixed-DPI monitors are respected without hard-coded taskbar heights).

export const LAST_POSITION_KEY = 'deskpet_last_position_v1';

export function physicalRectToLogical(rect, scaleFactor) {
  const scale = Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  const x = Number(rect?.x ?? 0);
  const y = Number(rect?.y ?? 0);
  const width = Number(rect?.width ?? 0);
  const height = Number(rect?.height ?? 0);
  return {
    x: x / scale,
    y: y / scale,
    width: width / scale,
    height: height / scale,
    scaleFactor: scale,
  };
}

export function normalizeWorkArea(area, fallbackId = 'display') {
  if (!area) return null;
  const x = Number(area.x ?? 0);
  const y = Number(area.y ?? 0);
  const width = Math.max(0, Number(area.width ?? 0));
  const height = Math.max(0, Number(area.height ?? 0));
  const scaleFactor = Number(area.scaleFactor ?? area.scale_factor ?? 1) || 1;
  return {
    id: String(area.id ?? area.name ?? fallbackId),
    x,
    y,
    width,
    height,
    scaleFactor,
  };
}

export function isPointInArea(point, area) {
  if (!point || !area) return false;
  const x = Number(point.x);
  const y = Number(point.y);
  return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
}

function distanceSqToArea(point, area) {
  const x = Number(point?.x ?? 0);
  const y = Number(point?.y ?? 0);
  const dx = x < area.x ? area.x - x : x > area.x + area.width ? x - (area.x + area.width) : 0;
  const dy = y < area.y ? area.y - y : y > area.y + area.height ? y - (area.y + area.height) : 0;
  return dx * dx + dy * dy;
}

export function pickMonitorForPoint(monitors = [], point = { x: 0, y: 0 }) {
  const areas = monitors.map((m, i) => normalizeWorkArea(m, `display-${i}`)).filter(Boolean);
  if (areas.length === 0) return null;
  const containing = areas.find((area) => isPointInArea(point, area));
  if (containing) return containing;
  let best = areas[0];
  let bestDistance = distanceSqToArea(point, best);
  for (let i = 1; i < areas.length; i += 1) {
    const distance = distanceSqToArea(point, areas[i]);
    if (distance < bestDistance) {
      best = areas[i];
      bestDistance = distance;
    }
  }
  return best;
}

// Clamp a pet whose origin is bottom-center: box is
// [x - petWidth/2, x + petWidth/2] x [y - petHeight, y].
export function clampPetToWorkArea(position, area, petWidth = 128, petHeight = 128, margin = 0) {
  const normalizedArea = normalizeWorkArea(area) ?? { x: 0, y: 0, width: 0, height: 0 };
  const pw = Math.max(0, Number(petWidth) || 0);
  const ph = Math.max(0, Number(petHeight) || 0);
  const inset = Math.max(0, Number(margin) || 0);
  const halfWidth = pw / 2;
  const minX = normalizedArea.x + inset + halfWidth;
  const maxX = normalizedArea.x + normalizedArea.width - inset - halfWidth;
  const minY = normalizedArea.y + inset + ph;
  const maxY = normalizedArea.y + normalizedArea.height - inset;
  const rawX = Number(position?.x ?? 0);
  const rawY = Number(position?.y ?? 0);
  return {
    x: minX > maxX ? normalizedArea.x + normalizedArea.width / 2 : Math.max(minX, Math.min(maxX, rawX)),
    y: minY > maxY ? normalizedArea.y + normalizedArea.height / 2 : Math.max(minY, Math.min(maxY, rawY)),
  };
}

export function clampPositionToMonitors(position, options = {}) {
  const {
    monitors = [],
    petWidth = 128,
    petHeight = 128,
    margin = 0,
  } = options;
  const centerPoint = {
    x: Number(position?.x ?? 0),
    y: Number(position?.y ?? 0) - petHeight / 2,
  };
  const monitor = pickMonitorForPoint(monitors, centerPoint);
  if (!monitor) {
    return { x: Number(position?.x ?? 0), y: Number(position?.y ?? 0), monitorId: null };
  }
  const clamped = clampPetToWorkArea(position, monitor, petWidth, petHeight, margin);
  return { ...clamped, monitorId: monitor.id };
}

// Keep a speech bubble horizontally inside the viewport, centered near the pet.
export function clampBubbleX({ petX, bubbleWidth, viewportWidth, margin = 12 }) {
  const viewW = Math.max(0, Number(viewportWidth) || 0);
  const gap = Math.max(0, Number(margin) || 12);
  const maxBubbleWidth = Math.max(0, viewW - gap * 2);
  const width = Math.min(Math.max(0, Number(bubbleWidth) || 0), maxBubbleWidth);
  const rawLeft = Number(petX ?? 0) - width / 2;
  const maxLeft = Math.max(gap, viewW - width - gap);
  return Math.round(Math.max(gap, Math.min(maxLeft, rawLeft)));
}

function getDefaultStorage() {
  try {
    return typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function saveLastPosition(position, storage = getDefaultStorage()) {
  if (!position) return false;
  const x = Number(position.x);
  const y = Number(position.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(
      LAST_POSITION_KEY,
      JSON.stringify({
        x: Math.round(x),
        y: Math.round(y),
        monitorId: position.monitorId ?? null,
        savedAt: Date.now(),
      })
    );
    return true;
  } catch {
    return false;
  }
}

export function loadLastPosition(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(LAST_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const x = Number(parsed?.x);
    const y = Number(parsed?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      x,
      y,
      monitorId: parsed?.monitorId ?? null,
    };
  } catch {
    return null;
  }
}

export function restoreLastPosition(saved, options = {}) {
  if (!saved) return null;
  const {
    monitors = [],
    area = null,
    petWidth = 128,
    petHeight = 128,
    margin = 0,
  } = options;
  if (monitors.length > 0) {
    return clampPositionToMonitors(saved, { monitors, petWidth, petHeight, margin });
  }
  if (area) {
    const clamped = clampPetToWorkArea(saved, area, petWidth, petHeight, margin);
    return { ...clamped, monitorId: normalizeWorkArea(area)?.id ?? null };
  }
  return { x: Number(saved.x), y: Number(saved.y), monitorId: saved.monitorId ?? null };
}
