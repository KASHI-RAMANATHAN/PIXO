// Action AST executor for the online-LLM-first agent.
// Reuses the existing Action AST style and the existing Tauri/Rust tool commands.
// Every tool and argument is validated before execution; no shell tool exists.
// Sensitive, destructive and ambiguous operations ask permission first.

import {
  validateActionPlan,
  TOOL_SPECS,
  DESTRUCTIVE_MACROS,
} from '../shared/agentTools';
import {
  openUrlOrApp,
  openPathViaOpener,
  searchUserFiles,
  readLocalDocument,
  readActiveScreenText,
  readClipboardText,
  openTextInEditor,
  streamWriteFile,
  openInVscode,
  getDefaultProjectsDir,
  scaffoldAndOpenVSCode,
  generateDeliverable,
  runSafeMacro,
} from '../desktop/tauriBridge';
import { resolveProxyUrl } from '../utils/aiClient';
import { isPublicHttpUrl, extractArticleFromInput } from '../utils/pageSummarizer';
import {
  requestAgentSelect,
  requestAgentGenerate,
  requestWebSearch,
} from './onlineAgentClient';

const WHOLE_REF_RE = /^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/;
const ANY_REF_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export class ToolError extends Error {
  constructor(message, code = 'tool_failed') {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

export class CancelledError extends Error {
  constructor(message = 'Cancelled by user.') {
    super(message);
    this.name = 'CancelledError';
    this.cancelled = true;
  }
}

export const defaultExecutorDeps = {
  openUrlOrApp,
  openPathViaOpener,
  searchUserFiles,
  readLocalDocument,
  readActiveScreenText,
  readClipboardText,
  openTextInEditor,
  streamWriteFile,
  openInVscode,
  getDefaultProjectsDir,
  scaffoldAndOpenVSCode,
  generateDeliverable,
  runSafeMacro,
};

async function defaultPermission() {
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    return window.confirm('PIXO needs your permission to continue.');
  }
  return false;
}

/** Effective risk of a resolved step. */
export function getStepRisk(step) {
  const spec = TOOL_SPECS[step.tool];
  if (!spec) return 'destructive';
  if (step.tool === 'read_page' && !step.url) return 'sensitive';
  if (step.tool === 'run_macro' && DESTRUCTIVE_MACROS.includes(step.macroId)) return 'destructive';
  if (step.tool === 'write_file' && step.overwrite === true) return 'destructive';
  if (spec.risk === 'sensitive') return 'sensitive';
  if (spec.risk === 'destructive') return 'destructive';
  return spec.risk || 'safe';
}

export function permissionRequestForStep(step, risk) {
  if (step.tool === 'read_screen' || (step.tool === 'read_page' && !step.url)) {
    return {
      tool: step.tool,
      risk,
      title: 'Read screen text?',
      detail: 'PIXO needs permission to read text on your current screen.',
    };
  }
  if (step.tool === 'read_clipboard') {
    return {
      tool: step.tool,
      risk,
      title: 'Read clipboard?',
      detail: 'PIXO needs permission to read your clipboard text.',
    };
  }
  if (step.tool === 'read_file') {
    return {
      tool: step.tool,
      risk,
      title: 'Read local file?',
      detail: `PIXO needs permission to read: ${step.path}`,
    };
  }
  if (step.tool === 'run_macro') {
    return {
      tool: step.tool,
      risk,
      title: `Run "${step.macroId}"?`,
      detail: 'This macro can change your system state or permanently remove items.',
    };
  }
  if (step.tool === 'write_file' && step.overwrite === true) {
    return {
      tool: step.tool,
      risk,
      title: 'Overwrite file?',
      detail: `PIXO will replace the existing file: ${step.path}`,
    };
  }
  return {
    tool: step.tool,
    risk,
    title: `Allow ${step.tool}?`,
    detail: 'This operation needs your confirmation.',
  };
}

function needsPreStepPermission(step, risk) {
  return risk === 'sensitive' || risk === 'destructive' || risk === 'ambiguous';
}

async function requirePermission(ctx, request) {
  const allowed = await ctx.askPermission(request);
  if (!allowed) throw new CancelledError();
}

function getPath(obj, path) {
  if (!path) return obj;
  let current = obj;
  for (const part of String(path).split('.')) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = current[part];
  }
  return current;
}

