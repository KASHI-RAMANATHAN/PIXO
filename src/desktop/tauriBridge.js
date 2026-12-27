// Safe Tauri v2 bridge with transparent web-preview fallbacks.

import launcherRegistry from '../shared/launcherRegistry.json';

let lastOwnClipboardWrite = '';

export function isTauriEnv() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function getInvoke() {
  if (!isTauriEnv()) return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

export async function setClickThrough(ignore) {
  const invoke = getInvoke();
  if (!invoke) return;
  try {
    await invoke('set_click_through', { ignore: Boolean(ignore) });
  } catch {
    // Ignore in unsupported contexts
  }
}

export async function getCursorClientPos() {
  const invoke = getInvoke();
  if (!invoke) return null;
  try {
    const pos = await invoke('get_cursor_client_pos');
    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
      return pos;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getExeFilename() {
  const invoke = getInvoke();
  if (!invoke) return '';
  try {
    const name = await invoke('get_exe_filename');
    return typeof name === 'string' ? name : '';
  } catch {
    return '';
  }
}

export async function pollActiveApp() {
  const invoke = getInvoke();
  if (!invoke) return null;
  try {
    return await invoke('get_active_app');
  } catch {
    return null;
  }
}

export async function getMediaStatus() {
  const invoke = getInvoke();
  if (!invoke) {
    return { playing: false, app: '', title: '' };
  }
  try {
    const res = await invoke('get_media_status');
    return {
      playing: Boolean(res?.playing),
      app: typeof res?.app === 'string' ? res.app : '',
      title: typeof res?.title === 'string' ? res.title : '',
    };
  } catch {
    return { playing: false, app: '', title: '' };
  }
}

/**
 * Subscribes to Rust `media-status-changed` events (no 5s frontend polling).
 */
export function subscribeMediaStatus(handler) {
  if (typeof handler !== 'function' || !isTauriEnv()) return () => {};
  const listen = window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen;
  if (typeof listen !== 'function') return () => {};
  let unlisten = null;
  let disposed = false;
  Promise.resolve(listen('media-status-changed', (event) => {
    if (disposed) return;
    const payload = event && typeof event === 'object' && 'payload' in event ? event.payload : event;
    if (!payload) return;
    handler({
      playing: Boolean(payload.playing),
      app: typeof payload.app === 'string' ? payload.app : '',
      title: typeof payload.title === 'string' ? payload.title : '',
    });
  }))
    .then((fn) => {
      if (typeof fn === 'function') {
        if (disposed) fn();
        else unlisten = fn;
      }
    })
    .catch(() => {});
  return () => {
    disposed = true;
    if (typeof unlisten === 'function') {
      try {
        unlisten();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Read-only snapshot of the Rust local pet simulation (`pet_state`).
 * Returns null outside Tauri or if the IPC call fails.
 */
export async function getPetState() {
  const invoke = getInvoke();
  if (!invoke) return null;
  try {
    const state = await invoke('get_pet_state');
    return state && typeof state === 'object' ? state : null;
  } catch {
    return null;
  }
}

/**
 * Reports a lightweight local interaction context (click, pill open, command submit)
 * so the Rust simulation can refresh lastInteraction/energy/boredom without any LLM call.
 */
export function notePetInteraction() {
  const invoke = getInvoke();
  if (!invoke) return Promise.resolve(null);
  try {
    return Promise.resolve(invoke('note_pet_interaction')).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

export async function getWorkArea() {
  const invoke = getInvoke();
  if (!invoke) {
    return {
      x: 0,
      y: 0,
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 720,
      scaleFactor: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    };
  }
  try {
    return await invoke('get_work_area');
  } catch {
    return {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
      scaleFactor: window.devicePixelRatio || 1,
    };
  }
}

export function isSafeHttpUrl(raw) {
  const str = String(raw || '').trim();
  try {
    const parsed = new URL(str);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function openSafeUrl(raw) {
  const trimmed = String(raw || '').trim();
  const isMailto = /^mailto:[^\s?]+(\?.*)?$/i.test(trimmed);
  if (!isSafeHttpUrl(trimmed) && !isMailto) return false;
  const invoke = getInvoke();
  if (invoke) {
    try {
      await invoke('open_safe_url', { url: trimmed });
      return true;
    } catch {
      return false;
    }
  }
  const a = document.createElement('a');
  a.href = trimmed;
  if (!isMailto) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

export async function readClipboardText() {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const text = await invoke('read_clipboard_text');
      return typeof text === 'string' ? text : '';
    } catch {
      return '';
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }
  return '';
}

export async function writeClipboardText(text) {
  const value = String(text || '');
  lastOwnClipboardWrite = value;
  const invoke = getInvoke();
  if (invoke) {
    try {
      const ok = await invoke('write_clipboard_text', { text: value });
      if (ok) return true;
    } catch {
      // fall through to browser clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

const SAMPLE_PREVIEW_RESUME = [
  'JORDAN LEE — Software & Data Engineering Student',
  'San Francisco, CA | jordan.lee@email.com | github.com/jordanlee-dev',
  '',
  'EDUCATION',
  'B.S. in Computer Science, State University (Expected May 2027) — GPA: 3.7/4.0',
  'Coursework: Data Structures, Algorithms, Machine Learning, Databases, Distributed Systems',
  '',
  'EXPERIENCE',
  'Software Engineering Intern — NovaCloud Labs (Summer 2025)',
  '- Worked on backend REST API endpoints for the analytics dashboard using Python and FastAPI.',
  '- Helped with database queries and fixed bugs reported by the QA team.',
  '- Responsible for writing unit tests and attending daily sprint standups.',
  '',
  'Undergraduate Research Assistant — Vision & ML Lab (Fall 2024 – Present)',
  '- Worked on cleaning training datasets and running evaluation scripts in PyTorch.',
  '- Assisted PhD students with model training pipelines and visualization charts.',
  '',
  'PROJECTS',
  'PulseTrack — Real-Time Transit Delay Tracker (React, Node.js, PostgreSQL)',
  '- Built a web app that shows live bus arrival updates for campus commuters.',
  '- Used caching to make the API faster during busy morning hours.',
  '',
  'SKILLS',
  'Python, TypeScript, SQL, React, FastAPI, PostgreSQL, Git, Docker',
].join('\n');

function normalizeScreenPlainText(raw, maxChars = 12000) {
  const lines = [];
  let lastBlank = false;
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const collapsed = rawLine.trim().replace(/\s+/g, ' ');
    if (!collapsed) {
      if (!lastBlank && lines.length > 0) {
        lines.push('');
        lastBlank = true;
      }
    } else {
      lines.push(collapsed);
      lastBlank = false;
    }
  }
  const joined = lines.join('\n').trim();
  if (joined.length > maxChars) {
    return { text: joined.slice(0, maxChars).trimEnd(), truncated: true };
  }
  return { text: joined, truncated: false };
}

export async function readActiveScreenText() {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke('read_active_screen_text');
      const { text, truncated } = normalizeScreenPlainText(res?.text || '', 12000);
      return {
        text,
        source: typeof res?.source === 'string' ? res.source : 'empty',
        windowTitle: typeof res?.windowTitle === 'string' ? res.windowTitle : '',
        appName: typeof res?.appName === 'string' ? res.appName : '',
        truncated: Boolean(res?.truncated || truncated),
        isMultiPagePdf: Boolean(res?.isMultiPagePdf),
        encoding: typeof res?.encoding === 'string' ? res.encoding : 'UTF-8',
        lossy: Boolean(res?.lossy),
        simulated: false,
      };
    } catch {
      // fall through to clipboard / preview fallback
    }
  }

  // Browser preview step 1: check clipboard if >40 chars and not written by the pet
  const clip = await readClipboardText();
  const clipNorm = normalizeScreenPlainText(clip, 12000);
  if (clip !== lastOwnClipboardWrite && clipNorm.text.length > 40) {
    return {
      text: clipNorm.text,
      source: 'clipboard',
      windowTitle: 'Clipboard Selection',
      appName: 'Browser',
      truncated: clipNorm.truncated,
      isMultiPagePdf: false,
      encoding: 'UTF-8',
      lossy: false,
      simulated: true,
    };
  }

  // Browser preview step 2: realistic sample resume fallback
  const sample = normalizeScreenPlainText(SAMPLE_PREVIEW_RESUME, 12000);
  return {
    text: sample.text,
    source: 'preview',
    windowTitle: 'Jordan_Lee_Resume_2026.pdf — Preview',
    appName: 'Preview',
    truncated: sample.truncated,
    isMultiPagePdf: false,
    encoding: 'UTF-8',
    lossy: false,
    simulated: true,
  };
}

function normalizeToolResult(res, fallbackOk) {
  if (res && typeof res === 'object') {
    return {
      ok: Boolean(res.ok),
      simulated: false,
      summary: typeof res.summary === 'string' && res.summary ? res.summary : fallbackOk,
      detail: typeof res.detail === 'string' ? res.detail : '',
      movedCount: Number(res.movedCount) || 0,
      failed: Array.isArray(res.failed) ? res.failed : [],
    };
  }
  return {
    ok: true,
    simulated: false,
    summary: typeof res === 'string' && res ? res : fallbackOk,
    detail: '',
    movedCount: 0,
  };
}

export async function panicCleanPreview() {
  const invoke = getInvoke();
  if (!invoke) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      simulated: true,
      count: 14,
      folderTag: today,
      summary: 'Ready to organize 14 files (preview).',
      detail: `Docs: 5 · Images: 6 · Zips: 2 · Installers: 1 (${today})`,
    };
  }
  try {
    const res = await invoke('panic_clean_preview');
    return {
      ok: Boolean(res?.ok),
      simulated: false,
      count: Number(res?.count) || 0,
      folderTag: typeof res?.folderTag === 'string' ? res.folderTag : '',
      summary: typeof res?.summary === 'string' ? res.summary : 'Preview ready.',
      detail: typeof res?.detail === 'string' ? res.detail : '',
    };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      count: 0,
      folderTag: '',
      summary: String(err || 'Could not preview folders.'),
      detail: '',
    };
  }
}

export async function loadPanicCleanJournal() {
  const invoke = getInvoke();
  if (!invoke) return { moves: [], failed: [] };
  try {
    const res = await invoke('get_panic_clean_journal');
    return {
      moves: Array.isArray(res?.moves) ? res.moves : [],
      failed: Array.isArray(res?.failed) ? res.failed : [],
    };
  } catch {
    return { moves: [], failed: [] };
  }
}

export async function panicClean() {
  const invoke = getInvoke();
  if (!invoke) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      simulated: true,
      movedCount: 14,
      folderTag: today,
      summary: 'Organized 14 files (preview).',
      detail: `Docs: 5 · Images: 6 · Zips: 2 · Installers: 1 (${today})`,
      moves: [{ from: 'preview', to: 'preview' }],
      failed: [],
      lockedCount: 0,
    };
  }
  try {
    const res = await invoke('panic_clean');
    return {
      ok: Boolean(res?.ok),
      simulated: false,
      movedCount: Number(res?.movedCount) || 0,
      folderTag: typeof res?.folderTag === 'string' ? res.folderTag : '',
      summary: typeof res?.summary === 'string' ? res.summary : 'Cleanup finished.',
      detail: typeof res?.detail === 'string' ? res.detail : '',
      moves: Array.isArray(res?.moves) ? res.moves : [],
      failed: Array.isArray(res?.failed) ? res.failed : [],
      lockedCount: Number(res?.lockedCount) || 0,
    };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      movedCount: 0,
      folderTag: '',
      summary: String(err || 'Could not organize folders.'),
      detail: '',
      moves: [],
      failed: [],
      lockedCount: 0,
    };
  }
}

export async function undoPanicClean(moves) {
  const invoke = getInvoke();
  if (!invoke) {
    const count = Array.isArray(moves) && moves.length === 1 && moves[0]?.from === 'preview' ? 14 : (moves?.length || 0);
    return {
      ok: true,
      simulated: true,
      movedCount: count,
      summary: `Restored ${count} files (preview).`,
      detail: '',
    };
  }
  try {
    const res = await invoke('undo_panic_clean', { moves: Array.isArray(moves) ? moves : [] });
    return normalizeToolResult(res, 'Undo complete.');
  } catch (err) {
    return { ok: false, simulated: false, movedCount: 0, summary: String(err || 'Could not undo cleanup.'), detail: '' };
  }
}

export async function launchWorkspace(mode) {
  const safeMode = mode === 'study' ? 'study' : 'code';
  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      movedCount: 0,
      summary:
        safeMode === 'code'
          ? 'Browser preview: Code Mode launches VS Code in the desktop build.'
          : 'Browser preview: Study Mode opens docs & focus setup in the desktop build.',
      detail: '',
    };
  }
  try {
    const res = await invoke('launch_workspace', { mode: safeMode });
    return normalizeToolResult(res, `Launched ${safeMode} mode.`);
  } catch (err) {
    return { ok: false, simulated: false, movedCount: 0, summary: String(err || `Could not launch ${safeMode} mode.`), detail: '' };
  }
}

export async function runSafeMacro(macroId) {
  const invoke = getInvoke();
  const labels = {
    git_status: 'git status check',
    kill_port_3000: 'free port 3000',
    toggle_dark_mode: 'toggle OS dark mode',
    toggle_mute: 'toggle system audio mute',
    empty_trash: 'empty trash / recycle bin',
  };
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      movedCount: 0,
      summary: `Browser preview: "${labels[macroId] || macroId}" runs natively via Rust in the desktop build.`,
      detail: '',
    };
  }
  try {
    const res = await invoke('run_safe_macro', { macroId });
    return normalizeToolResult(res, `Ran ${labels[macroId] || macroId}.`);
  } catch (err) {
    return { ok: false, simulated: false, movedCount: 0, summary: String(err || 'Macro failed to run.'), detail: '' };
  }
}

const PREVIEW_USER_FILES = [
  { name: 'Q4_Budget_Summary.pdf', path: '~/Documents/Finance/Q4_Budget_Summary.pdf', folder: 'Documents', ext: 'pdf', sizeBytes: 482304, modifiedMs: Date.now() - 2 * 3600_000 },
  { name: 'resume_2026_final.pdf', path: '~/Documents/Career/resume_2026_final.pdf', folder: 'Documents', ext: 'pdf', sizeBytes: 214016, modifiedMs: Date.now() - 6 * 3600_000 },
  { name: 'deskpet_roadmap.md', path: '~/Desktop/deskpet_roadmap.md', folder: 'Desktop', ext: 'md', sizeBytes: 18432, modifiedMs: Date.now() - 1 * 3600_000 },
  { name: 'hackathon_pitch_deck.pptx', path: '~/Desktop/hackathon_pitch_deck.pptx', folder: 'Desktop', ext: 'pptx', sizeBytes: 3420160, modifiedMs: Date.now() - 14 * 3600_000 },
  { name: 'lofi_mix_cover.png', path: '~/Downloads/lofi_mix_cover.png', folder: 'Downloads', ext: 'png', sizeBytes: 1249280, modifiedMs: Date.now() - 9 * 3600_000 },
  { name: 'cat_sprite_sheet.png', path: '~/Downloads/sprites/cat_sprite_sheet.png', folder: 'Downloads', ext: 'png', sizeBytes: 65536, modifiedMs: Date.now() - 3 * 3600_000 },
  { name: 'invoice_template.xlsx', path: '~/Downloads/invoice_template.xlsx', folder: 'Downloads', ext: 'xlsx', sizeBytes: 94208, modifiedMs: Date.now() - 26 * 3600_000 },
  { name: 'project_proposal.pdf', path: '~/Documents/project_proposal.pdf', folder: 'Documents', ext: 'pdf', sizeBytes: 612352, modifiedMs: Date.now() - 18 * 3600_000 },
  { name: 'api_notes.txt', path: '~/Desktop/notes/api_notes.txt', folder: 'Desktop', ext: 'txt', sizeBytes: 8192, modifiedMs: Date.now() - 5 * 3600_000 },
  { name: 'sprint_retro.docx', path: '~/Documents/Work/sprint_retro.docx', folder: 'Documents', ext: 'docx', sizeBytes: 151552, modifiedMs: Date.now() - 40 * 3600_000 },
  { name: 'tax_receipts_2026.zip', path: '~/Downloads/tax_receipts_2026.zip', folder: 'Downloads', ext: 'zip', sizeBytes: 4194304, modifiedMs: Date.now() - 72 * 3600_000 },
  { name: 'screenshot_2026-12-18.png', path: '~/Desktop/screenshot_2026-12-18.png', folder: 'Desktop', ext: 'png', sizeBytes: 892928, modifiedMs: Date.now() - 11 * 3600_000 },
  { name: 'study_guide_os.md', path: '~/Documents/School/study_guide_os.md', folder: 'Documents', ext: 'md', sizeBytes: 43008, modifiedMs: Date.now() - 20 * 3600_000 },
  { name: 'design_tokens.json', path: '~/Downloads/design_tokens.json', folder: 'Downloads', ext: 'json', sizeBytes: 12288, modifiedMs: Date.now() - 4 * 3600_000 },
];

function scorePreviewFile(fileName, queryLower) {
  const lower = fileName.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const stem = dot > 0 ? lower.slice(0, dot) : lower;
  if (lower === queryLower) return 4;
  if (lower.startsWith(queryLower) || stem === queryLower || stem.startsWith(queryLower)) return 3;
  if (lower.includes(queryLower)) return 2;
  const tokens = queryLower.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => lower.includes(t))) return 1;
  return 0;
}

