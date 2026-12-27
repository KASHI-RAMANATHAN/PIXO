import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  stripFiller,
  extractAnchors,
  compactHistory,
  selectMemory,
  compactState,
  prepareModelRequestLocal,
  prepareModelRequest,
} from '../agent/intelligenceGateway';
import {
  PLANNER_SYSTEM_PROMPT,
  TOOL_SPECS,
  validateActionPlan,
  normalizeRawPlan,
  compactPreparedRequest,
} from '../shared/agentTools';
import {
  resolveProviderChain,
  runOnlineChain,
  parseJsonLoose,
  estimateTokens,
} from '../shared/onlineProviders';
import {
  runAgentPlanTask,
  runAgentSelectTask,
  runAgentGenerateTask,
} from '../shared/agentTasks';
import { parseDuckDuckGoResults, searchWeb } from '../shared/webSearch';
import { executeActionPlan, resolveRefExpression } from '../agent/actionExecutor';
import { runAgentTurn } from '../agent/agentRuntime';
import {
  createEmptyAgentState,
  updateStateAfterTurn,
  appendAgentTurn,
  loadAgentState,
  saveAgentState,
  clearAgentState,
  MAX_AGENT_TURNS,
  MAX_STORED_CONTENT,
} from '../agent/conversationState';
import {
  loadTokenMeter,
  recordModelUsage,
  resetTokenMeter,
} from '../state/tokenMeter';
import {
  requestAgentPlan,
  requestAgentGenerate,
  requestWebSearch,
} from '../agent/onlineAgentClient';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeDeps(overrides = {}) {
  return {
    openUrlOrApp: vi.fn(async (target) => ({ ok: true, path: target, simulated: true })),
    openPathViaOpener: vi.fn(async () => ({ ok: true })),
    searchUserFiles: vi.fn(async (q) => ({
      files: [{ path: `C:/Users/me/Downloads/${q}` }],
    })),
    readLocalDocument: vi.fn(async (p) => ({ ok: true, text: `File content from ${p}` })),
    readActiveScreenText: vi.fn(async () => ({
      text: 'Notion pricing starts at 10 dollars per month for the Plus plan.',
      windowTitle: 'Notion Pricing',
    })),
    readClipboardText: vi.fn(async () => 'clipboard text'),
    openTextInEditor: vi.fn(async (filename, content) => ({
      ok: true,
      path: `C:/Users/me/Documents/${filename}.txt`,
      filename: `${filename}.txt`,
      content,
      editorOpened: true,
      simulated: true,
    })),
    streamWriteFile: vi.fn(async (path, content) => ({
      ok: true,
      bytes: content.length,
      simulated: true,
    })),
    openInVscode: vi.fn(async () => ({ ok: true })),
    getDefaultProjectsDir: vi.fn(async () => 'C:/Users/me/PIXO/projects'),
    scaffoldAndOpenVSCode: vi.fn(async (projectName) => ({
      ok: true,
      projectPath: `C:/Users/me/PIXO/projects/${projectName}`,
      editor: 'vscode',
      simulated: true,
    })),
    generateDeliverable: vi.fn(async (kind, filename) => ({
      ok: true,
      kind,
      path: `C:/Users/me/PIXO/output/${filename}.${kind}`,
      opened: true,
    })),
    runSafeMacro: vi.fn(async (macroId) => ({ ok: true, summary: `Ran ${macroId}`, detail: '' })),
    ...overrides,
  };
}

const USAGE = { inputTokens: 110, outputTokens: 35, totalTokens: 145, estimated: false };

function answerPlan(reply = 'Here is the answer.') {
  return { type: 'answer', reply, steps: [] };
}

function actionsPlan(steps, reply = 'Done.') {
  return { type: 'actions', reply, steps };
}

function planResponse(plan, extra = {}) {
  return {
    ...plan,
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    usage: USAGE,
    attempts: [{ provider: 'gemini', ok: true }],
    ...extra,
  };
}

function mockPrepare() {
  return vi.fn(async ({ input, state }) =>
    prepareModelRequestLocal({ input, state, now: '2026-12-22' })
  );
}

function geminiOk(payload, usage = null) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text }] } }],
      ...(usage ? { usageMetadata: usage } : {}),
    }),
    text: async () => text,
  };
}

function openAiOk(payload, usage = null) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: text } }],
      ...(usage ? { usage } : {}),
    }),
    text: async () => text,
  };
}

function httpError(status, body = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: false,
    status,
    json: async () => (typeof body === 'string' ? { error: body } : body),
    text: async () => text,
  };
}

