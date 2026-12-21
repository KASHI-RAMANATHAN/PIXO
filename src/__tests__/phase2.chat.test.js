import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_HISTORY_LIMIT,
  CHAT_STORAGE_KEY,
  CHAT_STATUS,
  createChatStore,
  loadChatHistory,
} from '../chat/chatStore';
import {
  copyCodeBlock,
  extractCodeBlocks,
  markdownToSafeHtml,
  parseMarkdown,
  sanitizeUrl,
} from '../chat/markdown';
import {
  buildChatPrompt,
  createSseDecoder,
  readSseStream,
  streamChatCompletion,
} from '../chat/chatStream';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    raw: map,
  };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferredTransport() {
  const calls = [];
  let releaseCurrent = null;
  const transport = vi.fn(({ prompt, messages, signal, onDelta }) => {
    let resolveCall;
    let rejectCall;
    const promise = new Promise((resolve, reject) => {
      resolveCall = resolve;
      rejectCall = reject;
    });
    const call = {
      prompt,
      messages,
      signal,
      onDelta,
      resolve: resolveCall,
      reject: rejectCall,
    };
    calls.push(call);
    releaseCurrent = resolveCall;
    if (signal) {
      signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        rejectCall(err);
      });
    }
    return promise;
  });
  return { transport, calls, releaseCurrent: () => releaseCurrent };
}

