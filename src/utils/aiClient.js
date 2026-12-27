// Unified AI client routing requests by task type and user tier.
// Zero master API keys live in frontend code.
// - Personal BYOK keys (localStorage) call Google AI Studio or OpenRouter directly
//   with automatic fallback to `openrouter/free` on 429 rate limits.
// - Free and Pro Pass requests route to `VITE_AI_PROXY_URL` (defaults to same-origin `/api/pet/*`).

import {
  activateProLicense,
  getProLicenseInstanceId,
  getProLicenseKey,
  loadByokState,
} from '../state/usageStore';
import { getOfflineAiReply, isOffline } from './localRouter';

export async function validateDodoLicense(licenseKey, licenseKeyInstanceId = '') {
  return activateProLicense(licenseKey, licenseKeyInstanceId);
}

function createOfflineError(vibe = 'bestie', petName = 'Bit') {
  const err = new Error(getOfflineAiReply(vibe, petName));
  err.isOffline = true;
  return err;
}

function isNetworkFailure(err) {
  if (isOffline()) return true;
  if (!err) return false;
  if (err.isOffline) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.name === 'TypeError' &&
    (msg.includes('fetch') || msg.includes('network') || msg.includes('failed to fetch'))
  );
}

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const TASK_MODELS = {
  quick: 'gemini-3.5-flash-lite',
  heavy: 'gemini-4-hydrogen',
  heavyFallback: 'gemini-3.8-flash',
  openrouterQuick: 'google/gemini-2.5-flash-lite',
  openrouterHeavy: 'google/gemini-2.5-flash',
  openrouterFree: 'openrouter/free',
};

const HEAVY_TASKS = new Set(['build', 'build_plan', 'build_file', 'fix_code']);

export function resolveTaskTier(taskType) {
  const key = String(taskType || 'chat').trim().toLowerCase();
  return HEAVY_TASKS.has(key) ? 'heavy' : 'quick';
}

export function selectModelForTask(taskType, provider = 'gemini') {
  const tier = resolveTaskTier(taskType);
  if (provider === 'openrouter') {
    return tier === 'heavy' ? TASK_MODELS.openrouterHeavy : TASK_MODELS.openrouterQuick;
  }
  return tier === 'heavy' ? TASK_MODELS.heavy : TASK_MODELS.quick;
}

export function resolveProxyUrl(routePath) {
  const cleanPath = routePath.startsWith('/') ? routePath : `/${routePath}`;
  let base = '';
  try {
    base = String(import.meta?.env?.VITE_AI_PROXY_URL || '').trim().replace(/\/+$/, '');
  } catch {
    base = '';
  }
  return base ? `${base}${cleanPath}` : cleanPath;
}