function abortError() {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

beforeEach(() => {
  window.localStorage.clear();
  resetTokenMeter();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. PIXO Intelligence Gateway
// ---------------------------------------------------------------------------

describe('PIXO Intelligence Gateway', () => {
  it('strips conversational filler at edges but keeps exact intent, filenames and URLs', () => {
    const input =
      'Please, can you create a React component called "Header" in Header.jsx for the dashboard at https://example.com/app and save it with the exact name - thanks!';
    const cleaned = stripFiller(input);
    expect(cleaned).toBe(
      'create a React component called "Header" in Header.jsx for the dashboard at https://example.com/app and save it with the exact name'
    );
    expect(cleaned).toContain('Header.jsx');
    expect(cleaned).toContain('https://example.com/app');
    expect(cleaned).toContain('"Header"');
    expect(cleaned).toMatch(/exact name/);
  });

  it('leaves short commands intact and does not strip meaningful leading words', () => {
    expect(stripFiller('open notepad')).toBe('open notepad');
    expect(stripFiller('oh no, open notepad')).toBe('oh no, open notepad');
    expect(stripFiller('hello world')).toBe('world');
    expect(stripFiller('PIXO, please open VS Code')).toBe('open VS Code');
    expect(stripFiller('')).toBe('');
  });

  it('extracts verbatim anchors (URLs, filenames, quotes, numbers) and constraints', () => {
    const { anchors, constraints } = extractAnchors(
      'Make an exam study plan for next week with at least 5 subjects and save it as study_plan_2026.md.'
    );
    expect(anchors).toContain('study_plan_2026.md');
    expect(anchors).toContain('5');
    expect(constraints.some((c) => c.toLowerCase().includes('next week'))).toBe(true);
    expect(constraints.some((c) => c.toLowerCase().includes('at least 5 subjects'))).toBe(true);

    const withUrl = extractAnchors(
      'Summarize https://docs.example.com/guide?x=1 without changing "core terms"'
    );
    expect(withUrl.anchors).toContain('https://docs.example.com/guide?x=1');
    expect(withUrl.anchors).toContain('core terms');
    expect(withUrl.constraints.some((c) => c.includes('without changing'))).toBe(true);
  });

  it('compacts history to recent + relevant turns and drops unrelated old turns', () => {
    const history = [
      { role: 'user', text: 'Tell me about React components for the dashboard' },
      { role: 'assistant', text: 'React components split UI into reusable pieces.' },
      { role: 'user', text: 'What is the weather in Tokyo?' },
      { role: 'assistant', text: 'Tokyo is sunny today.' },
      { role: 'user', text: 'Make a study plan for next week' },
      { role: 'assistant', text: 'Here is your study plan.' },
    ];
    const tokens = new Set(['react', 'components', 'study', 'plan', 'week']);
    const compacted = compactHistory(history, tokens);
    expect(compacted.length).toBeLessThanOrEqual(4);
    expect(compacted.some((t) => t.t.includes('study plan'))).toBe(true);
    expect(compacted.some((t) => t.t.includes('React components'))).toBe(true);
    expect(compacted.some((t) => t.t.includes('Tokyo'))).toBe(false);
    expect(compacted.every((t) => t.r === 'u' || t.r === 'a')).toBe(true);
  });

  it('retrieves only relevant memory and respects caps', () => {
    const candidates = [
      'User prefers dark mode and short replies',
      'User is working on a React dashboard called Header with Tailwind CSS',
      'User once visited Paris',
      'User uses VS Code for all React projects and saves notes in Notepad',
    ];
    const tokens = new Set(['react', 'header', 'dashboard', 'vscode']);
    const selected = selectMemory(candidates, tokens);
    expect(selected.length).toBeLessThanOrEqual(3);
    expect(selected.some((m) => m.includes('React dashboard called Header'))).toBe(true);
    expect(selected.some((m) => m.includes('VS Code'))).toBe(true);
    expect(selected.some((m) => m.includes('Paris'))).toBe(false);
  });

  it('projects task state to a compact whitelist with bounded content', () => {
    const big = 'x'.repeat(MAX_STORED_CONTENT + 2500);
    const projected = compactState({
      lastCreatedFile: 'C:/work/poem.txt',
      lastAnswer: 'a'.repeat(5000),
      lastFileContent: big,
      secretToken: 'do-not-send',
      unrelated: { huge: true },
      createdFiles: ['C:/work/poem.txt'],
    });
    expect(projected.lastCreatedFile).toBe('C:/work/poem.txt');
    expect(projected.secretToken).toBeUndefined();
    expect(projected.unrelated).toBeUndefined();
    expect(projected.lastFileContent.length).toBeLessThanOrEqual(MAX_STORED_CONTENT + 20);
    expect(projected.lastAnswer.length).toBeLessThanOrEqual(2000 + 20);
  });

  it('produces a compact prepared request with anchors, constraints, memory and state', () => {
    const prepared = prepareModelRequestLocal({
      input:
        'Please, write a song about rain and save it in Notepad as rain_song.txt with 8 lines - thanks!',
      state: {
        turns: [{ role: 'user', text: 'Earlier we talked about music' }],
        activeTask: {
          lastCreatedFile: 'C:/work/notes.txt',
          lastFileContent: 'old content',
          secretToken: 'hidden',
        },
      },
      memoryCandidates: [
        'User likes short songs and uses Notepad for lyrics',
        'User visited Paris in 2024',
      ],
      now: '2026-12-22',
    });
    expect(prepared.v).toBe(1);
    expect(prepared.now).toBe('2026-12-22');
    expect(prepared.input).toContain('song about rain');
    expect(prepared.input).toContain('rain_song.txt');
    expect(prepared.input).not.toMatch(/^Please/);
    expect(prepared.anchors).toContain('rain_song.txt');
    expect(prepared.anchors).toContain('8');
    expect(prepared.constraints.some((c) => c.includes('save it'))).toBe(true);
    expect(prepared.memory).toEqual([
      'User likes short songs and uses Notepad for lyrics',
    ]);
    expect(prepared.state.lastCreatedFile).toBe('C:/work/notes.txt');
    expect(prepared.state.secretToken).toBeUndefined();
    expect(prepared.stats.rawChars).toBeGreaterThan(0);
    expect(prepared.stats.preparedChars).toBeGreaterThan(0);
  });

  it('falls back to the JS gateway when the native command returns nothing', async () => {
    const prepared = await prepareModelRequest({
      input: 'Please open VS Code',
      history: [{ role: 'user', text: 'Earlier task' }],
      memoryHits: [],
      now: '2026-12-22',
    });
    expect(prepared.input).toBe('open VS Code');
    expect(prepared.now).toBe('2026-12-22');
  });

  it('uses the Rust gateway command when it returns a prepared request', async () => {
    const originalInvoke = window.__TAURI_INTERNALS__.invoke;
    const invoke = vi.fn(async (cmd, args) => {
      expect(cmd).toBe('prepare_model_request');
      expect(args.payload.input).toBe('Please open VS Code');
      expect(args.payload.state.lastCreatedFile).toBe('C:/work/a.txt');
      expect(args.payload.history).toHaveLength(1);
      return {
        v: 1,
        input: 'open VS Code',
        now: '2026-12-22',
        anchors: ['VS Code'],
        state: { lastCreatedFile: 'C:/work/a.txt' },
      };
    });
    window.__TAURI_INTERNALS__.invoke = invoke;
    try {
      const prepared = await prepareModelRequest({
        input: 'Please open VS Code',
        history: [{ role: 'user', text: 'Earlier task' }],
        state: {
          turns: [{ role: 'user', text: 'Earlier task' }],
          activeTask: { lastCreatedFile: 'C:/work/a.txt' },
        },
        memoryHits: [],
        now: 1700000000000,
      });
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(prepared.anchors).toEqual(['VS Code']);
      expect(prepared.input).toBe('open VS Code');
    } finally {
      window.__TAURI_INTERNALS__.invoke = originalInvoke;
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Online providers: Gemini -> Groq -> OpenRouter
// ---------------------------------------------------------------------------

describe('Online provider chain', () => {
  it('orders Gemini primary, Groq fallback, OpenRouter extra fallback and skips missing keys', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'gem-key',
      GROQ_API_KEY: 'groq-key',
      OPENROUTER_API_KEY: 'or-key',
    });
    expect(chain.map((c) => c.provider)).toEqual(['gemini', 'groq', 'openrouter']);
    expect(chain.map((c) => c.model)).toEqual([
      'gemini-3.5-flash-lite',
      'llama-3.3-70b-versatile',
      'openrouter/free',
    ]);
    expect(resolveProviderChain({ GROQ_API_KEY: 'groq-key' }).map((c) => c.provider)).toEqual([
      'groq',
    ]);
    expect(resolveProviderChain({})).toEqual([]);
  });

  it('uses configurable models and tries BYOK first without duplicating providers', () => {
    const chain = resolveProviderChain(
      {
        GEMINI_API_KEY: 'gem-key',
        GROQ_API_KEY: 'groq-key',
        PIXO_GEMINI_MODEL: 'gemini-custom',
        PIXO_GROQ_MODEL: 'groq-custom',
      },
      { provider: 'groq', apiKey: 'user-groq-key-123' }
    );
    expect(chain.map((c) => c.provider)).toEqual(['groq', 'gemini']);
    expect(chain[0]).toMatchObject({ source: 'byok', model: 'groq-custom', apiKey: 'user-groq-key-123' });
    expect(chain[1]).toMatchObject({ source: 'server', model: 'gemini-custom' });
  });

  it('returns not_configured when no provider keys exist and makes no network call', async () => {
    const fetchImpl = vi.fn();
    const res = await runOnlineChain({
      systemPrompt: 'sys',
      userPrompt: 'hi',
      env: {},
      fetchImpl,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(503);
    expect(res.code).toBe('not_configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falls back from Gemini 429 to Groq and reports both attempts + actual token usage', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('generativelanguage')) {
        return httpError(429, { error: { message: 'quota exceeded' } });
      }
      return openAiOk({ answer: 'ok' }, { prompt_tokens: 90, completion_tokens: 12, total_tokens: 102 });
    });
    const res = await runOnlineChain({
      systemPrompt: 'sys',
      userPrompt: 'hello',
      env: { GEMINI_API_KEY: 'gem-key', GROQ_API_KEY: 'groq-key' },
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.provider).toBe('groq');
    expect(res.model).toBe('llama-3.3-70b-versatile');
    expect(res.parsed).toEqual({ answer: 'ok' });
    expect(res.usage).toEqual({
      inputTokens: 90,
      outputTokens: 12,
      totalTokens: 102,
      estimated: false,
    });
    expect(res.attempts).toHaveLength(2);
    expect(res.attempts[0]).toMatchObject({ provider: 'gemini', ok: false, status: 429, code: 'rate_limited' });
    expect(res.attempts[1]).toMatchObject({ provider: 'groq', ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Verify request shape for Groq
    const groqCall = fetchImpl.mock.calls[1];
    expect(String(groqCall[0])).toContain('api.groq.com/openai/v1/chat/completions');
    const body = JSON.parse(groqCall[1].body);
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(groqCall[1].headers.Authorization).toBe('Bearer groq-key');
  });

  it('falls back on timeout, invalid JSON and uses OpenRouter as last fallback', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('generativelanguage')) throw abortError();
      if (String(url).includes('api.groq.com')) return openAiOk('not json at all');
      return openAiOk({ text: 'from openrouter' });
    });
    const res = await runOnlineChain({
      systemPrompt: 'sys',
      userPrompt: 'hello',
      env: {
        GEMINI_API_KEY: 'gem-key',
        GROQ_API_KEY: 'groq-key',
        OPENROUTER_API_KEY: 'or-key',
      },
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.provider).toBe('openrouter');
    expect(res.parsed).toEqual({ text: 'from openrouter' });
    expect(res.attempts.map((a) => [a.provider, a.ok])).toEqual([
      ['gemini', false],
      ['groq', false],
      ['openrouter', true],
    ]);
    expect(res.attempts[0].code).toBe('timeout');
    expect(res.attempts[1].code).toBe('invalid_response');
    expect(res.usage.estimated).toBe(true);
    expect(res.usage.totalTokens).toBeGreaterThan(0);
    const orCall = fetchImpl.mock.calls[2];
    expect(String(orCall[0])).toContain('openrouter.ai/api/v1/chat/completions');
    expect(orCall[1].headers['X-Title']).toBe('PIXO Agent');
  });

  it('reports rate_limited when every provider returns 429 and providers_failed for other errors', async () => {
    const limitedFetch = vi.fn(async () => httpError(429, { error: 'slow down' }));
    const limited = await runOnlineChain({
      systemPrompt: 'sys',
      userPrompt: 'hi',
      env: { GEMINI_API_KEY: 'gem-key', GROQ_API_KEY: 'groq-key' },
      fetchImpl: limitedFetch,
    });
    expect(limited.ok).toBe(false);
    expect(limited.status).toBe(429);
    expect(limited.code).toBe('rate_limited');
    expect(limited.error).toMatch(/rate-limited/i);
    expect(limitedFetch).toHaveBeenCalledTimes(2);

    const errorFetch = vi.fn(async () => httpError(500, { error: 'boom' }));
    const failed = await runOnlineChain({
      systemPrompt: 'sys',
      userPrompt: 'hi',
      env: { GEMINI_API_KEY: 'gem-key' },
      fetchImpl: errorFetch,
    });
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe(502);
    expect(failed.code).toBe('providers_failed');
  });

  it('maps Gemini usageMetadata and falls back to estimates when provider usage is absent', async () => {
    const fetchImpl = vi.fn(async () =>
      geminiOk({ ok: true }, { promptTokenCount: 80, candidatesTokenCount: 20, totalTokenCount: 100 })
    );
    const res = await runOnlineChain({
      systemPrompt: 's',
      userPrompt: 'u',
      env: { GEMINI_API_KEY: 'gem-key' },
      fetchImpl,
    });
    expect(res.provider).toBe('gemini');
    expect(res.usage).toEqual({ inputTokens: 80, outputTokens: 20, totalTokens: 100, estimated: false });
    const callBody = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(callBody.generationConfig.responseMimeType).toBe('application/json');
    expect(fetchImpl.mock.calls[0][1].headers['x-goog-api-key']).toBe('gem-key');

    const noUsageFetch = vi.fn(async () => geminiOk({ ok: true }));
    const estimated = await runOnlineChain({
      systemPrompt: 's',
      userPrompt: 'u',
      env: { GEMINI_API_KEY: 'gem-key' },
      fetchImpl: noUsageFetch,
    });
    expect(estimated.usage.estimated).toBe(true);
    expect(estimated.usage.inputTokens).toBe(estimateTokens('su'));
    expect(estimated.usage.totalTokens).toBe(
      estimated.usage.inputTokens + estimated.usage.outputTokens
    );
  });

  it('parses fenced JSON loosely', () => {
    expect(parseJsonLoose('```json\n{"say":"hi","do":[]}\n```')).toEqual({ say: 'hi', do: [] });
    expect(parseJsonLoose('prefix {"index":1} suffix')).toEqual({ index: 1 });
    expect(() => parseJsonLoose('no json here')).toThrow();
  });
});

// ---------------------------------------------------------------------------
// 3. Server task handlers (compact prompts, structured output, token caps)
// ---------------------------------------------------------------------------

describe('agent task handlers', () => {
  it('plans a request through Gemini with compact schema and 1600 token cap', async () => {
    const fetchImpl = vi.fn(async () =>
      geminiOk(
        {
          say: 'Opening VS Code and creating Header.',
          do: [{ tool: 'open_app', app: 'vscode' }],
        },
        { promptTokenCount: 140, candidatesTokenCount: 30, totalTokenCount: 170 }
      )
    );
    const res = await runAgentPlanTask({
      body: {
        request: {
          v: 1,
          input: 'Open VS Code and create a React component called Header.',
          now: '2026-12-22',
          state: { lastCreatedFile: 'Header.jsx' },
        },
      },
      env: { GEMINI_API_KEY: 'gem-key' },
      fetchImpl,
    });
    expect(res.status).toBe(200);
    expect(res.data.type).toBe('actions');
    expect(res.data.reply).toBe('Opening VS Code and creating Header.');
    expect(res.data.steps).toEqual([{ tool: 'open_app', app: 'vscode' }]);
    expect(res.data.provider).toBe('gemini');
    expect(res.data.usage).toEqual({
      inputTokens: 140,
      outputTokens: 30,
      totalTokens: 170,
      estimated: false,
    });

    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.generationConfig.maxOutputTokens).toBe(1600);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema.required).toContain('say');
    expect(body.generationConfig.responseSchema.properties.do.type).toBe('array');
    expect(body.systemInstruction.parts[0].text).toBe(PLANNER_SYSTEM_PROMPT);
    const userPayload = JSON.parse(body.contents[0].parts[0].text);
    expect(userPayload.request.input).toBe('Open VS Code and create a React component called Header.');
    expect(userPayload.request.state.lastCreatedFile).toBe('Header.jsx');
  });

  it('validates requests, repairs and rejects bad ASTs with provider fallback', async () => {
    const missing = await runAgentPlanTask({ body: {} });
    expect(missing.status).toBe(400);
    expect(missing.data.code).toBe('bad_request');

    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('googleapis')) {
        // Invalid AST (shell tool) -> decode error -> fallback to Groq
        return geminiOk({ say: 'x', do: [{ tool: 'shell', command: 'rm -rf /' }] });
      }
      return openAiOk({ say: 'Reading screen', do: [{ tool: 'read_screen' }] });
    });
    const res = await runAgentPlanTask({
      body: { request: { input: 'summarize this screen' } },
      env: { GEMINI_API_KEY: 'gem-key', GROQ_API_KEY: 'groq-key' },
      fetchImpl,
    });
    expect(res.status).toBe(200);
    expect(res.data.provider).toBe('groq');
    expect(res.data.steps).toEqual([{ tool: 'read_screen' }]);
    expect(res.data.attempts[0].code).toBe('invalid_response');

    const badBody = fetchImpl.mock.calls[0][1].body;
    expect(badBody).toBeTruthy();
  });

  it('selects the best search result and rejects out-of-range indexes', async () => {
    const fetchImpl = vi.fn(async () =>
      openAiOk({ index: 1, reason: 'Free and open source' }, { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 })
    );
    const res = await runAgentSelectTask({
      body: {
        criterion: 'best free alternative to Notion',
        items: [
          { title: 'A', url: 'https://a.example', snippet: 'paid' },
          { title: 'B', url: 'https://b.example', snippet: 'free open source' },
        ],
      },
      env: { GROQ_API_KEY: 'groq-key' },
      fetchImpl,
    });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      index: 1,
      url: 'https://b.example',
      title: 'B',
      reason: 'Free and open source',
    });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(100);

    const badFetch = vi.fn(async (url) => openAiOk({ index: 9, reason: 'out' }));
    const bad = await runAgentSelectTask({
      body: {
        criterion: 'best',
        items: [{ title: 'A', url: 'https://a.example' }],
      },
      env: { GROQ_API_KEY: 'groq-key' },
      fetchImpl: badFetch,
    });
    expect(bad.status).toBe(502);
    expect(bad.data.attempts[0].code).toBe('invalid_response');
    expect(badFetch).toHaveBeenCalledTimes(1);
  });

  it('generates text with a 1400 token cap and handles invalid input', async () => {
    const fetchImpl = vi.fn(async () =>
      geminiOk({ text: '- Notion is paid\n- AppFlowy is free' })
    );
    const res = await runAgentGenerateTask({
      body: { instruction: 'Summarise key points', input: 'Notion costs money. AppFlowy is free.' },
      env: { GEMINI_API_KEY: 'gem-key' },
      fetchImpl,
    });
    expect(res.status).toBe(200);
    expect(res.data.text).toContain('AppFlowy is free');
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.generationConfig.maxOutputTokens).toBe(1400);

    const bad = await runAgentGenerateTask({ body: { instruction: '' } });
    expect(bad.status).toBe(400);
  });

  it('returns not_configured when the server has no provider keys', async () => {
    const res = await runAgentPlanTask({
      body: { request: { input: 'hello' } },
      env: {},
      fetchImpl: vi.fn(),
    });
    expect(res.status).toBe(503);
    expect(res.data.code).toBe('not_configured');
  });
});

