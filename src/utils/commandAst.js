// Deterministic token-tree parser for PIXO commands.
// Replaces regex command soup with a clean { verb, args, normalized } structure.
// Executes exact 0-token local commands immediately before touching the network.

import { searchUserFiles, openPathViaOpener, readLocalDocument } from '../desktop/tauriBridge';
import { openViaOpener, maybeResolveWebApp, resolveAppAlias, matchCoffeeCommand, matchCompressCommand, matchEyedropperCommand, matchGrepCommand, matchOfflineMacroCommand, matchNotepadCommand, matchSummarizeCommand, matchLocalCommand, matchFileCommand } from './localRouter';

/** Max chars to send to the AI for a fix-code request. Kept modest so the
 * measured-savings claim in the result card stays honest.
 */
export const FIX_CODE_MAX_SEND_CHARS = 4000;

/** When Acorn fails to parse (dynamic-import failure, unsupported syntax, etc.)
 * we fall back to a capped text snippet instead of the full clipboard.
 */
export const FIX_CODE_AST_FALLBACK_MAX_CHARS = 1200;

// 0-token ultra-fast commands that execute immediately
const FAST_COMMANDS = new Set(['/creator', 'panic clean', 'locked in', 'lock in']);

/**
 * Tokenize a raw command into { verb, args, normalized }.
 * Returns null for empty or unclear input.
 */
export function tokenizeCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // Check for fast 0-token commands first
  const lower = trimmed.toLowerCase();
  if (FAST_COMMANDS.has(trimmed)) {
    return { verb: 'fast', args: trimmed, normalized: trimmed };
  }

  // Tokenize into verb + args based on first space
  const firstSpace = trimmed.indexOf(' ');
  if (firstSpace === -1) {
    // Single word - could be a web app or verb
    const appUrl = resolveWebApp(trimmed);
    if (appUrl || resolveAppAlias(trimmed)) {
      return { verb: 'open', args: trimmed, normalized: trimmed.toLowerCase() };
    }
    return { verb: trimmed.toLowerCase(), args: '', normalized: trimmed.toLowerCase() };
  }

  const verb = trimmed.slice(0, firstSpace).toLowerCase();
  const args = trimmed.slice(firstSpace + 1).trim();
  const normalized = `${verb} ${args.toLowerCase()}`;

  return { verb, args, normalized };
}

/**
 * Resolve a single word to a web app URL if it's a known alias.
 */
export function resolveWebApp(word) {
  return maybeResolveWebApp(word);
}

/**
 * Execute a 0-token fast command immediately.
 * Returns { executed: true, result } or { executed: false } to fall through to AI.
 */
export async function executeFastCommand(token) {
  if (!token) return { executed: false };

  // Fast 0-token commands
  if (token.verb === 'fast') {
    const cmd = token.args.toLowerCase();
    if (cmd === '/creator') {
      // Toggle Pro mode - handled by App.tsx
      return { executed: true, type: 'creator' };
    }
    if (cmd === 'panic clean' || cmd === 'panic') {
      // Panic clean handled elsewhere
      return { executed: true, type: 'panic_clean' };
    }
    if (cmd === 'locked in' || cmd === 'lock in') {
      // Locked in handled elsewhere
      return { executed: true, type: 'locked_in' };
    }
    return { executed: false };
  }

  // open <app/site/file> - resolve aliases or fall back to file search
  if (token.verb === 'open' || token.verb === 'launch' || token.verb === 'go to') {
    const appUrl = resolveWebApp(token.args);
    if (appUrl) {
      return { executed: true, type: 'open_web', url: appUrl, label: token.args };
    }
    const appAlias = resolveAppAlias(token.args);
    if (appAlias) {
      return { executed: true, type: 'open_app', app: appAlias.executable, alias: appAlias.alias, label: token.args };
    }

    // Try as URL
    if (/^https?:\/\//i.test(token.args) || /^www\./i.test(token.args)) {
      const url = normalizeUrl(token.args);
      if (url) {
        return { executed: true, type: 'open_url', url, label: url };
      }
    }

    // Try as file path
    if (token.args.includes('.') && /\.[a-z0-9]{2,}$/i.test(token.args)) {
      return { executed: true, type: 'open_file', path: token.args, label: token.args };
    }

    // Fall back to file search
    return { executed: true, type: 'find_file', query: token.args, label: token.args };
  }

  // find <file/folder> - normalize and search
  if (token.verb === 'find') {
    const normalizedQuery = normalizeFileQuery(token.args);
    return { executed: true, type: 'find_file', query: normalizedQuery, label: token.args };
  }

  // Coffee mode, compress, eyedropper, grep, offline macros - delegate to existing matchers
  if (token.verb === 'coffee' || token.verb === 'stay' || token.verb === 'keep') {
    const route = matchCoffeeCommand(token.normalized);
    if (route) return { executed: true, type: 'coffee', route };
  }

  if (token.verb === 'compress') {
    const route = matchCompressCommand(token.normalized);
    if (route) return { executed: true, type: 'compress', route };
  }

  if (token.verb === 'pick' || token.verb === 'eyedropper' || token.verb === 'color') {
    const route = matchEyedropperCommand(token.normalized);
    if (route) return { executed: true, type: 'eyedropper', route };
  }

  if (token.verb === 'grep' || token.verb === 'inside') {
    const route = matchGrepCommand(token.normalized);
    if (route) return { executed: true, type: 'grep', route };
  }

  if (token.verb === 'mute' || token.verb === 'dark' || token.verb === 'kill' || token.verb === 'git') {
    const route = matchOfflineMacroCommand(token.normalized);
    if (route) return { executed: true, type: 'macro', route };
  }

  // Notepad commands - route to AI for natural language handling
  if (token.verb === 'open' || token.verb === 'write' || token.verb === 'draft' || token.verb === 'create') {
    const notepadRoute = matchNotepadCommand(token.normalized);
    if (notepadRoute) {
      return { executed: true, type: 'notepad_to_ai', route: notepadRoute };
    }
  }

  // Summarize commands - route to AI
  if (token.verb === 'tldr' || token.verb === 'summarize') {
    const sumRoute = matchSummarizeCommand(token.normalized);
    if (sumRoute) {
      return { executed: true, type: 'summarize_to_ai', route: sumRoute };
    }
  }

  // Local web commands (yt, gh, search, mail) - route to existing handler
  if (token.verb === 'yt' || token.verb === 'gh' || token.verb === 'search' || token.verb === 'mail') {
    const localRoute = matchLocalCommand(token.normalized);
    if (localRoute) {
      return { executed: true, type: 'local_web', route: localRoute };
    }
  }

  // If no fast command matched, fall through to AI
  return { executed: false };
}

