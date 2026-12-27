// Provider-independent online LLM adapter.
// Primary: Gemini. Fallback: Groq. Additional fallback: OpenRouter.
// Pure JS (global fetch only) so it can run in server.ts, tests and workers.
// API keys and models are configurable through environment/config objects.
// Never throws raw provider bodies or secrets back to the client.

export const PROVIDER_ORDER = ['gemini', 'groq', 'openrouter'];

export const DEFAULT_PROVIDER_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openrouter/free',
};

const ENV_KEY_NAMES = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

const ENV_MODEL_NAMES = {
  gemini: ['PIXO_GEMINI_MODEL', 'GEMINI_MODEL'],
  groq: ['PIXO_GROQ_MODEL', 'GROQ_MODEL'],
  openrouter: ['PIXO_OPENROUTER_MODEL', 'OPENROUTER_MODEL'],
};

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

export function stripCodeFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json|[\w-]*)\s*\n?/i, '')
    .replace(/\n?\s*```$/, '')
    .trim();
}

export function parseJsonLoose(rawText) {
  const cleaned = stripCodeFences(rawText);
  if (!cleaned) throw new Error('Empty model response');
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Model returned invalid JSON');
  }
}

export function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

function readEnvValue(env, name) {
  if (!env || typeof env !== 'object') return '';
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function resolveModel(provider, env) {
  for (const key of ENV_MODEL_NAMES[provider] || []) {
    const value = readEnvValue(env, key);
    if (value) return value;
  }
  return DEFAULT_PROVIDER_MODELS[provider];
}

/**
 * Build an ordered provider chain from environment keys plus optional BYOK override.
 * BYOK (when present) is tried first; server-configured providers stay as fallback.
 * Providers without an API key are skipped.
 */
export function resolveProviderChain(env = {}, byok = null) {
  const chain = [];
  const seen = new Set();

  const byokKey = typeof byok?.apiKey === 'string' ? byok.apiKey.trim() : '';
  const byokProvider = PROVIDER_ORDER.includes(byok?.provider) ? byok.provider : '';
  if (byokProvider && byokKey.length >= 8) {
    chain.push({
      provider: byokProvider,
      apiKey: byokKey,
      model: typeof byok?.model === 'string' && byok.model.trim()
        ? byok.model.trim()
        : resolveModel(byokProvider, env),
      source: 'byok',
    });
    seen.add(byokProvider);
  }

  for (const provider of PROVIDER_ORDER) {
    if (seen.has(provider)) continue;
    const apiKey = readEnvValue(env, ENV_KEY_NAMES[provider]);
    if (!apiKey) continue;
    chain.push({
      provider,
      apiKey,
      model: resolveModel(provider, env),
      source: 'server',
    });
    seen.add(provider);
  }

  return chain;
}

function normalizeUsage(rawInput, rawOutput, inputTokens, outputTokens, totalTokens) {
  const actualInput = Number.isFinite(Number(inputTokens)) && Number(inputTokens) > 0;
  const actualOutput = Number.isFinite(Number(outputTokens)) && Number(outputTokens) > 0;
  if (actualInput || actualOutput) {
    const inTok = actualInput ? Math.max(0, Math.round(Number(inputTokens))) : estimateTokens(rawInput);
    const outTok = actualOutput ? Math.max(0, Math.round(Number(outputTokens))) : estimateTokens(rawOutput);
    const total =
      Number.isFinite(Number(totalTokens)) && Number(totalTokens) > 0
        ? Math.round(Number(totalTokens))
        : inTok + outTok;
    return {
      inputTokens: inTok,
      outputTokens: outTok,
      totalTokens: total,
      estimated: !(actualInput && actualOutput),
    };
  }
  const inTok = estimateTokens(rawInput);
  const outTok = estimateTokens(rawOutput);
  return {
    inputTokens: inTok,
    outputTokens: outTok,
    totalTokens: inTok + outTok,
    estimated: true,
  };
}

function statusToCode(status) {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 400) return 'bad_request';
  if (status >= 500) return 'upstream';
  return 'http_error';
}

async function readErrorSummary(res) {
  try {
    const text = await res.text();
    if (!text) return '';
    try {
      const data = JSON.parse(text);
      const msg = data?.error?.message || data?.error || data?.message || '';
      return String(msg).replace(/\s+/g, ' ').slice(0, 180);
    } catch {
      return text.replace(/\s+/g, ' ').slice(0, 180);
    }
  } catch {
    return '';
  }
}

async function callGemini({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  responseSchema,
  maxTokens,
  temperature,
  timeoutMs,
  fetchImpl,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const generationConfig = {
      responseMimeType: 'application/json',
      maxOutputTokens: maxTokens,
      temperature,
    };
    if (responseSchema) generationConfig.responseSchema = responseSchema;
    const res = await fetchImpl(
      `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig,
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      const summary = await readErrorSummary(res);
      const err = new Error(summary || `Gemini request failed (${res.status})`);
      err.status = res.status;
      err.code = statusToCode(res.status);
      throw err;
    }
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim()
      : '';
    if (!text) {
      const err = new Error('Gemini returned an empty response');
      err.code = 'invalid_response';
      throw err;
    }
    const meta = data?.usageMetadata || {};
    const usage = normalizeUsage(
      systemPrompt + userPrompt,
      text,
      meta.promptTokenCount,
      meta.candidatesTokenCount,
      meta.totalTokenCount
    );
    return { text, usage, provider: 'gemini', model };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('Gemini request timed out');
      timeoutErr.code = 'timeout';
      throw timeoutErr;
    }
    if (!err.code && /fetch|network/i.test(String(err?.message || ''))) err.code = 'network';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAiCompatible({
  provider,
  apiKey,
  model,
  url,
  headersExtra,
  systemPrompt,
  userPrompt,
  maxTokens,
  temperature,
  timeoutMs,
  fetchImpl,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...headersExtra,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const summary = await readErrorSummary(res);
      const err = new Error(summary || `${provider} request failed (${res.status})`);
      err.status = res.status;
      err.code = statusToCode(res.status);
      throw err;
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) {
      const err = new Error(`${provider} returned an empty response`);
      err.code = 'invalid_response';
      throw err;
    }
    const meta = data?.usage || {};
    const usage = normalizeUsage(
      systemPrompt + userPrompt,
      text,
      meta.prompt_tokens,
      meta.completion_tokens,
      meta.total_tokens
    );
    return { text, usage, provider, model };
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error(`${provider} request timed out`);
      timeoutErr.code = 'timeout';
      throw timeoutErr;
    }
    if (!err.code && /fetch|network/i.test(String(err?.message || ''))) err.code = 'network';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function callProviderOnce(provider, options) {
  if (provider === 'gemini') {
    return callGemini(options);
  }
  if (provider === 'groq') {
    return callOpenAiCompatible({
      ...options,
      provider: 'groq',
      url: GROQ_API_URL,
      headersExtra: {},
    });
  }
  if (provider === 'openrouter') {
    return callOpenAiCompatible({
      ...options,
      provider: 'openrouter',
      url: OPENROUTER_API_URL,
      headersExtra: { 'X-Title': 'PIXO Agent' },
    });
  }
  const err = new Error(`Unsupported provider: ${provider}`);
  err.code = 'unsupported_provider';
  throw err;
}

