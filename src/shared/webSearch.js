// Lightweight server-side web search for the agent web_search tool.
// Uses DuckDuckGo HTML results (no API key, no LLM call). Returns compact items.

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    });
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveDdgUrl(rawHref) {
  let href = decodeHtmlEntities(String(rawHref || '').trim());
  if (href.startsWith('//')) href = `https:${href}`;
  const uddg = href.match(/[?&]uddg=([^&]+)/i);
  if (uddg) {
    try {
      href = decodeURIComponent(uddg[1]);
    } catch {
      // Keep original.
    }
  }
  try {
    const parsed = new URL(href);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseDuckDuckGoResults(html, limit = 5) {
  const source = String(html || '');
  const items = [];
  const seen = new Set();
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const matches = [...source.matchAll(linkRe)];
  for (const match of matches) {
    const url = resolveDdgUrl(match[1]);
    if (!url || seen.has(url)) continue;
    const title = stripTags(match[2]).slice(0, 180);
    if (!title) continue;
    // Try to find the nearest snippet block after this link.
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 2500);
    const snippetMatch = after.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).slice(0, 280) : '';
    items.push({ title, url, snippet });
    seen.add(url);
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * Search the web for a query. Never throws; returns { ok, items, error? }.
 */
export async function searchWeb(query, { limit = 5, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const cleanQuery = String(query || '').trim().slice(0, 300);
  if (!cleanQuery) return { ok: false, items: [], error: 'Missing search query.' };
  const safeLimit = Math.max(1, Math.min(8, Math.floor(Number(limit) || 5)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`,
      {
        method: 'GET',
        headers: {
          Accept: 'text/html',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 PIXO/1.0',
        },
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      return { ok: false, items: [], error: `Search failed (${res.status}).` };
    }
    const html = await res.text();
    const items = parseDuckDuckGoResults(html, safeLimit);
    if (items.length === 0) {
      return { ok: false, items: [], error: 'No search results found.' };
    }
    return { ok: true, items };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, items: [], error: 'Search timed out.' };
    }
    return { ok: false, items: [], error: 'Search service is unavailable right now.' };
  } finally {
    clearTimeout(timer);
  }
}