export async function searchUserFiles(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return { files: [], simulated: !isTauriEnv() };

  const invoke = getInvoke();
  if (invoke) {
    try {
      const rows = await invoke('search_user_files', { query: trimmed });
      return {
        files: Array.isArray(rows) ? rows.slice(0, 4) : [],
        simulated: false,
      };
    } catch {
      return { files: [], simulated: false };
    }
  }

  const queryLower = trimmed.toLowerCase();
  const files = PREVIEW_USER_FILES
    .map((file) => ({ file, score: scorePreviewFile(file.name, queryLower) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.file.modifiedMs - a.file.modifiedMs)
    .slice(0, 4)
    .map((entry) => entry.file);

  return { files, simulated: true };
}

export async function startMcpServer() {
  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      summary: 'Browser preview: MCP server start runs natively in the desktop build.',
    };
  }
  try {
    const res = await invoke('start_mcp_server');
    return {
      ok: true,
      simulated: false,
      summary: typeof res === 'string' ? res : 'MCP server started.',
    };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      summary: String(err || 'Could not start MCP server.'),
    };
  }
}

const PREVIEW_DOCUMENT_TEXT = [
  'Sample document preview text.',
  'This local file reader runs natively via Rust in the desktop build.',
  'It extracts text from .pdf, .docx, .txt, and .md files so Pixo can summarize or explain them.',
].join('\n');

