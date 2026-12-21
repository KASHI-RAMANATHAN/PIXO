import { describe, expect, it } from 'vitest';
import {
  PET_STATE_ACTIONS,
  createPetState,
  petStateReducer,
  selectPetState,
} from '../desktop/petStateMachine';
import {
  DEFAULT_MAX_QUEUED,
  createSpeechQueue,
  truncateSpeechText,
} from '../desktop/speechQueue';
import {
  LAST_POSITION_KEY,
  clampBubbleX,
  clampPetToWorkArea,
  clampPositionToMonitors,
  loadLastPosition,
  physicalRectToLogical,
  pickMonitorForPoint,
  restoreLastPosition,
  saveLastPosition,
} from '../desktop/workArea';
import { createClickThroughHysteresis, decideCollapse } from '../desktop/collapseRules';

describe('Phase 1 — single pet state machine', () => {
  it('starts idle with all inputs off', () => {
    expect(selectPetState(createPetState())).toBe('idle');
  });

  it('feeds pill-open, focus, executing and agent-state into one state', () => {
    let state = createPetState();
    state = petStateReducer(state, { type: PET_STATE_ACTIONS.SET_PILL_OPEN, value: true });
    expect(selectPetState(state)).toBe('listening');

    state = petStateReducer(state, { type: PET_STATE_ACTIONS.SET_FOCUS, value: true });
    expect(selectPetState(state)).toBe('coding');

    state = petStateReducer(state, { type: PET_STATE_ACTIONS.SET_AGENT_STATE, value: 'thinking' });
    expect(selectPetState(state)).toBe('thinking');

    state = petStateReducer(state, { type: PET_STATE_ACTIONS.START_EXECUTING });
    expect(selectPetState(state)).toBe('executing');
  });

  it('applies priority: dragged > executing > success > alert > agent > focus > coding > pill', () => {
    const state = createPetState({
      pillOpen: true,
      coding: true,
      focusActive: true,
      agentState: 'running',
      alert: true,
      success: true,
      executing: true,
      dragged: true,
    });
    expect(selectPetState(state)).toBe('dragged');
    expect(selectPetState({ ...state, dragged: false })).toBe('executing');
    expect(selectPetState({ ...state, dragged: false, executing: false })).toBe('success');
    expect(selectPetState({ ...state, dragged: false, executing: false, success: false })).toBe('alert');
    expect(
      selectPetState({ ...state, dragged: false, executing: false, success: false, alert: false })
    ).toBe('running');
    expect(
      selectPetState({
        ...state,
        dragged: false,
        executing: false,
        success: false,
        alert: false,
        agentState: 'idle',
      })
    ).toBe('coding');
  });

  it('clears transient success back to the underlying state', () => {
    let state = createPetState({ pillOpen: true });
    state = petStateReducer(state, { type: PET_STATE_ACTIONS.FLASH_SUCCESS });
    expect(selectPetState(state)).toBe('success');
    state = petStateReducer(state, { type: PET_STATE_ACTIONS.CLEAR_SUCCESS });
    expect(selectPetState(state)).toBe('listening');
  });
});