/** Resolve a {{...}} expression against execution scope { state, steps, last }. */
export function resolveRefExpression(expr, scope) {
  const key = String(expr || '').trim();
  if (!key) return undefined;
  if (key === 'state') return scope.state;
  if (key.startsWith('state.')) {
    return getPath(scope.state || {}, key.slice('state.'.length));
  }
  if (key === 'last') return scope.last;
  if (key.startsWith('last.')) {
    return getPath(scope.last, key.slice('last.'.length));
  }
  const stepMatch = key.match(/^step(\d+)(?:\.(.+))?$/);
  if (stepMatch) {
    const value = scope.steps ? scope.steps[Number(stepMatch[1])] : undefined;
    return stepMatch[2] ? getPath(value, stepMatch[2]) : value;
  }
  return undefined;
}

function assertResolved(value, expr) {
  if (value === undefined || value === null) {
    throw new ToolError(
      `The plan referenced {{${expr}}}, but that information is not available yet.`,
      'unresolved_ref'
    );
  }
  return value;
}

export function resolveRefsInString(value, scope) {
  const whole = value.trim().match(WHOLE_REF_RE);
  if (whole) {
    return assertResolved(resolveRefExpression(whole[1], scope), whole[1]);
  }
  if (!value.includes('{{')) return value;
  return value.replace(ANY_REF_RE, (_match, expr) => {
    const resolved = assertResolved(resolveRefExpression(expr, scope), expr);
    if (typeof resolved === 'string') return resolved;
    return JSON.stringify(resolved);
  });
}

/** Recursively resolve references in a step's arguments. */
export function resolveStepArgs(step, scope) {
  const resolveValue = (value) => {
    if (typeof value === 'string') return resolveRefsInString(value, scope);
    if (Array.isArray(value)) return value.map(resolveValue);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, entry] of Object.entries(value)) out[key] = resolveValue(entry);
      return out;
    }
    return value;
  };
  const resolved = { tool: step.tool };
  for (const [key, value] of Object.entries(step)) {
    if (key === 'tool') continue;
    resolved[key] = resolveValue(value);
  }
  return resolved;
}

function validateSafeWritePath(rawPath) {
  const path = String(rawPath || '').trim();
  if (!path) throw new ToolError('Missing file path.');
  if (path.includes('\0')) throw new ToolError('File path contains invalid characters.');
  if (path.split(/[\\/]+/).some((seg) => seg === '..')) {
    throw new ToolError('File path must not contain ".." segments.');
  }
  return path;
}

function isAbsoluteOrHomePath(path) {
  return /^([a-zA-Z]:[\\/]|\\\\|\/|~)/.test(path);
}

function joinPath(base, rel) {
  const cleanBase = String(base || '').replace(/[\\/]+$/, '');
  const cleanRel = String(rel || '').replace(/^[\\/]+/, '');
  return `${cleanBase}/${cleanRel}`;
}

async function fetchPageText(url, ctx) {
  const safe = isPublicHttpUrl(url);
  if (!safe) throw new ToolError('Only public http:// or https:// URLs are allowed.', 'invalid_url');
  let res;
  try {
    res = await ctx.fetchImpl(resolveProxyUrl('/api/pet/fetch-page'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: safe }),
      signal: ctx.signal || undefined,
    });
  } catch {
    throw new ToolError('Could not reach that webpage.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data?.text !== 'string' || !data.text.trim()) {
    throw new ToolError(data?.error || 'Could not fetch readable page text.');
  }
  const article = extractArticleFromInput(data.text, data.title || '');
  return {
    url: String(data.url || safe),
    title: String(data.title || article.title || ''),
    text: String(article.text || data.text).slice(0, 12000),
  };
}

async function handleOpenApp(step, ctx) {
  const app = String(step.app || '').trim();
  const res = await ctx.deps.openUrlOrApp(app);
  if (!res?.ok) throw new ToolError(res?.error || `Could not open ${app}.`);
  return { app, path: res.path || '', simulated: Boolean(res.simulated) };
}

async function handleOpenUrl(step, ctx) {
  const url = String(step.url || '').trim();
  if (!/^(https?:\/\/|mailto:)/i.test(url)) {
    throw new ToolError('Only http(s) or mailto URLs can be opened.', 'invalid_url');
  }
  const res = await ctx.deps.openUrlOrApp(url);
  if (!res?.ok) throw new ToolError(res?.error || `Could not open ${url}.`);
  return { url, opened: true };
}

async function handleOpenPath(step, ctx) {
  const path = String(step.path || '').trim();
  if (!path) throw new ToolError('Missing path to open.');
  const res = await ctx.deps.openPathViaOpener(path);
  if (!res?.ok) throw new ToolError(res?.error || `Could not open ${path}.`);
  return { path, opened: true };
}