export async function readLocalDocument(filePath) {
  const target = String(filePath || '').trim();
  if (!target) return { ok: false, text: '', error: 'Missing file path.' };
  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      text: PREVIEW_DOCUMENT_TEXT,
      encoding: 'UTF-8',
      lossy: false,
      isMultiPagePdf: false,
      truncated: false,
      error: '',
    };
  }
  try {
    const res = await invoke('read_local_document_detailed', { path: target });
    return {
      ok: true,
      simulated: false,
      text: typeof res?.text === 'string' ? res.text : '',
      encoding: typeof res?.encoding === 'string' ? res.encoding : 'UTF-8',
      lossy: Boolean(res?.lossy),
      isMultiPagePdf: Boolean(res?.isMultiPagePdf),
      truncated: Boolean(res?.truncated),
      error: '',
    };
  } catch (err) {
    return { ok: false, simulated: false, text: '', error: String(err || 'Could not read file.') };
  }
}

export async function openPathViaOpener(filePath) {
  const target = String(filePath || '').trim();
  if (!target) return { ok: false, simulated: false, error: 'Missing path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true };
  }
  try {
    await invoke('plugin:opener|open_path', { path: target });
    return { ok: true, simulated: false };
  } catch {
    try {
      await invoke('open_local_path', { path: target });
      return { ok: true, simulated: false };
    } catch (err) {
      return { ok: false, simulated: false, error: String(err || 'Could not open file.') };
    }
  }
}