describe('Phase 1 — speech-bubble queue', () => {
  it('orders alert > say > toast and preempts lower priority', () => {
    const queue = createSpeechQueue();
    queue.enqueue({ priority: 'toast', text: 'toast first' }, 1000);
    queue.enqueue({ priority: 'say', text: 'say second' }, 1000);
    expect(queue.getActive(1001).text).toBe('say second');
    queue.enqueue({ priority: 'alert', text: 'alert third' }, 1000);
    expect(queue.getActive(1001).text).toBe('alert third');
    expect(queue.snapshot(1001).queued.map((q) => q.text)).toEqual(['say second', 'toast first']);
  });

  it('dedupes identical text and keeps the higher priority', () => {
    const queue = createSpeechQueue();
    queue.enqueue({ priority: 'toast', text: 'Saved!' }, 1000);
    const res = queue.enqueue({ priority: 'say', text: '  saved!  ' }, 1500);
    expect(res.deduped).toBe(true);
    expect(queue.snapshot(1500).size).toBe(1);
    expect(queue.getActive(1500).priority).toBe('say');
  });

  it('keeps at most 3 queued items (plus the active one)', () => {
    const queue = createSpeechQueue({ maxQueued: DEFAULT_MAX_QUEUED });
    for (let i = 0; i < 7; i += 1) {
      queue.enqueue({ priority: 'toast', text: `item ${i}` }, 1000 + i);
    }
    const snap = queue.snapshot(1001);
    expect(snap.queued.length).toBeLessThanOrEqual(3);
    expect(snap.size).toBeLessThanOrEqual(4);
  });

  it('auto-dismisses expired items after their TTL', () => {
    const queue = createSpeechQueue();
    queue.enqueue({ priority: 'say', text: 'short lived', ttlMs: 500 }, 1000);
    queue.enqueue({ priority: 'toast', text: 'next up', ttlMs: 1000 }, 1000);
    expect(queue.getActive(1200).text).toBe('short lived');
    expect(queue.getActive(1500).text).toBe('next up');
    expect(queue.getActive(2600)).toBeNull();
  });

  it('caps overly long text with an ellipsis', () => {
    const long = 'x'.repeat(400);
    const capped = truncateSpeechText(long, 80);
    expect(capped.length).toBeLessThanOrEqual(80);
    expect(capped.endsWith('…')).toBe(true);
    const queue = createSpeechQueue({ maxLength: 50 });
    queue.enqueue({ priority: 'say', text: long }, 1000);
    expect(queue.getActive(1000).text.length).toBeLessThanOrEqual(50);
  });

  it('keeps bubbles inside the viewport at both screen edges', () => {
    expect(clampBubbleX({ petX: 10, bubbleWidth: 290, viewportWidth: 800 })).toBe(12);
    expect(clampBubbleX({ petX: 795, bubbleWidth: 290, viewportWidth: 800 })).toBe(498);
    // Narrow viewport never pushes the bubble off-screen.
    expect(clampBubbleX({ petX: 100, bubbleWidth: 290, viewportWidth: 240 })).toBe(12);
  });
});

describe('Phase 1 — work-area clamping, monitors and persistence', () => {
  const primary = { id: 'primary', x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1 };
  const leftHiDpi = { id: 'left-4k', x: -2560, y: -200, width: 2560, height: 1400, scaleFactor: 2 };
  const rightSlim = { id: 'right', x: 1920, y: 0, width: 1280, height: 720, scaleFactor: 1.5 };

  it('picks the monitor that contains the pet', () => {
    expect(pickMonitorForPoint([primary, leftHiDpi, rightSlim], { x: 500, y: 500 }).id).toBe('primary');
    expect(pickMonitorForPoint([primary, leftHiDpi, rightSlim], { x: -1800, y: 100 }).id).toBe('left-4k');
    expect(pickMonitorForPoint([primary, leftHiDpi, rightSlim], { x: 2300, y: 100 }).id).toBe('right');
  });

  it('picks the nearest monitor for points in a gap', () => {
    const monitor = pickMonitorForPoint([primary, rightSlim], { x: 5000, y: 100 });
    expect(monitor.id).toBe('right');
  });

  it('clamps the pet inside each monitor work area', () => {
    // Primary: bottom-right overflow, must stay above queried work-area bottom.
    const p = clampPetToWorkArea(
      { x: 1900, y: 1100 },
      primary,
      128,
      128,
      8
    );
    expect(p.x).toBe(1920 - 8 - 64);
    expect(p.y).toBe(1040 - 8);

    // Left monitor with negative coordinates and mixed DPI metadata.
    const l = clampPetToWorkArea(
      { x: -4000, y: 5000 },
      leftHiDpi,
      128,
      128,
      8
    );
    expect(l.x).toBe(-2560 + 8 + 64);
    expect(l.y).toBe(-200 + 1400 - 8);

    // Right monitor slim work area.
    const r = clampPetToWorkArea(
      { x: 0, y: 0 },
      rightSlim,
      128,
      128,
      8
    );
    expect(r.x).toBe(1920 + 8 + 64);
    expect(r.y).toBe(8 + 128);
  });

  it('clamps relative to the monitor the pet currently sits on (multi-monitor)', () => {
    const result = clampPositionToMonitors(
      { x: 3600, y: 1000 },
      { monitors: [primary, leftHiDpi, rightSlim], petWidth: 128, petHeight: 128, margin: 8 }
    );
    expect(result.monitorId).toBe('right');
    expect(result.x).toBe(1920 + 1280 - 8 - 64);
    expect(result.y).toBe(720 - 8);
  });

  it('uses the queried work area, not an assumed taskbar height (auto-hide taskbar)', () => {
    // Visible taskbar: work area is shorter than the full screen.
    const visibleTaskbar = { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1 };
    // Auto-hide taskbar: OS reports the full screen as work area.
    const autoHide = { x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 };
    expect(clampPetToWorkArea({ x: 500, y: 2000 }, visibleTaskbar, 128, 128, 8).y).toBe(1032);
    expect(clampPetToWorkArea({ x: 500, y: 2000 }, autoHide, 128, 128, 8).y).toBe(1072);
  });

  it('converts physical monitor rects to logical units for mixed DPI', () => {
    expect(physicalRectToLogical({ x: 1920, y: 0, width: 2560, height: 1440 }, 2)).toEqual({
      x: 960,
      y: 0,
      width: 1280,
      height: 720,
      scaleFactor: 2,
    });
    expect(physicalRectToLogical({ x: 0, y: 0, width: 1920, height: 1080 }, 1.5)).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      scaleFactor: 1.5,
    });
  });

  it('persists and restores last position, re-clamping after a display change', () => {
    const store = new Map();
    const storage = {
      setItem: (key, value) => store.set(key, value),
      getItem: (key) => (store.has(key) ? store.get(key) : null),
    };
    expect(saveLastPosition({ x: 500.4, y: 900.6 }, storage)).toBe(true);
    expect(loadLastPosition(storage)).toMatchObject({ x: 500, y: 901 });
    expect(store.has(LAST_POSITION_KEY)).toBe(true);

    // Display resolution shrinks: restored position must be clamped into the new area.
    const restored = restoreLastPosition(loadLastPosition(storage), {
      area: { x: 0, y: 0, width: 1280, height: 720 },
      petWidth: 128,
      petHeight: 128,
      margin: 8,
    });
    expect(restored.x).toBe(500);
    expect(restored.y).toBe(720 - 8);

    // Invalid stored data is ignored.
    storage.setItem(LAST_POSITION_KEY, '{not json');
    expect(loadLastPosition(storage)).toBeNull();
  });
});

