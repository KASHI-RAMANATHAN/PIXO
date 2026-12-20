// Deterministic local command router that runs BEFORE any LLM call (0 tokens).
// Handles:
// - yt <query>            -> YouTube search
// - gh <query>            -> GitHub search
// - search <query>        -> Google search
// - mail <email> <subj>   -> Gmail compose URL + mailto: fallback link

import { isSafeHttpUrl, isTauriEnv, openSafeUrl } from '../desktop/tauriBridge';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isAllowedExternalUrl(raw) {
  const str = String(raw || '').trim();
  if (!str) return false;
  if (/^mailto:/i.test(str)) {
    return /^mailto:[^\s?]+(\?.*)?$/i.test(str);
  }
  return isSafeHttpUrl(str);
}

/**
 * Opens an allowlisted external URL via:
 * 1) Tauri v2 opener plugin (`plugin:opener|open_url`) if present
 * 2) Existing safe Rust `open_safe_url` command in Tauri
 * 3) Safe browser anchor navigation (no window.open popup blocking)
 */
export async function openViaOpener(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!isAllowedExternalUrl(url)) return false;

  if (isTauriEnv()) {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke === 'function') {
      try {
        await invoke('plugin:opener|open_url', { url });
        return true;
      } catch {
        // Fallback to our safe Rust command below
      }
    }
    return openSafeUrl(url);
  }

  // Safe browser fallback via temporary anchor element (noopener noreferrer)
  const a = document.createElement('a');
  a.href = url;
  if (!/^mailto:/i.test(url)) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/**
 * Parses a raw Command Pill query into a zero-token local route, or returns null
 * if the query should continue to AI / built-in workflows.
 */
export function matchLocalCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // 1. YouTube search: `yt <query>`
  const ytMatch = trimmed.match(/^yt\s+(.+)$/i);
  if (ytMatch) {
    const query = ytMatch[1].trim();
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    return {
      id: 'yt',
      kind: 'local',
      badge: '0 TOKENS • LOCAL',
      headline: `YouTube: ${query}`,
      url,
      altUrl: '',
      altLabel: '',
      detail: `Opened YouTube search for "${query}".`,
    };
  }

  // 2. GitHub search: `gh <query>`
  const ghMatch = trimmed.match(/^gh\s+(.+)$/i);
  if (ghMatch) {
    const query = ghMatch[1].trim();
    const url = `https://github.com/search?q=${encodeURIComponent(query)}`;
    return {
      id: 'gh',
      kind: 'local',
      badge: '0 TOKENS • LOCAL',
      headline: `GitHub: ${query}`,
      url,
      altUrl: '',
      altLabel: '',
      detail: `Opened GitHub search for "${query}".`,
    };
  }

  // 3. Google search: `search <query>`
  const searchMatch = trimmed.match(/^search\s+(.+)$/i);
  if (searchMatch) {
    const query = searchMatch[1].trim();
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    return {
      id: 'search',
      kind: 'local',
      badge: '0 TOKENS • LOCAL',
      headline: `Google: ${query}`,
      url,
      altUrl: '',
      altLabel: '',
      detail: `Opened Google search for "${query}".`,
    };
  }

  // 4. Mail drafter: `mail <email> [subject]`
  const mailMatch = trimmed.match(/^mail\s+(\S+)(?:\s+([\s\S]+))?$/i);
  if (mailMatch) {
    const email = mailMatch[1].trim();
    if (!EMAIL_RE.test(email)) return null;
    const subject = (mailMatch[2] || '').trim();
    const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}${subject ? `&su=${encodeURIComponent(subject)}` : ''}`;
    const mailtoUrl = `mailto:${encodeURIComponent(email)}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
    return {
      id: 'mail',
      kind: 'local',
      badge: '0 TOKENS • LOCAL',
      headline: `Draft to ${email}`,
      url: gmailUrl,
      altUrl: mailtoUrl,
      altLabel: 'Mail App',
      detail: subject
        ? `Opened Gmail compose with subject "${subject}".`
        : `Opened Gmail compose addressed to ${email}.`,
    };
  }

  return null;
}

/**
 * Parses `find <query>` or `open <query>` into a zero-token local file search route.
 * Skips bare URLs/mailto URIs on `open` so explicit links aren't treated as filenames.
 */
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
};

const LOCAL_FILE_EXT_RE = /\.(pdf|txt|docx?|py|js|ts|jsx|tsx|css|html|json|md|xml|yaml|yml|exe|dll|bin|zip|tar|gz|rar|7z|rar|gif|jpg|jpeg|png|webp|bmp|svg|ico|mp3|mp4|mov|avi|mkv|webm|wav|ogg|flac|ttf|otf|woff|woff2|eot|csv|sqlite)$/i;

const DOMAIN_PATTERN_RE = /^[a-z0-9-]+(\.[a-z]{2,})+(?:\/.*)?$/i;

const LEAST_LIKELY_WORD_RE = /^[a-z]{5,}$/;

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