function stripCodeFences(raw) {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json|[\w-]*)\s*\n?/i, '')
    .replace(/\n?\s*```$/, '')
    .trim();
}

function parseJsonLoose(rawText) {
  const cleaned = stripCodeFences(rawText);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Model returned invalid JSON.');
  }
}

function estimatePayloadTokens(input, output) {
  return Math.ceil((String(input || '').length + String(output || '').length) / 4);
}

function getActiveByok(byokOverride) {
  const candidate = byokOverride && byokOverride.active ? byokOverride : loadByokState();
  if (candidate && candidate.active && candidate.apiKey) {
    return candidate;
  }
  return null;
}

async function callGeminiDirect({ apiKey, model, systemInstruction, userPrompt, maxOutputTokens = 1600 }) {
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        maxOutputTokens,
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const apiMsg = errBody?.error?.message || '';
    const err = new Error(
      res.status === 401 || res.status === 403
        ? 'Your Google AI Studio key was rejected. Check Settings > BYOK.'
        : res.status === 429
          ? 'Gemini BYOK rate limit reached (429). Try an OpenRouter free key or wait a moment.'
          : apiMsg || `Gemini request failed (${res.status}).`
    );
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('').trim()
    : '';
  if (!text) {
    throw new Error('Empty response from Google AI Studio.');
  }
  return { text, modelUsed: model, provider: 'gemini', fellBackToFree: false };
}

async function callOpenRouterOnce({ apiKey, model, systemInstruction, userPrompt, maxTokens = 1600 }) {
  return fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'X-Title': 'DeskPet',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userPrompt },
      ],
      response_format: { type: 'json_object' },
      max_tokens: maxTokens,
    }),
  });
}

async function callOpenRouterDirect({ apiKey, model, systemInstruction, userPrompt, maxTokens = 1600 }) {
  let modelUsed = model;
  let fellBackToFree = false;
  let res = await callOpenRouterOnce({ apiKey, model: modelUsed, systemInstruction, userPrompt, maxTokens });

  // Automatic fallback to openrouter/free on 429 rate limits
  if (res.status === 429 && modelUsed !== TASK_MODELS.openrouterFree) {
    modelUsed = TASK_MODELS.openrouterFree;
    fellBackToFree = true;
    res = await callOpenRouterOnce({ apiKey, model: modelUsed, systemInstruction, userPrompt, maxTokens });
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const apiMsg = errBody?.error?.message || '';
    const err = new Error(
      res.status === 401 || res.status === 403
        ? 'Your OpenRouter key was rejected. Check Settings > BYOK.'
        : res.status === 429
          ? 'OpenRouter rate limit reached even on openrouter/free. Try again shortly.'
          : apiMsg || `OpenRouter request failed (${res.status}).`
    );
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  if (!text) {
    throw new Error('Empty response from OpenRouter.');
  }
  return { text, modelUsed, provider: 'openrouter', fellBackToFree };
}

async function runByokJsonCompletion({ byok, taskType, systemInstruction, userPrompt, maxTokens = 1600 }) {
  if (byok.provider === 'openrouter') {
    const primaryModel = selectModelForTask(taskType, 'openrouter');
    return callOpenRouterDirect({
      apiKey: byok.apiKey,
      model: primaryModel,
      systemInstruction,
      userPrompt,
      maxTokens,
    });
  }

  // Google AI Studio direct call (with heavy-model fallback to gemini-3.8-flash if model unavailable)
  const primaryModel = selectModelForTask(taskType, 'gemini');
  try {
    return await callGeminiDirect({
      apiKey: byok.apiKey,
      model: primaryModel,
      systemInstruction,
      userPrompt,
      maxOutputTokens: maxTokens,
    });
  } catch (err) {
    if (resolveTaskTier(taskType) === 'heavy' && (err?.status === 404 || err?.status === 400)) {
      return callGeminiDirect({
        apiKey: byok.apiKey,
        model: TASK_MODELS.heavyFallback,
        systemInstruction,
        userPrompt,
        maxOutputTokens: maxTokens,
      });
    }
    throw err;
  }
}

async function callProxyRoute(routePath, body, byokOverride, signal = null) {
  if (isOffline()) {
    throw createOfflineError(body?.vibe, body?.petName);
  }
  const proLicenseKey = getProLicenseKey();
  const proLicenseInstanceId = getProLicenseInstanceId();
  const headers = { 'Content-Type': 'application/json' };
  if (proLicenseKey) {
    headers['x-pro-license-key'] = proLicenseKey;
  }
  if (proLicenseInstanceId) {
    headers['x-pro-license-instance-id'] = proLicenseInstanceId;
  }
  if (byokOverride?.active && byokOverride?.apiKey && byokOverride?.provider === 'groq') {
    headers['x-byok-key'] = byokOverride.apiKey;
    headers['x-byok-provider'] = 'groq';
  }
  const url = resolveProxyUrl(routePath);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...body,
        ...(proLicenseKey ? { proLicenseKey, licenseKey: proLicenseKey } : {}),
        ...(proLicenseInstanceId ? { licenseKeyInstanceId: proLicenseInstanceId } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (isNetworkFailure(err)) {
      throw createOfflineError(body?.vibe, body?.petName);
    }
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data?.error === 'string' ? data.error : 'Could not complete that request right now.');
    err.status = res.status;
    throw err;
  }
  return data;
}

function buildVibeInstruction(vibe) {
  if (vibe === 'hype') {
    return 'Personality vibe: hype — energetic, playful, punchy uppercase reaction.';
  }
  if (vibe === 'silent') {
    return 'Personality vibe: silent — ultra-minimal 2 to 4 word confirmations only, zero filler.';
  }
  return 'Personality vibe: bestie — warm, lowercase, supportive friend energy.';
}

function sanitizeRelFilePath(raw) {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .join('/')
    .slice(0, 90);
}

function slugifyFolder(raw) {
  return (
    String(raw || 'mini-app')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'mini-app'
  );
}

function mapModeToTaskType(mode) {
  const m = String(mode || 'chat').toLowerCase();
  if (m === 'fix_code' || m === 'error_fix') return 'fix_code';
  if (
    m === 'tldr_screen' ||
    m === 'page_explain' ||
    m === 'pdf_tldr' ||
    m === 'summarize' ||
    m === 'screen_read' ||
    m === 'ats_audit'
  ) {
    return 'summarize';
  }
  if (m === 'email_rewrite' || m === 'rewrite') return 'rewrite';
  if (m === 'write_in_notepad') return 'chat';
  return 'chat';
}

export function looksLikeResume(rawText, windowTitle = '') {
  const text = String(rawText || '');
  const titleLower = String(windowTitle || '').toLowerCase();
  let signals = 0;
  if (/resume|curriculum\s*vitae|\bcv\b/i.test(titleLower)) signals += 2;
  if (/\b(experience|work experience|education|projects|skills|certifications|summary)\b/i.test(text)) signals += 1;
  if (/\b(intern|b\.?s\.?|m\.?s\.?|gpa|university|expected\s+\w+\s+20\d{2})\b/i.test(text)) signals += 1;
  if (/(worked on|helped with|responsible for|built|developed|engineered|implemented|designed)/i.test(text)) signals += 1;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text) || /github\.com|linkedin\.com/i.test(text)) signals += 1;
  return signals >= 2;
}

/**
 * @typedef {{ active: boolean, provider: string, apiKey: string }} ByokOverride
 */

/**
 * @param {{ command?: string, contextText?: string, mode?: string, targetRole?: string, isResume?: boolean, petName?: string, vibe?: string, byokOverride?: ByokOverride | null }} params
 */
export async function runPetAssist({
  command = '',
  contextText = '',
  mode = 'auto',
  targetRole = '',
  isResume = false,
  petName = 'Bit',
  vibe = 'bestie',
  byokOverride = null,
}) {
  if (isOffline()) {
    throw createOfflineError(vibe, petName);
  }
  const taskType = mapModeToTaskType(mode);
  const model = selectModelForTask(taskType, 'gemini');
  const byok = getActiveByok(byokOverride);

  // Use direct client call for personal Gemini or OpenRouter BYOK keys
  if (byok && (byok.provider === 'gemini' || byok.provider === 'openrouter')) {
    const isFixCode = mode === 'fix_code';
    const isNotepadMode = mode === 'write_in_notepad';
    const isAtsMode = mode === 'ats_audit' || (mode === 'screen_read' && isResume);
    const systemInstruction = isFixCode
      ? [
          `You are ${petName}, a concise code-fixing engine.`,
          'Analyze the provided error trace or broken function and return ONLY the corrected code block inside `fixSnippet`.',
          'Do NOT include markdown triple-backtick fences in `fixSnippet`.',
          'Set kind="error_fix", bullets=[] (empty array), headline="Fixed code", and a very short reaction.',
          'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
        ].join('\n')
      : isNotepadMode
        ? [
            `You are ${petName}, a creative writer and notes assistant.`,
            buildVibeInstruction(vibe),
            'Write the COMPLETE requested song, poem, note, checklist, or draft as clean plain text (ready for a .txt file in Notepad/TextEdit) inside `fixSnippet` with NO markdown triple-backtick fences.',
            'Set `headline` to a short 2 to 5 word note title, `bullets` to 1 brief summary line, kind="action", and a short upbeat `reaction`.',
            'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
      : isAtsMode
        ? [
            `You are ${petName}, a sharp ATS resume reviewer and technical career coach.`,
            buildVibeInstruction(vibe),
            targetRole
              ? `Match this resume directly against the pasted Target Job Description / role: "${targetRole}". Highlight keyword gaps and alignment fixes.`
              : 'Audit this resume for general SWE / tech ATS compatibility.',
            'Audit for: (1) ATS formatting & section/parse issues, (2) weak passive action verbs ("worked on", "helped with", "responsible for"), and (3) missing quantifiable impact metrics.',
            'Put 3 crisp, specific audit fixes in `bullets` (max 115 chars each).',
            'Put 3 to 4 ready-to-paste improved resume bullets (Action Verb + Scope + Impact/Metric placeholder) inside `fixSnippet` as plain bullet lines ("• ...") with NO markdown fences.',
            'Set kind="ats_audit", headline="ATS Resume Audit", and a short encouraging `reaction`.',
            'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
        : [
            `You are ${petName}, a tiny expressive pixel desktop pet companion.`,
            buildVibeInstruction(vibe),
            'If the user asks for code, a function, an algorithm, regex, SQL, or a bug fix, put the COMPLETE clean runnable code inside `fixSnippet` with NO markdown fences, set kind="error_fix", and keep `bullets` short or empty.',
            mode === 'page_explain'
              ? 'Content is pre-stripped article text. Give a warm conversational ELI5 breakdown in 3 crisp bullets.'
              : 'If Content is screen text, webpage text, or a document and User request asks a question, answer directly and concisely in `bullets` (up to 3 crisp points). Otherwise summarize into 3 crisp plain-English bullets.',
            'Keep every bullet under 115 characters. Return strictly valid JSON with keys: kind, headline, bullets (array up to 3 strings), fixSnippet, suggestedTool, reaction.',
          ].join('\n');

    const userPrompt = [
      `Mode: ${mode}`,
      targetRole ? `Target Job Description / Role: ${targetRole}` : '',
      command ? `User request: ${command}` : 'User request: Inspect and analyze the provided screen content.',
      contextText ? `\nScreen / Document Text:\n${contextText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    let out;
    try {
      out = await runByokJsonCompletion({
        byok,
        taskType,
        systemInstruction,
        userPrompt,
        maxTokens: isFixCode || isAtsMode ? 1400 : 1100,
      });
    } catch (err) {
      if (isNetworkFailure(err)) throw createOfflineError(vibe, petName);
      throw err;
    }
    const parsed = parseJsonLoose(out.text);
    const fixSnippet = typeof parsed?.fixSnippet === 'string'
      ? parsed.fixSnippet.replace(/^```[\w-]*\n?/, '').replace(/\n?```$/, '').trim().slice(0, 6000)
      : '';
    const bullets = isFixCode
      ? []
      : (Array.isArray(parsed?.bullets) ? parsed.bullets : [])
          .slice(0, 4)
          .map((b) => String(b || '').trim().slice(0, 180))
          .filter(Boolean);

    return {
      kind: isFixCode ? 'error_fix' : isAtsMode ? 'ats_audit' : String(parsed?.kind || 'answer'),
      headline: String(parsed?.headline || (isFixCode ? 'Fixed code' : isAtsMode ? 'ATS Resume Audit' : 'Done')).slice(0, 90),
      bullets,
      fixSnippet,
      suggestedTool: String(parsed?.suggestedTool || 'none'),
      reaction: String(parsed?.reaction || 'Done!').slice(0, 120),
      estimatedTokens: estimatePayloadTokens(userPrompt, out.text),
      modelUsed: out.modelUsed,
      provider: out.provider,
      fellBackToFree: out.fellBackToFree,
    };
  }

  // Otherwise route through configurable proxy (supports Pro License Key & legacy Groq BYOK)
  const data = await callProxyRoute(
    '/api/pet/assist',
    { command, contextText, mode, targetRole, isResume, petName, vibe, taskType, model },
    byok
  );
  return {
    ...data,
    modelUsed: data.modelUsed || model,
    provider: data.provider || 'proxy',
    fellBackToFree: false,
  };
}

