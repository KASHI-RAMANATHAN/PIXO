import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { extractArticleFromInput, isPublicHttpUrl } from './src/utils/pageSummarizer.js';
import { AI_POLICY, buildSchemaRepairPrompt, validateRouteSchema } from './src/shared/aiPolicy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Simple sliding-window rate limiter per IP (20 task runs / 5 min)
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX_REQUESTS = 20;
const requestHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = (requestHits.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    requestHits.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  requestHits.set(ip, timestamps);
  return false;
}

const VALID_SPECIES = new Set(['shiba', 'cat', 'capy']);
const VALID_MODES = new Set(['bestie', 'coach', 'academic']);
const VALID_HUMOR = new Set(['cozy', 'witty', 'chaotic']);
const VALID_SPEECH = new Set(['clean', 'kaomoji', 'beeps']);
const VALID_CATEGORIES = new Set(['errand', 'message', 'planning', 'study', 'money', 'wellness']);

const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAILY_IP_SOFT_CAP = 60;
const dailyHits = new Map<string, number[]>();

function isDailyCapped(ip: string): boolean {
  const now = Date.now();
  const timestamps = (dailyHits.get(ip) || []).filter((ts) => now - ts < DAILY_WINDOW_MS);
  if (timestamps.length >= DAILY_IP_SOFT_CAP) {
    dailyHits.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  dailyHits.set(ip, timestamps);
  return false;
}

const TASK_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short 3 to 7 word task title.' },
    category: {
      type: 'string',
      enum: ['errand', 'message', 'planning', 'study', 'money', 'wellness'],
    },
    petReaction: {
      type: 'string',
      description: 'One short cozy sentence spoken by the pet companion reacting to taking this task.',
    },
    summary: {
      type: 'string',
      description: 'Concise 1-2 sentence overview of the completed plan or answer.',
    },
    steps: {
      type: 'array',
      description: '4 to 6 concrete, ordered human-executable steps.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Clear short step headline.' },
          detail: { type: 'string', description: 'Helpful concrete instruction, exact wording, or quantity.' },
          durationMin: { type: 'integer', description: 'Estimated minutes (1 to 180).' },
        },
        required: ['label', 'detail', 'durationMin'],
      },
    },
    draftText: {
      type: 'string',
      description: 'Ready-to-copy message, email, grocery list, script, or study outline. Empty string if not applicable.',
    },
    coinsReward: {
      type: 'integer',
      description: 'Reward between 15 and 50 coins based on effort.',
    },
  },
  required: ['title', 'category', 'petReaction', 'summary', 'steps', 'draftText', 'coinsReward'],
} as const;

const JARVIS_SCHEMA = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['error_fix', 'ats_audit', 'summary', 'answer', 'action'],
    },
    headline: {
      type: 'string',
      description: 'Short crisp headline (3 to 8 words).',
    },
    bullets: {
      type: 'array',
      description: 'Up to 3 concise, high-signal bullet points.',
      items: { type: 'string' },
    },
    fixSnippet: {
      type: 'string',
      description: 'Ready-to-paste fixed code snippet or cleaned output when applicable, else empty string.',
    },
    suggestedTool: {
      type: 'string',
      enum: ['none', 'clean_downloads', 'workspace_code', 'workspace_study', 'git_status', 'kill_port_3000', 'toggle_dark_mode', 'toggle_mute', 'empty_trash'],
      description: 'Safe local tool to suggest if user asks for OS automation.',
    },
    reaction: {
      type: 'string',
      description: 'One short upbeat line from the Tiny Pixel Jarvis helper (max 90 chars).',
    },
  },
  required: ['kind', 'headline', 'bullets', 'fixSnippet', 'suggestedTool', 'reaction'],
} as const;

function sanitizeStr(input: unknown, maxLen: number, fallback = ''): string {
  if (typeof input !== 'string') return fallback;
  return input.trim().slice(0, maxLen);
}

const ALLOWED_TASK_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-helium',
]);

