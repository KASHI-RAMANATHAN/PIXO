// Lightweight zero-token clipboard detector & transformer.
// Detects:
// - URLs containing tracking params (utm_*, si=, igshid, fbclid, gclid, etc.) -> "Clean Link"
// - Raw valid JSON -> "Format JSON"
// - Unix timestamps (10-digit sec / 13-digit ms) -> "Convert Time"
// - Hex colors (#RGB / #RRGGBB) -> "Copy RGB"

const TRACKING_PARAMS = new Set([
  'si',
  'igshid',
  'igsh',
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'spm',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
]);

function isTrackingParam(name) {
  const lower = String(name || '').toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMS.has(lower);
}

function hexToRgbAndHsl(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;

  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rf:
        h = (gf - bf) / d + (gf < bf ? 6 : 0);
        break;
      case gf:
        h = (bf - rf) / d + 2;
        break;
      default:
        h = (rf - gf) / d + 4;
        break;
    }
    h /= 6;
  }

  return {
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`,
    upper: `#${full.toUpperCase()}`,
  };
}

function shorten(str, max = 56) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Inspects copied text locally and returns a 1-click zero-token transform descriptor,
 * or null if nothing actionable is detected.
 */
export function detectClipboardTool(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 25000) return null;

  // 1. URL with tracking params (utm_*, si=, igshid, fbclid, etc.)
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
        const cleaned = parsed.toString();
        return {
          id: 'clean_link',
          kind: 'url',
          badge: '0 TOKENS • LOCAL',
          label: `${removed.length} tracker${removed.length === 1 ? '' : 's'} detected`,
          actionLabel: 'Clean Link',
          preview: shorten(cleaned, 48),
          detail: `Removed ${removed.join(', ')} and copied clean URL.`,
          result: cleaned,
          source: text,
        };
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  // 2. Raw JSON object or array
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
          id: 'format_json',
          kind: 'json',
          badge: '0 TOKENS • LOCAL',
          label: `Raw JSON (${lines} lines)`,
          actionLabel: 'Format JSON',
          preview: shorten(formatted, 48),
          detail: `Formatted ${lines} lines of JSON and copied to clipboard.`,
          result: formatted,
          source: text,
        };
      }
    } catch {
      // Not valid JSON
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
      const result = `${readable} (${iso})`;
      return {
        id: 'convert_time',
        kind: 'timestamp',
        badge: '0 TOKENS • LOCAL',
        label: `Unix timestamp (${text.length === 10 ? 'sec' : 'ms'})`,
        actionLabel: 'Convert Time',
        preview: readable,
        detail: `Converted ${text} to local time & ISO and copied.`,
        result,
        source: text,
      };
    }
  }

  // 4. Hex color (#RGB or #RRGGBB)
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(text)) {
    const { rgb, hsl, upper } = hexToRgbAndHsl(text);
    return {
      id: 'convert_color',
      kind: 'color',
      badge: '0 TOKENS • LOCAL',
      label: `Hex color ${upper}`,
      actionLabel: 'Copy RGB',
      preview: `${rgb} · ${hsl}`,
      detail: `Converted ${upper} → ${rgb} (${hsl}) and copied RGB.`,
      result: rgb,
      swatch: upper,
      source: text,
    };
  }

  return null;
}

export const CLIPBOARD_TOOL_SAMPLES = {
  link: 'https://youtu.be/dQw4w9WgXcQ?si=abc123XYZ&utm_source=share&utm_medium=social&igshid=12345',
  json: '{"pet":"bitbot","tokens":0,"local":true,"folders":["Downloads","Desktop","Documents"]}',
  time: String(Math.floor(Date.now() / 1000)),
  color: '#B8FF3B',
};