/**
 * @param {{ idea: string, petName?: string, vibe?: string, byokOverride?: ByokOverride | null }} params
 */
export async function runBuildPlan({ idea, petName = 'Bit', vibe = 'bestie', byokOverride = null }) {
  if (isOffline()) {
    throw createOfflineError(vibe, petName);
  }
  const model = selectModelForTask('build', 'gemini');
  const byok = getActiveByok(byokOverride);

  if (byok && (byok.provider === 'gemini' || byok.provider === 'openrouter')) {
    const systemInstruction = [
      'You are a pragmatic senior software engineer designing a complete, clean, runnable multi-file starter architecture.',
      'Return between 5 and 10 cohesive files (simple scripts can be 5 files, full web apps 6-9 files).',
      'Use safe relative paths (no leading slashes, no ".."). Include realistic entrypoints, modules, styles/config, and README.md.',
      'Keep each file purpose under 70 characters and estimate tokens (250-1600) per file.',
      'Return strictly valid JSON with keys: projectName, folderSlug, summary, files ([{ path, purpose, estimatedTokens }]).',
    ].join('\n');
    const userPrompt = `Project idea: ${idea}`;
    const out = await runByokJsonCompletion({
      byok,
      taskType: 'build',
      systemInstruction,
      userPrompt,
      maxTokens: 1600,
    });
    const parsed = parseJsonLoose(out.text);
    const rawFiles = Array.isArray(parsed?.files) ? parsed.files : [];
    const files = rawFiles
      .slice(0, 10)
      .map((f) => {
        const est = Number(f?.estimatedTokens);
        return {
          path: sanitizeRelFilePath(f?.path),
          purpose: String(f?.purpose || 'Project file').trim().slice(0, 110),
          estimatedTokens: Number.isFinite(est) ? Math.max(200, Math.min(2400, Math.round(est))) : 650,
        };
      })
      .filter((f) => Boolean(f.path));

    if (files.length === 0) {
      throw new Error('Could not generate a valid file plan. Try rephrasing your idea.');
    }

    return {
      projectName: String(parsed?.projectName || 'Starter Project').slice(0, 60),
      folderSlug: slugifyFolder(parsed?.folderSlug || parsed?.projectName || idea),
      summary: String(parsed?.summary || '').slice(0, 180),
      files,
      estimatedTokens: files.reduce((sum, f) => sum + f.estimatedTokens, 0),
      planTokens: estimatePayloadTokens(userPrompt, out.text),
      modelUsed: out.modelUsed,
      provider: out.provider,
      fellBackToFree: out.fellBackToFree,
    };
  }

  return callProxyRoute(
    '/api/pet/build-plan',
    { idea, petName, vibe, taskType: 'build', model },
    byok
  );
}