function pickProxyModel(req: Request, defaultTier: 'quick' | 'heavy'): string {
  const rawTask = sanitizeStr(req.body?.taskType || req.body?.mode, 32).toLowerCase();
  const isHeavy =
    defaultTier === 'heavy' ||
    rawTask === 'build' ||
    rawTask === 'build_plan' ||
    rawTask === 'build_file' ||
    rawTask === 'fix_code' ||
    rawTask === 'error_fix';
  const requested = sanitizeStr(req.body?.model, 48);
  if (requested && ALLOWED_TASK_MODELS.has(requested)) {
    return requested;
  }
  return isHeavy ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '32kb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Main companion task assistant endpoint
  app.post('/api/companion/task', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp) || isDailyCapped(clientIp)) {
      res.status(429).json({
        error: 'Your robot companion needs a quick battery recharge—too many AI errands right now. Free room gestures & chat still work endlessly!',
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Task assistant service is not configured yet. Please check Settings > Secrets for GEMINI_API_KEY.',
      });
      return;
    }

    const prompt = sanitizeStr(req.body?.prompt, 800);
    if (prompt.length < 3) {
      res.status(400).json({ error: 'Describe a task (at least 3 characters) for your companion to handle.' });
      return;
    }

    const petName = sanitizeStr(req.body?.petName, 32, 'Pip') || 'Pip';
    const rawSpecies = sanitizeStr(req.body?.species, 16, 'shiba');
    const species = VALID_SPECIES.has(rawSpecies) ? rawSpecies : 'shiba';
    const rawMode = sanitizeStr(req.body?.personalityMode, 16, 'bestie');
    const mode = VALID_MODES.has(rawMode) ? rawMode : 'bestie';
    const rawHumor = sanitizeStr(req.body?.humorLevel, 16, 'witty');
    const humor = VALID_HUMOR.has(rawHumor) ? rawHumor : 'witty';
    const rawSpeech = sanitizeStr(req.body?.cuteSpeech, 16, 'kaomoji');
    const cuteSpeech = VALID_SPEECH.has(rawSpeech) ? rawSpeech : 'kaomoji';

    const modeInstruction =
      mode === 'coach'
        ? 'Tone: energetic, encouraging, crisp accountability coach—no fluff, get straight to action.'
        : mode === 'academic'
          ? 'Tone: calm, organized study buddy who structures complex tasks logically with clear time blocks.'
          : 'Tone: warm, witty, supportive Gen Z bestie who keeps things calm, practical, and zero-drama.';

    const humorInstruction =
      humor === 'chaotic'
        ? 'Humor: playful, lightly chaotic goblin-robot humor (keep petReaction funny and short).'
        : humor === 'cozy'
          ? 'Humor: gentle, sweet, wholesome comfort vibes with zero snark.'
          : 'Humor: dry, clever, friendly side-eye wit without being mean.';

    const speechInstruction =
      cuteSpeech === 'beeps'
        ? 'Speech style in petReaction: sprinkle tiny cute robot sounds like *boop* or *bzz-doot* once, keeping draftText natural and human-ready.'
        : cuteSpeech === 'kaomoji'
          ? 'Speech style in petReaction: add one cute kaomoji like (^‿^) or (>w<) at the end, keeping draftText natural and human-ready.'
          : 'Speech style in petReaction: crisp, warm, clean friendly phrasing with no kaomoji or sound effects.';

    const systemInstruction = [
      `You are ${petName}, a tiny adorable pixelated desk robot companion (chassis ${species}) who also acts like an exceptionally capable human personal assistant.`,
      modeInstruction,
      humorInstruction,
      speechInstruction,
      'Take the user task and do real substantive work—draft actual copy-pasteable texts/emails/lists/schedules in draftText, and break the real execution into 4 to 6 concrete, ordered steps.',
      'Keep petReaction short (under 150 chars) so it fits cleanly inside a retro pixelated dialogue box.',
      'Be practical, specific, and realistic (include real numbers, quantities, or wording). Never give medical, legal, or guaranteed financial advice.',
      'Return strictly valid JSON matching the requested schema.',
    ].join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: TASK_SCHEMA,
        },
        store: false,
      });

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        res.status(502).json({ error: 'Your companion returned an empty response. Please try phrasing the task again.' });
        return;
      }

      const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
      const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
      const steps = rawSteps.slice(0, 8).map((item, idx) => {
        const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const rawDur = Number(obj.durationMin);
        return {
          id: `s_${idx + 1}`,
          label: sanitizeStr(obj.label, 120, `Step ${idx + 1}`),
          detail: sanitizeStr(obj.detail, 400, ''),
          durationMin: Number.isFinite(rawDur) ? Math.max(1, Math.min(240, Math.round(rawDur))) : 10,
          done: false,
        };
      });

      if (steps.length === 0) {
        res.status(502).json({
          error: 'Your companion could not break that task into clear steps. Please try adding a bit more detail.',
        });
        return;
      }

      const rawCategory = sanitizeStr(parsed.category, 24, 'errand');
      const rawCoins = Number(parsed.coinsReward);

      res.json({
        title: sanitizeStr(parsed.title, 100, prompt.slice(0, 60)),
        category: VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'errand',
        petReaction: sanitizeStr(parsed.petReaction, 200, `${petName} got right on it for you!`),
        summary: sanitizeStr(parsed.summary, 400, ''),
        steps,
        draftText: sanitizeStr(parsed.draftText, 3000, ''),
        coinsReward: Number.isFinite(rawCoins) ? Math.max(15, Math.min(50, Math.round(rawCoins))) : 25,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Companion task API error:', msg);
      if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
        res.status(403).json({
          error: 'Please check your GEMINI_API_KEY in Settings > Secrets and try again.',
        });
        return;
      }
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
        res.status(429).json({
          error: 'Daily AI quota reached. Please try again shortly or upgrade your API key in Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({
        error: 'Your companion had trouble finishing that errand. Please try again in a moment.',
      });
    }
  });

  // Desktop pet AI command, TL;DR screen/clipboard reader & stash summarizer
  const handlePetAssist = async (req: Request, res: Response) => {
    const rawByokHeader = req.headers['x-byok-key'];
    const byokKey = typeof rawByokHeader === 'string' ? rawByokHeader.trim().slice(0, 256) : '';
    const rawProviderHeader = req.headers['x-byok-provider'];
    const byokProvider = rawProviderHeader === 'groq' ? 'groq' : 'gemini';
    const usingByok = byokKey.length >= 16;

    const clientIp = req.ip || 'unknown';
    if (!usingByok && (isRateLimited(clientIp) || isDailyCapped(clientIp))) {
      res.status(429).json({
        error: 'Rate limit reached. Give your pet a quick breather and try again shortly.',
      });
      return;
    }

    if (!usingByok && !process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'AI backend is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const command = sanitizeStr(req.body?.command, 600);
    const contextText = sanitizeStr(req.body?.contextText, 12200);
    const mode = sanitizeStr(req.body?.mode, 32, 'auto');
    const targetRole = sanitizeStr(req.body?.targetRole, 2400);
    const isResume = Boolean(req.body?.isResume);
    const petName = sanitizeStr(req.body?.petName, 24, 'Bit') || 'Bit';
    const rawVibe = sanitizeStr(req.body?.vibe, 16, 'bestie');
    const vibe = rawVibe === 'hype' || rawVibe === 'silent' ? rawVibe : 'bestie';

    if (!command && !contextText) {
      res.status(400).json({ error: 'Provide a command or screen text to inspect.' });
      return;
    }

    const vibeInstruction =
      vibe === 'hype'
        ? 'Personality vibe: hype — energetic, playful, punchy uppercase reaction (e.g. "WALL OF TEXT DESTROYED.").'
        : vibe === 'silent'
          ? 'Personality vibe: silent — ultra-minimal 2 to 4 word confirmations only, zero filler.'
          : 'Personality vibe: bestie — warm, lowercase, supportive friend energy (e.g. "swept through that for you. drink some water btw").';

    const combinedInput = [
      `Mode: ${mode}`,
      targetRole ? `Target Job Description / Role: ${targetRole}` : '',
      command ? `User request: ${command}` : 'User request: Summarize the provided screen/clipboard content into 3 plain-English bullets.',
      contextText ? `\nContent:\n${contextText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const isFixCodeMode = mode === 'fix_code';
    const isNotepadMode = mode === 'write_in_notepad';
    const isAtsMode = mode === 'ats_audit' || (mode === 'screen_read' && isResume);
    const systemInstruction = isFixCodeMode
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
            vibeInstruction,
            'Write the COMPLETE requested song, poem, note, checklist, or draft as clean plain text (ready for a .txt file in Notepad/TextEdit) inside `fixSnippet` with NO markdown triple-backtick fences.',
            'Set `headline` to a short 2 to 5 word note title, `bullets` to 1 brief summary line, kind="action", and a short `reaction`.',
            'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
      : isAtsMode
        ? [
            `You are ${petName}, a sharp ATS resume reviewer and technical career coach.`,
            vibeInstruction,
            targetRole
              ? `Match this resume directly against the pasted Target Job Description / role: "${targetRole}". Highlight keyword gaps and alignment fixes.`
              : 'Audit this resume for general tech ATS compatibility.',
            'Audit for: (1) ATS formatting & section/parse issues, (2) weak passive action verbs ("worked on", "helped with", "responsible for"), and (3) missing quantifiable impact metrics (%, $, latency, scale).',
            'Put 3 crisp, actionable audit fixes in `bullets` (max 115 chars each).',
            'Put 3 to 4 ready-to-paste improved resume bullets (Action Verb + Scope + Impact/Metric) inside `fixSnippet` as plain "• ..." lines with NO markdown fences.',
            'Set kind="ats_audit", headline="ATS Resume Audit", and a short `reaction`.',
            'Return strictly valid JSON with keys: kind, headline, bullets, fixSnippet, suggestedTool, reaction.',
          ].join('\n')
        : [
            `You are ${petName}, a tiny expressive pixel desktop pet companion.`,
            vibeInstruction,
            'If the user asks for code, a function, an algorithm, regex, SQL, or a bug fix (e.g. "write a binary search in C++", "regex for Indian phone numbers", "fix this error"), put the COMPLETE, clean, runnable code inside `fixSnippet` with NO markdown triple-backtick fences, set kind="error_fix", and keep `bullets` to 1 short usage line (or empty).',
            mode === 'page_explain'
              ? 'Content is pre-stripped article text. Give a warm, conversational ELI5 breakdown in 3 crisp plain-English bullets.'
              : 'If Content is an article, email, screen text, or stashed items, answer any question directly in up to 3 crisp bullets or summarize into 3 plain-English bullets.',
            'Never mention any other assistant name. Keep every bullet under 115 characters so it fits cleanly inside a compact command pill.',
            'Return strictly valid JSON with keys: kind, headline, bullets (array of up to 3 strings), fixSnippet, suggestedTool, reaction.',
          ].join('\n');

    try {
      let rawOutput = '';
      let usageMeta: {
        totalTokens: number;
        inputTokens: number;
        outputTokens: number;
        thoughtTokens: number;
      } | null = null;
      if (usingByok && byokProvider === 'groq') {
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${byokKey}`,
          },
          body: JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: combinedInput },
            ],
            temperature: 0.4,
            max_tokens: 700,
          }),
        });
        if (!groqRes.ok) {
          res.status(groqRes.status === 401 || groqRes.status === 403 ? 403 : groqRes.status === 429 ? 429 : 502).json({
            error: groqRes.status === 401 || groqRes.status === 403
              ? 'Your Groq BYOK key was rejected. Check Settings > Power User (BYOK).'
              : 'Groq BYOK request failed. Try again shortly.',
          });
          return;
        }
        const groqData = (await groqRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        rawOutput = groqData?.choices?.[0]?.message?.content?.trim() || '';
        if (groqData?.usage) {
          usageMeta = {
            totalTokens: Number(groqData.usage.total_tokens) || 0,
            inputTokens: Number(groqData.usage.prompt_tokens) || 0,
            outputTokens: Number(groqData.usage.completion_tokens) || 0,
            thoughtTokens: 0,
          };
        }
      } else {
        const client = usingByok
          ? new GoogleGenAI({
              apiKey: byokKey,
              httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
            })
          : ai;
        const selectedModel = pickProxyModel(req, isFixCodeMode ? 'heavy' : 'quick');
        const interaction = await client.interactions.create({
          model: selectedModel,
          input: combinedInput,
          system_instruction: systemInstruction,
          ...(selectedModel === 'gemini-3.5-flash-lite'
            ? {}
            : { generation_config: { thinking_level: 'low' } }),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: JARVIS_SCHEMA,
          },
          store: false,
        });
        rawOutput = interaction.output_text?.trim() || '';
        const u = (interaction as { usage?: Record<string, unknown> })?.usage;
        if (u) {
          usageMeta = {
            totalTokens: Number(u.total_tokens) || 0,
            inputTokens: Number(u.total_input_tokens) || 0,
            outputTokens: Number(u.total_output_tokens) || 0,
            thoughtTokens: Number(u.total_thought_tokens) || 0,
          };
        }
      }

      if (!rawOutput) {
        res.status(502).json({ error: `${petName} returned an empty response. Try again.` });
        return;
      }

      const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
      const validKinds = new Set(['error_fix', 'ats_audit', 'summary', 'answer', 'action']);
      const validTools = new Set([
        'none',
        'clean_downloads',
        'workspace_code',
        'workspace_study',
        'git_status',
        'kill_port_3000',
        'toggle_dark_mode',
        'toggle_mute',
        'empty_trash',
      ]);

      const rawKind = sanitizeStr(parsed.kind, 24, 'answer');
      const rawTool = sanitizeStr(parsed.suggestedTool, 32, 'none');
      const rawFix = typeof parsed.fixSnippet === 'string'
        ? parsed.fixSnippet.replace(/^```[\w-]*\n?/, '').replace(/\n?```$/, '').trim()
        : '';
      const bullets = isFixCodeMode
        ? []
        : (Array.isArray(parsed.bullets) ? parsed.bullets : [])
            .slice(0, 4)
            .map((b) => sanitizeStr(b, 180))
            .filter(Boolean);

      const chosenModel = usingByok && byokProvider === 'groq'
        ? 'llama-3.3-70b-versatile'
        : pickProxyModel(req, isFixCodeMode ? 'heavy' : 'quick');
      res.json({
        kind: isFixCodeMode ? 'error_fix' : isAtsMode ? 'ats_audit' : validKinds.has(rawKind) ? rawKind : 'answer',
        headline: sanitizeStr(parsed.headline, 90, isFixCodeMode ? 'Fixed code' : isAtsMode ? 'ATS Resume Audit' : 'Done'),
        bullets,
        fixSnippet: rawFix.slice(0, 6000),
        suggestedTool: validTools.has(rawTool) ? rawTool : 'none',
        reaction: sanitizeStr(parsed.reaction, 120, 'Done!'),
        estimatedTokens:
          usageMeta?.totalTokens && usageMeta.totalTokens > 0
            ? usageMeta.totalTokens
            : Math.ceil((combinedInput.length + rawOutput.length) / 4),
        ...(usageMeta ? { usage: usageMeta } : {}),
        modelUsed: chosenModel,
        provider: usingByok ? byokProvider : 'proxy',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('Pet assist API error:', msg);
      if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
        res.status(403).json({
          error: usingByok
            ? 'Your BYOK Gemini key was rejected. Check Settings > Power User (BYOK).'
            : 'Check GEMINI_API_KEY in Settings > Secrets and try again.',
        });
        return;
      }
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
        res.status(429).json({ error: 'AI quota reached. Try again shortly.' });
        return;
      }
      res.status(502).json({ error: 'Could not complete that request right now.' });
    }
  };

  app.post('/api/pet/assist', handlePetAssist);
  app.post('/api/jarvis/assist', handlePetAssist);

  const ROUTE_SCHEMA = {
    type: 'object',
    properties: {
      t: { type: 'string', enum: ['chat', 'act'], description: 'chat=direct answer, act=ordered desktop action steps' },
      r: { type: 'string', description: 'concise reply text shown to the user' },
      s: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            tool: {
              type: 'string',
              enum: ['open', 'find', 'read', 'notepad', 'code', 'web', 'deliverable'],
            },
            a: { type: 'string', description: 'argument (app alias, URL, filename, search query, path, project name, or deliverable kind)' },
            c: { type: 'string', description: 'optional full plain-text content for notepad/code/deliverable' },
          },
          required: ['tool', 'a'],
        },
      },
    },
    required: ['t', 'r'],
  } as const;

  const PLAN_SCHEMA = {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            tool: {
              type: 'string',
              enum: ['find_file', 'open_path', 'read_file', 'read_screen', 'summarize', 'chat'],
            },
            arg: { type: 'string' },
          },
          required: ['tool', 'arg'],
        },
      },
      finalInstruction: { type: 'string' },
    },
    required: ['steps', 'finalInstruction'],
  } as const;

  function extractUsageMeta(interaction: unknown) {
    const u = (interaction as { usage?: Record<string, unknown> })?.usage;
    if (!u) return null;
    return {
      totalTokens: Number(u.total_tokens) || 0,
      inputTokens: Number(u.total_input_tokens) || 0,
      outputTokens: Number(u.total_output_tokens) || 0,
      thoughtTokens: Number(u.total_thought_tokens) || 0,
    };
  }

  // Local Action AST router endpoint (parity with proxy/worker.js /ai/route)
  app.post('/ai/route', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp) || isDailyCapped(clientIp)) {
      res.status(429).json({ error: 'Rate limit reached. Give your pet a quick breather and try again shortly.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'AI backend is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.' });
      return;
    }

    const prompt = sanitizeStr(req.body?.prompt, 1000);
    const context = sanitizeStr(req.body?.context, 3500);
    if (!prompt) {
      res.status(400).json({ error: 'Missing prompt.' });
      return;
    }

    const petName = sanitizeStr(req.body?.petName, 24, 'Pixo') || 'Pixo';
    const systemInstruction = [
      `You are ${petName}, a desktop pet Action AST router. Return valid JSON ONLY.`,
      'Use t="chat" for direct conversational answers or questions.',
      'Use t="act" for desktop tasks requiring ordered executable steps in s.',
      'Allowed tools: open (app alias like notepad/vscode/chrome or https URL), find (local file query), read (local file path), notepad (a=filename without spaces, c=full plain-text note content), code (a=projectName), web (search query), deliverable (a=csv|slides|doc|md, c=content).',
      'For multi-step requests (e.g. create a file/note AND open VS Code), include every step in execution order inside s.',
      'Keep r concise and helpful.',
    ].join('\n');
    const userInput = `User request: ${prompt}\nContext: ${context || '(none)'}`;
    const modelUsed = AI_POLICY.fallbackChain.quick[0] || 'gemini-3.5-flash-lite';

    try {
      const interaction = await ai.interactions.create({
        model: modelUsed,
        input: userInput,
        system_instruction: systemInstruction,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ROUTE_SCHEMA,
        },
        store: false,
      });

      type RouteValidation =
        | { ok: true; route: { type: string; reply: string; steps: unknown[]; finalInstruction?: string; t?: string } }
        | { ok: false; code: string; message: string; errors: string[] };

      let rawText = interaction.output_text?.trim() || '';
      let usageMeta = extractUsageMeta(interaction);
      let validated = validateRouteSchema(rawText) as RouteValidation;

      // Single schema-repair retry if model output fails strict validation.
      if (!validated.ok) {
        const repairInteraction = await ai.interactions.create({
          model: modelUsed,
          input: buildSchemaRepairPrompt(rawText, validated.errors),
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ROUTE_SCHEMA,
          },
          store: false,
        });
        rawText = repairInteraction.output_text?.trim() || '';
        const repairUsage = extractUsageMeta(repairInteraction);
        if (repairUsage && usageMeta) {
          usageMeta = {
            totalTokens: usageMeta.totalTokens + repairUsage.totalTokens,
            inputTokens: usageMeta.inputTokens + repairUsage.inputTokens,
            outputTokens: usageMeta.outputTokens + repairUsage.outputTokens,
            thoughtTokens: usageMeta.thoughtTokens + repairUsage.thoughtTokens,
          };
        } else if (repairUsage) {
          usageMeta = repairUsage;
        }
        validated = validateRouteSchema(rawText) as RouteValidation;
      }

      if (!validated.ok) {
        res.status(502).json({
          error: validated.message || 'AI response failed schema validation.',
          code: validated.code,
          details: validated.errors,
        });
        return;
      }

      const estimatedTokens =
        usageMeta?.totalTokens && usageMeta.totalTokens > 0
          ? usageMeta.totalTokens
          : Math.ceil((userInput.length + rawText.length) / 4);

      res.json({
        type: validated.route.type,
        reply: validated.route.reply,
        steps: validated.route.steps,
        ...(usageMeta ? { usage: usageMeta } : {}),
        estimatedTokens,
        modelUsed,
        provider: 'proxy',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('AI route API error:', msg);
      if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
        res.status(403).json({ error: 'Check GEMINI_API_KEY in Settings > Secrets and try again.' });
        return;
      }
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
        res.status(429).json({ error: 'AI quota reached. Try again shortly.' });
        return;
      }
      res.status(502).json({ error: 'Could not route that request right now.' });
    }
  });

  // Local multi-step planner endpoint (parity with proxy/worker.js /ai/plan)
  app.post('/ai/plan', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp) || isDailyCapped(clientIp)) {
      res.status(429).json({ error: 'Rate limit reached. Try again shortly.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'AI backend is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.' });
      return;
    }

    const prompt = sanitizeStr(req.body?.prompt, 1000);
    const context = sanitizeStr(req.body?.context, 12000);
    if (!prompt) {
      res.status(400).json({ error: 'Missing prompt.' });
      return;
    }

    const systemInstruction = [
      'You are a tool planner for a desktop pet assistant.',
      'Map the user request into an ordered list of executable steps.',
      'Allowed tools: find_file, open_path, read_file, read_screen, summarize, chat.',
      'Return strictly valid JSON with keys: steps (array of { tool, arg }), finalInstruction (string).',
    ].join('\n');
    const userInput = `User request: ${prompt}\nContext: ${context || '(none)'}`;
    const modelUsed = AI_POLICY.fallbackChain.quick[0] || 'gemini-3.5-flash-lite';

    try {
      const interaction = await ai.interactions.create({
        model: modelUsed,
        input: userInput,
        system_instruction: systemInstruction,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PLAN_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim() || '';
      const parsed = JSON.parse(rawText || '{}') as Record<string, unknown>;
      const allowedTools = new Set(AI_POLICY.schema.planTools);
      const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
      const steps = rawSteps
        .slice(0, AI_POLICY.schema.maxSteps)
        .map((s) => {
          const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          const tool = sanitizeStr(obj.tool, 32, 'chat');
          return {
            tool: allowedTools.has(tool) ? tool : 'chat',
            arg: sanitizeStr(obj.arg, 500, ''),
          };
        });
      if (steps.length === 0) steps.push({ tool: 'chat', arg: prompt });
      const usageMeta = extractUsageMeta(interaction);
      const estimatedTokens =
        usageMeta?.totalTokens && usageMeta.totalTokens > 0
          ? usageMeta.totalTokens
          : Math.ceil((userInput.length + rawText.length) / 4);

      res.json({
        steps,
        finalInstruction: sanitizeStr(parsed.finalInstruction, 500, prompt) || prompt,
        ...(usageMeta ? { usage: usageMeta } : {}),
        estimatedTokens,
        modelUsed,
        provider: 'proxy',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error('AI plan API error:', msg);
      res.status(502).json({ error: 'Could not plan that request right now.' });
    }
  });

  // Streaming SSE chat endpoint (parity with proxy/worker.js /api/pet/chat)
  app.post('/api/pet/chat', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp) || isDailyCapped(clientIp)) {
      res.status(429).json({ error: 'Rate limit reached. Try again shortly.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'AI backend is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.' });
      return;
    }

    const prompt = sanitizeStr(req.body?.prompt || req.body?.command, 12000);
    if (!prompt) {
      res.status(400).json({ error: 'Missing required `prompt`.' });
      return;
    }

    const petName = sanitizeStr(req.body?.petName, 24, 'Pixo') || 'Pixo';
    const rawVibe = sanitizeStr(req.body?.vibe, 16, 'bestie');
    const vibe = rawVibe === 'hype' || rawVibe === 'silent' ? rawVibe : 'bestie';
    const wantsStream = Boolean(req.body?.stream);
    const modelUsed = AI_POLICY.fallbackChain.quick[0] || 'gemini-3.5-flash-lite';
    const systemInstruction = `You are ${petName}, a helpful desktop companion. Vibe: ${vibe}. Keep replies clear, accurate, and concise. Use conversation history in the prompt for follow-up context.`;

    if (!wantsStream) {
      try {
        const interaction = await ai.interactions.create({
          model: modelUsed,
          input: prompt,
          system_instruction: systemInstruction,
          store: false,
        });
        const text = interaction.output_text?.trim() || '';
        if (!text) {
          res.status(502).json({ error: 'AI returned an empty response.' });
          return;
        }
        const usageMeta = extractUsageMeta(interaction);
        res.json({
          text,
          modelUsed,
          provider: 'proxy',
          ...(usageMeta ? { usage: usageMeta } : {}),
          estimatedTokens:
            usageMeta?.totalTokens && usageMeta.totalTokens > 0
              ? usageMeta.totalTokens
              : Math.ceil((prompt.length + text.length) / 4),
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error('Pet chat API error:', msg);
        res.status(502).json({ error: 'Chat request failed.' });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: meta\ndata: ${JSON.stringify({ provider: 'proxy', modelUsed })}\n\n`);

    try {
      const stream = await ai.interactions.create({
        model: modelUsed,
        input: prompt,
        system_instruction: systemInstruction,
        stream: true,
        store: false,
      });
      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
        }
      }
      res.write('data: [DONE]\n\n');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Stream interrupted.';
      res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
    } finally {
      res.end();
    }
  });

  // Shared helper to execute a structured JSON completion using server Gemini or optional BYOK Gemini/Groq
  async function runBuildCompletion(
    req: Request,
    systemInstruction: string,
    userInput: string,
    schema: Record<string, unknown>,
    maxTokens = 1400
  ): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
    const rawByokHeader = req.headers['x-byok-key'];
    const byokKey = typeof rawByokHeader === 'string' ? rawByokHeader.trim().slice(0, 256) : '';
    const byokProvider = req.headers['x-byok-provider'] === 'groq' ? 'groq' : 'gemini';
    const usingByok = byokKey.length >= 16;

    const clientIp = req.ip || 'unknown';
    if (!usingByok && (isRateLimited(clientIp) || isDailyCapped(clientIp))) {
      return { ok: false, status: 429, error: 'Rate limit reached. Try again shortly.' };
    }
    if (!usingByok && !process.env.GEMINI_API_KEY) {
      return { ok: false, status: 503, error: 'AI backend is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.' };
    }

    if (usingByok && byokProvider === 'groq') {
      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${byokKey}`,
        },
        body: JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userInput },
          ],
          temperature: 0.35,
          max_tokens: maxTokens,
        }),
      });
      if (!groqRes.ok) {
        return {
          ok: false,
          status: groqRes.status === 401 || groqRes.status === 403 ? 403 : 502,
          error: groqRes.status === 401 || groqRes.status === 403
            ? 'Your Groq BYOK key was rejected.'
            : 'Groq BYOK build request failed.',
        };
      }
      const groqData = (await groqRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = groqData?.choices?.[0]?.message?.content?.trim() || '';
      return text ? { ok: true, text } : { ok: false, status: 502, error: 'Empty build response.' };
    }

    const client = usingByok
      ? new GoogleGenAI({ apiKey: byokKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } })
      : ai;
    const selectedModel = pickProxyModel(req, 'heavy');
    const interaction = await client.interactions.create({
      model: selectedModel,
      input: userInput,
      system_instruction: systemInstruction,
      ...(selectedModel === 'gemini-3.5-flash-lite'
        ? {}
        : { generation_config: { thinking_level: 'low' } }),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      store: false,
    });
    const text = interaction.output_text?.trim() || '';
    return text ? { ok: true, text } : { ok: false, status: 502, error: 'Empty build response.' };
  }

  function sanitizeRelFilePath(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const cleaned = raw
      .replace(/\\/g, '/')
      .replace(/^\.?\//, '')
      .split('/')
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '_'))
      .join('/');
    return cleaned.slice(0, 90);
  }

  function slugifyFolder(raw: unknown): string {
    const base = String(raw || 'mini-app')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    return base || 'mini-app';
  }

  const BUILD_PLAN_SCHEMA = {
    type: 'object',
    properties: {
      projectName: { type: 'string', description: 'Short 2 to 4 word project name.' },
      folderSlug: { type: 'string', description: 'lowercase-hyphenated folder name.' },
      summary: { type: 'string', description: 'One concise sentence summarizing the project architecture.' },
      files: {
        type: 'array',
        description: 'Between 5 and 10 clean, runnable project files forming a cohesive architecture.',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Safe relative path like package.json, index.html, src/App.jsx, or README.md.' },
            purpose: { type: 'string', description: '1-line purpose under 70 characters.' },
            estimatedTokens: { type: 'integer', description: 'Estimated tokens to write this file (250 to 1600).' },
          },
          required: ['path', 'purpose'],
        },
      },
    },
    required: ['projectName', 'folderSlug', 'summary', 'files'],
  } as const;

  const BUILD_FILE_SCHEMA = {
    type: 'object',
    properties: {
      path: { type: 'string' },
      code: { type: 'string', description: 'Complete, clean, runnable source code with zero markdown fences.' },
      summary: { type: 'string', description: 'Short 1-line note on what was written.' },
    },
    required: ['path', 'code', 'summary'],
  } as const;

  app.post('/api/pet/build-plan', async (req: Request, res: Response) => {
    const idea = sanitizeStr(req.body?.idea, 600);
    if (idea.length < 3) {
      res.status(400).json({ error: 'Describe a project idea (at least 3 characters).' });
      return;
    }
    const maxFiles = 10;
    const systemInstruction = [
      'You are a pragmatic senior software engineer designing a complete, clean, runnable multi-file starter architecture.',
      'Return between 5 and 10 cohesive files (match complexity to the idea; simple scripts can be 5 files, full React/web apps 6-9 files).',
      'Use safe relative paths (no leading slashes, no ".."). Include realistic entrypoints, components/modules, styles/config, and README.md.',
      'Keep each file purpose to one short plain-English line under 70 characters, and estimate tokens (250-1600) per file.',
      'Return strictly valid JSON with keys: projectName, folderSlug, summary, files ([{ path, purpose, estimatedTokens }]).',
    ].join('\n');

    try {
      const outcome = await runBuildCompletion(req, systemInstruction, `Project idea: ${idea}`, BUILD_PLAN_SCHEMA, 1200);
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      const parsed = JSON.parse(outcome.text) as Record<string, unknown>;
      const rawFiles = Array.isArray(parsed.files) ? parsed.files : [];
      const files = rawFiles
        .slice(0, maxFiles)
        .map((f) => {
          const obj = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
          const rawEst = Number(obj.estimatedTokens);
          const estimatedTokens = Number.isFinite(rawEst)
            ? Math.max(200, Math.min(2400, Math.round(rawEst)))
            : 650;
          return {
            path: sanitizeRelFilePath(obj.path),
            purpose: sanitizeStr(obj.purpose, 110, 'Project file'),
            estimatedTokens,
          };
        })
        .filter((f) => Boolean(f.path));

      if (files.length === 0) {
        res.status(502).json({ error: 'Could not generate a valid file plan. Try rephrasing your idea.' });
        return;
      }
      const totalEstimatedTokens = files.reduce((sum, f) => sum + f.estimatedTokens, 0);
      res.json({
        projectName: sanitizeStr(parsed.projectName, 60, 'Starter Project'),
        folderSlug: slugifyFolder(parsed.folderSlug || parsed.projectName || idea),
        summary: sanitizeStr(parsed.summary, 180, ''),
        files,
        estimatedTokens: totalEstimatedTokens,
        planTokens: Math.ceil((idea.length + outcome.text.length) / 4),
      });
    } catch (error) {
      console.error('Build plan API error:', error instanceof Error ? error.message : String(error));
      res.status(502).json({ error: 'Could not generate the build plan right now.' });
    }
  });

  app.post('/api/pet/build-file', async (req: Request, res: Response) => {
    const idea = sanitizeStr(req.body?.idea, 600);
    const filePath = sanitizeRelFilePath(req.body?.filePath);
    const purpose = sanitizeStr(req.body?.purpose, 140);
    const allFiles = Array.isArray(req.body?.allFiles)
      ? req.body.allFiles.map(sanitizeRelFilePath).filter(Boolean).slice(0, 12)
      : [];

    if (!idea || !filePath) {
      res.status(400).json({ error: 'Missing project idea or file path.' });
      return;
    }

    const systemInstruction = [
      'You are writing clean, complete, runnable code for one file in a multi-file project.',
      'Return strictly valid JSON with keys: path, code, summary.',
      'Put raw source code inside `code` with NO markdown triple-backtick fences.',
      'Keep the code concise, modular, idiomatic, well-commented, and free of placeholders or secrets.',
    ].join('\n');

    const userInput = [
      `Project idea: ${idea}`,
      `Target file: ${filePath}`,
      `File purpose: ${purpose}`,
      allFiles.length ? `All project files: ${allFiles.join(', ')}` : '',
    ].join('\n');

    try {
      const outcome = await runBuildCompletion(req, systemInstruction, userInput, BUILD_FILE_SCHEMA, 2400);
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      const parsed = JSON.parse(outcome.text) as Record<string, unknown>;
      let code = typeof parsed.code === 'string' ? parsed.code : '';
      code = code.replace(/^```[\w-]*\n?/, '').replace(/\n?```$/, '');
      if (!code.trim()) {
        res.status(502).json({ error: `Generated empty code for ${filePath}.` });
        return;
      }
      const trimmedCode = code.slice(0, 16000);
      res.json({
        path: filePath,
        code: trimmedCode,
        summary: sanitizeStr(parsed.summary, 120, `Wrote ${filePath}`),
        estimatedTokens: Math.ceil((userInput.length + trimmedCode.length) / 4),
      });
    } catch (error) {
      console.error('Build file API error:', error instanceof Error ? error.message : String(error));
      res.status(502).json({ error: `Could not generate code for ${filePath}.` });
    }
  });

  function isPrivateOrReservedIp(rawIp: string): boolean {
    const clean = String(rawIp || '').toLowerCase().trim();
    if (!clean) return true;
    const mappedV4 = clean.startsWith('::ffff:') ? clean.slice(7) : '';
    const ip = mappedV4 || clean;
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
      const [a, b] = parts;
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0) ||
        (a === 198 && (b === 18 || b === 19)) ||
        a >= 224
      ) {
        return true;
      }
      return false;
    }
    if (net.isIPv6(ip)) {
      return (
        ip === '::' ||
        ip === '::1' ||
        ip.startsWith('fe80:') ||
        ip.startsWith('fe9') ||
        ip.startsWith('fea') ||
        ip.startsWith('feb') ||
        ip.startsWith('fc') ||
        ip.startsWith('fd') ||
        ip.startsWith('ff')
      );
    }
    return true;
  }

  async function resolveAndValidatePublicUrl(rawUrl: string): Promise<string | null> {
    const safe = isPublicHttpUrl(rawUrl);
    if (!safe) return null;
    const parsed = new URL(safe);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) {
      return isPrivateOrReservedIp(host) ? null : safe;
    }
    try {
      const records = await dns.lookup(host, { all: true });
      if (!records || records.length === 0) return null;
      if (records.some((r) => isPrivateOrReservedIp(r.address))) return null;
      return safe;
    } catch {
      return null;
    }
  }

  // Zero-token webpage boilerplate fetcher & cleaner with strict SSRF guards
  app.post('/api/pet/fetch-page', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({ error: 'Too many URL fetches right now. Try again shortly.' });
      return;
    }

    const rawUrl = sanitizeStr(req.body?.url, 1200);
    let currentUrl = await resolveAndValidatePublicUrl(rawUrl);
    if (!currentUrl) {
      res.status(400).json({ error: 'Only public http:// or https:// URLs are allowed.' });
      return;
    }

    try {
      let upstream: globalThis.Response | null = null;
      for (let hop = 0; hop < 3; hop++) {
        upstream = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(7000),
          headers: {
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
            'User-Agent': 'DeskPet-Summarizer/1.0',
          },
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          const loc = upstream.headers.get('location');
          if (!loc) break;
          const nextCandidate = new URL(loc, currentUrl).toString();
          const validatedNext = await resolveAndValidatePublicUrl(nextCandidate);
          if (!validatedNext) {
            res.status(400).json({ error: 'Blocked redirect to a restricted or private address.' });
            return;
          }
          currentUrl = validatedNext;
          continue;
        }
        break;
      }

      if (!upstream || !upstream.ok) {
        res.status(502).json({ error: `Page returned HTTP ${upstream?.status || 502}.` });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml') &&
        !contentType.includes('text/plain')
      ) {
        res.status(415).json({ error: 'URL did not return readable HTML or plain text.' });
        return;
      }

      const rawHtml = (await upstream.text()).slice(0, 400_000);
      const article = extractArticleFromInput(rawHtml, new URL(currentUrl).hostname);
      if (!article.text) {
        res.status(422).json({ error: 'No main article paragraphs found after stripping chrome and ads.' });
        return;
      }

      res.json({
        ok: true,
        url: currentUrl,
        title: article.title,
        text: article.text.slice(0, 12000),
      });
    } catch {
      res.status(502).json({ error: 'Timed out or failed while fetching that webpage.' });
    }
  });

  // Student discount verification + Dodo Payments checkout (local Express parity with proxy/worker.js)
  const personalDomains = new Set([
    'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk',
    'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com',
    'mac.com', 'proton.me', 'protonmail.com', 'aol.com', 'rediffmail.com',
    'zoho.com', 'gmx.com', 'yandex.com', 'mail.com', 'tutanota.com', 'fastmail.com',
  ]);
  const academicSuffixes = [
    '.edu', '.ac.in', '.edu.in', '.ac.uk', '.edu.au', '.ac.jp', '.edu.sg',
    '.edu.cn', '.edu.hk', '.edu.ca', '.ac.nz', '.edu.my', '.edu.ph', '.ac.za',
    '.edu.br', '.edu.pk', '.ac.kr', '.edu.tw', '.ernet.in', '.res.in',
  ];
  const otpSecret = process.env.OTP_SIGNING_SECRET || process.env.DODO_PAYMENTS_API_KEY || crypto.randomBytes(32).toString('hex');
  const studentOtpFailures = new Map<string, { count: number; firstAt: number }>();

  function validateServerAcademicEmail(rawEmail: unknown) {
    const email = sanitizeStr(rawEmail, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return { ok: false, email: '', error: 'Enter a valid college or university email address.' };
    }
    const domain = email.split('@')[1] || '';
    if (personalDomains.has(domain)) {
      return {
        ok: false,
        email,
        error: `Personal emails (${domain}) aren't eligible. Use your college email (.edu, .ac.in, .edu.in, .ac.uk, etc.).`,
      };
    }
    const okSuffix = academicSuffixes.some((sfx) => domain.endsWith(sfx)) || /\.(edu|ac)\.[a-z]{2}$/.test(domain);
    if (!okSuffix) {
      return {
        ok: false,
        email,
        error: 'Use an official academic email ending in .edu, .ac.in, .edu.in, .ac.uk, or another recognized university domain.',
      };
    }
    return { ok: true, email, domain };
  }

  function signServerOtpToken(email: string, otp: string, exp: number) {
    const salt = crypto.randomBytes(12).toString('base64url');
    const payloadB64 = Buffer.from(JSON.stringify({ email, exp, salt }), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', otpSecret)
      .update(`${salt}|${email}|${otp}|${exp}`)
      .digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  function verifyServerOtpToken(token: unknown, email: string, otp: string) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length !== 2) return false;
      const [payloadB64, sigB64] = parts;
      const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
        email?: string;
        exp?: number;
        salt?: string;
      };
      if (!payload || payload.email !== email || typeof payload.exp !== 'number' || typeof payload.salt !== 'string') {
        return false;
      }
      if (Date.now() > payload.exp) return false;
      const expected = crypto
        .createHmac('sha256', otpSecret)
        .update(`${payload.salt}|${email}|${otp}|${payload.exp}`)
        .digest('base64url');
      const a = Buffer.from(sigB64);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  async function createServerDodoCheckout(opts: {
    email?: string;
    productId?: string;
    studentVerified: boolean;
    returnUrl?: string;
  }) {
    const apiKey = String(process.env.DODO_PAYMENTS_API_KEY || '').trim();
    const targetProductId = String(opts.productId || process.env.DODO_PRO_PRODUCT_ID || '').trim();
    if (!apiKey || !targetProductId) {
      const slug = opts.studentVerified ? 'deskpet-pro-student?discount=STUDENT50' : 'deskpet-pro';
      return {
        ok: true,
        previewMode: true,
        checkoutUrl: `https://checkout.dodopayments.com/buy/${slug}`,
      };
    }

    const safeReturn = isPublicHttpUrl(String(opts.returnUrl || '')) || 'https://deskpet.app/#pricing';
    const payload = {
      product_cart: [{ product_id: targetProductId, quantity: 1 }],
      ...(opts.email ? { customer: { email: opts.email } } : {}),
      ...(opts.studentVerified
        ? {
            discount_codes: ['STUDENT50'],
            feature_flags: { allow_discount_code: false },
            metadata: { student_verified: 'true', student_email: opts.email || '', discount_code: 'STUDENT50' },
          }
        : { feature_flags: { allow_discount_code: true } }),
      return_url: safeReturn,
    };

    const dodoRes = await fetch('https://live.dodopayments.com/checkouts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const dodoData = (await dodoRes.json().catch(() => ({}))) as { checkout_url?: string; url?: string; session_id?: string; message?: string };
    const checkoutUrl = String(dodoData?.checkout_url || dodoData?.url || '').trim();
    if (!dodoRes.ok || !checkoutUrl) {
      return {
        ok: false,
        error: typeof dodoData?.message === 'string' ? dodoData.message : 'Could not create Dodo Payments checkout session.',
      };
    }
    return {
      ok: true,
      previewMode: false,
      sessionId: String(dodoData?.session_id || ''),
      checkoutUrl,
    };
  }

  app.post('/student/send-otp', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(clientIp)) {
      res.status(429).json({ error: 'Too many verification requests. Try again shortly.' });
      return;
    }

    const check = validateServerAcademicEmail(req.body?.email);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const resendKey = String(process.env.RESEND_API_KEY || '').trim();
    const isPreview = !resendKey;
    const otp = isPreview ? '123456' : String(crypto.randomInt(100000, 1000000));
    const otpToken = signServerOtpToken(check.email, otp, Date.now() + 10 * 60 * 1000);

    if (resendKey) {
      const fromEmail = String(process.env.RESEND_FROM_EMAIL || 'DeskPet <onboarding@resend.dev>').trim();
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [check.email],
          subject: 'Your DeskPet Student 50% Off Verification Code',
          text: `Your 6-digit DeskPet Student verification code is ${otp}. It expires in 10 minutes and unlocks 50% off Pro Pass (STUDENT50).`,
        }),
      });
      if (!resendRes.ok) {
        res.status(502).json({ error: 'Could not send verification email right now.' });
        return;
      }
      res.json({
        ok: true,
        previewMode: false,
        otpToken,
        expiresInSec: 600,
        message: `6-digit verification code sent to ${check.email}.`,
      });
      return;
    }

    res.json({
      ok: true,
      previewMode: true,
      devHintCode: '123456',
      otpToken,
      expiresInSec: 600,
      message: `Dev preview: enter code 123456 to verify ${check.email}.`,
    });
  });

  app.post('/student/verify-otp', async (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    const check = validateServerAcademicEmail(req.body?.email);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const lockKey = `${clientIp}::${check.email}`;
    const existingLock = studentOtpFailures.get(lockKey);
    if (existingLock && Date.now() - existingLock.firstAt < 10 * 60 * 1000 && existingLock.count >= 5) {
      res.status(429).json({ error: 'Too many incorrect OTP attempts. Request a new code in 10 minutes.' });
      return;
    }

    const otp = sanitizeStr(req.body?.otp, 12);
    if (!/^\d{6}$/.test(otp)) {
      studentOtpFailures.set(lockKey, { count: (existingLock?.count || 0) + 1, firstAt: existingLock?.firstAt || Date.now() });
      res.status(400).json({ error: 'Enter a valid 6-digit verification code.' });
      return;
    }

    const resendKey = String(process.env.RESEND_API_KEY || '').trim();
    const tokenOk = verifyServerOtpToken(req.body?.otpToken, check.email, otp);
    const previewOk = !resendKey && otp === '123456';
    if (!tokenOk && !previewOk) {
      studentOtpFailures.set(lockKey, { count: (existingLock?.count || 0) + 1, firstAt: existingLock?.firstAt || Date.now() });
      res.status(400).json({ error: 'Invalid or expired 6-digit code.' });
      return;
    }

    const checkout = await createServerDodoCheckout({
      email: check.email,
      productId: process.env.DODO_PRO_PRODUCT_ID,
      studentVerified: true,
      returnUrl: sanitizeStr(req.body?.returnUrl, 300) || req.headers.origin,
    });
    if (!checkout.ok) {
      res.status(502).json({ error: checkout.error });
      return;
    }

    res.json({
      ok: true,
      verified: true,
      email: check.email,
      discountCode: 'STUDENT50',
      lockedDiscount: true,
      previewMode: checkout.previewMode,
      sessionId: checkout.sessionId || '',
      checkoutUrl: checkout.checkoutUrl,
      message: 'STUDENT VERIFIED • 50% OFF APPLIED (STUDENT50)',
    });
  });

  app.post('/dodo/checkout', async (req: Request, res: Response) => {
    const plan = req.body?.plan === 'lifetime' ? 'lifetime' : 'monthly';
    const productId = plan === 'lifetime'
      ? (process.env.DODO_PRO_LIFETIME_PRODUCT_ID || process.env.DODO_PRO_PRODUCT_ID)
      : process.env.DODO_PRO_PRODUCT_ID;
    const checkout = await createServerDodoCheckout({
      productId,
      studentVerified: false,
      returnUrl: sanitizeStr(req.body?.returnUrl, 300) || req.headers.origin,
    });
    if (!checkout.ok) {
      res.status(502).json({ error: checkout.error });
      return;
    }
    res.json(checkout);
  });

  // Mount Vite middleware in dev or serve built assets in prod
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
