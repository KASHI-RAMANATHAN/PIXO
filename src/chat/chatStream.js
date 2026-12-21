// Streaming chat client for the worker's existing SSE transform.
// Worker emits: event: meta / data: {"delta":"..."} / data: [DONE] / event: error.

import { resolveProxyUrl } from '../utils/aiClient.js';
import { getProLicenseInstanceId, getProLicenseKey } from '../state/usageStore.js';

export const CHAT_ENDPOINT = '/api/pet/chat';

export function createSseDecoder({ onDelta, onMeta } = {}) {
  let buffer = '';
  let done = false;

  function handleFrame(frame) {
    const lines = String(frame).split('\n');
    let event = 'message';
    const dataLines = [];

    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        event = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }

    if (dataLines.length === 0) return;
    const data = dataLines.join('\n');
    if (!data) return;

    if (event === 'meta') {
      try {
        onMeta?.(JSON.parse(data));
      } catch {
        // Ignore malformed meta metadata.
      }
      return;
    }

    if (event === 'error') {
      let message = 'Stream interrupted.';
      try {
        const parsed = JSON.parse(data);
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          message = parsed.error;
        }
      } catch {
        if (data.trim()) message = data.trim();
      }
      throw new Error(message);
    }

    if (data === '[DONE]') {
      done = true;
      return;
    }

    try {
      const parsed = JSON.parse(data);
      const delta =
        typeof parsed?.delta === 'string'
          ? parsed.delta
          : typeof parsed?.text === 'string'
            ? parsed.text
            : typeof parsed?.reply === 'string'
              ? parsed.reply
              : '';
      if (delta) onDelta?.(delta);
    } catch {
      // Some compatible proxies send plain text data frames.
      onDelta?.(data);
    }
  }

  function drain() {
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      handleFrame(frame);
      if (done) {
        buffer = '';
        return;
      }
      idx = buffer.indexOf('\n\n');
    }
  }

  return {
    push(chunk) {
      if (done) return;
      buffer += String(chunk ?? '').replace(/\r\n/g, '\n');
      drain();
    },
    flush() {
      if (done) return;
      if (buffer.trim()) {
        const frame = buffer;
        buffer = '';
        handleFrame(frame);
      }
    },
    isDone() {
      return done;
    },
  };
}

export async function readSseStream(response, { onDelta, onMeta, signal } = {}) {
  let text = '';
  const decoder = createSseDecoder({
    onMeta,
    onDelta: (delta) => {
      text += delta;
      onDelta?.(delta);
    },
  });

  if (response?.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const textDecoder = new TextDecoder();
    const onAbort = () => {
      try {
        void reader.cancel();
      } catch {
        // ignore cancel errors
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      while (!decoder.isDone()) {
        const { value, done } = await reader.read();
        if (done) break;
        decoder.push(textDecoder.decode(value, { stream: true }));
        if (decoder.isDone()) {
          try {
            await reader.cancel();
          } catch {
            // ignore cancel errors
          }
          break;
        }
      }
      if (!decoder.isDone()) {
        decoder.push(textDecoder.decode());
        decoder.flush();
      }
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      try {
        reader.releaseLock();
      } catch {
        // ignore release errors
      }
    }
    return text;
  }

  const raw = await response.text();
  decoder.push(raw);
  decoder.flush();
  return text;
}

const MAX_HISTORY_MESSAGES = 8;
const MAX_PROMPT_CHARS = 12000;

/**
 * Turn recent store messages into one worker prompt.
 * Keeps recent context first and trims the oldest text when over the cap.
 */
export function buildChatPrompt(messages = [], prompt = '', maxChars = MAX_PROMPT_CHARS) {
  const currentPrompt = String(prompt ?? '').trim();
  const safeMessages = Array.isArray(messages) ? messages : [];
  const usable = safeMessages
    .filter(
      (message) =>
        message &&
        (message.role === 'user' ||
          (message.role === 'assistant' &&
            message.status === 'done' &&
            String(message.content || '').trim()))
    )
    .slice(-MAX_HISTORY_MESSAGES);

  const lines = [];
  let lastUser = '';
  for (const message of usable) {
    const content = String(message.content || '').trim();
    if (!content) continue;
    if (message.role === 'user') {
      lastUser = content;
      lines.push(`User: ${content}`);
    } else {
      lines.push(`Assistant: ${content}`);
    }
  }

  if (currentPrompt && lastUser !== currentPrompt) {
    lines.push(`User: ${currentPrompt}`);
  }
  if (lines.length === 0) return '';
  lines.push('Assistant:');
  let combined = lines.join('\n\n');
  const cap = Math.max(256, Number(maxChars) || MAX_PROMPT_CHARS);
  if (combined.length > cap) {
    combined = `...${combined.slice(combined.length - (cap - 3))}`;
  }
  return combined;
}

export async function streamChatCompletion({
  messages = [],
  prompt = '',
  petName = 'Pixo',
  vibe = 'bestie',
  signal = null,
  onDelta,
  onMeta,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  endpoint = CHAT_ENDPOINT,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Streaming is not available in this environment.');
  }
  const fullPrompt = buildChatPrompt(messages, prompt);
  if (!fullPrompt.trim()) {
    throw new Error('Message is empty.');
  }

  const proLicenseKey = getProLicenseKey();
  const proLicenseInstanceId = getProLicenseInstanceId();
  const headers = { 'Content-Type': 'application/json' };
  if (proLicenseKey) headers['x-pro-license-key'] = proLicenseKey;
  if (proLicenseInstanceId) headers['x-pro-license-instance-id'] = proLicenseInstanceId;

  let res;
  try {
    res = await fetchImpl(resolveProxyUrl(endpoint), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: fullPrompt,
        command: String(prompt ?? '').trim(),
        petName,
        vibe,
        taskType: 'chat',
        stream: true,
        ...(proLicenseKey ? { proLicenseKey, licenseKey: proLicenseKey } : {}),
        ...(proLicenseInstanceId ? { licenseKeyInstanceId: proLicenseInstanceId } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const msg = String(err?.message || '').toLowerCase();
    if (err?.name === 'TypeError' && (msg.includes('fetch') || msg.includes('network') || msg.includes('failed'))) {
      const offlineErr = new Error('Could not reach the AI service. Check your connection and try again.');
      offlineErr.cause = err;
      throw offlineErr;
    }
    throw err;
  }

  if (!res.ok) {
    let data = {};
    try {
      data = await res.json();
    } catch {
      // ignore invalid error body
    }
    const error = new Error(
      typeof data?.error === 'string' && data.error.trim()
        ? data.error
        : `Chat request failed (${res.status || 'network'}).`
    );
    error.status = res.status || 0;
    throw error;
  }

  const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
  const isSse = contentType.includes('text/event-stream');
  const canReadStream = Boolean(res.body && typeof res.body.getReader === 'function');

  if (isSse || (canReadStream && !contentType.includes('application/json'))) {
    let meta = null;
    const text = await readSseStream(res, {
      onDelta,
      onMeta: (value) => {
        meta = value;
        onMeta?.(value);
      },
      signal,
    });
    if (!String(text || '').trim()) {
      throw new Error('The assistant returned an empty response.');
    }
    return { text, meta, streamed: true };
  }

  const data = await res.json().catch(() => null);
  const text = String(data?.text || data?.reply || data?.message || '').trim();
  if (!text) {
    throw new Error('The assistant returned an empty response.');
  }
  return { text, meta: data, streamed: false };
}
