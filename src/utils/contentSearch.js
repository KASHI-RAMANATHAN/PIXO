// Superpower 4: Sub-50ms Parallel Full-Text File Search (0 AI tokens)
// Invokes Rust `search_file_contents` (walkdir + rayon across ~/Documents, ~/Desktop, ~/Downloads)
// with a realistic in-memory preview corpus in browser mode.

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

const PREVIEW_TEXT_FILES = [
  {
    name: 'deskpet_roadmap.md',
    path: '~/Desktop/deskpet_roadmap.md',
    folder: 'Desktop',
    ext: 'md',
    sizeBytes: 18432,
    lines: [
      '# DeskPet 2026 Roadmap',
      '- Ship zero-token local tools: Panic Clean, TL;DR, Coffee Mode, and grep search.',
      '- Keep bundle size under 10 MB with Tauri v2 + Rust rayon parallel workers.',
      '- Target latency: sub-50ms content search across Downloads and Documents.',
    ],
  },
  {
    name: 'api_notes.txt',
    path: '~/Desktop/notes/api_notes.txt',
    folder: 'Desktop',
    ext: 'txt',
    sizeBytes: 8192,
    lines: [
      'VITE_AI_PROXY_URL=https://api.deskpet.workers.dev',
      'Remember: free tier runs 25,000 daily fuel tokens; local grep uses 0 tokens.',
      'Webhook retry backoff uses 250ms exponential jitter on 429 rate limits.',
    ],
  },
  {
    name: 'design_tokens.json',
    path: '~/Downloads/design_tokens.json',
    folder: 'Downloads',
    ext: 'json',
    sizeBytes: 12288,
    lines: [
      '{ "obsidian": "#0A0A0B", "surface": "#111114", "lime": "#B8FF3B", "amber": "#FFBE3D" }',
      '{ "fontDisplay": "Syne", "fontMono": "JetBrains Mono", "radius": 12 }',
    ],
  },
  {
    name: 'metrics_pipeline.py',
    path: '~/Documents/Code/metrics_pipeline.py',
    folder: 'Documents',
    ext: 'py',
    sizeBytes: 6420,
    lines: [
      'def compute_latency_p95(samples):',
      '    # Verify sub-50ms threshold for local grep and clipboard checks',
      '    return sorted(samples)[int(len(samples) * 0.95)]',
    ],
  },
  {
    name: 'expenses_2026.csv',
    path: '~/Documents/Finance/expenses_2026.csv',
    folder: 'Documents',
    ext: 'csv',
    sizeBytes: 4096,
    lines: [
      'date,category,amount,note',
      '2026-12-01,Cloudflare Workers,0.00,Free tier proxy deployment',
      '2026-12-12,Domain Renewal,12.00,Annual DNS & SSL cert',
    ],
  },
  {
    name: 'useShortcuts.jsx',
    path: '~/Documents/Code/useShortcuts.jsx',
    folder: 'Documents',
    ext: 'jsx',
    sizeBytes: 5120,
    lines: [
      'export function useShortcuts(onTogglePill) {',
      '  // Bind CommandOrControl+Shift+P global command launcher and Escape dismiss',
      '  return { shortcut: "CommandOrControl+Shift+P" };',
      '}',
    ],
  },
];

/**
 * Searches inside `.txt`, `.md`, `.py`, `.js`, `.jsx`, `.json`, `.csv` files across
 * ~/Documents, ~/Desktop, and ~/Downloads using Rust `walkdir + rayon`.
 * @param {string} keyword
 */
export async function searchFileContents(keyword) {
  const query = String(keyword || '').trim();
  if (!query) {
    return { hits: [], elapsedMs: 0, simulated: false };
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const invoke = getInvoke();

  if (invoke) {
    try {
      const rows = await invoke('search_file_contents', { keyword: query });
      const elapsedMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
      );
      const hits = Array.isArray(rows)
        ? rows.slice(0, 4).map((r) => ({
            name: String(r?.name || 'file'),
            path: String(r?.path || ''),
            folder: String(r?.folder || ''),
            ext: String(r?.ext || ''),
            lineNumber: Number(r?.lineNumber) || 1,
            snippet: String(r?.snippet || ''),
            matchCount: Number(r?.matchCount) || 1,
            sizeBytes: Number(r?.sizeBytes) || 0,
          }))
        : [];
      return { hits, elapsedMs, simulated: false };
    } catch {
      return { hits: [], elapsedMs: 0, simulated: false };
    }
  }

  // Fast browser-preview search across mock workspace documents
  const qLower = query.toLowerCase();
  const hits = [];
  for (const doc of PREVIEW_TEXT_FILES) {
    let matchCount = 0;
    let firstLine = 0;
    let firstSnippet = '';
    doc.lines.forEach((line, idx) => {
      if (line.toLowerCase().includes(qLower)) {
        matchCount += 1;
        if (firstLine === 0) {
          firstLine = idx + 1;
          firstSnippet = line.trim().slice(0, 130);
        }
      }
    });
    if (matchCount > 0) {
      hits.push({
        name: doc.name,
        path: doc.path,
        folder: doc.folder,
        ext: doc.ext,
        lineNumber: firstLine,
        snippet: firstSnippet,
        matchCount,
        sizeBytes: doc.sizeBytes,
      });
    }
  }

  hits.sort((a, b) => b.matchCount - a.matchCount || a.name.localeCompare(b.name));
  const elapsedMs = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
  );
  return { hits: hits.slice(0, 4), elapsedMs, simulated: true };
}
