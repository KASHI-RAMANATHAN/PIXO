// Salience-Gated LLM & Action AST Enhancement (Phase 4)
// Cloud is used only when it truly adds value.
// - Salience score decides if a cloud call is worth it
// - Hard cooldowns + optional daily/session token budgets
// - Context enrichment for the Action AST prompt
// - Post-call local memory extraction pass
// - Graceful degradation when worker is unreachable or budget exhausted

import { runAiRoute, runAiPlan } from './aiClient';
import { buildLocalContextString } from './contextPackage';
import { getStore } from '../state/memoryStore';
import { loadTokenUsageState, canSpendTokens, recordTokens, consumeFreeAsk, loadUsageState } from '../state/usageStore';
import { estimateTokens } from '../state/usageStore';
import { getCachedRouteAnswer, setCachedRouteAnswer } from './responseCache';
import { recordRouting } from '../state/routingStats';

// ---------------------------------------------------------------------------
// Cooldown tracking (in-memory, Session-only)
// ---------------------------------------------------------------------------

const COOLDOWN_MS = 5_000; // 5 seconds between LLM calls minimum
const lastCallTime = { ts: 0 };

function timeSinceLastCall() {
  return Date.now() - lastCallTime.ts;
}

function recordCall() {
  lastCallTime.ts = Date.now();
}

// ---------------------------------------------------------------------------
// Salience scoring
// ---------------------------------------------------------------------------

/** Factors that increase salience (need the cloud):
 *  - novelty: query hasn't been seen recently (in memory outcomes)
 *  - explicit_request: user directly asks for AI help
 *  - complexity: query is long or contains code/technical terms
 *  - focus_mode: user is in focus mode (less tolerance for wasteful calls)
 *  - time_since_last_call: longer gaps increase salience (avoid spam)
 */
export function computeSalience(query, context = {}) {
  const lower = String(query || '').trim().toLowerCase();
  if (!lower) return { score: 0, reason: 'empty' };

  let score = 0;
  const reasons = [];

  // 1. Explicit request for AI (strong signal)
  if (/\b(explain|describe|define|what|why|how|help me|can you|please|write|draft|create|build|code|implement|debug|fix|summarize|tldr|rewrite|improve|generate|make|design|plan|research)\b/i.test(lower)) {
    score += 40;
    reasons.push('explicit_request');
  }

  // 2. Query length / complexity
  const len = lower.length;
  if (len > 80) score += 15;
  if (len > 200) score += 15;
  if (/\b(code|function|algorithm|regex|sql|api|json|xml|yaml|config|setup|install|build|test)\b/i.test(lower)) score += 15;
  if (len > 0) score += Math.min(10, Math.floor(len / 50));
  if (score > 0 && len > 20) reasons.push('complexity');

  // 3. Novelty — check recent outcomes (last 20)
  try {
    const store = getStore();
    const outcomes = store.outcomes || [];
    const recent = outcomes.sort((a, b) => (b.last_ms || 0) - (a.last_ms || 0)).slice(0, 20);
    const recentQueries = recent.map(o => String(o.query || '').toLowerCase());
    const isNovel = !recentQueries.some(q => q.includes(lower) || lower.includes(q));
    if (isNovel) {
      score += 15;
      reasons.push('novelty');
    } else {
      // Seen recently — lower salience
      score -= 10;
      reasons.push('repeat');
    }
  } catch {
    // Memory unavailable — assume novel
    score += 10;
    reasons.push('novelty_unknown');
  }

  // 4. Time since last LLM call (longer gap = more worth it)
  const gap = timeSinceLastCall();
  if (gap > 30_000) score += 15; // >30s since last call
  if (gap > 120_000) score += 15; // >2min
  if (gap > 600_000) score += 10; // >10min
  if (gap > 0) reasons.push(`gap_${Math.round(gap/1000)}s`);

  // 5. Focus mode penalty (user in focus doesn't want wasteful AI calls)
  if (context.focusActive) {
    score -= 15;
    reasons.push('focus_mode');
  }

  // 6. Question mark = higher intent to get an answer
  if (lower.includes('?')) {
    score += 10;
    reasons.push('question');
  }

  // Clamp 0-100
  score = Math.max(0, Math.min(100, score));

  return { score, reasons };
}

// ---------------------------------------------------------------------------
// Salience threshold: when to call the cloud
// ---------------------------------------------------------------------------

const SALIENCE_THRESHOLD = 40; // Below this, skip the cloud call

/** Returns true if the query is salient enough to justify a cloud call. */
export function shouldCallCloud(query, context = {}) {
  const salience = computeSalience(query, context);
  return salience.score >= SALIENCE_THRESHOLD;
}

// ---------------------------------------------------------------------------
// Cooldown enforcement
// ---------------------------------------------------------------------------