/**
 * Normalize file/folder query for searching (case, underscores, hyphens).
 */
export function normalizeFileQuery(query) {
  return String(query || '')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize a URL string.
 */
function normalizeUrl(raw) {
  let url = String(raw || '').trim();
  if (url.startsWith('http://')) {
    url = 'https://' + url.slice(7);
  }
  if (url.startsWith('www.')) {
    url = 'https://' + url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return url;
    }
  } catch {
    // Not a valid URL
  }
  return null;
}

/**
 * Parse code with acorn AST and extract relevant function/block or syntax error.
 * Supports JSX/TS syntax plugins when available.
 *
 * Returns:
 *   - { success: true, node, code, range } when a targetFunction is found
 *   - { success: true, ast, code } for full-AST inspection
 *   - { success: false, error, line, column, offset, snippet } on syntax error
 *   - { success: false, error: 'acorn not available' } when acorn cannot be loaded
 *
 * When Acorn itself cannot be imported (dynamic-import failure), we fall back to
 * a capped text snippet so the caller can still make a measured-savings claim.
 */
export async function parseCodeWithAst(code, options = {}) {
  const acorn = awaitImportAcorn();
  if (!acorn) {
    // Dynamic-import failure: return a capped-text fallback so the caller can
    // still send a small, measured slice instead of the full clipboard.
    const capped = code && code.length > FIX_CODE_AST_FALLBACK_MAX_CHARS
      ? code.slice(0, FIX_CODE_AST_FALLBACK_MAX_CHARS) + '\n...[truncated]'
      : code;
    return {
      success: false,
      error: 'acorn not available',
      fallbackSnippet: capped,
      originalLength: code.length,
      sentLength: capped ? capped.length : 0,
    };
  }

  // Build parser options: always request locations for error spans and node ranges.
  const parserOpts = {
    ecmaVersion: 'latest',
    sourceType: 'module',
    locations: true,
    ...options,
  };

  // Try with JSX plugin if the caller hints at JSX/React code (heuristic: <div or JSX tags).
  const looksLikeJsx =
    typeof code === 'string' &&
    /<[a-zA-Z][^>]*>|<\/[a-zA-Z][^>]*>/.test(code);
  if (looksLikeJsx) {
    const acornJsx = await importAcornJsx();
    if (acornJsx) {
      parserOpts.plugins = parserOpts.plugins ? [...parserOpts.plugins, 'jsx'] : ['jsx'];
      // acorn-jsx 5.x on acorn 8 exposes .parse with the plugin already wired when
      // imported via the compat shim; if it does not, fall back to vanilla acorn below.
      try {
        const ast = acornJsx.parse(code, parserOpts);
        return buildAstResult(ast, code, options);
      } catch (jsxErr) {
        // JSX plugin failed (e.g. acorn version mismatch); fall through to vanilla acorn.
      }
    }
  }

  try {
    const ast = acorn.parse(code, parserOpts);
    return buildAstResult(ast, code, options);
  } catch (err) {
    return buildSyntaxErrorResult(err, code);
  }
}