async function handleFindFile(step, ctx) {
  const query = String(step.query || '').trim();
  const res = await ctx.deps.searchUserFiles(query);
  const files = Array.isArray(res?.files) ? res.files : [];
  return {
    query,
    files: files.slice(0, 10),
    count: files.length,
    firstPath: files[0]?.path || '',
  };
}

async function handleReadFile(step, ctx) {
  const path = String(step.path || '').trim();
  const res = await ctx.deps.readLocalDocument(path);
  if (!res?.ok) throw new ToolError(res?.error || `Could not read ${path}.`);
  const text = String(res.text || '').slice(0, 12000);
  if (!text.trim()) throw new ToolError('That file is empty or unreadable.');
  return { path, text };
}

async function handleReadScreen(step, ctx) {
  const res = await ctx.deps.readActiveScreenText();
  const text = String(res?.text || '').slice(0, 12000);
  if (!text.trim()) throw new ToolError('No screen text was captured.');
  return { text, title: String(res?.windowTitle || res?.title || '') };
}

async function handleReadClipboard(step, ctx) {
  const raw = await ctx.deps.readClipboardText();
  const text = String(raw || '').slice(0, 12000);
  if (!text.trim()) throw new ToolError('Clipboard is empty or unavailable.');
  return { text };
}

async function handleReadPage(step, ctx) {
  if (step.url) return fetchPageText(step.url, ctx);
  return handleReadScreen(step, ctx);
}

async function handleWriteNotepad(step, ctx) {
  const content = String(step.content ?? '');
  if (!content.trim()) throw new ToolError('No content to save.');
  const filename = String(step.filename || 'pixo_note');
  let res = await ctx.deps.openTextInEditor(filename, content);
  if (res?.needsOverwrite) {
    await requirePermission(ctx, {
      tool: 'write_notepad',
      risk: 'destructive',
      title: 'Overwrite existing note?',
      detail: `"${res.filename || filename}" already exists. Overwrite it?`,
    });
    res = await ctx.deps.openTextInEditor(filename, content, { overwrite: true });
  }
  if (!res?.ok) throw new ToolError(res?.error || 'Could not save the note.');
  return {
    path: String(res.path || ''),
    filename: String(res.filename || filename),
    content: content.slice(0, 4000),
    editorOpened: res.editorOpened !== false,
    simulated: Boolean(res.simulated),
  };
}

async function handleWriteFile(step, ctx) {
  const content = String(step.content ?? '');
  if (!content.trim()) throw new ToolError('No content to write.');
  const rawPath = validateSafeWritePath(step.path);
  const outside = isAbsoluteOrHomePath(rawPath);
  if (outside) {
    await requirePermission(ctx, {
      tool: 'write_file',
      risk: 'destructive',
      title: 'Write outside the PIXO projects folder?',
      detail: `PIXO will write a file to: ${rawPath}`,
    });
  }
  let target = rawPath;
  if (!outside) {
    const base = await ctx.deps.getDefaultProjectsDir();
    target = joinPath(base, rawPath);
  }
  const res = await ctx.deps.streamWriteFile(target, content, false);
  if (!res?.ok) throw new ToolError(res?.error || 'Could not write the file.');
  if (step.openInVscode === true && ctx.deps.openInVscode) {
    const slash = target.lastIndexOf('/');
    const folder = slash > 0 ? target.slice(0, slash) : target;
    const file = slash > 0 ? target.slice(slash + 1) : '';
    await ctx.deps.openInVscode(folder, file || null);
  }
  return {
    path: target,
    content: content.slice(0, 4000),
    bytes: Number(res.bytes) || content.length,
    simulated: Boolean(res.simulated),
  };
}

async function handleScaffoldProject(step, ctx) {
  const projectName = String(step.projectName || '').trim();
  const files = Array.isArray(step.files) ? step.files : [];
  if (!projectName || files.length === 0) throw new ToolError('Missing project name or files.');
  let res = await ctx.deps.scaffoldAndOpenVSCode(projectName, files);
  if (res?.needsOverwrite) {
    await requirePermission(ctx, {
      tool: 'scaffold_project',
      risk: 'destructive',
      title: 'Overwrite existing project?',
      detail: `A project named "${projectName}" already exists at ${res.existingPath || 'that folder'}.`,
    });
    res = await ctx.deps.scaffoldAndOpenVSCode(projectName, files);
  }
  if (!res?.ok) throw new ToolError(res?.error || 'Could not create the project.');
  const base = String(res.projectPath || projectName);
  return {
    projectPath: base,
    editor: String(res.editor || ''),
    files: files.map((f) => ({
      path: joinPath(base, f.path),
      content: String(f.content || '').slice(0, 4000),
    })),
    simulated: Boolean(res.simulated),
  };
}

