// Safe Tauri v2 bridge with transparent web-preview fallbacks.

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
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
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
        simulated: false,
      };
    } catch {
      // fall through to clipboard / preview fallback
    }
  }

  // Browser preview step 1: check clipboard if >40 chars
  const clip = await readClipboardText();
  const clipNorm = normalizeScreenPlainText(clip, 12000);
  if (clipNorm.text.length > 40) {
    return {
      text: clipNorm.text,
      source: 'clipboard',
      windowTitle: 'Clipboard Selection',
      appName: 'Browser',
      truncated: clipNorm.truncated,
      isMultiPagePdf: false,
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
    return { ok: true, simulated: true, text: PREVIEW_DOCUMENT_TEXT, error: '' };
  }
  try {
    const text = await invoke('read_local_document', { path: target });
    return { ok: true, simulated: false, text: typeof text === 'string' ? text : '', error: '' };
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
 * @param {string} filename
 * @param {string} content
 */
export async function openTextInEditor(filename, content) {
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
    });
    return {
      ok: true,
      simulated: false,
      filename: safeFile,
      path: typeof resolved === 'string' && resolved ? resolved : `~/Desktop/DeskPet-Notes/${safeFile}`,
      content: cleanContent,
    };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      filename: safeFile,
      path: '',
      content: cleanContent,
      error: String(err || 'Could not open native text editor.'),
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

  const focusChangedBind = (focused) => {
    try {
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
  bind('window:focus-changed', focusChangedBind);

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
export async function openUrlOrApp(target) {
  const trimmed = String(target || '').trim();
  if (!trimmed) return { ok: false, simulated: false, error: 'Missing target.' };

  const invoke = getInvoke();
  if (!invoke) {
    // Browser preview: try to open via window.open or anchor
    if (isSafeHttpUrl(trimmed)) {
      const a = document.createElement('a');
      a.href = trimmed;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { ok: true, simulated: true };
    }
    return { ok: false, simulated: true, error: 'Browser preview: target opening requires desktop build.' };
  }
  try {
    const result = await invoke('open_url_or_app', { target: trimmed });
    return {
      ok: true,
      simulated: false,
      path: typeof result === 'string' ? result : trimmed,
    };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not open target.') };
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
 * Reads a local text/code file (up to 6000 chars).
 * @param {string} filePath
 */
export async function readLocalFile(filePath) {
  const target = String(filePath || '').trim();
  if (!target) return { ok: false, text: '', error: 'Missing file path.' };

  const invoke = getInvoke();
  if (!invoke) {
    return { ok: true, simulated: true, text: 'Browser preview: file reading requires desktop build.' };
  }
  try {
    const text = await invoke('read_local_file', { path: target });
    return { ok: true, simulated: false, text: typeof text === 'string' ? text : '', error: '' };
  } catch (err) {
    return { ok: false, simulated: false, text: '', error: String(err || 'Could not read file.') };
  }
}

/**
 * Scaffolds a project folder with generated files and opens it in VS Code.
 * @param {string} projectName
 * @param {Array<{path: string, content: string}>} files
 */
export async function scaffoldAndOpenVSCode(projectName, files) {
  const name = String(projectName || 'Starter Project').trim();
  const filePairs = Array.isArray(files) ? files : [];
  if (!name) return { ok: false, simulated: false, error: 'Missing project name.' };

  const invoke = getInvoke();
  if (!invoke) {
    return {
      ok: true,
      simulated: true,
      projectPath: `~/Desktop/PIXO_Projects/${name}`,
      summary: `Browser preview: "${name}" would be created with ${filePairs.length} files and opened in VS Code.`,
    };
  }
  try {
    const result = await invoke('scaffold_and_open_vscode', {
      projectName: name,
      files: filePairs,
    });
    return {
      ok: true,
      simulated: false,
      projectPath: typeof result === 'string' ? result : `~/Desktop/PIXO_Projects/${name}`,
    };
  } catch (err) {
    return { ok: false, simulated: false, error: String(err || 'Could not scaffold project.') };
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