describe('Phase 2 — chat store', () => {
  it('moves one assistant reply through queued, streaming, done and appends deltas', async () => {
    const storage = createMemoryStorage();
    const { transport, calls } = deferredTransport();
    let idCounter = 0;
    const store = createChatStore({
      storage,
      transport,
      idFactory: (role) => {
        idCounter += 1;
        return `${role}_${idCounter}`;
      },
      now: () => 1000 + idCounter,
    });

    const seenStatuses = [];
    store.subscribe(() => {
      const messages = store.getSnapshot().messages;
      const last = messages[messages.length - 1];
      if (last?.role === 'assistant') seenStatuses.push(last.status);
    });

    const sent = store.send('Explain async');
    expect(sent.userMessage.role).toBe('user');
    expect(sent.userMessage.status).toBe('done');
    expect(store.getSnapshot().messages[1].status).toBe('queued');
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toBe('Explain async');
    expect(calls[0].signal).toBeInstanceOf(AbortSignal);

    const streamingSnapshot = store.getSnapshot();
    expect(streamingSnapshot.messages[1].status).toBe('streaming');
    calls[0].onDelta('Async ');
    calls[0].onDelta('means **waiting**.');
    expect(store.getSnapshot().messages[1].content).toBe('Async means **waiting**.');

    // A second send while the first streams stays queued.
    const second = store.send('Second question');
    expect(store.getSnapshot().messages[3].status).toBe('queued');
    expect(calls).toHaveLength(1);

    calls[0].resolve({ text: 'ignored because deltas arrived' });
    await flush();
    expect(store.getSnapshot().messages[1]).toMatchObject({
      status: 'done',
      content: 'Async means **waiting**.',
    });
    expect(seenStatuses).toContain('queued');
    expect(seenStatuses).toContain('streaming');
    expect(store.getSnapshot().messages[3].status).toBe('streaming');
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt).toBe('Second question');
    // The second prompt carries the first completed exchange as context.
    expect(calls[1].messages.map((m) => `${m.role}:${m.content}`)).toEqual([
      'user:Explain async',
      'assistant:Async means **waiting**.',
      'user:Second question',
    ]);

    calls[1].onDelta('Answer two.');
    calls[1].resolve('Answer two.');
    await flush();
    expect(store.getSnapshot().messages[3].status).toBe('done');
    expect(store.getSnapshot().activeId).toBeNull();
    expect(second.assistantMessage.id).toBeTruthy();

    const persisted = JSON.parse(storage.getItem(CHAT_STORAGE_KEY));
    expect(persisted.version).toBe(1);
    expect(persisted.messages).toHaveLength(4);
    expect(persisted.messages[1]).toMatchObject({
      role: 'assistant',
      status: 'done',
      content: 'Async means **waiting**.',
    });
  });

  it('cancels a streaming reply with AbortController and retries the same message', async () => {
    const storage = createMemoryStorage();
    let attempt = 0;
    let abortedSignal = null;
    const transport = vi.fn(async ({ signal, onDelta }) => {
      attempt += 1;
      if (attempt === 1) {
        abortedSignal = signal;
        onDelta('partial answer');
        await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      onDelta('Recovered reply');
      return { text: 'Recovered reply' };
    });
    let idCounter = 0;
    const store = createChatStore({
      storage,
      transport,
      idFactory: (role) => `${role}_${++idCounter}`,
      now: () => 5000 + idCounter,
    });

    const sent = store.send('Cancel me');
    await flush();
    expect(abortedSignal).toBeInstanceOf(AbortSignal);
    expect(abortedSignal.aborted).toBe(false);
    expect(store.getSnapshot().messages[1].status).toBe(CHAT_STATUS.STREAMING);
    expect(store.getSnapshot().messages[1].content).toBe('partial answer');

    expect(store.cancel(sent.assistantMessage.id)).toBe(true);
    expect(abortedSignal.aborted).toBe(true);
    expect(store.getSnapshot().messages[1]).toMatchObject({
      status: CHAT_STATUS.ERROR,
      cancelled: true,
      error: 'Cancelled.',
      content: 'partial answer',
    });
    expect(store.getSnapshot().activeId).toBeNull();

    await flush();
    expect(store.getSnapshot().messages[1].status).toBe(CHAT_STATUS.ERROR);

    expect(store.retry(sent.assistantMessage.id)).toBe(true);
    expect(store.getSnapshot().messages[1].status).toBe(CHAT_STATUS.QUEUED);
    expect(store.getSnapshot().messages[1].content).toBe('');
    await flush();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().messages[1]).toMatchObject({
      status: CHAT_STATUS.DONE,
      content: 'Recovered reply',
    });
    expect(store.getSnapshot().messages[1].cancelled).toBeUndefined();
  });

  it('marks transport errors as error and allows retry', async () => {
    const storage = createMemoryStorage();
    let fail = true;
    const transport = vi.fn(async () => {
      if (fail) throw new Error('Upstream exploded');
      return { text: 'Second try works' };
    });
    let idCounter = 0;
    const store = createChatStore({
      storage,
      transport,
      idFactory: (role) => `${role}_${++idCounter}`,
    });

    const sent = store.send('Hello');
    await flush();
    expect(store.getSnapshot().messages[1]).toMatchObject({
      status: CHAT_STATUS.ERROR,
      error: 'Upstream exploded',
    });

    fail = false;
    expect(store.retry(sent.assistantMessage.id)).toBe(true);
    await flush();
    expect(store.getSnapshot().messages[1]).toMatchObject({
      status: CHAT_STATUS.DONE,
      content: 'Second try works',
    });
    // Retry must not duplicate the user's message.
    expect(store.getSnapshot().messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('caps persisted history and repairs interrupted statuses on reload', async () => {
    const storage = createMemoryStorage();
    const transport = vi.fn(async ({ prompt }) => ({ text: `reply to ${prompt}` }));
    let idCounter = 0;
    const store = createChatStore({
      storage,
      transport,
      maxMessages: 4,
      idFactory: (role) => `${role}_${++idCounter}`,
      now: () => 1000 + idCounter,
    });

    for (let i = 0; i < 5; i += 1) {
      store.send(`message ${i}`);
      await flush();
    }
    expect(store.getSnapshot().messages.length).toBeLessThanOrEqual(4);
    const persisted = JSON.parse(storage.getItem(CHAT_STORAGE_KEY));
    expect(persisted.messages.length).toBeLessThanOrEqual(4);

    const reloaded = createChatStore({ storage, transport, maxMessages: 4 });
    expect(reloaded.getSnapshot().messages.length).toBeLessThanOrEqual(4);

    // A request interrupted by app close reloads as error + retryable.
    storage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        messages: [
          { id: 'u1', role: 'user', content: 'Hi', status: 'done', createdAt: 1 },
          {
            id: 'a1',
            role: 'assistant',
            content: 'partial',
            status: 'streaming',
            createdAt: 2,
          },
        ],
      })
    );
    const loaded = loadChatHistory(storage, CHAT_STORAGE_KEY, CHAT_HISTORY_LIMIT, () => 10);
    expect(loaded[1]).toMatchObject({
      status: CHAT_STATUS.ERROR,
      cancelled: true,
      error: 'Interrupted before completion.',
      content: 'partial',
    });
  });
});