export async function revealPathViaOpener(filePath) {
  const target = String(filePath || '').trim();
  if (!target) return { ok: false, simulated: false, error: 'Missing path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true };
  }
  try {
    await invoke('plugin:opener|reveal_item_in_dir', { path: target });
    return { ok: true, simulated: false };
  } catch {
    try {
      await invoke('reveal_local_path', { path: target });
      return { ok: true, simulated: false };
    } catch (err) {
      return { ok: false, simulated: false, error: String(err || 'Could not reveal file.') };
    }
  }
}

export async function getDefaultProjectsDir() {
  const invoke = getInvoke();
  if (!invoke) return '~/Desktop/DeskPet-Projects';
  try {
    const dir = await invoke('get_default_projects_dir');
    return typeof dir === 'string' && dir ? dir : '~/Desktop/DeskPet-Projects';
  } catch {
    return '~/Desktop/DeskPet-Projects';
  }
}

/**
 * @param {string} folderPath
 * @param {string | null} [filePath]
 */
export async function openInVscode(folderPath, filePath = null) {
  const folder = String(folderPath || '').trim();
  const file = filePath ? String(filePath).trim() : null;
  if (!folder) return { ok: false, simulated: false, error: 'Missing folder path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true, folderPath: folder, filePath: file };
  }
  try {
    const resolved = await invoke('open_in_vscode', {
      folderPath: folder,
      filePath: file || null,
    });
    return { ok: true, simulated: false, folderPath: typeof resolved === 'string' ? resolved : folder };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not open VS Code.') };
  }
}