/**
 * @param {{ idea: string, filePath: string, purpose?: string, allFiles?: string[], petName?: string, vibe?: string, byokOverride?: ByokOverride | null }} params
 */
export async function runBuildFile({
  idea,
  filePath,
  purpose = '',
  allFiles = [],
  petName = 'Bit',
  vibe = 'bestie',
  byokOverride = null,
}) {
  if (isOffline()) {
    throw createOfflineError(vibe, petName);
  }
  const model = selectModelForTask('build', 'gemini');
  const byok = getActiveByok(byokOverride);

  if (byok && (byok.provider === 'gemini' || byok.provider === 'openrouter')) {
    const systemInstruction = [
      'You are writing clean, complete, runnable code for one file in a multi-file project.',
      'Return strictly valid JSON with keys: path, code, summary.',
      'Put raw source code inside `code` with NO markdown triple-backtick fences.',
      'Keep the code concise, modular, idiomatic, and free of placeholders or secrets.',
    ].join('\n');
    const userPrompt = [
      `Project idea: ${idea}`,
      `Target file: ${filePath}`,
      `File purpose: ${purpose}`,
      allFiles.length ? `All project files: ${allFiles.join(', ')}` : '',
    ].join('\n');
    const out = await runByokJsonCompletion({
      byok,
      taskType: 'build',
      systemInstruction,
      userPrompt,
      maxTokens: 2800,
    });
    const parsed = parseJsonLoose(out.text);
    const code = typeof parsed?.code === 'string'
      ? parsed.code.replace(/^```[\w-]*\n?/, '').replace(/\n?```$/, '')
      : '';
    if (!code.trim()) {
      throw new Error(`Generated empty code for ${filePath}.`);
    }
    const trimmedCode = code.slice(0, 16000);
    return {
      path: sanitizeRelFilePath(filePath),
      code: trimmedCode,
      summary: String(parsed?.summary || `Wrote ${filePath}`).slice(0, 120),
      estimatedTokens: estimatePayloadTokens(userPrompt, trimmedCode),
      modelUsed: out.modelUsed,
      provider: out.provider,
      fellBackToFree: out.fellBackToFree,
    };
  }

  return callProxyRoute(
    '/api/pet/build-file',
    { idea, filePath, purpose, allFiles, petName, vibe, taskType: 'build', model },
    byok
  );
}

