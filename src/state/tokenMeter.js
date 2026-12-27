// Local token measurement (input/output) from provider usage data when available.
// Stored only in localStorage; never uploaded.

export const TOKEN_METER_STORAGE_KEY = 'pixo_token_meter_v1';

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function freshMeter() {
  return {
    date: localDateKey(),
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    calls: 0,
    actualCalls: 0,
    estimatedCalls: 0,
    byProvider: {},
  };
}

export function loadTokenMeter() {
  if (typeof window === 'undefined') return freshMeter();
  try {
    const raw = window.localStorage.getItem(TOKEN_METER_STORAGE_KEY);
    if (!raw) return freshMeter();
    const parsed = JSON.parse(raw);
    const today = localDateKey();
    if (!parsed || parsed.date !== today) return freshMeter();
    return {
      date: today,
      inputTokens: Math.max(0, Math.floor(Number(parsed.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.floor(Number(parsed.outputTokens) || 0)),
      totalTokens: Math.max(0, Math.floor(Number(parsed.totalTokens) || 0)),
      calls: Math.max(0, Math.floor(Number(parsed.calls) || 0)),
      actualCalls: Math.max(0, Math.floor(Number(parsed.actualCalls) || 0)),
      estimatedCalls: Math.max(0, Math.floor(Number(parsed.estimatedCalls) || 0)),
      byProvider: parsed.byProvider && typeof parsed.byProvider === 'object' ? parsed.byProvider : {},
    };
  } catch {
    return freshMeter();
  }
}

function writeMeter(meter) {
  if (typeof window === 'undefined') return meter;
  try {
    window.localStorage.setItem(TOKEN_METER_STORAGE_KEY, JSON.stringify(meter));
  } catch {
    // ignore
  }
  return meter;
}

/** Record one model call's usage. usage: { inputTokens, outputTokens, totalTokens, estimated } */
export function recordModelUsage(usage, meta = {}) {
  if (!usage || typeof usage !== 'object') return loadTokenMeter();
  const meter = loadTokenMeter();
  const input = Math.max(0, Math.round(Number(usage.inputTokens) || 0));
  const output = Math.max(0, Math.round(Number(usage.outputTokens) || 0));
  const total = Math.max(0, Math.round(Number(usage.totalTokens) || input + output));
  meter.inputTokens += input;
  meter.outputTokens += output;
  meter.totalTokens += total;
  meter.calls += 1;
  if (usage.estimated) meter.estimatedCalls += 1;
  else meter.actualCalls += 1;
  const provider = String(meta.provider || usage.provider || 'unknown');
  const task = String(meta.task || 'task');
  const bucketKey = `${provider}:${task}`;
  const existing = meter.byProvider[bucketKey] || { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  meter.byProvider[bucketKey] = {
    calls: existing.calls + 1,
    inputTokens: existing.inputTokens + input,
    outputTokens: existing.outputTokens + output,
    totalTokens: existing.totalTokens + total,
  };
  return writeMeter(meter);
}

export function resetTokenMeter() {
  return writeMeter(freshMeter());
}
