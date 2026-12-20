// Deterministic token-tree parser for PIXO commands.
// Replaces regex command soup with a clean { verb, args, normalized } structure.
// Executes exact 0-token local commands immediately before touching the network.

import { searchUserFiles, openPathViaOpener, readLocalDocument } from '../desktop/tauriBridge';
import { openViaOpener, matchCoffeeCommand, matchCompressCommand, matchEyedropperCommand, matchGrepCommand, matchOfflineMacroCommand, matchNotepadCommand, matchSummarizeCommand, matchLocalCommand, matchFileCommand } from './localRouter';

// Web app resolution map (exact + fuzzy)
const WEB_APP_MAP = {
  youtube: 'https://www.youtube.com',
  yt: 'https://www.youtube.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  mail: 'https://mail.google.com',
  github: 'https://github.com',
  chatgpt: 'https://chatgpt.com',
  spotify: 'https://open.spotify.com',
  whatsapp: 'https://web.whatsapp.com',
  netflix: 'https://www.netflix.com',
  reddit: 'https://www.reddit.com',
  linkedin: 'https://www.linkedin.com',
  instagram: 'https://www.instagram.com',
  ig: 'https://www.instagram.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  vscode: 'vscode',
};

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
    if (appUrl) {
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
 * Resolve a single word to a web app URL if it's a known app.
 */
function resolveWebApp(word) {
  const normalized = word.toLowerCase().trim();
  if (WEB_APP_MAP[normalized]) return WEB_APP_MAP[normalized];

  // Fuzzy match for short words
  if (normalized.length < 5) return null;
  for (const [key, url] of Object.entries(WEB_APP_MAP)) {
    if (key.length >= normalized.length - 1 && key.length <= normalized.length + 1) {
      if (levenshtein(normalized, key) <= 1) return url;
    }
  }
  return null;
}

/**
 * Levenshtein distance for fuzzy matching.
 */
function levenshtein(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;
  const prev = new Array(m + 1);
  const curr = new Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= m; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev.length = 0;
    prev.push.apply(prev, curr);
  }
  return prev[m];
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

  // open <app/site/file> - resolve web apps or fall back to file search
  if (token.verb === 'open' || token.verb === 'launch' || token.verb === 'go to') {
    const appUrl = resolveWebApp(token.args);
    if (appUrl) {
      return { executed: true, type: 'open_web', url: appUrl, label: token.args };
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
function normalizeFileQuery(query) {
  return query
    .replace(/_/g, ' ')
    .replace(/-/g, ' ')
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
 * Returns { success: true, node, code } or { success: false, error, line, column }.
 */
export function parseCodeWithAst(code, options = {}) {
  const acorn = awaitImportAcorn();
  if (!acorn) {
    return { success: false, error: 'acorn not available' };
  }

  try {
    const ast = acorn.parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      locations: true,
      ...options,
    });

    // If there's a specific function/identifier to find, extract just that node
    if (options.targetFunction) {
      const node = findFunctionNode(ast, options.targetFunction);
      if (node) {
        const start = node.start;
        const end = node.end;
        return {
          success: true,
          node,
          code: code.slice(start, end),
          range: { start, end },
        };
      }
    }

    // Return the full AST for general inspection
    return { success: true, ast, code };
  } catch (err) {
    // Syntax error - extract line/column
    if (err.message && /at position (\d+) col (\d+)/i.test(err.message)) {
      const posMatch = err.message.match(/at position (\d+) col (\d+)/i);
      const lineMatch = err.message.match(/Line (\d+), column (\d+)/i);

      let line = 1;
      let column = 1;
      let offset = 0;

      if (posMatch) {
        offset = parseInt(posMatch[1], 10);
        column = parseInt(posMatch[2], 10);
        // Calculate line from offset
        const lines = code.slice(0, offset).split('\n');
        line = lines.length;
      } else if (lineMatch) {
        line = parseInt(lineMatch[1], 10);
        column = parseInt(lineMatch[2], 10);
        // Calculate offset from line/column
        const lines = code.split('\n');
        let offsetCalc = 0;
        for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
          offsetCalc += lines[i].length + 1;
        }
        offset = offsetCalc + column - 1;
      }

      return {
        success: false,
        error: err.message,
        line,
        column,
        offset,
        snippet: code.slice(Math.max(0, offset - 50), Math.min(code.length, offset + 50)),
      };
    }

    return { success: false, error: err.message };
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
 */
export function capContextForAi(text) {
  if (!text) return '';
  if (text.length <= MAX_CONTEXT_CHARS) return text;
  return text.slice(0, MAX_CONTEXT_CHARS) + '... [truncated]';
}
