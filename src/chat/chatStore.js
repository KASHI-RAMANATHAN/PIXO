// Chat session store: message feed, per-message status, cancel/retry, persistence.
// UI-agnostic so the React layer only subscribes and renders.

export const CHAT_STORAGE_KEY = 'deskpet_chat_history_v1';
export const CHAT_HISTORY_LIMIT = 60;
export const CHAT_MAX_TEXT_LENGTH = 24000;

export const CHAT_STATUS = Object.freeze({
  QUEUED: 'queued',
  STREAMING: 'streaming',
  DONE: 'done',
  ERROR: 'error',
});

export const CHAT_ROLES = Object.freeze({
  USER: 'user',
  ASSISTANT: 'assistant',
});

const VALID_STATUS = new Set(Object.values(CHAT_STATUS));

function defaultStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readStorage(storage, key) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorage(storage, key, value) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota and privacy-mode errors.
  }
}

function normalizeStoredMessage(raw, index, nowFn) {
  if (!raw || typeof raw !== 'object') return null;
  const role = raw.role === CHAT_ROLES.ASSISTANT
    ? CHAT_ROLES.ASSISTANT
    : raw.role === CHAT_ROLES.USER
      ? CHAT_ROLES.USER
      : null;
  if (!role) return null;

  const content = typeof raw.content === 'string' ? raw.content : '';
  let status = VALID_STATUS.has(raw.status) ? raw.status : CHAT_STATUS.DONE;
  let error = typeof raw.error === 'string' ? raw.error : '';
  let cancelled = Boolean(raw.cancelled);

  if (role === CHAT_ROLES.USER) {
    status = CHAT_STATUS.DONE;
  } else if (status === CHAT_STATUS.QUEUED || status === CHAT_STATUS.STREAMING) {
    // A reload interrupted the request. Keep the partial text and allow retry.
    status = CHAT_STATUS.ERROR;
    if (!error) error = 'Interrupted before completion.';
    cancelled = true;
  }

  const createdRaw = Number(raw.createdAt);
  const updatedRaw = Number(raw.updatedAt);
  const createdAt = Number.isFinite(createdRaw) ? createdRaw : nowFn();
  const updatedAt = Number.isFinite(updatedRaw) ? updatedRaw : createdAt;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id
    : `restored_${index}_${createdAt}`;

  const message = {
    id,
    role,
    content,
    status,
    createdAt,
    updatedAt,
  };
  if (error) message.error = error;
  if (cancelled) message.cancelled = true;
  return message;
}

export function loadChatHistory(
  storage = defaultStorage(),
  storageKey = CHAT_STORAGE_KEY,
  maxMessages = CHAT_HISTORY_LIMIT,
  nowFn = () => Date.now()
) {
  const stored = readStorage(storage, storageKey);
  const rawMessages = Array.isArray(stored)
    ? stored
    : Array.isArray(stored?.messages)
      ? stored.messages
      : [];
  const limit = Math.max(1, Math.floor(Number(maxMessages) || CHAT_HISTORY_LIMIT));
  const normalized = rawMessages
    .map((raw, index) => normalizeStoredMessage(raw, index, nowFn))
    .filter(Boolean);
  // Cap only returned messages; the store slices again before writing.
  return normalized.slice(-limit).map((message) => ({
    ...message,
    content: message.content.slice(0, CHAT_MAX_TEXT_LENGTH),
  }));
}

function extractTransportText(result) {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object') {
    if (typeof result.text === 'string') return result.text;
    if (typeof result.reply === 'string') return result.reply;
  }
  return '';
}

function errorMessage(err) {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  return 'Could not complete that message.';
}

export function isChatMessageActive(message) {
  return Boolean(
    message &&
      message.role === CHAT_ROLES.ASSISTANT &&
      (message.status === CHAT_STATUS.QUEUED || message.status === CHAT_STATUS.STREAMING)
  );
}

export function selectChatBusy(snapshot) {
  if (!snapshot) return false;
  if (snapshot.activeId) return true;
  return Array.isArray(snapshot.messages) && snapshot.messages.some(isChatMessageActive);
}