async function handleOpenInVscode(step, ctx) {
  let target = String(step.path || '').trim();
  let folder = target;
  let file = null;
  if (!target) {
    folder = await ctx.deps.getDefaultProjectsDir();
    target = folder;
  } else if (/\.[A-Za-z0-9]{1,8}$/.test(target)) {
    const slash = Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\'));
    if (slash > 0) {
      folder = target.slice(0, slash);
      file = target.slice(slash + 1);
    }
  }
  const res = await ctx.deps.openInVscode(folder, file);
  if (!res?.ok) throw new ToolError(res?.error || 'Could not open VS Code.');
  return { path: target, folder, opened: true };
}

async function handleDeliverable(step, ctx) {
  const kind = String(step.kind || 'md');
  const filename = String(step.filename || 'pixo_output');
  const content = String(step.content ?? '');
  if (!content.trim()) throw new ToolError('No content for the deliverable.');
  const res = await ctx.deps.generateDeliverable(kind, filename, content);
  if (!res?.ok) throw new ToolError(res?.error || 'Could not generate the deliverable.');
  return {
    kind: String(res.kind || kind),
    path: String(res.path || ''),
    opened: Boolean(res.opened),
    message: String(res.message || ''),
    content: content.slice(0, 3000),
  };
}

async function handleWebSearch(step, ctx) {
  const query = String(step.query || '').trim();
  const limit = Math.max(1, Math.min(8, Number(step.limit) || 5));
  const res = await ctx.webSearch(query, limit);
  if (!res?.ok || !Array.isArray(res.items) || res.items.length === 0) {
    throw new ToolError(res?.error || 'No search results found.');
  }
  return {
    query,
    items: res.items.slice(0, 6).map((item) => ({
      title: String(item?.title || ''),
      url: String(item?.url || ''),
      snippet: String(item?.snippet || ''),
    })),
  };
}

async function handlePickBest(step, ctx) {
  const criterion = String(step.criterion || '').trim();
  const rawItems = Array.isArray(step.items) ? step.items : [];
  const items = rawItems.filter((item) => item && typeof item === 'object' && item.url).slice(0, 6);
  if (!criterion || items.length === 0) {
    throw new ToolError('No search results are available to choose from.');
  }
  const selection = await ctx.online.selectBest({ criterion, items, signal: ctx.signal });
  const index = Number(selection?.index);
  const chosen = Number.isInteger(index) && items[index] ? items[index] : null;
  if (!chosen) throw new ToolError('The online model did not pick a valid result.');
  if (selection?.usage) {
    ctx.onUsage?.(selection.usage, {
      provider: selection.provider || 'online',
      task: 'select',
    });
  }
  return {
    index,
    url: String(chosen.url),
    title: String(chosen.title || selection?.title || ''),
    reason: String(selection?.reason || ''),
  };
}

async function handleGenerate(step, ctx) {
  const instruction = String(step.instruction || '').trim();
  if (!instruction) throw new ToolError('Missing generation instruction.');
  let input = step.input;
  if (input === undefined || input === null) input = '';
  if (Array.isArray(input)) {
    input = input
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object') {
          return [entry.title, entry.url, entry.snippet].filter(Boolean).join(' | ');
        }
        return String(entry ?? '');
      })
      .join('\n');
  } else if (typeof input !== 'string') {
    input = JSON.stringify(input);
  }
  if (input.length > 12000) input = input.slice(0, 12000);
  const res = await ctx.online.generate({ instruction, input, signal: ctx.signal });
  const text = String(res?.text || '').trim();
  if (!text) throw new ToolError('The online model returned no text.');
  if (res?.usage) {
    ctx.onUsage?.(res.usage, {
      provider: res.provider || 'online',
      task: 'generate',
    });
  }
  return { text: text.slice(0, 60000) };
}

async function handleRunMacro(step, ctx) {
  const macroId = String(step.macroId || '');
  const res = await ctx.deps.runSafeMacro(macroId);
  if (!res?.ok) throw new ToolError(res?.summary || 'Macro failed.');
  return { macroId, summary: String(res.summary || ''), detail: String(res.detail || '') };
}