function maybeResolveWebApp(raw) {
  const normalized = raw.toLowerCase().trim();
  if (WEB_APP_MAP[normalized]) return WEB_APP_MAP[normalized];
  if (normalized.length < 5) return null;
  for (const word of Object.keys(WEB_APP_MAP)) {
    if (word.length >= normalized.length - 1 && word.length <= normalized.length + 1) {
      const dist = levenshtein(normalized, word);
      if (dist <= 1) return WEB_APP_MAP[word];
    }
  }
  return null;
}

function normalizeTargetAsUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    const url = trimmed.startsWith('http://') ? trimmed.replace(/^http:\/\//i, 'https://') : trimmed;
    return isSafeHttpUrl(url) ? url : null;
  }
  if (/^www\./i.test(trimmed)) {
    const url = `https://${trimmed}`;
    return isSafeHttpUrl(url) ? url : null;
  }
  if (DOMAIN_PATTERN_RE.test(trimmed) && !LOCAL_FILE_EXT_RE.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

const FOLLOWUP_CONJUNCTION_RE =
  /(?:\s+and\s+|\s+then\s+|,\s*)(summarize|explain|read|open|compress|review)\b/i;

/**
 * Splits compound prompts like "find X and summarize it" into the clean file query
 * and the follow-up action verb. Returns { cleanQuery, followUp }.
 */
export function splitCompoundFileQuery(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) return { cleanQuery: '', followUp: '' };
  const match = query.match(FOLLOWUP_CONJUNCTION_RE);
  if (!match) return { cleanQuery: query, followUp: '' };
  const cleanQuery = query.slice(0, match.index).trim();
  if (!cleanQuery) return { cleanQuery: query, followUp: '' };
  return { cleanQuery, followUp: match[1].toLowerCase() };
}

export function matchFileCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(find|open|launch|go\s+to)\s+(.+)$/i);
  if (!match) return null;

  const verb = match[1].toLowerCase();
  const rawQuery = match[2].trim();
  if (!rawQuery) return null;

  if (verb === 'open' || verb === 'launch' || verb === 'go to') {
    const webAppUrl = maybeResolveWebApp(rawQuery);
    if (webAppUrl) {
      return {
        id: 'open_web_app',
        verb,
        query: rawQuery,
        url: webAppUrl,
        badge: '0 TOKENS • LOCAL',
        kind: 'local',
        headline: `Open ${rawQuery}`,
        detail: `Opened ${rawQuery} in your browser.`,
      };
    }
    const url = normalizeTargetAsUrl(rawQuery);
    if (url) {
      return {
        id: 'open_url',
        verb,
        query: rawQuery,
        url,
        badge: '0 TOKENS • LOCAL',
        kind: 'local',
        headline: `Open ${url}`,
        detail: `Opened ${url} in your browser.`,
      };
    }
  }

  const isUrlLike = rawQuery.startsWith('http') || rawQuery.startsWith('mailto') || rawQuery.startsWith('www.');
  if (verb === 'open' && isUrlLike) return null;

  const { cleanQuery, followUp } = splitCompoundFileQuery(rawQuery);

  return {
    id: 'file_search',
    verb,
    query: cleanQuery,
    followUp,
    badge: '0 TOKENS • LOCAL',
  };
}

export function matchSummarizeCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  
  // Check for URL-based summarize
  const urlMatch = trimmed.match(/^(?:tldr|summarize)(?:\s+(https?:\/\/[^\s]+))?/i);
  if (urlMatch) {
    const url = urlMatch[1] || '';
    if (url && isSafeHttpUrl(url)) {
      return { id: 'summarize_url', url, badge: '0 TOKENS • LOCAL' };
    }
    if (!url) {
      // Just 'tldr' or 'summarize' without URL - handled by AI
      return { id: 'summarize_trigger', badge: '0 TOKENS • LOCAL' };
    }
    return { invalidUrl: true, badge: '0 TOKENS • LOCAL' };
  }
  return null;
}

const NOTE_STOPWORDS = new Set([
  'a', 'an', 'the', 'about', 'for', 'to', 'of', 'on', 'in', 'with', 'and',
  'me', 'my', 'please', 'quick', 'short', 'write', 'draft', 'open', 'notepad', 'textedit',
]);

function deriveNoteFilename(topic) {
  const words = String(topic || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !NOTE_STOPWORDS.has(w))
    .slice(0, 4);
  return words.join('-') || 'deskpet-note';
}

/**
 * Detects native editor writing prompts:
 * - "open notepad and write ..."
 * - "write a ... in notepad"
 * - "draft ... in notepad"
 */
