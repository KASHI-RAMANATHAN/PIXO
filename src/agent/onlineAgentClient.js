// Frontend client for the online-LLM-first agent endpoints.
// POST /api/agent/plan     -> Action AST plan
// POST /api/agent/select   -> pick best search result
// POST /api/agent/generate -> synthesize text from gathered input
// POST /api/pet/web-search -> DuckDuckGo results via server proxy
// No provider keys live in frontend code; BYOK headers are optional.

import { resolveProxyUrl } from '../utils/aiClient';
import { loadByokState } from '../state/usageStore';

function byokHeaders(byokOverride) {
  const candidate = byokOverride && byokOverride.active ? byokOverride : loadByokState();
  if (candidate?.active && candidate.apiKey && candidate.provider) {
    return {
      'x-byok-key': String(candidate.apiKey),
      'x-byok-provider': String(candidate.provider),
    };
  }
  return {};
}

async function postJson(routePath, body, { signal = null, byok = null } = {}) {
  const url = resolveProxyUrl(routePath);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...byokHeaders(byok),
      },
      body: JSON.stringify(body || {}),
      signal: signal || undefined,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const offlineErr = new Error('Could not reach the PIXO online AI service.');
    offlineErr.isOffline = true;
    offlineErr.cause = err;
    throw offlineErr;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      typeof data?.error === 'string' && data.error.trim()
        ? data.error
        : 'Online AI request failed.'
    );
    err.status = res.status;
    err.code = typeof data?.code === 'string' ? data.code : undefined;
    err.attempts = Array.isArray(data?.attempts) ? data.attempts : [];
    throw err;
  }
  return data;
}

export async function requestAgentPlan({ request, repair = null, signal = null, byok = null } = {}) {
  const payload = { request };
  if (repair) payload.repair = repair;
  const data = await postJson('/api/agent/plan', payload, { signal, byok });
  return {
    type: data?.type === 'actions' ? 'actions' : 'answer',
    reply: typeof data?.reply === 'string' ? data.reply : '',
    steps: Array.isArray(data?.steps) ? data.steps : [],
    provider: String(data?.provider || ''),
    model: String(data?.model || ''),
    usage: data?.usage || null,
    attempts: Array.isArray(data?.attempts) ? data.attempts : [],
  };
}

export async function requestAgentSelect({
  criterion,
  items,
  signal = null,
  byok = null,
} = {}) {
  const data = await postJson('/api/agent/select', { criterion, items }, { signal, byok });
  return {
    index: Number(data?.index),
    reason: String(data?.reason || ''),
    url: String(data?.url || ''),
    title: String(data?.title || ''),
    provider: String(data?.provider || ''),
    model: String(data?.model || ''),
    usage: data?.usage || null,
    attempts: Array.isArray(data?.attempts) ? data.attempts : [],
  };
}

export async function requestAgentGenerate({
  instruction,
  input = '',
  signal = null,
  byok = null,
} = {}) {
  const data = await postJson('/api/agent/generate', { instruction, input }, { signal, byok });
  return {
    text: typeof data?.text === 'string' ? data.text : '',
    provider: String(data?.provider || ''),
    model: String(data?.model || ''),
    usage: data?.usage || null,
    attempts: Array.isArray(data?.attempts) ? data.attempts : [],
  };
}

export async function requestWebSearch({ query, limit = 5, signal = null, byok = null } = {}) {
  try {
    const data = await postJson('/api/pet/web-search', { query, limit }, { signal, byok });
    return {
      ok: data?.ok !== false && Array.isArray(data?.items),
      items: Array.isArray(data?.items) ? data.items : [],
      error: typeof data?.error === 'string' ? data.error : '',
    };
  } catch (err) {
    return { ok: false, items: [], error: err instanceof Error ? err.message : 'Search failed.' };
  }
}
