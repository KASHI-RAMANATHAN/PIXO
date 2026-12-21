// Small, dependency-free Markdown parser with an explicit HTML sanitizer boundary.
// Raw HTML from AI replies or captured screen content is always escaped, never injected.

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(raw) {
  const cleaned = String(raw ?? '').trim();
  if (!cleaned) return '';
  if (/[\u0000-\u001f]/.test(cleaned)) return '';
  // Only explicit http(s) and mailto links are allowed. Reject data:, javascript:, file:, //host.
  if (!/^(https?:\/\/|mailto:)/i.test(cleaned)) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
  } catch {
    // Invalid URL.
  }
  return '';
}

function isSafeHttpUrlForDisplay(href) {
  return /^https?:\/\//i.test(href) || /^mailto:/i.test(href);
}

const FENCE_RE = /^\s*(```+|~~~+)\s*([A-Za-z0-9_+#.-]*)\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const HR_RE = /^\s{0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.+)$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;

function findClosingDelimiter(text, delimiter, start) {
  const idx = text.indexOf(delimiter, start);
  if (idx <= start) return -1;
  return idx;
}

function parseInline(text, depth = 0) {
  const input = String(text ?? '');
  if (!input) return [];
  if (depth > 4) return [{ type: 'text', text: input }];

  const nodes = [];
  let buffer = '';
  const flush = () => {
    if (buffer) {
      nodes.push({ type: 'text', text: buffer });
      buffer = '';
    }
  };

  let i = 0;
  while (i < input.length) {
    const ch = input[i];

    // Inline code: `code` or ``code with ` inside``.
    if (ch === '`') {
      let run = 1;
      while (input[i + run] === '`') run += 1;
      const delimiter = '`'.repeat(run);
      const close = input.indexOf(delimiter, i + run);
      if (close > i + run) {
        flush();
        nodes.push({ type: 'code', text: input.slice(i + run, close) });
        i = close + run;
        continue;
      }
      buffer += delimiter;
      i += run;
      continue;
    }

    // Markdown links [label](url) with sanitized href.
    if (ch === '[') {
      const closeLabel = input.indexOf('](', i + 1);
      if (closeLabel > i) {
        const closeUrl = input.indexOf(')', closeLabel + 2);
        if (closeUrl > closeLabel) {
          const label = input.slice(i + 1, closeLabel);
          const rawUrl = input.slice(closeLabel + 2, closeUrl).trim();
          const href = sanitizeUrl(rawUrl);
          flush();
          if (href && isSafeHttpUrlForDisplay(href)) {
            nodes.push({
              type: 'link',
              href,
              children: parseInline(label, depth + 1),
            });
          } else {
            // Unsafe schemes are kept as inert text, never as an href.
            nodes.push({ type: 'text', text: label || rawUrl });
          }
          i = closeUrl + 1;
          continue;
        }
      }
    }

    // Bold **text** or __text__.
    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const delimiter = input.slice(i, i + 2);
      const close = findClosingDelimiter(input, delimiter, i + 2);
      if (close > i + 2) {
        flush();
        nodes.push({
          type: 'strong',
          children: parseInline(input.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
      buffer += delimiter;
      i += 2;
      continue;
    }

    // Strikethrough ~~text~~.
    if (input.startsWith('~~', i)) {
      const close = findClosingDelimiter(input, '~~', i + 2);
      if (close > i + 2) {
        flush();
        nodes.push({
          type: 'del',
          children: parseInline(input.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
      buffer += '~~';
      i += 2;
      continue;
    }

    // Italic *text* or _text_.
    if (ch === '*' || ch === '_') {
      const next = input[i + 1];
      const isWordUnderscore = ch === '_' && /[A-Za-z0-9]/.test(input[i - 1] || '');
      if (next && next !== ch && !isWordUnderscore) {
        let close = input.indexOf(ch, i + 1);
        while (close > i + 1 && input[close - 1] === '\\') {
          close = input.indexOf(ch, close + 1);
        }
        if (close > i + 1) {
          flush();
          nodes.push({
            type: 'em',
            children: parseInline(input.slice(i + 1, close), depth + 1),
          });
          i = close + 1;
          continue;
        }
      }
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return nodes;
}

function parseLineBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block. An unclosed fence renders the remaining text as code
    // so streaming partial replies stay readable.
    const fence = line.match(FENCE_RE);
    if (fence) {
      const marker = fence[1][0];
      const minLength = fence[1].length;
      const lang = fence[2] || '';
      const codeLines = [];
      i += 1;
      while (i < lines.length) {
        const closing = lines[i].match(/^\s*(```+|~~~+)\s*$/);
        if (closing && closing[1][0] === marker && closing[1].length >= minLength) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: 'code',
        lang,
        code: codeLines.join('\n'),
      });
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: Math.min(6, heading[1].length),
        inline: parseInline(heading[2]),
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoteLines = [];
      while (i < lines.length) {
        const match = lines[i].match(QUOTE_RE);
        if (!match) break;
        quoteLines.push(match[1]);
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        inline: parseInline(quoteLines.join('\n')),
      });
      continue;
    }

    const listMatch = line.match(LIST_RE);
    if (listMatch) {
      const baseIndent = listMatch[1].length;
      const ordered = /\d/.test(listMatch[2]);
      const items = [];
      while (i < lines.length) {
        const match = lines[i].match(LIST_RE);
        if (!match) break;
        // A different list type starts a new list block.
        if (/\d/.test(match[2]) !== ordered && match[1].length <= baseIndent) break;
        items.push({ inline: parseInline(match[3]) });
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph: consume until a blank line or a line that starts another block.
    const paragraphLines = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (
        paragraphLines.length > 0 &&
        (FENCE_RE.test(current) ||
          HEADING_RE.test(current) ||
          HR_RE.test(current) ||
          LIST_RE.test(current) ||
          QUOTE_RE.test(current))
      ) {
        break;
      }
      paragraphLines.push(current.trim());
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      inline: parseInline(paragraphLines.join('\n')),
    });
  }

  return blocks;
}

function inlineToSafeHtml(nodes) {
  return nodes
    .map((node) => {
      if (node.type === 'text') return escapeHtml(node.text);
      if (node.type === 'code') return `<code>${escapeHtml(node.text)}</code>`;
      if (node.type === 'strong') return `<strong>${inlineToSafeHtml(node.children)}</strong>`;
      if (node.type === 'em') return `<em>${inlineToSafeHtml(node.children)}</em>`;
      if (node.type === 'del') return `<del>${inlineToSafeHtml(node.children)}</del>`;
      if (node.type === 'link') {
        const href = sanitizeUrl(node.href);
        if (!href || !isSafeHttpUrlForDisplay(href)) {
          return inlineToSafeHtml(node.children);
        }
        return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${inlineToSafeHtml(node.children)}</a>`;
      }
      return '';
    })
    .join('');
}

function blocksToSafeHtml(blocks) {
  return blocks
    .map((block) => {
      if (block.type === 'paragraph') return `<p>${inlineToSafeHtml(block.inline)}</p>`;
      if (block.type === 'heading') {
        const tag = `h${block.level}`;
        return `<${tag}>${inlineToSafeHtml(block.inline)}</${tag}>`;
      }
      if (block.type === 'code') {
        const cls = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : '';
        return `<pre><code${cls}>${escapeHtml(block.code)}</code></pre>`;
      }
      if (block.type === 'blockquote') {
        return `<blockquote>${inlineToSafeHtml(block.inline)}</blockquote>`;
      }
      if (block.type === 'list') {
        const tag = block.ordered ? 'ol' : 'ul';
        const items = block.items
          .map((item) => `<li>${inlineToSafeHtml(item.inline)}</li>`)
          .join('');
        return `<${tag}>${items}</${tag}>`;
      }
      if (block.type === 'hr') return '<hr />';
      return '';
    })
    .join('');
}

export function parseMarkdown(text) {
  return parseLineBlocks(text);
}

/**
 * Parse Markdown, then serialize only the allowed, escaped subset to HTML.
 * Raw HTML in the source is treated as text, not as markup.
 */
export function markdownToSafeHtml(text) {
  return blocksToSafeHtml(parseLineBlocks(text));
}

/**
 * Return fenced code blocks with stable indexes for copy buttons.
 */
export function extractCodeBlocks(text) {
  const blocks = parseLineBlocks(text);
  const codeBlocks = [];
  blocks.forEach((block) => {
    if (block.type !== 'code') return;
    codeBlocks.push({
      index: codeBlocks.length,
      lang: block.lang || '',
      code: block.code,
    });
  });
  return codeBlocks;
}

export async function copyCodeBlock(code, clipboard) {
  const value = String(code ?? '');
  if (!value) return false;
  const target = clipboard || (typeof navigator !== 'undefined' ? navigator.clipboard : null);
  if (!target || typeof target.writeText !== 'function') return false;
  try {
    await target.writeText(value);
    return true;
  } catch {
    return false;
  }
}
