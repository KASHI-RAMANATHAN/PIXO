import { beforeEach, describe, expect, it } from 'vitest';
import {
  classifyIntent,
  isHighConfidenceLocal,
  resolveLocalRoute,
  correctQuery,
  LOCAL_CONFIDENCE_THRESHOLD,
} from '../utils/intentClassifier';
import {
  recordRouting,
  recordLocalModelUse,
  loadRoutingStats,
  summarizeRoutingStats,
  resetRoutingStats,
  exportRoutingStatsJSON,
} from '../state/routingStats';
import {
  setCachedRouteAnswer,
  getCachedRouteAnswer,
  clearRouteCache,
} from '../utils/responseCache';
import { salienceGateCall, buildSkipMessage } from '../utils/salienceGate';

describe('Phase A - Free Mode solidification', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearRouteCache();
  });

  describe('local intent classifier', () => {
    it('resolves "open code" as a local app route, not a web URL', () => {
      const intent = classifyIntent('open code');
      expect(isHighConfidenceLocal(intent)).toBe(true);
      expect(intent.intent).toBe('open');
      const route = resolveLocalRoute(intent);
      expect(route).toEqual({ type: 'open_app', app: 'code', label: 'code' });
    });

    it('resolves a bare app alias locally', () => {
      const intent = classifyIntent('youtube');
      expect(isHighConfidenceLocal(intent)).toBe(true);
      const route = resolveLocalRoute(intent);
      expect(route).toEqual({ type: 'open_web', url: 'https://www.youtube.com', label: 'youtube' });
    });

    it('fixes adjacent transposition typos', () => {
      expect(correctQuery('opne code')).toBe('open code');
      expect(correctQuery('saerch for cats')).toBe('search for cats');
      const intent = classifyIntent('opne code');
      expect(isHighConfidenceLocal(intent)).toBe(true);
      expect(resolveLocalRoute(intent)).toEqual({ type: 'open_app', app: 'code', label: 'code' });
    });

    it('keeps "search for X" as a local web search after typo fix', () => {
      const intent = classifyIntent('saerch for tom hollnand');
      expect(intent.intent).toBe('web');
      expect(isHighConfidenceLocal(intent)).toBe(true);
      expect(intent.corrections).toEqual([{ from: 'saerch', to: 'search', position: 0 }]);
      const route = resolveLocalRoute(intent);
      expect(route.type).toBe('local_web');
      expect(route.query).toBe('search tom hollnand');
    });

    it('does not treat a compound AI request as a local command', () => {
      const intent = classifyIntent('open notepad and write a poem');
      expect(isHighConfidenceLocal(intent)).toBe(false);
    });

    it('keeps questions on the AI path', () => {
      const intent = classifyIntent('explain how to center a div');
      expect(isHighConfidenceLocal(intent)).toBe(false);
    });

    it('resolves find/open file and utility commands locally', () => {
      const findIntent = classifyIntent('find report.pdf');
      expect(isHighConfidenceLocal(findIntent)).toBe(true);
      expect(resolveLocalRoute(findIntent)).toEqual({ type: 'find_file', query: 'report.pdf', label: 'report.pdf' });

      const coffeeIntent = classifyIntent('coffee');
      expect(isHighConfidenceLocal(coffeeIntent)).toBe(true);
      expect(resolveLocalRoute(coffeeIntent)).toEqual({ type: 'coffee', enabled: null });
    });

    it('exposes the tightened confidence threshold', () => {
      expect(LOCAL_CONFIDENCE_THRESHOLD).toBe(50);
    });
  });

  describe('privacy-first routing stats', () => {
    it('tracks outcomes and local model uses separately', () => {
      recordRouting('local');
      recordRouting('cache');
      recordRouting('freeCascade');
      recordRouting('escalated');
      recordRouting('unknown-kind');
      recordLocalModelUse('chat');
      const stats = loadRoutingStats();
      expect(stats.total).toBe(4);
      expect(stats.local).toBe(1);
      expect(stats.cache).toBe(1);
      expect(stats.freeCascade).toBe(1);
      expect(stats.escalated).toBe(1);
      expect(stats.localModelUses).toBe(1);
      const summary = summarizeRoutingStats(stats);
      expect(summary.fullyLocalPercent).toBe(50);
      expect(summary.localPercent).toBe(25);
    });

    it('resets counters and exports JSON without query text', () => {
      recordRouting('local');
      const exported = JSON.parse(exportRoutingStatsJSON());
      expect(exported.stats.local).toBe(1);
      expect(JSON.stringify(exported)).not.toContain('http');
      const reset = resetRoutingStats();
      expect(reset.total).toBe(0);
    });
  });

  describe('local response cache', () => {
    it('stores and returns plain answers, ignoring very short queries', () => {
      expect(getCachedRouteAnswer('hi')).toBeNull();
      setCachedRouteAnswer('how do I focus better', { type: 'answer', reply: 'Use Locked In mode.' });
      const hit = getCachedRouteAnswer('How do I   focus better');
      expect(hit).toEqual({ reply: 'Use Locked In mode.', ts: expect.any(Number), type: 'answer' });
      clearRouteCache();
      expect(getCachedRouteAnswer('how do I focus better')).toBeNull();
    });
  });

  describe('salience gate local fallbacks', () => {
    it('returns a cached answer with zero cloud calls', async () => {
      setCachedRouteAnswer('what is the best keyboard shortcut', { type: 'answer', reply: 'Try Ctrl+Shift+P.' });
      const res = await salienceGateCall({ query: 'what is the best keyboard shortcut' });
      expect(res.called).toBe(false);
      expect(res.usedCache).toBe(true);
      expect(res.source).toBe('cache');
      expect(res.result.reply).toBe('Try Ctrl+Shift+P.');
      expect(loadRoutingStats().cache).toBe(1);
    });

    it('has an honest rate-limit message', () => {
      const msg = buildSkipMessage('rate_limited');
      expect(msg.headline.toLowerCase()).toContain('busy');
      expect(msg.badge).toContain('LOCAL');
    });
  });
});