// ---------------------------------------------------------------------------
// 4. Web search helper
// ---------------------------------------------------------------------------

describe('web search', () => {
  const HTML = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fappflowy.io%2F&rut=x">AppFlowy - Free Notion alternative</a>
      <a class="result__snippet">Open source workspace for notes and projects.</a>
    </div>
    <div class="result">
      <a class="result__a" href="https://www.notion.so/pricing">Notion Pricing</a>
      <div class="result__snippet">Paid plans start at $10.</div>
    </div>
    <a class="result__a" href="javascript:alert(1)">Bad link</a>
  `;

  it('parses DuckDuckGo results, decodes redirects and ignores non-http links', () => {
    const items = parseDuckDuckGoResults(HTML, 5);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      title: 'AppFlowy - Free Notion alternative',
      url: 'https://appflowy.io/',
      snippet: 'Open source workspace for notes and projects.',
    });
    expect(items[1].url).toBe('https://www.notion.so/pricing');
    expect(items.some((i) => i.title === 'Bad link')).toBe(false);
  });

  it('returns structured failures without throwing', async () => {
    const ok = await searchWeb('free notion alternatives', {
      fetchImpl: vi.fn(async () => ({ ok: true, status: 200, text: async () => HTML })),
    });
    expect(ok.ok).toBe(true);
    expect(ok.items).toHaveLength(2);

    const empty = await searchWeb('   ', { fetchImpl: vi.fn() });
    expect(empty).toEqual({ ok: false, items: [], error: 'Missing search query.' });

    const failed = await searchWeb('x', {
      fetchImpl: vi.fn(async () => ({ ok: false, status: 503, text: async () => '' })),
    });
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('503');
  });
});

// ---------------------------------------------------------------------------
// 5. Action AST validation and tool registry
// ---------------------------------------------------------------------------

describe('Action AST validation and tool registry', () => {
  it('registers the required tools and exposes no shell tool', () => {
    for (const tool of [
      'open_app',
      'write_file',
      'write_notepad',
      'scaffold_project',
      'open_in_vscode',
      'deliverable',
      'read_screen',
      'web_search',
      'pick_best',
      'generate',
    ]) {
      expect(TOOL_SPECS[tool]).toBeTruthy();
    }
    expect(TOOL_SPECS.shell).toBeUndefined();
    expect(TOOL_SPECS.run_command).toBeUndefined();
  });

  it('planner prompt keeps all required examples and follow-up refs', () => {
    expect(PLANNER_SYSTEM_PROMPT).toContain('Open VS Code and create a React component called Header');
    expect(PLANNER_SYSTEM_PROMPT).toContain('Write a song about rain and save it in Notepad');
    expect(PLANNER_SYSTEM_PROMPT).toContain('Make an exam study plan for next week and save it');
    expect(PLANNER_SYSTEM_PROMPT).toContain('Summarise this webpage and save the important points');
    expect(PLANNER_SYSTEM_PROMPT).toContain('Find free alternatives to Notion and open the best result');
    expect(PLANNER_SYSTEM_PROMPT).toContain('{{state.lastAnswer}}');
    expect(PLANNER_SYSTEM_PROMPT).toContain('Never invent tools or shell commands');
  });

  it('rejects forbidden, unknown and malformed actions and arguments', () => {
    expect(validateActionPlan(actionsPlan([{ tool: 'shell', command: 'dir' }])).ok).toBe(false);
    expect(validateActionPlan(actionsPlan([{ tool: 'run_command', command: 'ls' }])).ok).toBe(false);
    expect(validateActionPlan(actionsPlan([{ tool: 'delete_everything' }])).ok).toBe(false);
    expect(validateActionPlan(actionsPlan([{ tool: 'open_app' }])).errors[0]).toContain('app');
    expect(validateActionPlan(actionsPlan([{ tool: 'open_app', app: 'code', extra: 1 }])).errors[0]).toContain('extra');
    expect(validateActionPlan(actionsPlan([{ tool: 'open_url', url: 'https://x.test', target: '_blank' }])).ok).toBe(false);
    expect(validateActionPlan(actionsPlan([{ tool: 'run_macro', macroId: 'format_drive' }])).ok).toBe(false);
    expect(validateActionPlan(actionsPlan([])).ok).toBe(false);
    expect(validateActionPlan({ type: 'answer', reply: 'hi', steps: [] }).ok).toBe(true);
    expect(validateActionPlan({ nope: true }).ok).toBe(false);

    const tooMany = Array.from({ length: 11 }, () => ({ tool: 'read_screen' }));
    expect(validateActionPlan(actionsPlan(tooMany)).errors.some((e) => e.includes('too many'))).toBe(true);

    const badScaffold = actionsPlan([
      {
        tool: 'scaffold_project',
        projectName: 'demo',
        files: [{ path: '../outside.txt', content: 'x' }],
      },
    ]);
    expect(validateActionPlan(badScaffold).ok).toBe(false);
    const absScaffold = actionsPlan([
      {
        tool: 'scaffold_project',
        projectName: 'demo',
        files: [{ path: 'C:/Windows/system.js', content: 'x' }],
      },
    ]);
    expect(validateActionPlan(absScaffold).ok).toBe(false);
  });

  it('normalizes raw {say, do} plans and nested args', () => {
    const normalized = normalizeRawPlan({
      say: 'Opening VS Code',
      do: [{ tool: 'open_app', args: { app: 'vscode' } }],
    });
    expect(normalized.ok).toBe(true);
    expect(normalized.plan).toEqual({
      type: 'actions',
      reply: 'Opening VS Code',
      steps: [{ tool: 'open_app', app: 'vscode' }],
    });
    expect(normalizeRawPlan({ say: 'Hello', do: [] }).plan).toEqual({
      type: 'answer',
      reply: 'Hello',
      steps: [],
    });
    expect(normalizeRawPlan({ say: 'bad', do: 'not-an-array' }).ok).toBe(false);
  });

  it('compacts prepared requests without truncating the user input first', () => {
    const longInput = `Create a React component called Header. ${'details '.repeat(200)}`.trim();
    const compacted = compactPreparedRequest(
      {
        v: 1,
        input: longInput,
        now: '2026-12-22',
        anchors: Array.from({ length: 30 }, (_, i) => `file_${i}.jsx`),
        memory: Array.from({ length: 8 }, () => 'x'.repeat(400)),
        history: Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 't'.repeat(500) })),
        state: { lastAnswer: 'a'.repeat(3000), lastFileContent: 'b'.repeat(6000), secret: 'no' },
      },
      1500
    );
    expect(compacted.input).toContain('Create a React component called Header.');
    expect(compacted.state.secret).toBeUndefined();
    expect(JSON.stringify(compacted).length).toBeLessThan(6000);
    for (const turn of compacted.history || []) {
      expect(typeof turn.r).toBe('string');
      expect(typeof turn.t).toBe('string');
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Executor + runtime: examples, multi-step, follow-ups, recovery, safety
// ---------------------------------------------------------------------------

describe('online agent runtime: multi-step examples', () => {
  it('opens VS Code and creates Header.jsx in one planned turn without extra model calls', async () => {
    const deps = makeDeps();
    const prepare = mockPrepare();
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan([
          { tool: 'open_app', app: 'vscode' },
          {
            tool: 'write_file',
            path: 'Header.jsx',
            content: 'export default function Header() { return <header>Header</header>; }',
            openInVscode: true,
          },
        ])
      )
    );

    const result = await runAgentTurn({
      input: 'Open VS Code and create a React component called Header.',
      prepare,
      planner,
      deps,
      saveState: false,
    });

    expect(result.ok).toBe(true);
    expect(result.type).toBe('actions');
    expect(result.provider).toBe('gemini');
    expect(planner).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(deps.openUrlOrApp).toHaveBeenCalledWith('vscode');
    expect(deps.streamWriteFile).toHaveBeenCalledWith(
      'C:/Users/me/PIXO/projects/Header.jsx',
      expect.stringContaining('function Header'),
      false
    );
    expect(deps.openInVscode).toHaveBeenCalledWith('C:/Users/me/PIXO/projects', 'Header.jsx');
    expect(result.state.activeTask.lastCreatedFile).toBe('C:/Users/me/PIXO/projects/Header.jsx');
    expect(result.state.activeTask.lastFileContent).toContain('function Header');
    expect(result.totalUsage).toMatchObject({ inputTokens: 110, outputTokens: 35, totalTokens: 145, calls: 1 });
  });

  it('routes every natural-language variation through the online planner (no local detection)', async () => {
    const variants = [
      'open notepad',
      'please open VS Code',
      'Open VS Code and create a React component called Header.',
      'Can you write a song about rain and save it in Notepad?',
      'hi there',
    ];
    for (const variant of variants) {
      const prepare = mockPrepare();
      const planner = vi.fn(async () => planResponse(answerPlan(`Handled: ${variant}`)));
      const result = await runAgentTurn({
        input: variant,
        prepare,
        planner,
        deps: makeDeps(),
        saveState: false,
      });
      expect(result.ok).toBe(true);
      expect(planner).toHaveBeenCalledTimes(1);
      const passed = prepare.mock.calls[0][0];
      expect(passed.input).toBe(variant);
      const rawPassedToPlanner = planner.mock.calls[0][0].request.input;
      expect(rawPassedToPlanner).toBe(stripFiller(variant));
    }
  });

  it('writes a rain song and saves it in Notepad', async () => {
    const deps = makeDeps();
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan(
          [
            {
              tool: 'write_notepad',
              filename: 'rain_song',
              content: 'Rain on the window, soft and slow,\nRivers where the sidewalks go.',
            },
          ],
          'Saved the rain song in Notepad.'
        )
      )
    );
    const result = await runAgentTurn({
      input: 'Write a song about rain and save it in Notepad.',
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(deps.openTextInEditor).toHaveBeenCalledWith(
      'rain_song',
      expect.stringContaining('Rain on the window')
    );
    expect(result.state.activeTask.lastNote).toBe('rain_song.txt');
    expect(result.state.activeTask.lastCreatedFile).toBe('C:/Users/me/Documents/rain_song.txt');
    expect(result.state.activeTask.lastFileContent).toContain('Rain on the window');
  });

  it('creates an exam study plan and saves it as a deliverable', async () => {
    const deps = makeDeps();
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan(
          [
            {
              tool: 'deliverable',
              kind: 'md',
              filename: 'exam_study_plan',
              content: '# Exam Study Plan\n- Monday: Algebra\n- Tuesday: Physics',
            },
          ],
          'Saved your study plan.'
        )
      )
    );
    const result = await runAgentTurn({
      input: 'Make an exam study plan for next week and save it.',
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(deps.generateDeliverable).toHaveBeenCalledWith(
      'md',
      'exam_study_plan',
      expect.stringContaining('Monday: Algebra')
    );
    expect(result.state.activeTask.lastCreatedFile).toBe(
      'C:/Users/me/PIXO/output/exam_study_plan.md'
    );
  });

  it('reads the screen, generates a summary, and saves it to Notepad (with permission)', async () => {
    const deps = makeDeps();
    const permission = vi.fn(async () => true);
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan([
          { tool: 'read_screen' },
          {
            tool: 'generate',
            instruction: 'Summarise the important points as short bullets',
            input: '{{step0.text}}',
          },
          {
            tool: 'write_notepad',
            filename: 'webpage_summary',
            content: '{{last.text}}',
          },
        ])
      )
    );
    const generate = vi.fn(async ({ instruction, input }) => {
      expect(instruction).toContain('Summarise');
      expect(input).toContain('Notion pricing');
      return {
        text: '- Notion Plus costs $10/month\n- Summary saved locally',
        provider: 'gemini',
        usage: { inputTokens: 70, outputTokens: 25, totalTokens: 95, estimated: false },
      };
    });

    const result = await runAgentTurn({
      input: 'Summarise this webpage and save the important points.',
      prepare: mockPrepare(),
      planner,
      generate,
      deps,
      permission,
      saveState: false,
    });

    expect(result.ok).toBe(true);
    expect(planner).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(permission).toHaveBeenCalledTimes(1);
    expect(permission.mock.calls[0][0]).toMatchObject({ tool: 'read_screen', risk: 'sensitive' });
    expect(deps.readActiveScreenText).toHaveBeenCalledTimes(1);
    expect(deps.openTextInEditor).toHaveBeenCalledWith(
      'webpage_summary',
      expect.stringContaining('Notion Plus costs')
    );
    expect(result.state.activeTask.lastFileContent).toContain('Notion Plus costs');
    // Plan + generate = 2 recorded model calls; execution added no planner calls.
    expect(result.usageEvents).toHaveLength(2);
    expect(result.usageEvents[1]).toMatchObject({ task: 'generate', provider: 'gemini' });
    expect(result.totalUsage).toMatchObject({ inputTokens: 180, outputTokens: 60, totalTokens: 240, calls: 2 });
  });

  it('finds free Notion alternatives, picks the best and opens it', async () => {
    const deps = makeDeps();
    const items = [
      { title: 'Notion', url: 'https://www.notion.so', snippet: 'Freemium but paid plans' },
      { title: 'AppFlowy', url: 'https://appflowy.io', snippet: 'Free and open source' },
    ];
    const webSearch = vi.fn(async ({ query }) => {
      expect(query).toContain('free alternatives to Notion');
      expect(query).not.toMatch(/^please/i);
      return { ok: true, items };
    });
    const selectBest = vi.fn(async ({ criterion, items: passedItems }) => {
      expect(criterion).toContain('free alternative');
      expect(passedItems).toHaveLength(2);
      return {
        index: 1,
        reason: 'Free and open source',
        provider: 'gemini',
        usage: { inputTokens: 45, outputTokens: 8, totalTokens: 53, estimated: false },
      };
    });
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan([
          { tool: 'web_search', query: 'free alternatives to Notion' },
          { tool: 'pick_best', items: '{{step0.items}}', criterion: 'best free alternative to Notion' },
          { tool: 'open_url', url: '{{last.url}}' },
        ])
      )
    );

    const result = await runAgentTurn({
      input: 'Find free alternatives to Notion and open the best result.',
      prepare: mockPrepare(),
      planner,
      webSearch,
      selectBest,
      deps,
      saveState: false,
    });

    expect(result.ok).toBe(true);
    expect(webSearch).toHaveBeenCalledTimes(1);
    expect(selectBest).toHaveBeenCalledTimes(1);
    expect(deps.openUrlOrApp).toHaveBeenCalledWith('https://appflowy.io');
    expect(result.state.activeTask.lastUrl).toBe('https://appflowy.io');
    expect(result.usageEvents).toHaveLength(2);
    expect(result.usageEvents[1]).toMatchObject({ task: 'select', provider: 'gemini' });
    expect(result.totalUsage.totalTokens).toBe(145 + 53);
  });

  it('handles a plain answer plan without executing tools', async () => {
    const execute = vi.fn();
    const result = await runAgentTurn({
      input: 'Explain what an Action AST is in one sentence.',
      prepare: mockPrepare(),
      planner: vi.fn(async () =>
        planResponse(answerPlan('An Action AST is a validated list of tool steps.'))
      ),
      execute,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(result.type).toBe('answer');
    expect(result.reply).toContain('validated list');
    expect(execute).not.toHaveBeenCalled();
    expect(result.state.activeTask.lastAnswer).toBe('An Action AST is a validated list of tool steps.');
  });
});

describe('follow-up context continuity', () => {
  it('opens the file created in the previous turn using state.lastCreatedFile', async () => {
    const deps = makeDeps();
    const first = await runAgentTurn({
      input: 'Write a short poem and save it in Notepad.',
      prepare: mockPrepare(),
      planner: vi.fn(async () =>
        planResponse(
          actionsPlan([
            {
              tool: 'write_notepad',
              filename: 'short_poem',
              content: 'Morning light on quiet streets.',
            },
          ])
        )
      ),
      deps,
      saveState: false,
    });
    expect(first.ok).toBe(true);
    const createdPath = first.state.activeTask.lastCreatedFile;
    expect(createdPath).toBe('C:/Users/me/Documents/short_poem.txt');

    const deps2 = makeDeps();
    const prepare2 = mockPrepare();
    const planner2 = vi.fn(async () =>
      planResponse(actionsPlan([{ tool: 'open_path', path: '{{state.lastCreatedFile}}' }]))
    );
    const second = await runAgentTurn({
      input: 'open the file you created',
      state: first.state,
      prepare: prepare2,
      planner: planner2,
      deps: deps2,
      saveState: false,
    });
    expect(second.ok).toBe(true);
    // Gateway must include the compact previous task state.
    expect(prepare2.mock.calls[0][0].state.activeTask.lastCreatedFile).toBe(createdPath);
    expect(planner2.mock.calls[0][0].request.state.lastCreatedFile).toBe(createdPath);
    expect(deps2.openPathViaOpener).toHaveBeenCalledWith(createdPath);
  });

  it('resolves "save that" with state.lastAnswer after a generated answer', async () => {
    const prior = updateStateAfterTurn(createEmptyAgentState(), {
      request: 'Write a haiku about rain.',
      plan: actionsPlan([
        { tool: 'generate', instruction: 'Write a haiku about rain' },
      ]),
      execution: {
        steps: [
          {
            tool: 'generate',
            ok: true,
            output: { text: 'Rain taps on the glass\nSoft rivers in the garden\nEvening smells of earth' },
          },
        ],
      },
      reply: 'Here is your haiku.',
      provider: 'gemini',
      now: 1000,
    });
    expect(prior.activeTask.lastAnswer).toContain('Rain taps on the glass');

    const deps = makeDeps();
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan([
          { tool: 'write_notepad', filename: 'rain_haiku', content: '{{state.lastAnswer}}' },
        ])
      )
    );
    const result = await runAgentTurn({
      input: 'save that',
      state: prior,
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(deps.openTextInEditor).toHaveBeenCalledWith(
      'rain_haiku',
      'Rain taps on the glass\nSoft rivers in the garden\nEvening smells of earth'
    );
    expect(result.state.activeTask.lastFileContent).toContain('Rain taps on the glass');
  });

  it('uses state.lastFileContent and asks permission before overwriting the previous version', async () => {
    const prior = updateStateAfterTurn(createEmptyAgentState(), {
      request: 'Write a poem and save it in Notepad.',
      plan: actionsPlan([{ tool: 'write_notepad', filename: 'poem', content: 'v1 content' }]),
      execution: {
        steps: [
          {
            tool: 'write_notepad',
            ok: true,
            output: {
              path: 'C:/Users/me/Documents/poem.txt',
              filename: 'poem.txt',
              content: 'v1 content',
            },
          },
        ],
      },
      reply: 'Saved poem.',
      now: 2000,
    });

    const deps = makeDeps();
    deps.openTextInEditor = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, needsOverwrite: true, filename: 'poem.txt' })
      .mockResolvedValueOnce({
        ok: true,
        path: 'C:/Users/me/Documents/poem.txt',
        filename: 'poem.txt',
        editorOpened: true,
      });
    const permission = vi.fn(async () => true);
    const planner = vi.fn(async () =>
      planResponse(
        actionsPlan([
          {
            tool: 'write_notepad',
            filename: 'poem',
            content: 'v2 content based on {{state.lastFileContent}}',
          },
        ])
      )
    );

    const result = await runAgentTurn({
      input: 'change the previous version and save it',
      state: prior,
      prepare: mockPrepare(),
      planner,
      deps,
      permission,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(permission).toHaveBeenCalledTimes(1);
    expect(permission.mock.calls[0][0]).toMatchObject({ tool: 'write_notepad', title: 'Overwrite existing note?' });
    expect(deps.openTextInEditor).toHaveBeenNthCalledWith(
      2,
      'poem',
      'v2 content based on v1 content',
      { overwrite: true }
    );
    expect(result.state.activeTask.lastFileContent).toBe('v2 content based on v1 content');
  });

  it('cancels an overwrite when the user denies permission', async () => {
    const deps = makeDeps();
    deps.openTextInEditor = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, needsOverwrite: true, filename: 'poem.txt' });
    const permission = vi.fn(async () => false);
    const planner = vi.fn(async () =>
      planResponse(actionsPlan([{ tool: 'write_notepad', filename: 'poem', content: 'v2' }]))
    );
    const result = await runAgentTurn({
      input: 'overwrite the previous poem',
      prepare: mockPrepare(),
      planner,
      deps,
      permission,
      saveState: false,
    });
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(deps.openTextInEditor).toHaveBeenCalledTimes(1);
    expect(planner).toHaveBeenCalledTimes(1); // no repair after user cancel
  });
});

describe('provider failures, invalid AST and recovery', () => {
  it('reports provider failures honestly and does not execute tools', async () => {
    const execute = vi.fn();
    const limited = Object.assign(new Error('All online AI providers are rate-limited right now.'), {
      status: 429,
      code: 'rate_limited',
      attempts: [{ provider: 'gemini', ok: false, code: 'rate_limited' }],
    });
    const res = await runAgentTurn({
      input: 'open notepad',
      prepare: mockPrepare(),
      planner: vi.fn(async () => {
        throw limited;
      }),
      execute,
      saveState: false,
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('rate_limited');
    expect(res.error).toMatch(/rate-limited/i);
    expect(execute).not.toHaveBeenCalled();

    const offlineErr = Object.assign(new Error('offline'), { isOffline: true });
    const offline = await runAgentTurn({
      input: 'open notepad',
      prepare: mockPrepare(),
      planner: vi.fn(async () => {
        throw offlineErr;
      }),
      execute,
      saveState: false,
    });
    expect(offline.ok).toBe(false);
    expect(offline.code).toBe('offline');
    expect(offline.error).toMatch(/internet/i);

    const notConfigured = Object.assign(new Error('not configured'), {
      status: 503,
      code: 'not_configured',
    });
    const nc = await runAgentTurn({
      input: 'open notepad',
      prepare: mockPrepare(),
      planner: vi.fn(async () => {
        throw notConfigured;
      }),
      execute,
      saveState: false,
    });
    expect(nc.code).toBe('not_configured');
    expect(nc.error).toMatch(/not configured/i);
  });

  it('repairs one invalid AST returned by the online planner', async () => {
    const deps = makeDeps();
    const planner = vi
      .fn()
      .mockResolvedValueOnce(
        planResponse(actionsPlan([{ tool: 'shell', command: 'rm -rf /' }], 'bad'))
      )
      .mockResolvedValueOnce(
        planResponse(actionsPlan([{ tool: 'open_app', app: 'notepad' }], 'Opening Notepad.'))
      );
    const result = await runAgentTurn({
      input: 'open notepad',
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(planner).toHaveBeenCalledTimes(2);
    const repair = planner.mock.calls[1][0].repair;
    expect(repair.kind).toBe('invalid_ast');
    expect(repair.errors.join(' ')).toContain('forbidden');
    expect(deps.openUrlOrApp).toHaveBeenCalledWith('notepad');
    expect(result.usageEvents).toHaveLength(2);
    expect(result.usageEvents[1].task).toBe('plan_repair');
  });

  it('fails with invalid_ast after one failed repair and never executes the bad plan', async () => {
    const execute = vi.fn();
    const planner = vi.fn(async () =>
      planResponse(actionsPlan([{ tool: 'run_command', command: 'whoami' }]))
    );
    const result = await runAgentTurn({
      input: 'run whoami',
      prepare: mockPrepare(),
      planner,
      execute,
      saveState: false,
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid_ast');
    expect(result.error).toContain('invalid action plan');
    expect(planner).toHaveBeenCalledTimes(2);
    expect(execute).not.toHaveBeenCalled();
  });

  it('repairs one failed execution step using execution feedback', async () => {
    const deps = makeDeps();
    deps.openUrlOrApp = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'VS Code is not installed.' })
      .mockResolvedValueOnce({ ok: true, path: 'notepad' });
    const planner = vi
      .fn()
      .mockResolvedValueOnce(
        planResponse(
          actionsPlan([
            { tool: 'open_app', app: 'vscode' },
            { tool: 'write_file', path: 'Header.jsx', content: 'export default function Header() {}' },
          ])
        )
      )
      .mockResolvedValueOnce(
        planResponse(
          actionsPlan([{ tool: 'open_app', app: 'notepad' }], 'VS Code was unavailable; opened Notepad instead.')
        )
      );
    const result = await runAgentTurn({
      input: 'Open VS Code and create a React component called Header.',
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.reply).toContain('Notepad instead');
    expect(planner).toHaveBeenCalledTimes(2);
    const repair = planner.mock.calls[1][0].repair;
    expect(repair).toMatchObject({
      kind: 'step_failed',
      failedIndex: 0,
      tool: 'open_app',
      error: 'VS Code is not installed.',
      completed: [],
    });
    // write_file was not run before the failure; repair ran only its own step.
    expect(deps.streamWriteFile).not.toHaveBeenCalled();
    expect(deps.openUrlOrApp).toHaveBeenCalledTimes(2);
    expect(deps.openUrlOrApp).toHaveBeenLastCalledWith('notepad');
  });

  it('reports unresolved follow-up references as an error after the allowed repair', async () => {
    const planner = vi
      .fn()
      .mockResolvedValueOnce(
        planResponse(actionsPlan([{ tool: 'write_notepad', filename: 'x', content: '{{last.text}}' }]))
      )
      .mockResolvedValueOnce(planResponse(answerPlan('I do not have previous text.')));
    const deps = makeDeps();
    const result = await runAgentTurn({
      input: 'save that',
      state: createEmptyAgentState(),
      prepare: mockPrepare(),
      planner,
      deps,
      saveState: false,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not available yet/);
    expect(deps.openTextInEditor).not.toHaveBeenCalled();
    expect(planner).toHaveBeenCalledTimes(2);
  });
});

describe('safety and permission checks', () => {
  it('fires a sensitive permission request before reading the screen', async () => {
    const deps = makeDeps();
    const permission = vi.fn(async () => false);

    const result = await runAgentTurn({
      input: 'summarize my screen',
      prepare: mockPrepare(),
      planner: vi.fn(async () => planResponse(actionsPlan([{ tool: 'read_screen' }]))),
      deps,
      permission,
      saveState: false,
    });
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(permission).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'read_screen', risk: 'sensitive', title: 'Read screen text?' })
    );
    expect(deps.readActiveScreenText).not.toHaveBeenCalled();
  });

  it('asks permission for destructive macros and blocks them when denied', async () => {
    const deps = makeDeps();
    const denied = await executeActionPlan(
      actionsPlan([{ tool: 'run_macro', macroId: 'empty_trash' }]),
      { deps, permission: async () => false }
    );
    expect(denied.ok).toBe(false);
    expect(denied.cancelled).toBe(true);
    expect(deps.runSafeMacro).not.toHaveBeenCalled();

    const allowed = await executeActionPlan(
      actionsPlan([{ tool: 'run_macro', macroId: 'empty_trash' }]),
      { deps, permission: async () => true }
    );
    expect(allowed.ok).toBe(true);
    expect(deps.runSafeMacro).toHaveBeenCalledWith('empty_trash');
  });

  it('rejects dangerous or local URLs before opening or fetching', async () => {
    const deps = makeDeps();
    const openResult = await executeActionPlan(
      actionsPlan([{ tool: 'open_url', url: 'javascript:alert(1)' }]),
      { deps }
    );
    expect(openResult.ok).toBe(false);
    expect(openResult.error).toMatch(/http/i);
    expect(deps.openUrlOrApp).not.toHaveBeenCalled();

    const fetchImpl = vi.fn();
    const pageResult = await executeActionPlan(
      actionsPlan([{ tool: 'read_page', url: 'http://127.0.0.1:8080/admin' }]),
      { deps, fetchImpl }
    );
    expect(pageResult.ok).toBe(false);
    expect(pageResult.error).toMatch(/public http/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('requires permission for absolute write paths and blocks path traversal', async () => {
    const deps = makeDeps();
    const before = vi.fn(async () => false);
    const denied = await executeActionPlan(
      actionsPlan([{ tool: 'write_file', path: 'C:/Windows/System32/evil.bat', content: 'bad' }]),
      { deps, permission: before }
    );
    expect(denied.ok).toBe(false);
    expect(denied.cancelled).toBe(true);
    expect(before).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'write_file', risk: 'destructive' })
    );
    expect(deps.streamWriteFile).not.toHaveBeenCalled();

    const after = vi.fn(async () => true);
    const allowed = await executeActionPlan(
      actionsPlan([{ tool: 'write_file', path: 'C:/Users/me/Desktop/note.txt', content: 'hello' }]),
      { deps, permission: after }
    );
    expect(allowed.ok).toBe(true);
    expect(deps.streamWriteFile).toHaveBeenCalledWith('C:/Users/me/Desktop/note.txt', 'hello', false);

    const traversal = await executeActionPlan(
      actionsPlan([{ tool: 'write_file', path: '../outside.txt', content: 'x' }]),
      { deps, permission: async () => true }
    );
    expect(traversal.ok).toBe(false);
    expect(traversal.error).toMatch(/\.\./);
  });

  it('asks permission before overwriting an existing file and before reading local files', async () => {
    const deps = makeDeps();
    const permission = vi.fn(async () => true);
    const res = await executeActionPlan(
      actionsPlan([
        { tool: 'read_file', path: 'C:/Users/me/Documents/notes.txt' },
        { tool: 'write_file', path: 'notes.txt', content: 'new', overwrite: true },
      ]),
      { deps, permission }
    );
    expect(res.ok).toBe(true);
    expect(permission).toHaveBeenCalledTimes(2);
    expect(permission.mock.calls[0][0]).toMatchObject({ tool: 'read_file', risk: 'sensitive' });
    expect(permission.mock.calls[1][0]).toMatchObject({ tool: 'write_file', risk: 'destructive' });
    expect(deps.readLocalDocument).toHaveBeenCalledWith('C:/Users/me/Documents/notes.txt');
  });

  it('validates step arguments before executing and handles bad scaffold files', async () => {
    const deps = makeDeps();
    const res = await executeActionPlan(
      actionsPlan([
        {
          tool: 'scaffold_project',
          projectName: 'demo',
          files: [{ path: 'src/../evil.js', content: 'x' }],
        },
      ]),
      { deps, permission: async () => true }
    );
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Invalid action plan');
    expect(deps.scaffoldAndOpenVSCode).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 7. Token measurement, local state and frontend client
// ---------------------------------------------------------------------------

describe('token measurement and token efficiency', () => {
  it('records actual vs estimated calls, persists locally and resets', () => {
    const first = recordModelUsage(
      { inputTokens: 100, outputTokens: 40, totalTokens: 140, estimated: false },
      { provider: 'gemini', task: 'plan' }
    );
    expect(first).toMatchObject({
      inputTokens: 100,
      outputTokens: 40,
      totalTokens: 140,
      calls: 1,
      actualCalls: 1,
      estimatedCalls: 0,
    });
    recordModelUsage(
      { inputTokens: 20, outputTokens: 10, totalTokens: 30, estimated: true },
      { provider: 'groq', task: 'generate' }
    );
    const meter = loadTokenMeter();
    expect(meter).toMatchObject({
      inputTokens: 120,
      outputTokens: 50,
      totalTokens: 170,
      calls: 2,
      actualCalls: 1,
      estimatedCalls: 1,
    });
    expect(meter.byProvider['gemini:plan']).toMatchObject({ calls: 1, totalTokens: 140 });
    expect(meter.byProvider['groq:generate']).toMatchObject({ calls: 1, totalTokens: 30 });

    const reset = resetTokenMeter();
    expect(reset.calls).toBe(0);
    expect(reset.totalTokens).toBe(0);
  });

  it('records runtime model usage into the local token meter by default', async () => {
    const result = await runAgentTurn({
      input: 'Say hello.',
      prepare: mockPrepare(),
      planner: vi.fn(async () => planResponse(answerPlan('Hello!'))),
      saveState: false,
    });
    expect(result.ok).toBe(true);
    const meter = loadTokenMeter();
    expect(meter.calls).toBe(1);
    expect(meter.actualCalls).toBe(1);
    expect(meter.totalTokens).toBe(145);
    expect(meter.byProvider['gemini:plan']).toMatchObject({ calls: 1, totalTokens: 145 });
  });

  it('measures actual usage from the online client responses', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        type: 'answer',
        reply: 'Hi',
        steps: [],
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60, estimated: false },
        attempts: [],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await requestAgentPlan({ request: { input: 'hi' } });
    expect(res.usage).toEqual({ inputTokens: 50, outputTokens: 10, totalTokens: 60, estimated: false });
    expect(res.provider).toBe('gemini');
    const [url, opts] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/agent/plan');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body).request.input).toBe('hi');
  });

  it('client marks network failures as offline and validates error responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(requestAgentGenerate({ instruction: 'x' })).rejects.toMatchObject({ isOffline: true });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 429,
        json: async () => ({ error: 'All providers rate-limited', code: 'rate_limited', attempts: [] }),
      }))
    );
    await expect(requestAgentPlan({ request: { input: 'hi' } })).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
    });

    const search = await requestWebSearch({ query: 'x' });
    expect(search.ok).toBe(false);
    expect(search.error).toMatch(/rate-limited|search/i);
  });

  it('client sends BYOK provider headers when BYOK is active', async () => {
    window.localStorage.setItem(
      'deskpet_byok_v1',
      JSON.stringify({ provider: 'groq', apiKey: 'gsk_test_key_123456' })
    );
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ text: 'ok', provider: 'groq', usage: null }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    await requestAgentGenerate({ instruction: 'say hi' });
    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers['x-byok-key']).toBe('gsk_test_key_123456');
    expect(headers['x-byok-provider']).toBe('groq');
  });

  it('keeps prepared prompts and content bounded without discarding user input', () => {
    const hugeMemory = Array.from({ length: 30 }, (_, i) => `memory item ${i} ${'z'.repeat(400)}`);
    const compact = compactPreparedRequest({
      input: 'Create Header.jsx with three sections and save it.',
      anchors: [],
      memory: hugeMemory,
      history: Array.from({ length: 12 }, () => ({ role: 'user', text: 'h'.repeat(800) })),
    });
    expect(compact.input).toBe('Create Header.jsx with three sections and save it.');
    expect(compact.memory.length).toBeLessThanOrEqual(5);
    expect(compact.history.length).toBeLessThanOrEqual(6);
    expect(JSON.stringify(compact).length).toBeLessThan(9000);
  });
});

describe('conversation state persistence', () => {
  it('caps stored turns and content, deduplicates files and keeps last answer on failed turns', () => {
    let state = createEmptyAgentState();
    for (let i = 0; i < 12; i += 1) {
      state = appendAgentTurn(state, i % 2 ? 'assistant' : 'user', `turn ${i}`, i);
    }
    expect(state.turns).toHaveLength(MAX_AGENT_TURNS);
    expect(state.turns[0].text).toBe('turn 4');

    const bigContent = 'c'.repeat(MAX_STORED_CONTENT + 1000);
    state = updateStateAfterTurn(state, {
      request: 'Write a long file',
      plan: actionsPlan([{ tool: 'write_file', path: 'C:/work/long.txt', content: bigContent }]),
      execution: {
        steps: [
          {
            tool: 'write_file',
            ok: true,
            output: { path: 'C:/work/long.txt', content: bigContent },
          },
        ],
      },
      reply: 'Saved long file.',
      provider: 'gemini',
      now: 5000,
    });
    expect(state.activeTask.lastFileContent.length).toBe(MAX_STORED_CONTENT);
    expect(state.activeTask.lastCreatedFile).toBe('C:/work/long.txt');

    // A failed turn with no reply must not erase lastAnswer.
    const previousAnswer = state.activeTask.lastAnswer;
    state = updateStateAfterTurn(state, {
      request: 'do something that failed',
      plan: null,
      execution: { steps: [] },
      reply: '',
      now: 6000,
    });
    expect(state.activeTask.lastAnswer).toBe(previousAnswer);
  });

  it('persists to localStorage and clears safely', () => {
    const saved = saveAgentState(
      updateStateAfterTurn(createEmptyAgentState(), {
        request: 'Open example',
        plan: actionsPlan([{ tool: 'open_url', url: 'https://example.com' }]),
        execution: {
          steps: [{ tool: 'open_url', ok: true, output: { url: 'https://example.com' } }],
        },
        reply: 'Opened example.',
        now: 7000,
      })
    );
    expect(saved.activeTask.lastUrl).toBe('https://example.com');
    expect(loadAgentState().activeTask.lastUrl).toBe('https://example.com');
    clearAgentState();
    expect(loadAgentState().activeTask.lastUrl).toBe('');
  });

  it('resolves state and step reference expressions', () => {
    const scope = {
      state: { lastCreatedFile: 'C:/work/a.txt', lastAnswer: 'hello' },
      steps: [{ text: 'screen text', items: [{ url: 'https://a.test' }] }],
      last: { text: 'generated', url: 'https://a.test' },
    };
    expect(resolveRefExpression('state.lastCreatedFile', scope)).toBe('C:/work/a.txt');
    expect(resolveRefExpression('step0.text', scope)).toBe('screen text');
    expect(resolveRefExpression('step0.items', scope)).toEqual([{ url: 'https://a.test' }]);
    expect(resolveRefExpression('last.text', scope)).toBe('generated');
    expect(resolveRefExpression('state.missing', scope)).toBeUndefined();
  });
});