const MIN_COOLDOWN_MS = 5_000;

/** Returns true if we're still in cooldown. */
export function isInCooldown() {
  return timeSinceLastCall() < MIN_COOLDOWN_MS;
}

// ---------------------------------------------------------------------------
// Budget check
// ---------------------------------------------------------------------------

/** Check if we have budget for a cloud call. Returns { allowed, reason, state }. */
export function checkBudget(estimatedTokens = 100) {
  // Pro/BYOK users have unlimited tokens
  const tokenState = loadTokenUsageState();
  if (tokenState.isPro) {
    return { allowed: true, reason: 'unlimited', state: tokenState };
  }

  // Check remaining token budget
  if (!canSpendTokens(estimatedTokens)) {
    return { allowed: false, reason: 'token_budget_exhausted', state: tokenState };
  }

  // Check daily ask limit (10/day for free users)
  const usage = loadUsageState();
  if (usage.remaining <= 0) {
    return { allowed: false, reason: 'daily_ask_limit_exceeded', state: usage };
  }

  return { allowed: true, reason: 'budget_available', state: tokenState };
}

// ---------------------------------------------------------------------------
// Graceful degradation messages
// ---------------------------------------------------------------------------

/** Returns a user-facing message for why we skipped the cloud call. */
export function buildSkipMessage(reason, state) {
  switch (reason) {
    case 'token_budget_exhausted':
      return {
        headline: 'Token budget used up for today',
        detail: 'Free tier has 25,000 tokens/day. Pro users have unlimited. Try again tomorrow, or upgrade.',
        kind: 'info',
        badge: 'TOKEN BUDGET • LOCAL',
      };
    case 'daily_ask_limit_exceeded':
      return {
        headline: 'Daily ask limit reached',
        detail: 'Free tier allows 10 AI asks per day. You used them all. Pro users have unlimited asks.',
        kind: 'info',
        badge: 'DAILY LIMIT • LOCAL',
      };
    case 'cooldown':
      return {
        headline: 'Give me a moment',
        detail: 'Too many AI requests too quickly. Wait a few seconds before trying again.',
        kind: 'info',
        badge: 'COOLDOWN • LOCAL',
      };
    case 'low_salience':
      return {
        headline: 'Kept this local',
        detail:
          'Kept this local. No cached answer or local memory matched yet. PIXO now uses online AI for new requests.',
        kind: 'info',
        badge: 'LOCAL • 0 TOKENS',
      };
    case 'cache_hit':
      return {
        headline: 'Cached answer',
        detail: 'Reused a recent local answer. Zero tokens.',
        kind: 'info',
        badge: 'CACHED • 0 TOKENS',
      };
    case 'offline':
      return {
        headline: 'Cloud brain napping',
        detail: 'No internet connection. All local Rust tools are ready though!',
        kind: 'info',
        badge: 'OFFLINE • LOCAL TOOLS READY',
      };
    case 'worker_unreachable':
      return {
        headline: 'Cloud route unavailable',
        detail: 'The AI routing service is unreachable right now. Local tools still work.',
        kind: 'info',
        badge: 'ROUTE UNAVAILABLE • LOCAL',
      };
    case 'rate_limited':
      return {
        headline: 'Free cloud is busy',
        detail: 'The free cloud tier is rate-limited right now. Cached answers and local memory still work. Try again in a minute.',
        kind: 'info',
        badge: 'FREE TIER BUSY • LOCAL',
      };
    default:
      return {
        headline: 'Skipping cloud call',
        detail: 'Not worth the tokens right now. Doing this locally.',
        kind: 'info',
        badge: 'LOCAL • 0 TOKENS',
      };
  }
}

// ---------------------------------------------------------------------------
// Context enrichment for Action AST
// ---------------------------------------------------------------------------

/** Build a tightly controlled context summary for the /ai/route prompt.
 * Includes: state + top memories + recent actions. Kept small (<2000 chars).
 */