describe('Phase 2 — safe markdown rendering', () => {
  it('parses headings, lists, inline markup and fenced code blocks', () => {
    const markdown = [
      '# Title',
      '',
      'Hello **bold**, *em*, `inline` and ~~gone~~.',
      '',
      '- one',
      '- two',
      '',
      '```js',
      'const answer = 42;',
      '```',
    ].join('\n');

    const blocks = parseMarkdown(markdown);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'code',
    ]);
    expect(blocks[0].level).toBe(1);
    expect(blocks[2].ordered).toBe(false);
    expect(blocks[2].items).toHaveLength(2);

    const codeBlocks = extractCodeBlocks(markdown);
    expect(codeBlocks).toEqual([
      { index: 0, lang: 'js', code: 'const answer = 42;' },
    ]);

    // Streaming partial fences stay readable.
    const partial = extractCodeBlocks('Try this:\n\n```ts\nconst partial =');
    expect(partial[0]).toMatchObject({ lang: 'ts', code: 'const partial =' });
  });

  it('escapes raw HTML and blocks unsafe URL schemes', () => {
    const html = markdownToSafeHtml(
      [
        '<script>alert("xss")</script>',
        '',
        '<img src=x onerror="alert(1)">',
        '',
        '[bad](javascript:alert(1)) [data](data:text/html,<script>) [good](https://example.com/a)',
        '',
        '```html',
        '<b>not real html</b>',
        '```',
      ].join('\n')
    );

    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('href="data:');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('&lt;b&gt;not real html&lt;/b&gt;');
    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('data:text/html,hi')).toBe('');
    expect(sanitizeUrl('//evil.example')).toBe('');
    expect(sanitizeUrl('mailto:hello@example.com')).toBe('mailto:hello@example.com');
  });

  it('copies a code block through the clipboard helper', async () => {
    const writeText = vi.fn(async () => {});
    await expect(copyCodeBlock('const x = 1;', { writeText })).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('const x = 1;');
    await expect(copyCodeBlock('', { writeText })).resolves.toBe(false);
    await expect(copyCodeBlock('x', { writeText: async () => { throw new Error('no'); } })).resolves.toBe(false);
  });
});

