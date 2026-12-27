// Shared online-agent task handlers used by the Express server and tests.
// Each task builds a compact prompt, runs the provider chain, validates the
// structured response and returns { status, data }.

import {
  PLANNER_SYSTEM_PROMPT,
  PLANNER_RESPONSE_SCHEMA,
  SELECT_SYSTEM_PROMPT,
  SELECT_RESPONSE_SCHEMA,
  GENERATE_SYSTEM_PROMPT,
  GENERATE_RESPONSE_SCHEMA,
  buildPlannerUserPrompt,
  buildSelectUserPrompt,
  buildGenerateUserPrompt,
  normalizeRawPlan,
} from './agentTools.js';
import { runOnlineChain, parseJsonLoose } from './onlineProviders.js';

const PLANNER_MAX_TOKENS = 1600;
const SELECT_MAX_TOKENS = 100;
const GENERATE_MAX_TOKENS = 1400;

function failureFromChain(chainResult) {
  return {
    status: chainResult.status || 502,
    data: {
      error: chainResult.error || 'Online AI request failed.',
      code: chainResult.code || 'providers_failed',
      attempts: chainResult.attempts || [],
    },
  };
}

function readByokFrom(body, byokOverride) {
  if (byokOverride && byokOverride.apiKey) return byokOverride;
  const byok = body?.byok;
  if (byok && typeof byok === 'object' && typeof byok.apiKey === 'string' && byok.apiKey.trim()) {
    return {
      provider: typeof byok.provider === 'string' ? byok.provider.trim() : '',
      apiKey: byok.apiKey.trim(),
    };
  }
  return null;
}

/**
 * POST /api/agent/plan
 * @param {{ body?: any, env?: any, byok?: { provider?: string, apiKey?: string, model?: string } | null, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function runAgentPlanTask({
  body,
  env = {},
  byok = null,
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const request = body?.request;
  if (!request || typeof request !== 'object') {
    return { status: 400, data: { error: 'Missing prepared request.', code: 'bad_request' } };
  }
  const input = typeof request.input === 'string' ? request.input.trim() : '';
  if (!input) {
    return { status: 400, data: { error: 'Missing request input.', code: 'bad_request' } };
  }
  const repair =
    body?.repair && typeof body.repair === 'object' && !Array.isArray(body.repair)
      ? body.repair
      : null;
  const userPrompt = buildPlannerUserPrompt(request, repair);
  const resolvedByok = readByokFrom(body, byok);

  const result = await runOnlineChain({
    systemPrompt: PLANNER_SYSTEM_PROMPT,
    userPrompt,
    responseSchema: PLANNER_RESPONSE_SCHEMA,
    maxTokens: PLANNER_MAX_TOKENS,
    temperature: 0.2,
    env,
    byok: resolvedByok,
    timeoutMs,
    decode: (text) => {
      const raw = parseJsonLoose(text);
      const normalized = normalizeRawPlan(raw);
      if (!normalized.ok) {
        throw new Error(`Invalid action plan: ${normalized.errors.join('; ')}`);
      }
      return normalized.plan;
    },
    fetchImpl,
  });

  if (!result.ok) return failureFromChain(result);
  return {
    status: 200,
    data: {
      type: result.parsed.type,
      reply: result.parsed.reply,
      steps: result.parsed.steps,
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    },
  };
}

/**
 * POST /api/agent/select
 * @param {{ body?: any, env?: any, byok?: { provider?: string, apiKey?: string, model?: string } | null, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function runAgentSelectTask({
  body,
  env = {},
  byok = null,
  fetchImpl = fetch,
  timeoutMs = 12000,
} = {}) {
  const criterion = typeof body?.criterion === 'string' ? body.criterion.trim() : '';
  const items = Array.isArray(body?.items) ? body.items.filter((i) => i && i.url) : [];
  if (!criterion || items.length === 0) {
    return {
      status: 400,
      data: { error: 'Provide a criterion and at least one result.', code: 'bad_request' },
    };
  }
  if (items.length > 8) items.length = 8;
  const userPrompt = buildSelectUserPrompt({ criterion, items });
  const resolvedByok = readByokFrom(body, byok);

  const result = await runOnlineChain({
    systemPrompt: SELECT_SYSTEM_PROMPT,
    userPrompt,
    responseSchema: SELECT_RESPONSE_SCHEMA,
    maxTokens: SELECT_MAX_TOKENS,
    temperature: 0,
    env,
    byok: resolvedByok,
    timeoutMs,
    decode: (text) => {
      const raw = parseJsonLoose(text);
      const index = Number(raw?.index);
      if (!Number.isInteger(index) || index < 0 || index >= items.length) {
        throw new Error('Selected index is out of range');
      }
      return {
        index,
        reason: typeof raw?.reason === 'string' ? raw.reason.trim().slice(0, 160) : '',
      };
    },
    fetchImpl,
  });

  if (!result.ok) return failureFromChain(result);
  const chosen = items[result.parsed.index];
  return {
    status: 200,
    data: {
      index: result.parsed.index,
      reason: result.parsed.reason,
      url: chosen.url,
      title: String(chosen.title || ''),
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    },
  };
}

/**
 * POST /api/agent/generate
 * @param {{ body?: any, env?: any, byok?: { provider?: string, apiKey?: string, model?: string } | null, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function runAgentGenerateTask({
  body,
  env = {},
  byok = null,
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
  if (!instruction) {
    return { status: 400, data: { error: 'Missing instruction.', code: 'bad_request' } };
  }
  const userPrompt = buildGenerateUserPrompt({ instruction, input: body?.input });
  const resolvedByok = readByokFrom(body, byok);

  const result = await runOnlineChain({
    systemPrompt: GENERATE_SYSTEM_PROMPT,
    userPrompt,
    responseSchema: GENERATE_RESPONSE_SCHEMA,
    maxTokens: GENERATE_MAX_TOKENS,
    temperature: 0.3,
    env,
    byok: resolvedByok,
    timeoutMs,
    decode: (text) => {
      const raw = parseJsonLoose(text);
      const out = typeof raw?.text === 'string' ? raw.text : '';
      if (!out.trim()) throw new Error('Model returned empty text');
      return { text: out.slice(0, 60000) };
    },
    fetchImpl,
  });

  if (!result.ok) return failureFromChain(result);
  return {
    status: 200,
    data: {
      text: result.parsed.text,
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      attempts: result.attempts,
    },
  };
}