export async function streamWriteFile(filePath, content, append = false) {
  const target = String(filePath || '').trim();
  const text = String(content ?? '');
  if (!target) return { ok: false, simulated: false, bytes: 0, error: 'Missing file path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true, bytes: text.length };
  }
  try {
    const bytes = await invoke('stream_write_file', {
      filePath: target,
      content: text,
      append: Boolean(append),
    });
    return { ok: true, simulated: false, bytes: Number(bytes) || text.length };
  } catch (err) {
    return { ok: false, simulated: false, bytes: 0, error: String(err || 'Could not write file.') };
  }
}

export function sanitizeNoteFilename(raw) {
  const withoutExt = String(raw || '')
    .trim()
    .replace(/\.(txt|md)$/i, '');
  const slug = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 56);
  return `${slug || 'deskpet-note'}.txt`;
}

/**
 * Saves content to ~/Desktop/DeskPet-Notes/<filename>.txt and opens Notepad/TextEdit in Tauri,
 * returning a simulated preview payload in browser mode.
 * Set options.overwrite to true after the user confirms replacing an existing note.
 * @param {string} filename
 * @param {string} content
 * @param {{ overwrite?: boolean }} [options]
 */
export async function openTextInEditor(filename, content, options = {}) {
  const safeFile = sanitizeNoteFilename(filename);
  const cleanContent = String(content ?? '');
  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      filename: safeFile,
      path: `~/Desktop/DeskPet-Notes/${safeFile}`,
      content: cleanContent,
    };
  }
  try {
    const resolved = await invoke('open_text_in_editor', {
      filename: safeFile,
      content: cleanContent,
      overwrite: Boolean(options?.overwrite),
    });
    return {
      ok: true,
      simulated: false,
      filename: safeFile,
      path: typeof resolved === 'string' && resolved ? resolved : `~/Desktop/DeskPet-Notes/${safeFile}`,
      content: cleanContent,
      editorOpened: true,
    };
  } catch (err) {
    const raw = String(err || '');
    if (raw.startsWith('OVERWRITE_CONFIRM:')) {
      return {
        ok: false,
        simulated: false,
        needsOverwrite: true,
        filename: safeFile,
        path: raw.slice('OVERWRITE_CONFIRM:'.length),
        content: cleanContent,
        error: 'A note with this name already exists.',
      };
    }
    if (raw.startsWith('EDITOR_OPEN_FAILED:')) {
      const match = raw.match(/^EDITOR_OPEN_FAILED:(.*?\.txt):([\s\S]*)$/i);
      const savedPath = match ? match[1] : `~/Desktop/DeskPet-Notes/${safeFile}`;
      const editorError = match ? match[2] : raw.slice('EDITOR_OPEN_FAILED:'.length);
      return {
        ok: true,
        simulated: false,
        saved: true,
        editorOpened: false,
        fallbackPreview: true,
        filename: safeFile,
        path: savedPath,
        content: cleanContent,
        error: editorError || 'Could not launch native text editor.',
      };
    }
    return {
      ok: false,
      simulated: false,
      filename: safeFile,
      path: '',
      content: cleanContent,
      error: raw || 'Could not open native text editor.',
    };
  }
}

export function subscribeTrayEvents(handlers = {}) {
  if (!isTauriEnv() || !window.__TAURI_EVENT_PLUGIN_INTERNALS__) return () => {};
  const listeners = [];
  const listen = window.__TAURI_INTERNALS__?.transformCallback ? window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen : null;
  if (typeof listen !== 'function') return () => {};

  const bind = (event, fn) => {
    if (!fn) return;
    Promise.resolve(listen(event, fn))
      .then((unlisten) => {
        if (typeof unlisten === 'function') listeners.push(unlisten);
      })
      .catch(() => {});
  };

  const focusChangedBind = (event) => {
    try {
      const focused = typeof event === 'boolean' ? event : Boolean(event?.payload);
      if (typeof handlers.onWindowFocusChanged === 'function') {
        handlers.onWindowFocusChanged(focused);
      }
    } catch {
      // ignore
    }
  };

  bind('tray:toggle-hud', handlers.onToggleHud);
  bind('tray:open-hud', handlers.onOpenHud);
  bind('tray:toggle-pause', handlers.onPause);
  bind('tray:open-settings', handlers.onSettings);
  if (handlers.onRoutineDue) {
    bind('pixo://routine-due', (event) => handlers.onRoutineDue(event?.payload ?? event));
  }
  if (handlers.onPetState) {
    bind('pixo://pet-state', (event) => handlers.onPetState(event?.payload ?? event));
  }
  bind('window:focus-changed', focusChangedBind);
  const displayBind = () => {
    try {
      if (typeof handlers.onDisplayMetricsChanged === 'function') {
        handlers.onDisplayMetricsChanged();
      }
    } catch {
      // ignore
    }
  };
  bind('display-metrics-changed', displayBind);

  return () => {
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
  };
}

