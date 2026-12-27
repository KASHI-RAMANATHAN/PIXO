// Local conversation state and task history for PIXO's online agent.
// Resolves follow-ups ("save that", "open the file you created", "change the
// previous version") by keeping compact task state on the machine only.

export const AGENT_STATE_STORAGE_KEY = 'pixo_agent_state_v1';
export const MAX_AGENT_TURNS = 8;
export const MAX_TURN_CHARS = 400;
export const MAX_STORED_CONTENT = 4000;
export const MAX_LAST_ANSWER = 2000;

export function createEmptyAgentState() {
  return {
    version: 1,
    turns: [],
    activeTask: {
      id: '',
      request: '',
      summary: '',
      updatedAt: 0,
      lastCreatedFile: '',
      lastFileContent: '',
      lastUrl: '',
      lastAnswer: '',
      lastNote: '',
      lastTools: [],
      createdFiles: [],
      openedUrls: [],
    },
  };
}

function cap(text, max) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

export function normalizeAgentState(raw) {
  const base = createEmptyAgentState();
  if (!raw || typeof raw !== 'object') return base;
  if (Array.isArray(raw.turns)) {
    base.turns = raw.turns
      .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string')
      .slice(-MAX_AGENT_TURNS)
      .map((t) => ({
        role: t.role,
        text: cap(t.text, MAX_TURN_CHARS),
        at: Number(t.at) || 0,
      }));
  }
  const task = raw.activeTask && typeof raw.activeTask === 'object' ? raw.activeTask : {};
  base.activeTask = {
    id: String(task.id || ''),
    request: cap(task.request, 600),
    summary: cap(task.summary, 300),
    updatedAt: Number(task.updatedAt) || 0,
    lastCreatedFile: cap(task.lastCreatedFile, 600),
    lastFileContent: cap(task.lastFileContent, MAX_STORED_CONTENT),
    lastUrl: cap(task.lastUrl, 600),
    lastAnswer: cap(task.lastAnswer, MAX_LAST_ANSWER),
    lastNote: cap(task.lastNote, 300),
    lastTools: Array.isArray(task.lastTools) ? task.lastTools.slice(-12).map(String) : [],
    createdFiles: Array.isArray(task.createdFiles)
      ? task.createdFiles.slice(-12).map((f) => cap(f, 400))
      : [],
    openedUrls: Array.isArray(task.openedUrls)
      ? task.openedUrls.slice(-12).map((u) => cap(u, 600))
      : [],
  };
  return base;
}

export function loadAgentState() {
  if (typeof window === 'undefined') return createEmptyAgentState();
  try {
    const raw = window.localStorage.getItem(AGENT_STATE_STORAGE_KEY);
    if (!raw) return createEmptyAgentState();
    return normalizeAgentState(JSON.parse(raw));
  } catch {
    return createEmptyAgentState();
  }
}

