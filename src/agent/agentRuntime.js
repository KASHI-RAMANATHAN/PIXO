// Online-LLM-first agent runtime.
// Flow: user input -> Intelligence Gateway -> online planner (Action AST) ->
// validate -> execute with permission checks and feedback -> update local state.
// Every new user request goes through the online model. There is no local LLM.

import { validateActionPlan } from '../shared/agentTools';
import { prepareModelRequest } from './intelligenceGateway';
import {
  requestAgentPlan,
  requestAgentSelect,
  requestAgentGenerate,
  requestWebSearch,
} from './onlineAgentClient';
import { executeActionPlan } from './actionExecutor';
import {
  loadAgentState,
  saveAgentState,
  updateStateAfterTurn,
} from './conversationState';
import { recordModelUsage } from '../state/tokenMeter';

function compactOutput(output) {
  if (!output || typeof output !== 'object') return String(output ?? '').slice(0, 200);
  const summary = {};
  for (const key of ['path', 'projectPath', 'url', 'title', 'firstPath', 'filename', 'count', 'query', 'kind']) {
    if (output[key] !== undefined && output[key] !== '') summary[key] = output[key];
  }
  const text = output.text ?? output.content;
  if (typeof text === 'string' && text.trim()) summary.text = text.slice(0, 240);
  return JSON.stringify(summary).slice(0, 360);
}

function explainFailure(err) {
  if (!err) return { error: 'Online AI request failed.', code: 'unknown' };
  if (err.name === 'AbortError') {
    return { error: 'The request was cancelled or timed out.', code: 'aborted' };
  }
  if (err.isOffline) {
    return {
      error: 'PIXO needs an internet connection to understand new requests. Online AI is offline.',
      code: 'offline',
    };
  }
  if (err.code === 'rate_limited' || err.status === 429) {
    return {
      error: err.message || 'All online AI providers are rate-limited right now. Try again shortly.',
      code: 'rate_limited',
      attempts: err.attempts || [],
    };
  }
  if (err.code === 'not_configured' || err.status === 503) {
    return {
      error:
        err.message ||
        'Online AI is not configured. Add GEMINI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY) on the server.',
      code: 'not_configured',
      attempts: err.attempts || [],
    };
  }
  return {
    error: err instanceof Error && err.message ? err.message : 'Online AI request failed.',
    code: err.code || 'provider_error',
    attempts: err.attempts || [],
  };
}

function sumUsage(events) {
  const total = { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: events.length, estimated: false };
  for (const event of events) {
    if (!event || !event.usage) continue;
    total.inputTokens += Number(event.usage.inputTokens) || 0;
    total.outputTokens += Number(event.usage.outputTokens) || 0;
    total.totalTokens += Number(event.usage.totalTokens) || 0;
    if (event.usage.estimated) total.estimated = true;
  }
  return total;
}

/**
 * Run one user request through the online-LLM-first pipeline.
 *
 * All dependencies are injectable for tests:
 *   prepare, planner, execute, selectBest, generate, webSearch, deps, permission,
 *   onUsage, onEvent, saveState, now, byok, signal, memoryHits
 *
 * @param {{
 *   input: string,
 *   state?: any,
 *   prepare?: (args: any) => Promise<any>,
 *   planner?: (args: any) => Promise<any>,
 *   execute?: (plan: any, options: any) => Promise<any>,
 *   selectBest?: (args: any) => Promise<any>,
 *   generate?: (args: any) => Promise<any>,
 *   webSearch?: (args: any) => Promise<any>,
 *   deps?: any,
 *   permission?: ((req: any) => Promise<boolean>) | null,
 *   onUsage?: ((usage: any, meta: any) => void) | null,
 *   onEvent?: ((event: any) => void) | null,
 *   saveState?: boolean,
 *   now?: number,
 *   byok?: any,
 *   signal?: AbortSignal | null,
 *   memoryHits?: any,
 * }} [options]
 * @returns {Promise<any>}
 */