function sanitizeAttemptError(message) {
  return String(message || 'provider failed').replace(/\s+/g, ' ').slice(0, 160);
}

/**
 * Run a JSON completion through the provider fallback chain.
 * Tries Gemini, then Groq, then OpenRouter (or BYOK first).
 * Falls back on rate limits, timeouts, network errors, unavailable providers and
 * invalid JSON/schema responses.
 *
 * @param {{
 *   systemPrompt: string,
 *   userPrompt: string,
 *   responseSchema?: object,
 *   maxTokens?: number,
 *   temperature?: number,
 *   env?: object,
 *   byok?: { provider?: string, apiKey?: string, model?: string } | null,
 *   timeoutMs?: number,
 *   decode?: (text: string) => any,
 *   fetchImpl?: typeof fetch,
 * }} options
 */
export async function runOnlineChain({
  systemPrompt,
  userPrompt,
  responseSchema = null,
  maxTokens = 1200,
  temperature = 0.2,
  env = {},
  byok = null,
  timeoutMs = 15000,
  decode = parseJsonLoose,
  fetchImpl = fetch,
}) {
  const chain = resolveProviderChain(env, byok);
  if (chain.length === 0) {
    return {
      ok: false,
      status: 503,
      code: 'not_configured',
      error:
        'Online AI is not configured. Set GEMINI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY) on the server.',
      attempts: [],
    };
  }

  const attempts = [];
  for (const candidate of chain) {
    try {
      const res = await callProviderOnce(candidate.provider, {
        apiKey: candidate.apiKey,
        model: candidate.model,
        systemPrompt,
        userPrompt,
        responseSchema,
        maxTokens,
        temperature,
        timeoutMs,
        fetchImpl,
      });
      let parsed;
      try {
        parsed = decode(res.text);
      } catch (decodeErr) {
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          ok: false,
          code: 'invalid_response',
          error: sanitizeAttemptError(decodeErr?.message || 'Invalid response'),
        });
        continue;
      }
      attempts.push({ provider: candidate.provider, model: candidate.model, ok: true });
      return {
        ok: true,
        parsed,
        text: res.text,
        provider: res.provider,
        model: res.model,
        usage: res.usage,
        attempts,
      };
    } catch (err) {
      attempts.push({
        provider: candidate.provider,
        model: candidate.model,
        ok: false,
        status: Number.isFinite(Number(err?.status)) ? Number(err.status) : undefined,
        code: err?.code || 'provider_error',
        error: sanitizeAttemptError(err?.message),
      });
    }
  }

  const allRateLimited = attempts.length > 0 && attempts.every((a) => a.code === 'rate_limited' || a.status === 429);
  if (allRateLimited) {
    return {
      ok: false,
      status: 429,
      code: 'rate_limited',
      error: 'All online AI providers are rate-limited right now. Try again in a moment.',
      attempts,
    };
  }
  return {
    ok: false,
    status: 502,
    code: 'providers_failed',
    error: 'Online AI providers could not complete that request right now.',
    attempts,
  };
}