export async function buildActionAstContext(query, command = '') {
  const parts = [];

  // 1. Current state (pet + mode)
  parts.push(`Current state: ${query}`);

  // 2. Top memories (compact, from existing injectMemoryPrompt)
  try {
    const { injectMemoryPrompt } = await import('../state/memoryStore');
    const memory = await injectMemoryPrompt(query, 5);
    if (memory && memory.length > 0 && memory.length < 800) {
      parts.push(`Relevant memory:\n${memory}`);
    }
  } catch {
    // Memory injection is optional
  }

  // 3. Recent local actions (last 5 successful)
  try {
    const store = getStore();
    const outcomes = store.outcomes || [];
    const recent = outcomes
      .filter(o => o.successful)
      .sort((a, b) => (b.last_ms || 0) - (a.last_ms || 0))
      .slice(0, 5);
    if (recent.length > 0) {
      const summary = recent.map(o => `${o.tool} ${o.query}`).join('; ');
      if (summary.length < 300) {
        parts.push(`Recent local actions: ${summary}`);
      }
    }
  } catch {
    // Skip
  }

  // 4. Full context package (pet + memory + outcomes + foreground + chat)
  // Only if the query is complex enough to warrant it
  if (query.length > 30) {
    try {
      const ctxString = await buildLocalContextString(query, command);
      if (ctxString && ctxString.length > 0 && ctxString.length < 1200) {
        parts.push(ctxString);
      }
    } catch {
      // Skip
    }
  }

  const full = parts.join('\n\n');
  // Cap to 2000 chars
  return full.length <= 2000 ? full : full.slice(0, 2000) + '... [truncated]';
}

// ---------------------------------------------------------------------------
// Post-call local memory extraction
// ---------------------------------------------------------------------------

/** Lightweight local memory extraction after a cloud response.
 * Extracts salient facts from the AI's response and stores them.
 * Rule-based only — no LLM call.
 */
export async function extractMemoryFromResponse(query, response) {
  if (!response || !query) return;

  const text = typeof response === 'string' ? response : JSON.stringify(response);
  if (!text || text.length < 10) return;

  try {
    const store = getStore();
    const lower = text.toLowerCase();

    // Extract tool suggestions
    const suggestedToolMatch = text.match(/"suggestedTool"\s*:\s*"?([^",}]+)"?/i);
    if (suggestedToolMatch && suggestedToolMatch[1]) {
      const tool = suggestedToolMatch[1].trim();
      if (tool && tool !== 'none' && tool.length < 50) {
        store.rememberFact({
          kind: 'tool_suggestion',
          slot: query.slice(0, 40).toLowerCase(),
          value: tool,
          text: `AI suggested tool "${tool}" for "${query.slice(0, 60)}"`,
          importance: 40,
          confidence: 60,
        });
      }
    }

    // Extract the headline as a fact
    const headlineMatch = text.match(/"headline"\s*:\s*"?([^",}]+)"?/i);
    if (headlineMatch && headlineMatch[1]) {
      const headline = headlineMatch[1].trim();
      if (headline && headline.length > 3 && headline.length < 100) {
        store.rememberFact({
          kind: 'answer_headline',
          slot: query.slice(0, 40).toLowerCase(),
          value: headline,
          text: `Answered "${query.slice(0, 60)}" — ${headline}`,
          importance: 30,
          confidence: 50,
        });
      }
    }

    // Extract bullet points as episodic memory
    const bulletsMatch = text.match(/"bullets"\s*:\s*\[([^\]]*)\]/i);
    if (bulletsMatch && bulletsMatch[1]) {
      try {
        const bullets = JSON.parse(`[${bulletsMatch[1]}]`).filter(b => typeof b === 'string' && b.trim());
        for (const bullet of bullets.slice(0, 3)) {
          if (bullet.length > 10 && bullet.length < 200) {
            store.rememberFact({
              kind: 'answer_bullet',
              slot: query.slice(0, 40).toLowerCase(),
              value: bullet.slice(0, 100),
              text: `AI answer for "${query.slice(0, 60)}": ${bullet}`,
              importance: 20,
              confidence: 40,
            });
          }
        }
      } catch {
        // Skip malformed bullets
      }
    }

  } catch {
    // Memory extraction is best-effort — don't let it break the flow
  }
}

// ---------------------------------------------------------------------------
// Salience-gated cloud caller (main entry point)
// ---------------------------------------------------------------------------

/** Call the cloud only if salience is high enough, budget allows, and cooldown is clear.
 * Returns { called: true, result } or { called: false, reason, message, result }.
 * result is always present (either the AI result or a local fallback).
 */
// ---------------------------------------------------------------------------
// Local fallback helpers (memory + optional local model) - zero cloud tokens
// ---------------------------------------------------------------------------

async function tryLocalMemoryAnswer(query) {
  try {
    const store = getStore();
    const res = await store.search(query, 4);
    const hits = Array.isArray(res?.hits) ? res.hits : [];
    const texts = hits
      .map((h) => String(h?.text || h?.value || '').trim())
      .filter((t) => t.length >= 8)
      .slice(0, 2);
    if (texts.length === 0) return null;
    return { reply: `From local memory: ${texts.join(' ')}`, hits: texts.length };
  } catch {
    return null;
  }
}