const HANDLERS = {
  open_app: handleOpenApp,
  open_url: handleOpenUrl,
  open_path: handleOpenPath,
  find_file: handleFindFile,
  read_file: handleReadFile,
  read_screen: handleReadScreen,
  read_clipboard: handleReadClipboard,
  read_page: handleReadPage,
  write_notepad: handleWriteNotepad,
  write_file: handleWriteFile,
  scaffold_project: handleScaffoldProject,
  open_in_vscode: handleOpenInVscode,
  deliverable: handleDeliverable,
  web_search: handleWebSearch,
  pick_best: handlePickBest,
  generate: handleGenerate,
  run_macro: handleRunMacro,
};

/**
 * Execute a validated Action AST plan step by step with feedback, permission
 * checks and failure reporting.
 *
 * options: {
 *   state, permission, deps, online, webSearch, fetchImpl, signal,
 *   onUsage, onStepStart, onStepDone
 * }
 */
export async function executeActionPlan(plan, options = {}) {
  const validated = validateActionPlan(plan);
  if (!validated.ok) {
    return {
      ok: false,
      error: `Invalid action plan: ${validated.errors.join('; ')}`,
      errors: validated.errors,
      steps: [],
    };
  }
  const safePlan = validated.plan;
  const deps = { ...defaultExecutorDeps, ...(options.deps || {}) };
  const signal = options.signal || null;
  const ctx = {
    deps,
    state: options.state || {},
    signal,
    fetchImpl: options.fetchImpl || (typeof fetch === 'function' ? fetch : null),
    askPermission: options.permission || defaultPermission,
    onUsage: options.onUsage || null,
    webSearch:
      options.webSearch ||
      ((query, limit) => requestWebSearch({ query, limit, signal, byok: options.byok || null })),
    online: {
      selectBest:
        options.online?.selectBest ||
        ((args) =>
          requestAgentSelect({
            criterion: args.criterion,
            items: args.items,
            signal,
            byok: options.byok || null,
          })),
      generate:
        options.online?.generate ||
        ((args) =>
          requestAgentGenerate({
            instruction: args.instruction,
            input: args.input,
            signal,
            byok: options.byok || null,
          })),
    },
  };

  const scope = { state: ctx.state, steps: [], last: null };
  const results = [];

  for (let index = 0; index < safePlan.steps.length; index += 1) {
    const step = safePlan.steps[index];
    options.onStepStart?.({ index, total: safePlan.steps.length, step });
    try {
      if (signal?.aborted) {
        const abortErr = new Error('Request cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const resolvedStep = resolveStepArgs(step, scope);
      const risk = getStepRisk(resolvedStep);
      if (needsPreStepPermission(resolvedStep, risk)) {
        const allowed = await ctx.askPermission(permissionRequestForStep(resolvedStep, risk));
        if (!allowed) {
          results.push({
            index,
            tool: resolvedStep.tool,
            ok: false,
            cancelled: true,
            error: 'Cancelled by user.',
          });
          options.onStepDone?.({
            index,
            total: safePlan.steps.length,
            step: resolvedStep,
            ok: false,
            cancelled: true,
            error: 'Cancelled by user.',
          });
          return {
            ok: false,
            cancelled: true,
            error: 'Cancelled by user.',
            failedAt: index,
            failedTool: resolvedStep.tool,
            steps: results,
            reply: safePlan.reply,
          };
        }
      }
      const handler = HANDLERS[resolvedStep.tool];
      if (!handler) throw new ToolError(`No handler for tool "${resolvedStep.tool}".`);
      const output = await handler(resolvedStep, ctx);
      scope.steps[index] = output;
      scope.last = output;
      results.push({ index, tool: resolvedStep.tool, ok: true, output });
      options.onStepDone?.({
        index,
        total: safePlan.steps.length,
        step: resolvedStep,
        ok: true,
        output,
      });
    } catch (err) {
      const cancelled = Boolean(err?.cancelled);
      const error = err instanceof Error && err.message ? err.message : String(err);
      results.push({
        index,
        tool: step.tool,
        ok: false,
        cancelled,
        error,
      });
      options.onStepDone?.({
        index,
        total: safePlan.steps.length,
        step,
        ok: false,
        cancelled,
        error,
      });
      return {
        ok: false,
        cancelled,
        error,
        failedAt: index,
        failedTool: step.tool,
        steps: results,
        reply: safePlan.reply,
      };
    }
  }

  return { ok: true, steps: results, last: scope.last, reply: safePlan.reply };
}