/** Turn a successfully-parsed AST into the standard result shape.
 * If a targetFunction was requested, extract only that node and its source range.
 */
function buildAstResult(ast, code, options = {}) {
  if (options.targetFunction) {
    const node = findFunctionNode(ast, options.targetFunction);
    if (node) {
      const { start, end } = node;
      const extracted = code.slice(start, end);
      return {
        success: true,
        node,
        code: extracted,
        range: { start, end },
        originalLength: code.length,
        sentLength: extracted.length,
      };
    }
    // Target function not found: still return AST for diagnostics.
  }
  return { success: true, ast, code, originalLength: code.length, sentLength: code.length };
}

/** Extract a useful error result from an Acorn parse failure.
 * Includes a local error-span snippet (bounded) so the caller can show where
 * the parser choked without sending the whole file.
 */
function buildSyntaxErrorResult(err, code) {
  const msg = err && typeof err.message === 'string' ? err.message : String(err || 'Syntax error');
  let line = 1;
  let column = 1;
  let offset = 0;

  const posMatch = msg.match(/at position (\d+) col (\d+)/i);
  const lineMatch = msg.match(/Line (\d+), column (\d+)/i);

  if (posMatch) {
    offset = parseInt(posMatch[1], 10);
    column = parseInt(posMatch[2], 10);
    const lines = code.slice(0, offset).split('\n');
    line = lines.length;
  } else if (lineMatch) {
    line = parseInt(lineMatch[1], 10);
    column = parseInt(lineMatch[2], 10);
    const lines = code.split('\n');
    let offsetCalc = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
      offsetCalc += lines[i].length + 1;
    }
    offset = offsetCalc + column - 1;
  }

  const spanBefore = 40;
  const spanAfter = 60;
  const snippetStart = Math.max(0, offset - spanBefore);
  const snippetEnd = Math.min(code.length, offset + spanAfter);
  const snippet = code.slice(snippetStart, snippetEnd);

  return {
    success: false,
    error: msg,
    line,
    column,
    offset,
    snippet,
    snippetRange: { start: snippetStart, end: snippetEnd },
    originalLength: code.length,
    sentLength: snippet.length,
  };
}

/** Best-effort import of acorn-jsx for JSX/TS syntax support.
 * Returns the module (or null) — the caller decides how to use it.
 */
async function importAcornJsx() {
  try {
    // acorn-jsx 5.x works as a plugin source for acorn 8.
    return await import('acorn-jsx');
  } catch {
    return null;
  }
}

/**
 * Find a function node by name in the AST.
 */
function findFunctionNode(ast, functionName) {
  const nodes = [];

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }

    // Check if this is the function we're looking for
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      const name = node.id?.name || (node.type === 'VariableDeclarator' && node.id?.name);
      if (name === functionName || node.params?.some(p => p.name === functionName)) {
        nodes.push(node);
      }
    }

    // Check for method definitions
    if (node.type === 'MethodDefinition' && node.key?.name === functionName) {
      nodes.push(node.value);
    }

    // Recurse
    for (const key of Object.keys(node)) {
      if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        val.forEach(walk);
      } else if (val && typeof val === 'object') {
        walk(val);
      }
    }
  }

  walk(ast);

  // Return the first matching function (most relevant)
  return nodes[0] || null;
}

/**
 * Lazily import acorn to avoid bundling issues.
 */
let _acornModule = null;
async function awaitImportAcorn() {
  if (_acornModule) return _acornModule;
  try {
    _acornModule = await import('acorn');
    return _acornModule;
  } catch {
    return null;
  }
}

// Context truncation constant (3,500 chars ~850 tokens)
export const MAX_CONTEXT_CHARS = 3500;

/**
 * Cap any text (file, screen, web) to MAX_CONTEXT_CHARS for AI input.
 * Prepends a compact memory prompt when available (Phase 2 local memory injection).
 */
export async function capContextForAi(text, query = '') {
  if (!text) return '';
  let capped = text.length <= MAX_CONTEXT_CHARS ? text : text.slice(0, MAX_CONTEXT_CHARS) + '... [truncated]';

  // Inject relevant memory BEFORE any cloud call (zero cloud dependency)
  if (query && query.trim()) {
    try {
      const { injectMemoryPrompt } = await import('../state/memoryStore');
      const prompt = await injectMemoryPrompt(query);
      if (prompt && prompt.length > 0) {
        // Prepend memory prompt; cap total to MAX_CONTEXT_CHARS
        const withMemory = `--- RELEVANT MEMORY ---\r\n${prompt}\r\n--- END MEMORY ---\r\n\r\n${capped}`;
        return withMemory.length <= MAX_CONTEXT_CHARS
          ? withMemory
          : withMemory.slice(0, MAX_CONTEXT_CHARS) + '... [truncated]';
      }
    } catch {
      // Memory injection is optional — fall back to no memory
    }
  }

  return capped;
}
