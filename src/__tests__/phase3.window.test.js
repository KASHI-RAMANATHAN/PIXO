import { describe, expect, it } from 'vitest';
import {
  clampWindowToVirtualDesktop,
  getVirtualDesktopUnion,
  isWindowVisibleOnMonitors,
  rescueWindowPosition,
} from '../desktop/workArea';
import {
  beginPetDrag,
  endPetDrag,
  getAllMonitors,
  getFullscreenStatus,
  movePetWindow,
  updatePetDrag,
} from '../desktop/tauriBridge';

const DUAL_MONITORS = [
  {
    id: 'left',
    x: -1920,
    y: 0,
    width: 1920,
    height: 1032,
    scaleFactor: 1,
    isPrimary: false,
  },
  {
    id: 'primary',
    x: 0,
    y: 0,
    width: 1920,
    height: 1032,
    scaleFactor: 1,
    isPrimary: true,
  },
];

const PET_SIZE = { width: 130, height: 150 };

describe('Phase 3 virtual desktop & multi-monitor geometry (JS unit tests)', () => {
  it('computes virtual desktop union including negative monitor coordinates', () => {
    const union = getVirtualDesktopUnion(DUAL_MONITORS);
    expect(union).toEqual({ x: -1920, y: 0, width: 3840, height: 1032 });
  });

  it('allows free placement on negative-coordinate secondary monitor and across seams', () => {
    expect(clampWindowToVirtualDesktop({ x: -900, y: 400 }, PET_SIZE, DUAL_MONITORS)).toEqual({
      x: -900,
      y: 400,
    });
    expect(clampWindowToVirtualDesktop({ x: -65, y: 500 }, PET_SIZE, DUAL_MONITORS)).toEqual({
      x: -65,
      y: 500,
    });
  });

  it('preserves valid position when display resolution shrinks', () => {
    const shrunk = [{ id: 'primary', x: 0, y: 0, width: 1280, height: 700, scaleFactor: 1, isPrimary: true }];
    expect(rescueWindowPosition({ x: 350, y: 280 }, PET_SIZE, shrunk)).toEqual({ x: 350, y: 280 });
  });

  it('rescues stranded window when its monitor is disconnected', () => {
    const single = [{ id: 'primary', x: 0, y: 0, width: 1920, height: 1032, scaleFactor: 1, isPrimary: true }];
    const rescued = rescueWindowPosition({ x: 2600, y: 400 }, PET_SIZE, single);
    expect(isWindowVisibleOnMonitors(rescued, PET_SIZE, single)).toBe(true);
    expect(rescued.x).toBeLessThanOrEqual(1920 - PET_SIZE.width);
  });

  it('rescues invalid/missing position to primary bottom-right corner', () => {
    const single = [{ id: 'primary', x: 0, y: 0, width: 1920, height: 1032, scaleFactor: 1, isPrimary: true }];
    const rescued = rescueWindowPosition({ x: Number.NaN, y: 0 }, PET_SIZE, single);
    expect(rescued).toEqual({ x: 1920 - 130 - 24, y: 1032 - 150 - 8 });
  });

  it('prevents stranding in L-shaped dead zones between mismatched monitors', () => {
    const mismatched = [
      { id: 'primary', x: 0, y: 0, width: 1920, height: 1032, scaleFactor: 1, isPrimary: true },
      { id: 'small-right', x: 1920, y: 0, width: 1280, height: 680, scaleFactor: 1, isPrimary: false },
    ];
    const clamped = clampWindowToVirtualDesktop({ x: 2200, y: 900 }, PET_SIZE, mismatched);
    expect(isWindowVisibleOnMonitors(clamped, PET_SIZE, mismatched)).toBe(true);
  });

  it('provides safe browser fallbacks for native Phase 3 IPC helpers', async () => {
    const prev = window.__TAURI_INTERNALS__;
    delete window.__TAURI_INTERNALS__;
    try {
      const monitors = await getAllMonitors();
      expect(Array.isArray(monitors)).toBe(true);
      expect(monitors.length).toBeGreaterThanOrEqual(1);
      expect(await movePetWindow(120, 240)).toEqual({ ok: true, simulated: true, x: 120, y: 240 });
      expect(await beginPetDrag()).toBeNull();
      expect(await updatePetDrag()).toBeNull();
      expect(await endPetDrag()).toBeNull();
      expect(await getFullscreenStatus()).toEqual({ active: false, hiddenByFullscreen: false });
    } finally {
      window.__TAURI_INTERNALS__ = prev;
    }
  });
});