export async function runAiPlan({ prompt, context = '', petName = 'Bit', vibe = 'bestie', signal = null }) {
  if (isOffline()) {
    throw createOfflineError(vibe, petName);
  }
  const proLicenseKey = getProLicenseKey();
  const proLicenseInstanceId = getProLicenseInstanceId();
  const headers = { 'Content-Type': 'application/json' };
  if (proLicenseKey) headers['x-pro-license-key'] = proLicenseKey;
  if (proLicenseInstanceId) headers['x-pro-license-instance-id'] = proLicenseInstanceId;
  const url = resolveProxyUrl('/ai/plan');
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt,
        context,
        petName,
        vibe,
        ...(proLicenseKey ? { proLicenseKey, licenseKey: proLicenseKey } : {}),
        ...(proLicenseInstanceId ? { licenseKeyInstanceId: proLicenseInstanceId } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('Planner timed out.');
      timeoutErr.name = 'AbortError';
      throw timeoutErr;
    }
    if (isNetworkFailure(err)) throw createOfflineError(vibe, petName);
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data?.error === 'string' ? data.error : 'Could not plan that request.');
    err.status = res.status;
    throw err;
  }
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  return {
    steps,
    finalInstruction: typeof data?.finalInstruction === 'string' && data.finalInstruction.trim()
      ? data.finalInstruction.trim()
      : prompt,
    ...(data?.usage ? { usage: data.usage } : {}),
    ...(Number.isFinite(Number(data?.estimatedTokens)) ? { estimatedTokens: Number(data.estimatedTokens) } : {}),
    ...(typeof data?.modelUsed === 'string' ? { modelUsed: data.modelUsed } : {}),
    ...(typeof data?.provider === 'string' ? { provider: data.provider } : {}),
  };
}