export function createChatStore(options = {}) {
  const {
    storage = defaultStorage(),
    storageKey = CHAT_STORAGE_KEY,
    maxMessages = CHAT_HISTORY_LIMIT,
    maxTextLength = CHAT_MAX_TEXT_LENGTH,
    transport = null,
    idFactory = null,
    now = () => Date.now(),
  } = options;

  const limit = Math.max(2, Math.floor(Number(maxMessages) || CHAT_HISTORY_LIMIT));
  const textLimit = Math.max(64, Math.floor(Number(maxTextLength) || CHAT_MAX_TEXT_LENGTH));

  let state = {
    messages: loadChatHistory(storage, storageKey, limit, now),
    activeId: null,
  };
  let disposed = false;
  let processing = false;
  let idCounter = 0;

  const listeners = new Set();
  const controllers = new Map();
  const queue = [];

  function nextId(role) {
    idCounter += 1;
    if (typeof idFactory === 'function') {
      const custom = idFactory(role, idCounter);
      if (custom) return String(custom);
    }
    return `${role}_${now()}_${idCounter}`;
  }

  function persist() {
    const capped = state.messages.slice(-limit).map((message) => {
      const stored = {
        id: message.id,
        role: message.role,
        content: String(message.content || '').slice(0, textLimit),
        status: message.status,
        createdAt: message.createdAt,
        updatedAt: message.updatedAt,
      };
      if (message.error) stored.error = message.error;
      if (message.cancelled) stored.cancelled = true;
      return stored;
    });
    writeStorage(storage, storageKey, { version: 1, messages: capped });
  }

  function emit() {
    persist();
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function commit(nextMessages, activeId = state.activeId) {
    state = {
      messages: nextMessages.length > limit ? nextMessages.slice(-limit) : nextMessages,
      activeId,
    };
    emit();
  }

  function findMessage(id) {
    return state.messages.find((message) => message.id === id) || null;
  }

  function patchMessage(id, patch, activeId = state.activeId) {
    let changed = false;
    const next = state.messages.map((message) => {
      if (message.id !== id) return message;
      changed = true;
      const updated = { ...message, ...patch, updatedAt: now() };
      if (patch.error === undefined) delete updated.error;
      if (patch.cancelled === undefined) delete updated.cancelled;
      if (typeof updated.content === 'string') {
        updated.content = updated.content.slice(0, textLimit);
      }
      return updated;
    });
    if (!changed) return;
    commit(next, activeId);
  }

  async function runAssistant(messageId) {
    const index = state.messages.findIndex((message) => message.id === messageId);
    const assistant = index >= 0 ? state.messages[index] : null;
    if (!assistant || assistant.role !== CHAT_ROLES.ASSISTANT) return;
    if (assistant.status !== CHAT_STATUS.QUEUED) return;

    const contextMessages = state.messages
      .slice(0, index)
      .filter(
        (message) =>
          message.role === CHAT_ROLES.USER ||
          (message.role === CHAT_ROLES.ASSISTANT &&
            message.status === CHAT_STATUS.DONE &&
            message.content.trim())
      )
      .map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        status: message.status,
      }));
    const userMessage = [...contextMessages].reverse().find((m) => m.role === CHAT_ROLES.USER);

    if (!userMessage || typeof transport !== 'function') {
      patchMessage(
        messageId,
        {
          status: CHAT_STATUS.ERROR,
          error: typeof transport === 'function' ? 'No user message to send.' : 'Chat is not connected.',
          cancelled: false,
        },
        state.activeId === messageId ? null : state.activeId
      );
      return;
    }

    const controller = new AbortController();
    controllers.set(messageId, controller);
    const { signal } = controller;
    let accumulated = '';

    patchMessage(
      messageId,
      {
        content: '',
        status: CHAT_STATUS.STREAMING,
        error: undefined,
        cancelled: undefined,
      },
      messageId
    );

    const onDelta = (delta) => {
      if (signal.aborted || delta === undefined || delta === null) return;
      const text = String(delta);
      if (!text) return;
      accumulated = `${accumulated}${text}`.slice(0, textLimit);
      const current = findMessage(messageId);
      if (!current || current.status !== CHAT_STATUS.STREAMING) return;
      patchMessage(messageId, { content: accumulated }, state.activeId);
    };

    let result;
    let failure = null;
    try {
      result = await transport({
        messageId,
        prompt: userMessage.content,
        messages: contextMessages,
        signal,
        onDelta,
      });
    } catch (err) {
      failure = err;
    }

    controllers.delete(messageId);

    if (signal.aborted) {
      // cancel() already set the cancelled/error state; keep any partial text.
      if (state.activeId === messageId) {
        const current = findMessage(messageId);
        if (current && current.status === CHAT_STATUS.STREAMING) {
          patchMessage(
            messageId,
            { status: CHAT_STATUS.ERROR, error: 'Cancelled.', cancelled: true },
            null
          );
        } else {
          commit(state.messages, null);
        }
      }
      return;
    }

    if (failure) {
      patchMessage(
        messageId,
        {
          status: CHAT_STATUS.ERROR,
          error: errorMessage(failure),
          cancelled: false,
        },
        state.activeId === messageId ? null : state.activeId
      );
      return;
    }

    const finalText = extractTransportText(result).slice(0, textLimit);
    const content = (accumulated || finalText).trim()
      ? accumulated || finalText
      : '';
    if (!content.trim()) {
      patchMessage(
        messageId,
        {
          status: CHAT_STATUS.ERROR,
          error: 'The assistant returned an empty response.',
          cancelled: false,
        },
        state.activeId === messageId ? null : state.activeId
      );
      return;
    }

    patchMessage(
      messageId,
      {
        content,
        status: CHAT_STATUS.DONE,
        error: undefined,
        cancelled: undefined,
      },
      state.activeId === messageId ? null : state.activeId
    );
  }

  async function processQueue() {
    if (processing || disposed) return;
    processing = true;
    try {
      while (!disposed && queue.length > 0) {
        const nextIdToRun = queue.shift();
        const message = findMessage(nextIdToRun);
        if (!message || message.status !== CHAT_STATUS.QUEUED) continue;
        await runAssistant(nextIdToRun);
      }
    } finally {
      processing = false;
      if (!disposed && queue.length > 0) {
        scheduleQueue();
      }
    }
  }

  function scheduleQueue() {
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(() => void processQueue());
      return;
    }
    void Promise.resolve().then(() => processQueue());
  }

  function send(text) {
    if (disposed) return null;
    const content = String(text ?? '').trim().slice(0, textLimit);
    if (!content) return null;

    const timestamp = now();
    const userMessage = {
      id: nextId(CHAT_ROLES.USER),
      role: CHAT_ROLES.USER,
      content,
      status: CHAT_STATUS.DONE,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const assistantMessage = {
      id: nextId(CHAT_ROLES.ASSISTANT),
      role: CHAT_ROLES.ASSISTANT,
      content: '',
      status: CHAT_STATUS.QUEUED,
      createdAt: timestamp + 1,
      updatedAt: timestamp + 1,
    };

    queue.push(assistantMessage.id);
    commit([...state.messages, userMessage, assistantMessage], state.activeId);
    scheduleQueue();
    return { userMessage, assistantMessage };
  }

  function cancel(targetId) {
    if (disposed) return false;
    let id = targetId;
    if (!id) {
      id = state.activeId;
    }
    if (!id) {
      const firstQueued = state.messages.find(
        (message) =>
          message.role === CHAT_ROLES.ASSISTANT && message.status === CHAT_STATUS.QUEUED
      );
      if (!firstQueued) return false;
      id = firstQueued.id;
    }

    const message = findMessage(id);
    if (
      !message ||
      message.role !== CHAT_ROLES.ASSISTANT ||
      (message.status !== CHAT_STATUS.STREAMING && message.status !== CHAT_STATUS.QUEUED)
    ) {
      return false;
    }

    const queueIndex = queue.indexOf(id);
    if (queueIndex >= 0) queue.splice(queueIndex, 1);

    const controller = controllers.get(id);
    if (controller && !controller.signal.aborted) controller.abort();
    controllers.delete(id);

    patchMessage(
      id,
      {
        status: CHAT_STATUS.ERROR,
        error: 'Cancelled.',
        cancelled: true,
      },
      state.activeId === id ? null : state.activeId
    );
    return true;
  }

  function retry(targetId) {
    if (disposed) return false;
    let message = findMessage(targetId);
    if (message && message.role === CHAT_ROLES.USER) {
      const index = state.messages.findIndex((item) => item.id === targetId);
      message =
        state.messages
          .slice(index + 1)
          .find((item) => item.role === CHAT_ROLES.ASSISTANT) || null;
    }
    if (
      !message ||
      message.role !== CHAT_ROLES.ASSISTANT ||
      message.status !== CHAT_STATUS.ERROR
    ) {
      return false;
    }

    if (!queue.includes(message.id)) queue.push(message.id);
    patchMessage(message.id, {
      content: '',
      status: CHAT_STATUS.QUEUED,
      error: undefined,
      cancelled: undefined,
    });
    scheduleQueue();
    return true;
  }

  function clear() {
    for (const controller of controllers.values()) {
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
    }
    controllers.clear();
    queue.length = 0;
    commit([], null);
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getSnapshot() {
    return state;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const controller of controllers.values()) {
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
    }
    controllers.clear();
    queue.length = 0;
    listeners.clear();
  }

  return {
    getSnapshot,
    subscribe,
    send,
    cancel,
    retry,
    clear,
    dispose,
  };
}
