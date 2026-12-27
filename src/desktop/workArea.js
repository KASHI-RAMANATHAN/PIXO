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

/**
 * Computes the bounding union of all connected monitors (handles negative coords).
 */
export function getVirtualDesktopUnion(monitors = []) {
  const areas = monitors.map((m, i) => normalizeWorkArea(m, `display-${i}`)).filter(Boolean);
  if (areas.length === 0) return null;
  let minX = areas[0].x;
  let minY = areas[0].y;
  let maxX = areas[0].x + areas[0].width;
  let maxY = areas[0].y + areas[0].height;
  for (let i = 1; i < areas.length; i += 1) {
    const a = areas[i];
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x + a.width > maxX) maxX = a.x + a.width;
    if (a.y + a.height > maxY) maxY = a.y + a.height;
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

/**
 * Returns true if a window rect at `(pos.x, pos.y)` with `(size.width, size.height)`
 * overlaps at least one monitor work area by `minOverlap` pixels on each axis.
 */
export function isWindowVisibleOnMonitors(pos, size, monitors = [], minOverlap = 40) {
  if (!pos || !size || !Array.isArray(monitors) || monitors.length === 0) return false;
  const x = Number(pos.x);
  const y = Number(pos.y);
  const w = Number(size.width);
  const h = Number(size.height);
  if (!Number.isFinite(x) || !Number.isFinite(y) || w <= 0 || h <= 0) return false;
  const minW = Math.min(Math.max(1, minOverlap), w);
  const minH = Math.min(Math.max(1, minOverlap), h);
  const minArea = minW * minH;
  return monitors.some((raw, idx) => {
    const a = normalizeWorkArea(raw, `display-${idx}`);
    if (!a) return false;
    const ix1 = Math.max(x, a.x);
    const iy1 = Math.max(y, a.y);
    const ix2 = Math.min(x + w, a.x + a.width);
    const iy2 = Math.min(y + h, a.y + a.height);
    if (ix2 <= ix1 || iy2 <= iy1) return false;
    return (ix2 - ix1) * (iy2 - iy1) >= minArea;
  });
}

/**
 * Allows free placement across the entire virtual desktop (including seams and negative
 * coordinates), clamping into the nearest monitor only if the window leaves all monitors.
 */
export function clampWindowToVirtualDesktop(pos, size, monitors = [], minOverlap = 40) {
  const x = Number(pos?.x ?? 0);
  const y = Number(pos?.y ?? 0);
  const w = Math.max(1, Number(size?.width ?? 130));
  const h = Math.max(1, Number(size?.height ?? 150));
  if (!Array.isArray(monitors) || monitors.length === 0) {
    return { x, y };
  }
  if (isWindowVisibleOnMonitors({ x, y }, { width: w, height: h }, monitors, minOverlap)) {
    return { x, y };
  }
  const nearest = pickMonitorForPoint(monitors, { x: x + w / 2, y: y + h / 2 });
  if (!nearest) return { x, y };
  const maxX = Math.max(nearest.x, nearest.x + nearest.width - w);
  const maxY = Math.max(nearest.y, nearest.y + nearest.height - h);
  return {
    x: Math.max(nearest.x, Math.min(maxX, x)),
    y: Math.max(nearest.y, Math.min(maxY, y)),
  };
}

/**
 * Preserves valid positions after monitor/resolution changes; rescues only invalid ones.
 */
export function rescueWindowPosition(pos, size, monitors = [], minOverlap = 40) {
  if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) {
    const primary = monitors.find((m) => m?.isPrimary) || monitors[0];
    const area = normalizeWorkArea(primary);
    if (!area) return { x: 0, y: 0 };
    const w = Math.max(1, Number(size?.width ?? 130));
    const h = Math.max(1, Number(size?.height ?? 150));
    return {
      x: Math.max(area.x, area.x + area.width - w - 24),
      y: Math.max(area.y, area.y + area.height - h - 8),
    };
  }
  return clampWindowToVirtualDesktop(pos, size, monitors, minOverlap);
}