describe('Phase 2 — worker SSE chat stream', () => {
  it('decodes split SSE frames, meta, deltas, DONE and error events', () => {
    let text = '';
    let meta = null;
    const decoder = createSseDecoder({
      onDelta: (delta) => {
        text += delta;
      },
      onMeta: (value) => {
        meta = value;
      },
    });

    decoder.push('event: meta\ndata: {"provider":"gemini"}\n\n');
    decoder.push('data: {"del');
    decoder.push('ta":"Hello "}\n\ndata: {"delta":"world"}\n\n');
    decoder.push('data: [DONE]\n\n');
    expect(meta).toEqual({ provider: 'gemini' });
    expect(text).toBe('Hello world');
    expect(decoder.isDone()).toBe(true);

    const errorDecoder = createSseDecoder({});
    expect(() =>
      errorDecoder.push('event: error\ndata: {"error":"Stream interrupted."}\n\n')
    ).toThrow('Stream interrupted.');
  });

  it('reads an SSE stream response and returns the assembled text', async () => {
    const chunks = [
      'event: meta\ndata: {"modelUsed":"gemini"}\n\n',
      'data: {"delta":"Hi "}\n\n',
      'data: {"delta":"there"}\n\n',
      'data: [DONE]\n\n',
    ];
    const encoder = new TextEncoder();
    let index = 0;
    const response = {
      body: {
        getReader() {
          return {
            async read() {
              if (index >= chunks.length) return { value: undefined, done: true };
              const value = encoder.encode(chunks[index]);
              index += 1;
              return { value, done: false };
            },
            async cancel() {},
            releaseLock() {},
          };
        },
      },
    };
    const deltas = [];
    const text = await readSseStream(response, {
      onDelta: (delta) => deltas.push(delta),
    });
    expect(text).toBe('Hi there');
    expect(deltas).toEqual(['Hi ', 'there']);
  });

  it('posts to /api/pet/chat with stream:true and consumes SSE deltas', async () => {
    const encoder = new TextEncoder();
    const frames = [
      'event: meta\ndata: {"provider":"gemini"}\n\n',
      'data: {"delta":"# Title\\n\\n"}\n\n',
      'data: {"delta":"Hello **world**"}\n\n',
      'data: [DONE]\n\n',
    ];
    const sseResponse = {
      ok: true,
      status: 200,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
      body: {
        getReader() {
          let i = 0;
          return {
            async read() {
              if (i >= frames.length) return { value: undefined, done: true };
              const value = encoder.encode(frames[i]);
              i += 1;
              return { value, done: false };
            },
            async cancel() {},
            releaseLock() {},
          };
        },
      },
    };
    const fetchImpl = vi.fn(async () => sseResponse);
    const deltas = [];
    const result = await streamChatCompletion({
      messages: [
        { id: 'u1', role: 'user', content: 'Earlier question', status: 'done' },
        { id: 'a1', role: 'assistant', content: 'Earlier answer', status: 'done' },
        { id: 'u2', role: 'user', content: 'Current question', status: 'done' },
      ],
      prompt: 'Current question',
      petName: 'Pixo',
      vibe: 'bestie',
      onDelta: (delta) => deltas.push(delta),
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toContain('/api/pet/chat');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.stream).toBe(true);
    expect(body.petName).toBe('Pixo');
    expect(body.taskType).toBe('chat');
    expect(body.prompt).toContain('Earlier answer');
    expect(body.prompt).toContain('Current question');
    expect(result.streamed).toBe(true);
    expect(result.meta).toEqual({ provider: 'gemini' });
    expect(result.text).toBe('# Title\n\nHello **world**');
    expect(deltas).toEqual(['# Title\n\n', 'Hello **world**']);
  });

  it('handles JSON fallback responses and HTTP errors', async () => {
    const jsonFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ text: 'Plain fallback reply' }),
    }));
    const jsonResult = await streamChatCompletion({
      prompt: 'Hello',
      fetchImpl: jsonFetch,
    });
    expect(jsonResult).toMatchObject({ text: 'Plain fallback reply', streamed: false });

    const errorFetch = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: 'Slow down' }),
    }));
    await expect(
      streamChatCompletion({ prompt: 'Hello', fetchImpl: errorFetch })
    ).rejects.toMatchObject({ message: 'Slow down', status: 429 });
  });

  it('builds a capped prompt from recent history only', () => {
    const prompt = buildChatPrompt(
      [
        { role: 'user', content: 'old question', status: 'done' },
        { role: 'assistant', content: 'failed reply', status: 'error' },
        { role: 'user', content: 'new question', status: 'done' },
      ],
      'new question',
      500
    );
    expect(prompt).toContain('User: old question');
    expect(prompt).not.toContain('failed reply');
    expect(prompt).toContain('User: new question');
    expect(prompt.endsWith('Assistant:')).toBe(true);
  });
});
