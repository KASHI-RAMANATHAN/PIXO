/**
 * Proactive Clipboard Intelligence watcher.
 * Detects structured/messy clipboard content locally with zero latency:
 * - JSON blobs -> Format JSON
 * - Unix timestamps (10-digit sec / 13-digit ms) -> Convert Timestamp
 * - Tracking-heavy URLs -> Strip Tracking Params
 * - Hex colors -> Copy RGB
 * - Error / stack traces -> Diagnose Error (hands off to /api/pet/assist)
 */

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'igsh',
  'si',
  'ref',
  'ref_src',
  'spm',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
]);

function isTrackingParam(name) {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMS.has(lower);
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgb(${r}, ${g}, ${b})`;
}

export function inspectClipboard(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 20000) return null;

  // 1. Messy URL with tracking params
  if (/^https?:\/\/\S+$/i.test(text)) {
    try {
      const parsed = new URL(text);
      const removed = [];
      for (const key of [...parsed.searchParams.keys()]) {
        if (isTrackingParam(key)) {
          removed.push(key);
          parsed.searchParams.delete(key);
        }
      }
      if (removed.length > 0) {
        const cleanUrl = parsed.toString();
        return {
          kind: 'url',
          label: `Clean ${removed.length} tracking param${removed.length === 1 ? '' : 's'}`,
          actionLabel: 'Strip Tracking Params',
          result: cleanUrl,
          preview: cleanUrl.length > 64 ? `${cleanUrl.slice(0, 61)}…` : cleanUrl,
          requiresAi: false,
          source: text,
        };
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  // 2. Unformatted or valid JSON blob
  if (
    (text.startsWith('{') && text.endsWith('}')) ||
    (text.startsWith('[') && text.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(text);
      const formatted = JSON.stringify(parsed, null, 2);
      if (formatted !== text) {
        const lines = formatted.split('\n').length;
        return {
          kind: 'json',
          label: `Detected messy JSON (${lines} lines)`,
          actionLabel: 'Format JSON',
          result: formatted,
          preview: formatted.replace(/\s+/g, ' ').slice(0, 68),
          requiresAi: false,
          source: text,
        };
      }
    } catch {
      // Fall through to error check
    }
  }

  // 3. Unix timestamp (10-digit seconds or 13-digit milliseconds)
  if (/^\d{10}$/.test(text) || /^\d{13}$/.test(text)) {
    const num = Number(text);
    const ms = text.length === 10 ? num * 1000 : num;
    // Reasonable range: 2000-01-01 to 2100-01-01
    if (ms >= 946684800000 && ms <= 4102444800000) {
      const date = new Date(ms);
      const iso = date.toISOString();
      const readable = date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'medium',
      });
      return {
        kind: 'timestamp',
        label: `Unix timestamp (${text.length === 10 ? 'sec' : 'ms'})`,
        actionLabel: 'Convert Timestamp',
        result: `${readable} (${iso})`,
        preview: readable,
        requiresAi: false,
        source: text,
      };
    }
  }

  // 4. Hex color
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(text)) {
    const rgb = hexToRgb(text);
    return {
      kind: 'color',
      label: `Hex color ${text.toUpperCase()}`,
      actionLabel: 'Copy RGB',
      result: rgb,
      preview: rgb,
      swatch: text,
      requiresAi: false,
      source: text,
    };
  }

  // 5. Error / stack trace detection (routes to Jarvis AI on click)
  const looksLikeError =
    /\b(TypeError|SyntaxError|ReferenceError|RangeError|URIError|Traceback \(most recent call last\)|UnhandledPromiseRejection|NullPointerException|panic:|Exception in thread)\b/.test(
      text
    ) || /\bat\s+[\w.$<>]+\s*\([^)]+:\d+:\d+\)/.test(text);

  if (looksLikeError) {
    const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || text;
    return {
      kind: 'error',
      label: 'Error trace detected in clipboard',
      actionLabel: 'Diagnose Error',
      result: '',
      preview: firstLine.trim().slice(0, 68),
      requiresAi: true,
      source: text,
    };
  }

  return null;
}

export const CLIPBOARD_SAMPLES = {
  json: '{"pet":"bitbot","vibe":"bestie","eyeRatio":0.29,"tools":["clean","focus","tldr","sync"]}',
  url: 'https://example.com/pixel-buddy?utm_source=twitter&utm_medium=social&fbclid=IwAR9xyz&tab=tools',
  timestamp: String(Math.floor(Date.now() / 1000)),
  color: '#7BF7C4',
  error:
    "TypeError: Cannot read properties of undefined (reading 'trim')\n    at parseNote (src/stash.ts:42:18)\n    at handleDrop (src/App.tsx:188:9)",
};