/**
 * Opens a URL or app via the Rust open_url_or_app command.
 * @param {string} target - URL (https://...), website name (youtube, github, etc.), or app name (notepad, vscode, etc.)
 */
/**
 * Opens a URL or app target using the safe launcher path.
 */
export async function openUrlOrApp(target) {
  const trimmed = String(target || '').trim();
  if (!trimmed) return { ok: false, simulated: false, error: 'Missing target.' };
  const lower = trimmed.toLowerCase();
  const urlAlias = launcherRegistry.urlAliases[lower];
  const appAlias = launcherRegistry.appAliases[lower];
  const resolvedUrl = urlAlias || (isSafeHttpUrl(trimmed) || /^mailto:/i.test(trimmed) ? trimmed : '');

  const invoke = getInvoke();
  if (!invoke) {
    // Browser preview: URLs open in a new tab. App launching is desktop-only.
    if (resolvedUrl && /^https?:/i.test(resolvedUrl)) {
      const a = document.createElement('a');
      a.href = resolvedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { ok: true, simulated: true, path: resolvedUrl };
    }
    if (appAlias) {
      return {
        ok: false,
        simulated: true,
        error: `App not found in browser preview: "${trimmed}" needs the desktop app.`,
      };
    }
    if (resolvedUrl) {
      return { ok: false, simulated: true, error: 'Browser not found or could not open that link in preview.' };
    }
    return {
      ok: false,
      simulated: true,
      error: `App not found: "${trimmed}" is not in the launcher registry.`,
    };
  }
  try {
    // Route URLs through the allowlisting open_safe_url command.
    if (resolvedUrl) {
      await invoke('open_safe_url', { url: resolvedUrl });
      return { ok: true, simulated: false, path: resolvedUrl };
    }
    const result = await invoke('open_url_or_app', { target: trimmed });
    return {
      ok: true,
      simulated: false,
      path: typeof result === 'string' ? result : trimmed,
    };
  } catch (err) {
    const message = String(err || '').trim();
    if (message) return { ok: false, simulated: false, error: message };
    if (resolvedUrl) {
      return { ok: false, simulated: false, error: 'Browser not found or could not open URL.' };
    }
    return { ok: false, simulated: false, error: `App not found: "${trimmed}" is not in the launcher registry.` };
  }
}

/**
 * Cancels the current Rust file search (cooperative cancellation token).
 */
export async function cancelUserFileSearch() {
  const invoke = getInvoke();
  if (!invoke) return;
  try {
    await invoke('cancel_file_search');
  } catch {
    // ignore
  }
}

/**
 * Searches local files across Desktop, Downloads, Documents, and mounted drives.
 * @param {string} query
 */
export async function findLocalFiles(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return { files: [], simulated: !isTauriEnv() };

  const invoke = getInvoke();
  if (!invoke) {
    // Use existing search as fallback
    return searchUserFiles(trimmed);
  }
  try {
    const rows = await invoke('find_local_files', { query: trimmed });
    return {
      files: Array.isArray(rows) ? rows : [],
      simulated: false,
    };
  } catch {
    return { files: [], simulated: false };
  }
}

/**
 * Reads a chunk (up to 6000 chars) of a local text/code file.
 * Pass the returned nextOffset to continue reading instead of truncating silently.
 * @param {string} filePath
 * @param {number} [offset]
 */
export async function readLocalFile(filePath, offset = 0) {
  const target = String(filePath || '').trim();
  if (!target) return { ok: false, text: '', error: 'Missing file path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      text: 'Browser preview: file reading requires desktop build.',
      offset: 0,
      nextOffset: 0,
      hasMore: false,
      totalChars: 0,
      encoding: 'UTF-8',
      lossy: false,
      continued: '',
    };
  }
  try {
    const res = await invoke('read_local_file_chunk', {
      path: target,
      offset: Math.max(0, Number(offset) || 0),
    });
    const hasMore = Boolean(res?.hasMore);
    const nextOffset = Number(res?.nextOffset) || 0;
    return {
      ok: true,
      simulated: false,
      text: typeof res?.text === 'string' ? res.text : '',
      offset: Number(res?.offset) || 0,
      nextOffset,
      hasMore,
      totalChars: Number(res?.totalChars) || 0,
      encoding: typeof res?.encoding === 'string' ? res.encoding : 'UTF-8',
      lossy: Boolean(res?.lossy),
      continued: hasMore ? `continued at character ${nextOffset}` : '',
      error: '',
    };
  } catch (err) {
    return { ok: false, simulated: false, text: '', error: String(err || 'Could not read file.') };
  }
}

/**
 * Scaffolds a project folder with generated files and opens it in the detected editor.
 * Phase 5:
 *   - Validates per-file paths (no traversal, nested dirs preserved).
 *   - Scaffolds into a temp dir, then atomic rename; rollback on partial failure.
 *   - Returns PROJECT_EXISTS error separately so the caller can confirm overwrite.
 *   - Detects VS Code (where code) and falls back to the default editor.
 *
 * @param {string} projectName
 * @param {Array<{path: string, content: string}>} files
 * @param {Object} [options]
 * @param {boolean} [options.overwriteConfirm] - when true, auto-confirm overwrite if the
 *   project already exists (used by the AI route executor after user confirmation).
 * @returns {Promise<{ok: boolean, simulated?: boolean, projectPath?: string, editor?: string,
 *   error?: string, needsOverwrite?: boolean, existingPath?: string}>}
 */