export function saveAgentState(state) {
  const normalized = normalizeAgentState(state);
  if (typeof window === 'undefined') return normalized;
  try {
    window.localStorage.setItem(AGENT_STATE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore quota and privacy-mode errors.
  }
  return normalized;
}

export function clearAgentState() {
  if (typeof window === 'undefined') return createEmptyAgentState();
  try {
    window.localStorage.removeItem(AGENT_STATE_STORAGE_KEY);
  } catch {
    // ignore
  }
  return createEmptyAgentState();
}

export function appendAgentTurn(state, role, text, at = Date.now()) {
  const next = normalizeAgentState(state);
  const clean = String(text || '').trim();
  if (!clean) return next;
  next.turns.push({ role: role === 'assistant' ? 'assistant' : 'user', text: cap(clean, MAX_TURN_CHARS), at });
  if (next.turns.length > MAX_AGENT_TURNS) {
    next.turns = next.turns.slice(-MAX_AGENT_TURNS);
  }
  return next;
}

/** Compact task state sent to the gateway (no full turns, no unrelated fields). */
export function buildTaskStateSnapshot(state) {
  const task = normalizeAgentState(state).activeTask;
  const out = {};
  for (const key of ['lastCreatedFile', 'lastUrl', 'lastNote', 'lastTask', 'lastAnswer', 'lastFileContent']) {
    if (task[key]) out[key] = task[key];
  }
  if (task.createdFiles.length) out.createdFiles = task.createdFiles.slice(-5);
  if (task.openedUrls.length) out.openedUrls = task.openedUrls.slice(-5);
  return out;
}

function addUnique(list, value, max = 12) {
  const clean = String(value || '').trim();
  if (!clean) return list;
  const next = list.filter((item) => item !== clean);
  next.push(clean);
  return next.slice(-max);
}

/**
 * Update local task state from a completed plan/execution so follow-ups work.
 * execution: { results?/steps: [{ tool, ok, output }], reply, generatedText }
 */
export function updateStateAfterTurn(state, { request, plan, execution, reply, provider = '', now = Date.now() } = {}) {
  const next = normalizeAgentState(state);
  const task = next.activeTask;
  const steps = Array.isArray(execution?.steps) ? execution.steps : [];
  const planSteps = Array.isArray(plan?.steps) ? plan.steps : [];

  task.id = `task_${now}`;
  task.request = cap(request, 600);
  task.summary = cap(reply, 300);
  task.updatedAt = now;
  task.lastTools = planSteps.map((s) => s.tool).filter(Boolean).slice(-12);

  let lastAnswer = '';
  let lastCreatedFile = '';
  let lastFileContent = '';
  let lastNote = '';
  let lastUrl = '';

  steps.forEach((entry) => {
    if (!entry || !entry.ok) return;
    const tool = entry.tool;
    const out = entry.output || {};
    if (tool === 'generate' && typeof out.text === 'string') {
      lastAnswer = out.text;
    }
    if (tool === 'write_notepad') {
      lastCreatedFile = String(out.path || '');
      lastFileContent = String(out.content || '');
      lastNote = String(out.filename || '');
      task.createdFiles = addUnique(task.createdFiles, lastCreatedFile);
    }
    if (tool === 'write_file') {
      lastCreatedFile = String(out.path || '');
      lastFileContent = String(out.content || '');
      task.createdFiles = addUnique(task.createdFiles, lastCreatedFile);
    }
    if (tool === 'scaffold_project') {
      if (out.projectPath) {
        lastCreatedFile = String(out.projectPath);
        task.createdFiles = addUnique(task.createdFiles, out.projectPath);
      }
      if (Array.isArray(out.files)) {
        out.files.forEach((f) => {
          if (f?.path) task.createdFiles = addUnique(task.createdFiles, f.path);
        });
        if (out.files[0]?.path && !lastCreatedFile) lastCreatedFile = String(out.files[0].path);
        if (typeof out.files[0]?.content === 'string') lastFileContent = out.files[0].content;
      }
    }
    if (tool === 'deliverable') {
      lastCreatedFile = String(out.path || '');
      lastFileContent = String(out.content || '');
      task.createdFiles = addUnique(task.createdFiles, lastCreatedFile);
    }
    if (tool === 'open_url' && out.url) {
      lastUrl = String(out.url);
      task.openedUrls = addUnique(task.openedUrls, lastUrl);
    }
    if ((tool === 'pick_best' || tool === 'open_path' || tool === 'read_page') && out.url) {
      lastUrl = String(out.url);
      task.openedUrls = addUnique(task.openedUrls, lastUrl);
    }
    if (tool === 'open_path' && out.path) {
      lastUrl = String(out.path);
      task.openedUrls = addUnique(task.openedUrls, lastUrl);
    }
    if (tool === 'open_in_vscode' && out.path) {
      task.openedUrls = addUnique(task.openedUrls, out.path);
    }
  });

  if (lastCreatedFile) task.lastCreatedFile = cap(lastCreatedFile, 600);
  if (lastFileContent) task.lastFileContent = cap(lastFileContent, MAX_STORED_CONTENT);
  if (lastNote) task.lastNote = lastNote;
  if (lastUrl) task.lastUrl = cap(lastUrl, 600);

  const finalAnswer = lastAnswer || reply || task.lastAnswer || request;
  if (finalAnswer) task.lastAnswer = cap(finalAnswer, MAX_LAST_ANSWER);
  if (provider) task.lastProvider = String(provider);

  next.turns = appendAgentTurn(next, 'user', request, now).turns;
  if (reply) next.turns = appendAgentTurn(next, 'assistant', reply, now).turns;
  return next;
}