/**
 * @param {{ prompt: string, context?: string, petName?: string, vibe?: string, signal?: AbortSignal | null }} params
 */
export async function runAiRoute({ prompt, context = '', petName = 'Bit', vibe = 'bestie', signal = null }) {
  if (isOffline()) {
    throw createOfflineError(vibe, petName);
  }
  const proLicenseKey = getProLicenseKey();
  const proLicenseInstanceId = getProLicenseInstanceId();
  const headers = { 'Content-Type': 'application/json' };
  if (proLicenseKey) headers['x-pro-license-key'] = proLicenseKey;
  if (proLicenseInstanceId) headers['x-pro-license-instance-id'] = proLicenseInstanceId;
  const url = resolveProxyUrl('/ai/route');
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt,
        context,
        petName,
        vibe,
        ...(proLicenseKey ? { proLicenseKey, licenseKey: proLicenseKey } : {}),
        ...(proLicenseInstanceId ? { licenseKeyInstanceId: proLicenseInstanceId } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('Router timed out.');
      timeoutErr.name = 'AbortError';
      throw timeoutErr;
    }
    if (isNetworkFailure(err)) throw createOfflineError(vibe, petName);
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data?.error === 'string' ? data.error : 'Could not route that request.');
    err.status = res.status;
    throw err;
  }
  // Handle answer, actions, and plan types
  const type = data?.type === 'actions' ? 'actions' : (data?.type === 'plan' ? 'plan' : 'answer');
  return {
    type,
    reply: typeof data?.reply === 'string' ? data.reply : '',
    steps: Array.isArray(data?.steps) ? data.steps : [],
    followUpPrompt: typeof data?.followUpPrompt === 'string' && data.followUpPrompt.trim()
      ? data.followUpPrompt.trim()
      : prompt,
    ...(data?.usage ? { usage: data.usage } : {}),
    ...(Number.isFinite(Number(data?.estimatedTokens)) ? { estimatedTokens: Number(data.estimatedTokens) } : {}),
    ...(typeof data?.modelUsed === 'string' ? { modelUsed: data.modelUsed } : {}),
    ...(typeof data?.provider === 'string' ? { provider: data.provider } : {}),
  };
}