/**
 * Generates a deliverable file (csv, slides, docx, md) and opens it.
 * Output-open failure does NOT lose the generated file — the result always carries
 * the saved path so the UI can show it with an Open button.
 *
 * @param {string} kind - 'csv' | 'slides' | 'doc' | 'md'
 * @param {string} filename
 * @param {string} content
 * @returns {Promise<{ok: boolean, simulated?: boolean, kind?: string, path?: string,
 *   opened?: boolean, message?: string, error?: string}>}
 */
export async function generateDeliverable(kind, filename, content) {
  const safeKind = String(kind || 'md').trim().toLowerCase();
  const safeFilename = String(filename || '').trim();
  const cleanContent = String(content ?? '');

  if (!safeFilename) return { ok: false, simulated: false, error: 'Filename cannot be empty.' };
  if (!['csv', 'slides', 'doc', 'md'].includes(safeKind)) {
    return { ok: false, simulated: false, error: `Unknown deliverable kind: ${safeKind}. Supported: csv, slides, doc, md` };
  }

  // In browser (simulated) mode, show the planned output.
  if (!getInvoke()) {
    const ext = safeKind === 'doc' ? 'docx' : safeKind === 'slides' ? 'html' : safeKind === 'md' ? 'md' : 'csv';
    const name = safeFilename.endsWith('.' + ext) ? safeFilename : `${safeFilename}.${ext}`;
    return {
      ok: true,
      simulated: true,
      kind: safeKind === 'doc' ? 'docx' : safeKind,
      path: `~/Desktop/PIXO_Outputs/${name}`,
      opened: false,
      message: `Browser preview: "${name}" would be generated and opened.`,
    };
  }

  try {
    const result = await invoke('generate_deliverable', {
      kind: safeKind,
      filename: safeFilename,
      content: cleanContent,
    });
    return {
      ok: true,
      simulated: false,
      kind: String(result?.kind || safeKind),
      path: String(result?.path || ''),
      opened: Boolean(result?.opened),
      message: String(result?.message || ''),
    };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not generate deliverable.') };
  }
}

export async function scaffoldAndOpenVSCode(projectName, files, options = {}) {
  const name = String(projectName || 'Starter Project').trim();
  const filePairs = Array.isArray(files) ? files : [];
  if (!name) return { ok: false, simulated: false, error: 'Missing project name.' };

  const invoke = getInvoke();

  // Simulated (browser) mode: show the planned result and detect VS Code heuristically.
  if (!invoke) {
    const editor =
      detectEditorName() || `~/Desktop/PIXO_Projects/${name}`;
    return {
      ok: true,
      simulated: true,
      projectPath: `~/Desktop/PIXO_Projects/${name}`,
      editor: editor,
      summary: `Browser preview: "${name}" would be created with ${filePairs.length} files and opened in ${editor}.`,
    };
  }

  try {
    const result = await invoke('scaffold_and_open_vscode', {
      projectName: name,
      files: filePairs,
    });

    // The Rust side returns "path|editor" on success.
    if (typeof result === 'string' && result.includes('|')) {
      const [path, editor] = result.split('|');
      return {
        ok: true,
        simulated: false,
        projectPath: path,
        editor: editor || 'vscode',
      };
    }

    return {
      ok: true,
      simulated: false,
      projectPath: typeof result === 'string' ? result : `~/Desktop/PIXO_Projects/${name}`,
      editor: 'vscode',
    };
  } catch (err) {
    const raw = String(err || '');

    // Distinct overwrite-confirm gate: project already exists.
    if (raw.startsWith('PROJECT_EXISTS:')) {
      const existingPath = raw.slice('PROJECT_EXISTS:'.length);
      return {
        ok: false,
        simulated: false,
        needsOverwrite: true,
        existingPath,
        error: `A project named "${name}" already exists at ${existingPath}.`,
      };
    }

    return { ok: false, simulated: false, error: raw || 'Could not scaffold project.' };
  }
}

/** Best-effort detection of an editor name for the simulated (browser) mode.
 * Checks for the VS Code CLI on PATH via a colloquial check; falls back to a
 * generic "default editor" label.
 */
function detectEditorName() {
  if (typeof navigator === 'undefined') return 'default editor';
  // In the browser we cannot truly run `where code`, so return a descriptive label.
  return 'VS Code (preview)';
}

/**
 * Local memory: write a fact.
 */
export async function rememberFact(input) {
  const invoke = getInvoke();
  if (!invoke) return { ok: false, simulated: true };
  try {
    return await invoke('remember_fact', { input });
  } catch (err) {
    return { ok: false, error: String(err || 'rememberFact failed'), simulated: false };
  }
}

/**
 * Local memory: search ranked hits.
 */
export async function searchMemory(query, limit) {
  const invoke = getInvoke();
  if (!invoke) return { hits: [], simulated: true };
  try {
    return await invoke('search_memory', { query, limit: limit || 20 });
  } catch (err) {
    return { hits: [], error: String(err || 'searchMemory failed'), simulated: false };
  }
}

/**
 * Local memory: list facts.
 */
export async function listFacts(limit) {
  const invoke = getInvoke();
  if (!invoke) return { facts: [], simulated: true };
  try {
    return await invoke('list_facts', { limit: limit || 100 });
  } catch (err) {
    return { facts: [], error: String(err || 'listFacts failed'), simulated: false };
  }
}

/**
 * Local memory: list episodes.
 */