describe('Phase 1 — collapse decision table + click-through hysteresis', () => {
  it('blur closes the menu only and leaves the window alone', () => {
    expect(decideCollapse('blur', { menuOpen: true })).toMatchObject({
      menuOpen: false,
      menuAction: 'close',
      windowAction: 'none',
    });
    expect(decideCollapse('blur', { menuOpen: false })).toMatchObject({
      menuOpen: false,
      windowAction: 'none',
      changed: false,
    });
  });

  it('pet click opens the menu and expands the window', () => {
    expect(decideCollapse('pet-click', { menuOpen: false })).toMatchObject({
      menuOpen: true,
      windowAction: 'expand',
      changed: true,
    });
    expect(decideCollapse('pet-click', { menuOpen: true })).toMatchObject({
      menuOpen: true,
      windowAction: 'expand',
    });
  });

  it('Alt+Space toggles menu and window (expand on open, collapse on close)', () => {
    expect(decideCollapse('alt-space', { menuOpen: false })).toMatchObject({
      menuOpen: true,
      windowAction: 'expand',
    });
    expect(decideCollapse('alt-space', { menuOpen: true })).toMatchObject({
      menuOpen: false,
      windowAction: 'collapse',
    });
  });

  it('tray toggle matches Alt+Space', () => {
    expect(decideCollapse('tray', { menuOpen: false })).toMatchObject({
      menuOpen: true,
      windowAction: 'expand',
    });
    expect(decideCollapse('tray', { menuOpen: true })).toMatchObject({
      menuOpen: false,
      windowAction: 'collapse',
    });
  });

  it('click-through changes only after 2 stable samples', () => {
    const hysteresis = createClickThroughHysteresis(2);
    const changes = [];
    // First sample establishes the current value.
    expect(hysteresis.sample(false, (v) => changes.push(v))).toBe(false);
    expect(changes).toEqual([false]);

    // One flicker sample must NOT toggle click-through.
    expect(hysteresis.sample(true, (v) => changes.push(v))).toBe(false);
    expect(changes).toEqual([false]);

    // A single opposite sample resets the streak.
    expect(hysteresis.sample(false, (v) => changes.push(v))).toBe(false);
    expect(hysteresis.sample(true, (v) => changes.push(v))).toBe(false);

    // Two consecutive stable samples now switch.
    expect(hysteresis.sample(true, (v) => changes.push(v))).toBe(true);
    expect(changes).toEqual([false, true]);
    expect(hysteresis.getCurrent()).toBe(true);
  });

  it('reset applies an immediate value (used when forcing interactive mode)', () => {
    const hysteresis = createClickThroughHysteresis(2);
    hysteresis.sample(true);
    hysteresis.reset(false);
    expect(hysteresis.getCurrent()).toBe(false);
    expect(hysteresis.sample(false)).toBe(false);
  });
});
