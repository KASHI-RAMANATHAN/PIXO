// Lightweight zero-token webpage boilerplate cleaner & extractive TL;DR engine.
// Strips navigation, chrome, scripts, styles, and ads, then ranks main article
// sentences using keyword frequency, title overlap, and lead-sentence boost.

export const MAX_ARTICLE_CHARS = 4500;

const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'all', 'almost', 'alone', 'along',
  'already', 'also', 'although', 'always', 'among', 'and', 'another', 'any', 'anyone',
  'anything', 'are', 'around', 'away', 'back', 'because', 'been', 'before', 'being',
  'below', 'between', 'both', 'but', 'came', 'can', 'cannot', 'come', 'could', 'did',
  'does', 'doing', 'done', 'down', 'during', 'each', 'either', 'else', 'enough', 'even',
  'ever', 'every', 'few', 'find', 'first', 'for', 'from', 'further', 'get', 'gets',
  'getting', 'give', 'given', 'going', 'good', 'got', 'great', 'had', 'has', 'have',
  'having', 'her', 'here', 'hers', 'herself', 'high', 'him', 'himself', 'his', 'how',
  'however', 'into', 'its', 'itself', 'just', 'keep', 'know', 'large', 'last', 'later',
  'least', 'less', 'let', 'like', 'likely', 'little', 'long', 'look', 'made', 'make',
  'making', 'many', 'may', 'might', 'more', 'most', 'much', 'must', 'name', 'near',
  'need', 'never', 'new', 'next', 'not', 'now', 'off', 'often', 'old', 'once', 'one',
  'only', 'onto', 'open', 'other', 'others', 'our', 'ours', 'out', 'over', 'own',
  'page', 'part', 'people', 'perhaps', 'place', 'point', 'put', 'quite', 'rather',
  'really', 'right', 'said', 'same', 'saw', 'say', 'says', 'see', 'seem', 'seems',
  'seen', 'several', 'she', 'should', 'show', 'since', 'small', 'some', 'someone',
  'something', 'still', 'such', 'take', 'taken', 'tell', 'than', 'that', 'the', 'their',
  'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'thing', 'things',
  'think', 'this', 'those', 'though', 'three', 'through', 'thus', 'time', 'today',
  'together', 'too', 'took', 'toward', 'two', 'under', 'until', 'upon', 'use', 'used',
  'using', 'very', 'want', 'was', 'way', 'ways', 'well', 'were', 'what', 'when',
  'where', 'whether', 'which', 'while', 'who', 'whom', 'whose', 'why', 'will', 'with',
  'within', 'without', 'work', 'works', 'world', 'would', 'year', 'years', 'you',
  'your', 'yours',
]);

const BOILERPLATE_LINE_RE =
  /^(accept all( cookies)?|cookie (policy|settings|preferences)|privacy policy|terms of (use|service)|skip to (main )?content|sign in|log in|sign up|subscribe( now)?|read more|advertisement|sponsored|all rights reserved|menu|search|share on (x|twitter|linkedin|facebook)|table of contents|back to top)$/i;

const AD_CONTAINER_RE =
  /<(div|section|aside|ins|figure|ul)\b[^>]*(?:class|id|role|aria-label)\s*=\s*["'][^"']*(?:\bad\b|\bads\b|ad-slot|ad-banner|advert|sponsored|promo|cookie|gdpr|consent|newsletter|subscribe|social-share|share-bar|related-posts|sidebar|breadcrumb|comments?|nav-menu)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi;

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&ndash;': '-',
  '&mdash;': '—',
  '&lsquo;': "'",
  '&rsquo;': "'",
  '&ldquo;': '"',
  '&rdquo;': '"',
  '&hellip;': '…',
};

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|ndash|mdash|lsquo|rsquo|ldquo|rdquo|hellip|#39);/gi, (m) => {
      return HTML_ENTITY_MAP[m.toLowerCase()] || m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

/**
 * Validates that a user-supplied URL is a public http/https URL (blocking localhost,
 * loopback, private subnets, link-local metadata endpoints, and unsafe schemes).
 */