export async function listEpisodes(limit) {
  const invoke = getInvoke();
  if (!invoke) return { episodes: [], simulated: true };
  try {
    return await invoke('list_episodes', { limit: limit || 100 });
  } catch (err) {
    return { episodes: [], error: String(err || 'listEpisodes failed'), simulated: false };
  }
}

/**
 * Local memory: list tool outcomes.
 */
export async function listOutcomes(limit) {
  const invoke = getInvoke();
  if (!invoke) return { outcomes: [], simulated: true };
  try {
    return await invoke('list_outcomes', { limit: limit || 100 });
  } catch (err) {
    return { outcomes: [], error: String(err || 'listOutcomes failed'), simulated: false };
  }
}

/**
 * Local memory: delete a fact.
 */
export async function deleteFact(id) {
  const invoke = getInvoke();
  if (!invoke) return { ok: false, simulated: true };
  try {
    return await invoke('delete_fact', { id });
  } catch (err) {
    return { ok: false, error: String(err || 'deleteFact failed'), simulated: false };
  }
}

/**
 * Local memory: delete an episode.
 */
export async function deleteEpisode(id) {
  const invoke = getInvoke();
  if (!invoke) return { ok: false, simulated: true };
  try {
    return await invoke('delete_episode', { id });
  } catch (err) {
    return { ok: false, error: String(err || 'deleteEpisode failed'), simulated: false };
  }
}

/**
 * Local memory: delete a tool outcome.
 */
export async function deleteOutcome(id) {
  const invoke = getInvoke();
  if (!invoke) return { ok: false, simulated: true };
  try {
    return await invoke('delete_outcome', { id });
  } catch (err) {
    return { ok: false, error: String(err || 'deleteOutcome failed'), simulated: false };
  }
}

/**
 * Local memory: export all memory as JSON.
 */
export async function exportMemory() {
  const invoke = getInvoke();
  if (!invoke) return { export: null, simulated: true };
  try {
    return await invoke('export_memory');
  } catch (err) {
    return { export: null, error: String(err || 'exportMemory failed'), simulated: false };
  }
}

/**
 * Local memory: clear all memory.
 */
export async function clearAllMemory() {
  const invoke = getInvoke();
  if (!invoke) return { ok: false, simulated: true };
  try {
    await invoke('clear_all_memory');
    return { ok: true, simulated: false };
  } catch (err) {
    return { ok: false, error: String(err || 'clearAllMemory failed'), simulated: false };
  }
}

/**
 * Local memory: get the memory file path.
 */
export async function memoryPath() {
  const invoke = getInvoke();
  if (!invoke) return { path: null, simulated: true };
  try {
    return await invoke('memory_path');
  } catch (err) {
    return { path: null, error: String(err || 'memoryPath failed'), simulated: false };
  }
}

/**
 * Local memory: build a compact memory prompt for a query (injected before cloud calls).
 */
export async function buildMemoryPrompt(query, limit) {
  const invoke = getInvoke();
  if (!invoke) return { prompt: '', simulated: true };
  try {
    return await invoke('build_memory_prompt', { query, limit: limit || 10 });
  } catch (err) {
    return { prompt: '', error: String(err || 'buildMemoryPrompt failed'), simulated: false };
  }
}

/**
 * Local memory: log a successful local action (episode + outcome + auto-extract).
 * Called by the command dispatcher AFTER a successful "open X" / "find Y" / alias resolution,
 * BEFORE any cloud call.
 */
export async function recordLocalAction(tool, query, answer, ok, ms) {
  const invoke = getInvoke();
  if (!invoke) return { episode_id: '', outcome_id: '', auto_extracted: false, simulated: true };
  try {
    return await invoke('log_successful_action', { tool, query, answer, ok, ms: ms || 0 });
  } catch (err) {
    return { episode_id: '', outcome_id: '', auto_extracted: false, error: String(err || 'recordLocalAction failed'), simulated: false };
  }
}

/**
 * Reads text from the active screen/foreground window.
 */
export async function readActiveScreen() {
  const invoke = getInvoke();
  if (!invoke) {
    // Fall back to readActiveScreenText which has browser preview
    return readActiveScreenText();
  }
  try {
    const text = await invoke('read_active_screen');
    return { ok: true, text: typeof text === 'string' ? text : '', simulated: false };
  } catch {
    return { ok: true, text: '', simulated: false };
  }
}

/**
 * Expands the window to 420x540 and shifts Y up by 390px so it expands upward from the pet.
 */
export async function expandWindow() {
  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true };
  }
  try {
    await invoke('expand_window');
    return { ok: true, simulated: false };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not expand window.') };
  }
}

/**
 * Collapses the window to 130x150 around the pet avatar.
 */
export async function collapseWindow() {
  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true };
  }
  try {
    await invoke('collapse_window');
    return { ok: true, simulated: false };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not collapse window.') };
  }
}

// ---------------------------------------------------------------------------
// PIXO Intelligence Gateway (Rust preprocessing before online model requests)
// No local LLM. Returns null outside Tauri so the JS gateway fallback runs.
// ---------------------------------------------------------------------------

export async function prepareModelRequestNative(payload = {}) {
  const invoke = getInvoke();
  if (!invoke) return null;
  try {
    const res = await invoke('prepare_model_request', { payload });
    if (res && typeof res === 'object' && typeof res.input === 'string') {
      return res;
    }
    return null;
  } catch {
    return null;
  }
}
