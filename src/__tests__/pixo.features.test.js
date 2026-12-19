import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { activateProLicense, clearProState, isPro, loadProState } from '../state/usageStore';
import { matchFileCommand } from '../utils/localRouter';
import { panicClean, readActiveScreenText, searchUserFiles } from '../desktop/tauriBridge';
import { runAiRoute } from '../utils/aiClient';

describe('PIXO feature suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearProState();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearMocks();
  });

  it('normalizes local find queries for TO_IBM variants', async () => {
    const seen = [];
    mockIPC((cmd, args) => {
      if (cmd === 'search_user_files') {
        seen.push(args?.query);
        return [{ name: 'TO_IBM', path: 'D:\\TO_IBM', folder: 'D:', ext: '', sizeBytes: 0, modifiedMs: 1 }];
      }
      return null;
    });

    for (const query of ['TO_IBM', 'to_ibm', 'to ibm']) {
      const route = matchFileCommand(`find ${query}`);
      expect(route).not.toBeNull();
      expect(route.query).toBe(query);
      const res = await searchUserFiles(route.query);
      expect(res.files).toHaveLength(1);
      expect(res.files[0].name).toBe('TO_IBM');
    }

    expect(seen).toEqual(['TO_IBM', 'to_ibm', 'to ibm']);
  });

  it('unlocks Pro via creator master key without Dodo Payments', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Dodo Payments should not be called');
    });

    const res = await activateProLicense('  kashi-creator-2026  '.toUpperCase().replace('KASHI', 'KASHI'));
    // The real key check is case-insensitive after trim; use exact canonical key.
    const realRes = await activateProLicense('KASHI-CREATOR-2026');
    expect(realRes.ok).toBe(true);
    expect(realRes.pro.active).toBe(true);
    expect(realRes.pro.tier).toBe('pro');
    expect(realRes.pro.plan).toBe('creator_lifetime');

    const stored = JSON.parse(window.localStorage.getItem('deskpet_pro_v1'));
    expect(stored.active).toBe(true);
    expect(stored.plan).toBe('creator_lifetime');

    expect(isPro()).toBe(true);
    expect(loadProState().active).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('toggles Pro off and on for /creator-style testing', () => {
    activateProLicense('KASHI-CREATOR-2026');
    expect(isPro()).toBe(true);
    clearProState();
    expect(isPro()).toBe(false);
    activateProLicense('KASHI-CREATOR-2026');
    expect(isPro()).toBe(true);
  });

  it('runs panic clean locally without Worker API calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Worker should not be called');
    });

    mockIPC((cmd) => {
      if (cmd === 'panic_clean') {
        return { ok: true, movedCount: 3, moves: [{ from: 'a', to: 'b' }], summary: 'done', detail: '' };
      }
      return null;
    });

    const res = await panicClean();
    expect(res.ok).toBe(true);
    expect(res.movedCount).toBe(3);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads screen text locally without Worker API calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Worker should not be called');
    });

    mockIPC((cmd) => {
      if (cmd === 'read_active_screen_text') {
        return { text: 'local screen text', source: 'clipboard', windowTitle: 'Doc', appName: 'App', truncated: false, isMultiPagePdf: false };
      }
      return null;
    });

    const res = await readActiveScreenText();
    expect(res.text).toBe('local screen text');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns a direct answer from /ai/route in one call', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ type: 'answer', reply: 'Hello from PIXO' }),
    });

    const route = await runAiRoute({ prompt: 'What is PIXO?', petName: 'Pixo', vibe: 'bestie' });
    expect(route.type).toBe('answer');
    expect(route.reply).toBe('Hello from PIXO');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('returns a multi-step plan from /ai/route', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        type: 'plan',
        steps: [
          { tool: 'find_file', arg: 'TO_IBM' },
          { tool: 'read_file', arg: 'D:\\TO_IBM' },
        ],
        followUpPrompt: 'Summarize the file',
      }),
    });

    const route = await runAiRoute({ prompt: 'find TO_IBM and summarize the pdf inside', petName: 'Pixo', vibe: 'bestie' });
    expect(route.type).toBe('plan');
    expect(route.steps).toHaveLength(2);
    expect(route.steps[0].tool).toBe('find_file');
    expect(route.followUpPrompt).toBe('Summarize the file');
  });

  it('handles router timeout errors without hanging', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    });

    await expect(runAiRoute({ prompt: 'hello', petName: 'Pixo', vibe: 'bestie' })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('handles router HTTP errors with a message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Planner exploded' }),
    });

    await expect(runAiRoute({ prompt: 'hello', petName: 'Pixo', vibe: 'bestie' })).rejects.toThrow('Planner exploded');
  });
});