export function isPublicHttpUrl(rawInput) {
  let candidate = String(rawInput || '').trim().replace(/^[<("']+|[>)"']+$/g, '');
  if (!candidate) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return null;
    }

    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        a >= 224
      ) {
        return null;
      }
    }

    if (/^(fe80:|fc00:|fd00:|::ffff:)/i.test(host)) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Matches `tldr`, `summarize`, `tldr <url>`, or `summarize <url>`.
 */
export function matchSummarizeCommand(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  const exactMatch = trimmed.match(/^(tldr|tl;dr|summarize)(?:\s+(this|page|article|screen|it))?$/i);
  if (exactMatch) {
    return {
      id: 'summarize',
      badge: '0 TOKENS • INSTANT',
      url: null,
      invalidUrl: false,
      rawTarget: '',
    };
  }

  const withTarget = trimmed.match(/^(tldr|tl;dr|summarize)\s+(.+)$/i);
  if (!withTarget) return null;

  const target = withTarget[2].trim();
  const looksLikeUrlToken =
    /^(https?:\/\/|javascript:|data:|file:|ftp:|localhost\b|\d{1,3}(?:\.\d{1,3}){3}\b|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/|\?|#|$))/i.test(
      target
    );
  if (!looksLikeUrlToken) return null;

  const safeUrl = isPublicHttpUrl(target);
  if (!safeUrl) {
    return {
      id: 'summarize',
      badge: '0 TOKENS • BLOCKED',
      url: null,
      invalidUrl: true,
      rawTarget: target,
    };
  }

  return {
    id: 'summarize',
    badge: '0 TOKENS • INSTANT',
    url: safeUrl,
    invalidUrl: false,
    rawTarget: safeUrl,
  };
}

function cleanBlockText(fragment) {
  return decodeHtmlEntities(
    String(fragment || '')
      .replace(/<(br|\/p|\/div|\/section|\/article|\/li|\/h[1-6]|\/blockquote|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/**
 * Strips `<nav>`, `<header>`, `<footer>`, `<script>`, `<style>`, comments, and ad
 * containers from raw HTML, preserving main article paragraphs as clean plain text.
 */
export function stripHtmlBoilerplate(rawHtml) {
  const html = String(rawHtml || '');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const rawTitle = cleanBlockText(h1Match?.[1] || titleMatch?.[1] || '').split('\n')[0] || '';

  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|nav|header|footer|aside|form|dialog|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Two passes remove ad/cookie/sidebar wrappers without nested backtracking hazards
  cleaned = cleaned.replace(AD_CONTAINER_RE, ' ').replace(AD_CONTAINER_RE, ' ');

  // Prefer <article> or <main> when it contains real article copy
  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  let primaryBlock = cleaned;
  if (articleMatch) {
    const candidate = cleanBlockText(articleMatch[1]);
    if (candidate.length >= 180) primaryBlock = articleMatch[1];
  } else if (mainMatch) {
    const candidate = cleanBlockText(mainMatch[1]);
    if (candidate.length >= 180) primaryBlock = mainMatch[1];
  }

  // Extract structured paragraph-level text first (<p>, <blockquote>, <li>, <h2>, <h3>)
  const paragraphs = [];
  const pMatches = primaryBlock.matchAll(/<(p|blockquote|h2|h3|li)\b[^>]*>([\s\S]*?)<\/\1>/gi);
  for (const m of pMatches) {
    const tag = m[1].toLowerCase();
    const txt = cleanBlockText(m[2]).replace(/\n+/g, ' ').trim();
    if (!txt || BOILERPLATE_LINE_RE.test(txt)) continue;
    const minLen = tag === 'h2' || tag === 'h3' ? 14 : tag === 'li' ? 28 : 32;
    if (txt.length >= minLen) {
      paragraphs.push(txt);
    }
  }

  const text =
    paragraphs.length >= 2
      ? paragraphs.join('\n\n')
      : cleanBlockText(primaryBlock)
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length >= 24 && !BOILERPLATE_LINE_RE.test(line))
          .join('\n\n');

  return {
    title: rawTitle.slice(0, 140),
    text: text.trim(),
    paragraphs,
  };
}

export function extractArticleFromInput(rawInput, fallbackTitle = '') {
  const input = String(rawInput || '').trim();
  if (!input) {
    return { title: String(fallbackTitle || '').trim(), text: '', paragraphs: [] };
  }
  const looksHtml = /<\s*(html|body|article|main|p|div|nav|header|footer|script|style|h1)\b/i.test(input);
  if (looksHtml) {
    const stripped = stripHtmlBoilerplate(input);
    return {
      title: stripped.title || String(fallbackTitle || '').trim(),
      text: stripped.text,
      paragraphs: stripped.paragraphs,
    };
  }

  const lines = input
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter((l) => l.length >= 16 && !BOILERPLATE_LINE_RE.test(l));

  return {
    title: String(fallbackTitle || '').trim(),
    text: lines.join('\n\n'),
    paragraphs: lines,
  };
}

function tokenizeWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

function splitIntoSentences(text) {
  const paragraphs = String(text || '')
    .split(/\n{2,}|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const sentences = [];
  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const parts = paragraphs[pIdx].split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
    for (let sIdx = 0; sIdx < parts.length; sIdx++) {
      const s = parts[sIdx].trim().replace(/\s+/g, ' ');
      if (s.length >= 28) {
        sentences.push({
          text: s,
          isParaLead: sIdx === 0,
          paraIndex: pIdx,
        });
      }
    }
  }
  return sentences;
}

function jaccardSimilarity(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const w of setA) {
    if (setB.has(w)) overlap++;
  }
  return overlap / (setA.size + setB.size - overlap);
}

function trimBullet(text, maxChars = 190) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.55 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Generates an instant 3-bullet extractive TL;DR in pure JS (0 LLM tokens) using
 * keyword frequency + title overlap + lead-sentence boost.
 */
export function summarizeTextExtractive(rawText, options = {}) {
  const title = String(options.title || '').trim();
  const maxBullets = Math.max(1, Math.min(5, Number(options.maxBullets) || 3));
  const maxBulletChars = Number(options.maxBulletChars) || 190;

  const cleaned = String(rawText || '').trim();
  const strippedText = cleaned.slice(0, MAX_ARTICLE_CHARS).trimEnd();
  const candidates = splitIntoSentences(cleaned);

  if (candidates.length === 0) {
    const fallbackLines = cleaned
      .split(/\r?\n/)
      .map((l) => trimBullet(l, maxBulletChars))
      .filter((l) => l.length >= 12)
      .slice(0, maxBullets);
    return {
      bullets: fallbackLines.length > 0 ? fallbackLines : (cleaned ? [trimBullet(cleaned, maxBulletChars)] : []),
      strippedText,
      estimatedExplainFuel: Math.max(180, Math.min(600, Math.ceil(strippedText.length / 4) + 120)),
    };
  }

  // 1) Document-wide keyword frequency
  const freq = new Map();
  let maxFreq = 1;
  for (const cand of candidates) {
    for (const w of tokenizeWords(cand.text)) {
      const next = (freq.get(w) || 0) + 1;
      freq.set(w, next);
      if (next > maxFreq) maxFreq = next;
    }
  }

  // 2) Title keyword set for title-overlap boost
  const titleWords = new Set(tokenizeWords(title));

  // 3) Score every sentence
  const scored = candidates.map((cand, idx) => {
    const words = tokenizeWords(cand.text);
    const uniqueWords = Array.from(new Set(words));

    let keywordScore = 0;
    for (const w of uniqueWords) {
      keywordScore += (freq.get(w) || 0) / maxFreq;
    }
    const normalizedKwScore = keywordScore / Math.sqrt(Math.max(4, words.length));

    let titleOverlap = 0;
    if (titleWords.size > 0) {
      for (const w of uniqueWords) {
        if (titleWords.has(w)) titleOverlap++;
      }
    }
    const titleBoost = titleWords.size > 0 ? (titleOverlap / titleWords.size) * 2.4 : 0;

    // Lead-sentence boost: opening sentences & paragraph-start sentences carry key thesis
    const docLeadBoost = idx === 0 ? 1.75 : idx === 1 ? 1.15 : idx <= 3 ? 0.55 : 0;
    const paraLeadBoost = cand.isParaLead && idx > 0 ? 0.35 : 0;
    const metricBoost = /\b\d+(?:\.\d+)?%|\$\d+|\b\d{4}\b|\b\d+(?:k|m|b|ms|x)\b/i.test(cand.text) ? 0.3 : 0;
    const lengthPenalty = cand.text.length < 44 ? -0.6 : cand.text.length > 290 ? -0.35 : 0;

    return {
      idx,
      text: cand.text,
      words: uniqueWords,
      score: normalizedKwScore + titleBoost + docLeadBoost + paraLeadBoost + metricBoost + lengthPenalty,
    };
  });

  // 4) Pick top N distinct sentences by score, then restore natural reading order
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const picked = [];
  for (const item of ranked) {
    if (picked.length >= maxBullets) break;
    const duplicate = picked.some((p) => jaccardSimilarity(p.words, item.words) > 0.52);
    if (!duplicate) {
      picked.push(item);
    }
  }
  picked.sort((a, b) => a.idx - b.idx);

  return {
    bullets: picked.map((p) => trimBullet(p.text, maxBulletChars)),
    strippedText,
    estimatedExplainFuel: Math.max(180, Math.min(600, Math.ceil(strippedText.length / 4) + 120)),
  };
}

/**
 * Splits long text into paragraph/sentence-friendly chunks for map-reduce summarization.
 */
export function splitIntoChunks(rawText, chunkChars = MAX_ARTICLE_CHARS) {
  const text = String(rawText || '').trim();
  const size = Math.max(800, Number(chunkChars) || MAX_ARTICLE_CHARS);
  if (!text) return [];
  if (text.length <= size) return [text];
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(start, end);
      const breakAt = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '));
      if (breakAt > size * 0.45) {
        end = start + breakAt + (window[breakAt] === '.' ? 1 : 0);
      }
    }
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push(piece);
    start = end;
    while (start < text.length && /\s/.test(text[start])) start += 1;
  }
  return chunks;
}

/**
 * Map-reduce summarization for long/multi-page documents: map each chunk to its top
 * sentences, then reduce the mapped bullets into the final TL;DR (no hard truncate).
 */
export function summarizeMapReduce(rawText, options = {}) {
  const cleaned = String(rawText || '').trim();
  const maxBullets = Math.max(1, Math.min(5, Number(options.maxBullets) || 3));
  const maxBulletChars = Number(options.maxBulletChars) || 190;
  const chunks = splitIntoChunks(cleaned, options.chunkChars || MAX_ARTICLE_CHARS);
  if (chunks.length <= 1) {
    return summarizeTextExtractive(cleaned, options);
  }
  const mapped = [];
  chunks.forEach((chunk, idx) => {
    const part = summarizeTextExtractive(chunk, {
      title: options.title,
      maxBullets: Math.max(2, maxBullets),
      maxBulletChars,
    });
    part.bullets.forEach((bullet, order) => {
      mapped.push({ idx, order, text: bullet });
    });
  });
  const joined = mapped.map((m) => m.text).join('\n');
  const reduced = summarizeTextExtractive(joined, {
    title: options.title,
    maxBullets,
    maxBulletChars,
  });
  const preview = reduced.bullets.length > 0 ? reduced.bullets : mapped.slice(0, maxBullets).map((m) => m.text);
  const strippedText = cleaned.slice(0, MAX_ARTICLE_CHARS).trimEnd();
  return {
    bullets: preview,
    strippedText,
    mapReduce: true,
    chunkCount: chunks.length,
    estimatedExplainFuel: Math.max(180, Math.min(600, Math.ceil(strippedText.length / 4) + 120)),
  };
}

/**
 * Fetches a public URL (via safe Express `/api/pet/fetch-page` SSRF-guarded route,
 * falling back to direct browser fetch when CORS allows) or reads active screen text,
 * strips HTML boilerplate, and builds an instant 0-token 3-bullet TL;DR.
 * @param {{ url?: string | null, readActiveScreenText: () => Promise<any>, resolveProxyUrl?: (routePath: string) => string }} params
 */
export async function summarizeWebpageOrScreen({
  url = null,
  readActiveScreenText,
  resolveProxyUrl,
}) {
  if (url) {
    const safeUrl = isPublicHttpUrl(url);
    if (!safeUrl) {
      return {
        ok: false,
        error: 'Blocked unsafe or private URL. Use a public http:// or https:// page.',
      };
    }

    let rawPayload = null;
    let fetchedTitle = '';

    // 1) Prefer backend SSRF-guarded fetcher so CORS doesn't block public webpages
    if (typeof resolveProxyUrl === 'function') {
      try {
        const res = await fetch(resolveProxyUrl('/api/pet/fetch-page'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: safeUrl }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && typeof data?.text === 'string' && data.text.trim()) {
          rawPayload = data.text;
          fetchedTitle = typeof data.title === 'string' ? data.title : '';
        } else if (!res.ok && data?.error) {
          return { ok: false, error: String(data.error) };
        }
      } catch {
        // Fall through to direct fetch attempt
      }
    }

    // 2) Fallback direct fetch (for standalone preview without Express backend)
    if (!rawPayload) {
      try {
        const directRes = await fetch(safeUrl, { method: 'GET' });
        if (!directRes.ok) {
          return { ok: false, error: `Could not fetch page (${directRes.status}).` };
        }
        const html = await directRes.text();
        const extracted = extractArticleFromInput(html, new URL(safeUrl).hostname);
        rawPayload = extracted.text;
        fetchedTitle = extracted.title;
      } catch {
        return {
          ok: false,
          error: 'Could not reach that URL (blocked by site CORS or unreachable). Copy the page text and run `tldr` instead.',
        };
      }
    }

    const article = extractArticleFromInput(rawPayload, fetchedTitle || new URL(safeUrl).hostname);
    if (!article.text) {
      return {
        ok: false,
        error: 'No main article paragraphs remained after stripping navigation, scripts, and ads.',
      };
    }

    const summary = article.text.length > MAX_ARTICLE_CHARS
      ? summarizeMapReduce(article.text, { title: article.title, maxBullets: 3 })
      : summarizeTextExtractive(article.text, { title: article.title, maxBullets: 3 });
    return {
      ok: true,
      title: article.title || new URL(safeUrl).hostname,
      url: safeUrl,
      source: 'url',
      bullets: summary.bullets,
      mapReduce: Boolean(summary.mapReduce),
      strippedText: summary.strippedText,
      estimatedExplainFuel: summary.estimatedExplainFuel,
    };
  }

  // Active screen / clipboard path (`tldr` / `summarize`)
  const screen = await readActiveScreenText();
  if (!screen?.text?.trim()) {
    return {
      ok: false,
      error: 'Copy article text or pass a URL like `summarize https://example.com` to get an instant 0-token TL;DR.',
    };
  }

  const article = extractArticleFromInput(screen.text, screen.windowTitle || '');
  const textToScore = article.text || screen.text;
  const useMapReduce = textToScore.length > MAX_ARTICLE_CHARS || Boolean(screen.isMultiPagePdf && screen.truncated);
  const summary = useMapReduce
    ? summarizeMapReduce(textToScore, { title: article.title, maxBullets: 3 })
    : summarizeTextExtractive(textToScore, { title: article.title, maxBullets: 3 });
  const bullets = [...summary.bullets];
  if (summary.mapReduce) {
    bullets.push(`Long document handled with map-reduce across ${summary.chunkCount || 'multiple'} chunks.`);
  }
  if (screen.lossy) {
    bullets.push(`Text encoding: ${screen.encoding || 'windows-1252'} (lossy fallback).`);
  }
  return {
    ok: true,
    title: article.title || screen.windowTitle || 'Active Page',
    url: '',
    source: screen.source || 'screen',
    bullets,
    mapReduce: Boolean(summary.mapReduce),
    strippedText: summary.strippedText,
    estimatedExplainFuel: summary.estimatedExplainFuel,
  };
}