export function matchNotepadCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  let topic = '';

  // Pattern 1: "open notepad and write ..." / "open textedit & write ..."
  const p1 = trimmed.match(
    /^open\s+(?:notepad|textedit|notes?)(?:\s*(?:and|&|,)\s*(?:write|draft|type|compose|make))?\s+(.+)$/i
  );
  if (p1) {
    topic = p1[1].trim();
  }

  // Pattern 2: "write a ... in notepad" / "draft ... in notepad" / "... into notepad"
  if (!topic) {
    const p2 = trimmed.match(
      /^(?:write|draft|compose|create|type)\s+(.+?)\s+(?:in|into|inside|using|with)\s+(?:notepad|textedit)\b[.!]?$/i
    );
    if (p2) {
      topic = p2[1].trim();
    }
  }

  if (!topic) return null;

  return {
    id: 'write_in_notepad',
    topic,
    filename: deriveNoteFilename(topic),
    prompt: topic,
  };
}

/**
 * Detects Coffee Mode commands (`coffee`, `coffee mode`, `stay awake`, `keep awake`).
 * Optional `on` / `off` suffix sets an explicit toggle state.
 */
export function matchCoffeeCommand(rawInput) {
  const trimmed = String(rawInput || '').trim().toLowerCase();
  if (!trimmed) return null;
  if (/^(?:coffee(?:\s+mode)?|stay\s*awake|keep\s*awake|caffeine)$/i.test(trimmed)) {
    return { id: 'coffee_mode', enabled: null, badge: '0 TOKENS • LOCAL' };
  }
  const explicit = trimmed.match(/^(?:coffee(?:\s+mode)?|stay\s*awake|keep\s*awake)\s+(on|off|enable|disable)$/i);
  if (explicit) {
    const val = explicit[1].toLowerCase();
    return {
      id: 'coffee_mode',
      enabled: val === 'on' || val === 'enable',
      badge: '0 TOKENS • LOCAL',
    };
  }
  return null;
}

/**
 * Detects local image compression commands (`compress <filename>`).
 */
export function matchCompressCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^compress\s+(.+)$/i);
  if (!match) return null;
  const target = match[1].trim().replace(/^["']|["']$/g, '');
  if (!target) return null;
  return {
    id: 'compress_image',
    target,
    badge: '0 TOKENS • LOCAL',
  };
}

/**
 * Detects screen pixel color eyedropper commands (`pick color`, `eyedropper`).
 */
export function matchEyedropperCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  if (/^(?:pick\s+colou?r|eyedropper|colou?r\s+picker|sample\s+colou?r)$/i.test(trimmed)) {
    return { id: 'pick_color', badge: '0 TOKENS • LOCAL' };
  }
  return null;
}

/**
 * Detects parallel full-text file search commands (`grep <keyword>`, `inside <keyword>`).
 */
export function matchGrepCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(?:grep|inside)\s+(.+)$/i);
  if (!match) return null;
  const keyword = match[1].trim().replace(/^["']|["']$/g, '');
  if (!keyword) return null;
  return {
    id: 'grep_files',
    keyword,
    badge: '0 TOKENS • LOCAL',
  };
}

/**
 * Detects local OS utility commands (`mute`, `dark mode`, `kill port`, `git status`)
 * so they execute offline with 0 tokens when typed into the Command Pill.
 */
export function matchOfflineMacroCommand(rawInput) {
  const lower = String(rawInput || '').trim().toLowerCase();
  if (!lower) return null;
  if (/^(?:toggle\s+)?mute(?:\s+audio)?$/i.test(lower)) {
    return { id: 'offline_macro', macroId: 'toggle_mute', badge: '0 TOKENS • LOCAL' };
  }
  if (/^(?:toggle\s+)?dark\s*mode$/i.test(lower)) {
    return { id: 'offline_macro', macroId: 'toggle_dark_mode', badge: '0 TOKENS • LOCAL' };
  }
  if (/^(?:kill|free)\s+port(?:\s+3000)?$/i.test(lower)) {
    return { id: 'offline_macro', macroId: 'kill_port_3000', badge: '0 TOKENS • LOCAL' };
  }
  if (/^git\s+status$/i.test(lower)) {
    return { id: 'offline_macro', macroId: 'git_status', badge: '0 TOKENS • LOCAL' };
  }
  return null;
}

export function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Friendly vibe-aware reply when user triggers an AI-only prompt while offline.
 */
export function getOfflineAiReply(vibe = 'bestie', petName = 'Bit') {
  if (vibe === 'hype') {
    return `${petName} OFFLINE MODE! No Wi-Fi right now, so my cloud brain is napping—but ALL my local Rust tools are wide awake!`;
  }
  if (vibe === 'silent') {
    return 'Offline. Cloud AI paused; local Rust tools ready.';
  }
  return 'No Wi-Fi right now, so my cloud brain is napping—but all my local Rust tools are wide awake!';
}

export async function runLocalCommand(route) {
  if (!route) return false;
  if (route.url) return openViaOpener(route.url);
  return false;
}

/**
 * Resolves a raw `open <target>` / `go to <target>` target.
 * Only for use where the caller wants to decide URL vs file-search routing.
 */
export function resolveOpenTarget(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  return maybeResolveWebApp(trimmed) || normalizeTargetAsUrl(trimmed);
}