async function tryLocalFallback({ query, context = {}, petName = 'Bit', vibe = 'bestie' }) {
  // 1. Local memory (instant, zero tokens)
  const memoryAnswer = await tryLocalMemoryAnswer(query);
  if (memoryAnswer) {
    recordRouting('local');
    return {
      result: {
        type: 'answer',
        reply: memoryAnswer.reply,
        source: 'local_memory',
        memoryHits: memoryAnswer.hits,
      },
      source: 'local_memory',
      usedLocalMemory: true,
    };
  }

  return null;
}

/** Salience-gated cloud caller (main entry point).
 * Order: local cache -> cooldown/salience/budget -> cloud -> local fallback on failure.
 * Always returns { called, reason, result, message, ... }.
 */
export async function salienceGateCall({
  query,
  command = '',
  context = {},
  petName = 'Bit',
  vibe = 'bestie',
  mode = 'auto',
  signal = /** @type {AbortSignal | null} */ (null),
  estimatedTokens = 200,
  skipSalienceCheck = false,
}) {
  // 0. Local response cache (zero tokens on repeat)
  const cached = getCachedRouteAnswer(query);
  if (cached) {
    recordRouting('cache');
    return {
      called: false,
      reason: 'cache_hit',
      message: buildSkipMessage('cache_hit'),
      usedCache: true,
      source: 'cache',
      result: cached,
    };
  }

  // 1. Cooldown check
  if (isInCooldown() && !skipSalienceCheck) {
    const msg = buildSkipMessage('cooldown');
    const fallback = await tryLocalFallback({ query, context, petName, vibe });
    if (fallback) return { called: false, reason: 'cooldown', message: msg, ...fallback };
    return { called: false, reason: 'cooldown', message: msg, result: null };
  }

  // 2. Salience check (unless skipped)
  if (!skipSalienceCheck) {
    const salience = computeSalience(query, context);
    if (salience.score < SALIENCE_THRESHOLD) {
      const msg = buildSkipMessage('low_salience');
      const fallback = await tryLocalFallback({ query, context, petName, vibe });
      if (fallback) {
        return { called: false, reason: 'low_salience', message: msg, salience, ...fallback };
      }
      return { called: false, reason: 'low_salience', message: msg, salience, result: null };
    }
  }

  // 3. Budget check
  const budget = checkBudget(estimatedTokens);
  if (!budget.allowed) {
    const msg = buildSkipMessage(budget.reason, budget.state);
    const fallback = await tryLocalFallback({ query, context, petName, vibe });
    if (fallback) {
      return { called: false, reason: budget.reason, message: msg, budget, ...fallback };
    }
    return { called: false, reason: budget.reason, message: msg, budget, result: null };
  }

  // 4. Build enriched context for Action AST
  let enrichedContext = context.contextText || '';
  try {
    const astContext = await buildActionAstContext(query, command);
    if (astContext && astContext.length > 0) {
      enrichedContext = astContext;
    }
  } catch {
    // Use whatever context we have
  }

  // 5. Consume daily ask (for free users)
  const usage = loadUsageState();
  if (usage.remaining > 0 && !budget.state.isPro) {
    consumeFreeAsk();
  }

  // 6. Record the call
  recordCall();

  // 7. Call the cloud
  let aiResult;
  try {
    aiResult = await runAiRoute({
      prompt: query,
      context: enrichedContext,
      petName,
      vibe,
      signal,
    });
  } catch (err) {
    const reason =
      err?.isOffline || err?.name === 'AbortError'
        ? 'offline'
        : err?.status === 429
          ? 'rate_limited'
          : 'worker_unreachable';
    const msg = buildSkipMessage(reason);
    const fallback = await tryLocalFallback({ query, context, petName, vibe });
    if (fallback) {
      return { called: false, reason, message: msg, error: err, ...fallback };
    }
    return { called: true, reason, message: msg, error: err, result: null };
  }

  // 8. Post-call: extract memory from response (rules only, no local LLM)
  try {
    await extractMemoryFromResponse(query, aiResult);
  } catch {
    // Best-effort - do not break the flow
  }

  // 9. Cache plain answers for zero-token repeats
  if (aiResult && aiResult.type === 'answer' && typeof aiResult.reply === 'string' && aiResult.reply.trim()) {
    setCachedRouteAnswer(query, aiResult);
  }

  // 10. Record tokens used
  if (!budget.state.isPro && aiResult) {
    const est = estimateTokens(`${query}${enrichedContext}${JSON.stringify(aiResult || {})}`);
    recordTokens(est);
  }

  // 11. Routing stats: free cascade vs Pro/BYOK escalation
  const isPaidRoute = Boolean(budget.state.isPro);
  recordRouting(isPaidRoute ? 'escalated' : 'freeCascade');

  return {
    called: true,
    reason: 'success',
    salience: computeSalience(query, context),
    budget,
    source: isPaidRoute ? 'escalated' : 'free_cascade',
    result: aiResult,
  };
}
