// Single source of truth for the desktop pet's visible state.
// Agent state, focus mode, command pill, execution, coding, dragging and alerts
// all feed this reducer. App.tsx reads the derived `petState` from here.

export const AGENT_STATES = ['idle', 'thinking', 'running', 'editing', 'review', 'failed', 'success'];

export const PET_STATE_ACTIONS = {
  SET_AGENT_STATE: 'SET_AGENT_STATE',
  SET_PILL_OPEN: 'SET_PILL_OPEN',
  TOGGLE_PILL: 'TOGGLE_PILL',
  SET_FOCUS: 'SET_FOCUS',
  START_EXECUTING: 'START_EXECUTING',
  STOP_EXECUTING: 'STOP_EXECUTING',
  FLASH_SUCCESS: 'FLASH_SUCCESS',
  CLEAR_SUCCESS: 'CLEAR_SUCCESS',
  SET_DRAGGED: 'SET_DRAGGED',
  SET_CODING: 'SET_CODING',
  SET_ALERT: 'SET_ALERT',
};

export function createPetState(overrides = {}) {
  return {
    agentState: 'idle',
    focusActive: false,
    pillOpen: false,
    executing: false,
    coding: false,
    dragged: false,
    alert: false,
    success: false,
    ...overrides,
  };
}

export function petStateReducer(state, action) {
  switch (action?.type) {
    case PET_STATE_ACTIONS.SET_AGENT_STATE: {
      const value = AGENT_STATES.includes(action.value) ? action.value : 'idle';
      return { ...state, agentState: value };
    }
    case PET_STATE_ACTIONS.SET_PILL_OPEN:
      return { ...state, pillOpen: Boolean(action.value) };
    case PET_STATE_ACTIONS.TOGGLE_PILL:
      return { ...state, pillOpen: !state.pillOpen };
    case PET_STATE_ACTIONS.SET_FOCUS:
      return { ...state, focusActive: Boolean(action.value) };
    case PET_STATE_ACTIONS.START_EXECUTING:
      return { ...state, executing: true, success: false };
    case PET_STATE_ACTIONS.STOP_EXECUTING:
      return { ...state, executing: false };
    case PET_STATE_ACTIONS.FLASH_SUCCESS:
      return { ...state, success: true, executing: false };
    case PET_STATE_ACTIONS.CLEAR_SUCCESS:
      return { ...state, success: false };
    case PET_STATE_ACTIONS.SET_DRAGGED:
      return { ...state, dragged: Boolean(action.value) };
    case PET_STATE_ACTIONS.SET_CODING:
      return { ...state, coding: Boolean(action.value) };
    case PET_STATE_ACTIONS.SET_ALERT:
      return { ...state, alert: Boolean(action.value) };
    default:
      return state;
  }
}

// Priority order: drag/success/alert are immediate feedback; execution beats
// background agent activity; agent activity beats focus; focus beats pill.
export function selectPetState(state) {
  if (!state) return 'idle';
  if (state.dragged) return 'dragged';
  if (state.executing) return 'executing';
  if (state.success) return 'success';
  if (state.alert) return 'alert';
  if (state.agentState && state.agentState !== 'idle') {
    return state.agentState;
  }
  if (state.focusActive) return 'coding';
  if (state.coding) return 'coding';
  if (state.pillOpen) return 'listening';
  return 'idle';
}