export async function runAgentTurn({
  input,
  state: stateInput = null,
  prepare = prepareModelRequest,
  planner = requestAgentPlan,
  execute = executeActionPlan,
  selectBest = requestAgentSelect,
  generate = requestAgentGenerate,
  webSearch = requestWebSearch,
  deps = null,
  permission = null,
  onUsage = null,
  onEvent = null,
  saveState = true,
  now = Date.now(),
  byok = null,
  signal = null,
  memoryHits = null,
} = {}) {
  const requestText = String(input ?? '').trim();
  if (!requestText) {
    return { ok: false, error: 'Empty request.', code: 'empty_request', steps: [] };
  }

  let state = stateInput ? stateInput : loadAgentState();
  const usageEvents = [];
  const usageSink = (usage, meta = {}) => {
    if (!usage) return;
    usageEvents.push({ ...meta, usage });
    if (typeof onUsage === 'function') {
      try {
        onUsage(usage, meta);
      } catch {
        // Usage tracking must never break a turn.
      }
    } else {
      recordModelUsage(usage, meta);
    }
  };

  const emit = (event) => {
    if (typeof onEvent === 'function') {
      try {
        onEvent(event);
      } catch {
        // Progress callbacks are best-effort.
      }
    }
  };

  // 1. PIXO Intelligence Gateway (Rust in Tauri, JS mirror otherwise).
  let prepared;
  try {
    prepared = await prepare({
      input: requestText,
      state,
      memoryHits,
      now,
    });
  } catch {
    // Gateway is preprocessing only; fall back to a minimal request shape.
    prepared = { v: 1, input: requestText, now: new Date(now).toISOString().slice(0, 10) };
  }
  emit({ type: 'prepared', prepared });

  // 2. Online planner call.
  let planResult;
  try {
    planResult = await planner({ request: prepared, signal, byok });
  } catch (err) {
    const failure = explainFailure(err);
    state = updateStateAfterTurn(state, {
      request: requestText,
      plan: null,
      execution: { steps: [] },
      reply: '',
      now,
    });
    if (saveState) saveAgentState(state);
    return {
      ok: false,
      ...failure,
      type: 'error',
      steps: [],
      usageEvents,
      totalUsage: sumUsage(usageEvents),
      state,
    };
  }
  usageSink(planResult.usage, { provider: planResult.provider, task: 'plan' });

  // 3. Validate the Action AST, with one repair call if the model returned a bad plan.
  let validated = validateActionPlan(planResult);
  let repairAttempt = 0;
  while (!validated.ok && repairAttempt < 1) {
    repairAttempt += 1;
    emit({ type: 'repair', kind: 'invalid_ast', errors: validated.errors });
    try {
      planResult = await planner({
        request: prepared,
        repair: { kind: 'invalid_ast', errors: validated.errors.slice(0, 6) },
        signal,
        byok,
      });
    } catch (err) {
      const failure = explainFailure(err);
      state = updateStateAfterTurn(state, {
        request: requestText,
        plan: null,
        execution: { steps: [] },
        reply: '',
        now,
      });
      if (saveState) saveAgentState(state);
      return {
        ok: false,
        ...failure,
        type: 'error',
        steps: [],
        usageEvents,
        totalUsage: sumUsage(usageEvents),
        state,
      };
    }
    usageSink(planResult.usage, { provider: planResult.provider, task: 'plan_repair' });
    validated = validateActionPlan(planResult);
  }

  if (!validated.ok) {
    const error = `The online model returned an invalid action plan: ${validated.errors.slice(0, 3).join('; ')}`;
    state = updateStateAfterTurn(state, {
      request: requestText,
      plan: null,
      execution: { steps: [] },
      reply: '',
      now,
    });
    if (saveState) saveAgentState(state);
    return {
      ok: false,
      error,
      code: 'invalid_ast',
      type: 'error',
      steps: [],
      provider: planResult.provider,
      model: planResult.model,
      usage: planResult.usage,
      usageEvents,
      totalUsage: sumUsage(usageEvents),
      state,
    };
  }

  const plan = validated.plan;
  const provider = String(planResult.provider || '');
  const model = String(planResult.model || '');

  // 4. Plain answer: no execution needed.
  if (plan.type === 'answer' || plan.steps.length === 0) {
    const reply = plan.reply || 'Done.';
    state = updateStateAfterTurn(state, {
      request: requestText,
      plan,
      execution: { steps: [] },
      reply,
      provider,
      now,
    });
    if (saveState) saveAgentState(state);
    return {
      ok: true,
      type: 'answer',
      reply,
      provider,
      model,
      usage: planResult.usage,
      usageEvents,
      totalUsage: sumUsage(usageEvents),
      attempts: planResult.attempts || [],
      steps: [],
      state,
    };
  }

  // 5. Execute action plan (with permission checks and step feedback).
  const executionOptions = {
    state: state.activeTask || {},
    permission,
    deps: deps || undefined,
    byok,
    signal,
    onUsage: usageSink,
    onStepStart: (info) => emit({ type: 'step_start', ...info }),
    onStepDone: (info) => emit({ type: 'step_done', ...info }),
    online: { selectBest, generate },
    webSearch: (query, limit) => webSearch({ query, limit, signal, byok }),
  };

  let execution;
  try {
    execution = await execute(plan, executionOptions);
  } catch (err) {
    execution = {
      ok: false,
      error: err instanceof Error && err.message ? err.message : 'Execution failed.',
      failedAt: 0,
      failedTool: plan.steps[0]?.tool,
      steps: [],
    };
  }

  // 6. Recovery: one focused repair call after a step failure (never after user cancel).
  if (!execution.ok && !execution.cancelled && execution.failedAt !== undefined && repairAttempt < 1) {
    repairAttempt += 1;
    const completed = (execution.steps || [])
      .filter((entry) => entry.ok)
      .map((entry) => ({ tool: entry.tool, summary: compactOutput(entry.output) }));
    emit({ type: 'repair', kind: 'step_failed', error: execution.error });
    try {
      const repairPlanResult = await planner({
        request: prepared,
        repair: {
          kind: 'step_failed',
          failedIndex: execution.failedAt,
          tool: execution.failedTool,
          error: execution.error,
          completed,
        },
        signal,
        byok,
      });
      usageSink(repairPlanResult.usage, { provider: repairPlanResult.provider, task: 'plan_repair' });
      const repairValidated = validateActionPlan(repairPlanResult);
      if (repairValidated.ok && repairValidated.plan.steps.length > 0) {
        const repairPlan = repairValidated.plan;
        const repairExecution = await execute(repairPlan, executionOptions);
        execution = {
          ...repairExecution,
          repaired: true,
          steps: [...(execution.steps || []), ...(repairExecution.steps || [])],
        };
        if (repairExecution.ok && repairPlan.reply) {
          plan.reply = repairPlan.reply;
        }
      }
    } catch {
      // Keep the original failure; it is more useful than a repair error.
    }
  }

  const ok = Boolean(execution.ok);
  const cancelled = Boolean(execution.cancelled);
  let finalReply;
  if (ok) finalReply = plan.reply || 'Done.';
  else if (cancelled) finalReply = execution.error || 'Cancelled by user.';
  else finalReply = execution.error || 'Could not finish that request.';

  state = updateStateAfterTurn(state, {
    request: requestText,
    plan,
    execution,
    reply: ok ? finalReply : '',
    provider,
    now,
  });
  if (saveState) saveAgentState(state);

  return {
    ok,
    cancelled,
    type: 'actions',
    reply: finalReply,
    provider,
    model,
    usage: planResult.usage,
    usageEvents,
    totalUsage: sumUsage(usageEvents),
    attempts: planResult.attempts || [],
    steps: execution.steps || [],
    repaired: Boolean(execution.repaired),
    failedAt: execution.failedAt,
    error: ok ? undefined : execution.error,
    state,
  };
}
