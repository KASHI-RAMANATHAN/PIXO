// Online AI panel: provider info, token measurement and privacy-first local counters.
// Thin UI: logic lives in state/tokenMeter.js and state/routingStats.js.
// PIXO uses online LLMs only (Gemini primary, Groq fallback, OpenRouter fallback).

import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Trash2 } from 'lucide-react';
import {
  loadRoutingStats,
  summarizeRoutingStats,
  exportRoutingStatsJSON,
  resetRoutingStats,
} from '../state/routingStats';
import {
  loadTokenMeter,
  resetTokenMeter,
} from '../state/tokenMeter';

function pctBar(value, color) {
  return (
    <div style={{ height: 6, background: '#E2E8F0', borderRadius: 4, overflow: 'hidden', marginTop: 4 }}>
      <div style={{ width: `${Math.max(0, Math.min(100, value))}%`, height: '100%', background: color }} />
    </div>
  );
}

export function FreeModePanel() {
  const [stats, setStats] = useState(() => summarizeRoutingStats(loadRoutingStats()));
  const [meter, setMeter] = useState(() => loadTokenMeter());
  const [savedNote, setSavedNote] = useState('');

  const refresh = useCallback(() => {
    setStats(summarizeRoutingStats(loadRoutingStats()));
    setMeter(loadTokenMeter());
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const handleExport = () => {
    const json = exportRoutingStatsJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixo_online_ai_stats_${stats.date}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleReset = () => {
    if (!window.confirm("Reset today's local routing counters and token meter? This cannot be undone.")) return;
    setStats(summarizeRoutingStats(resetRoutingStats()));
    setMeter(resetTokenMeter());
    setSavedNote('Counters reset for today.');
  };

  return (
    <>
      <div className="dp-settings-card">
        <div className="dp-settings-head">
          <span className="dp-label">Online AI Agent</span>
          <span className="dp-local-badge">{(typeof navigator !== 'undefined' && navigator.onLine === false) ? 'OFFLINE' : 'ONLINE'}</span>
        </div>
        <span className="dp-inline-note">
          Every new request goes through an online LLM. Provider order: Gemini, then Groq, then OpenRouter.
          No local LLM is used. API keys stay on the server (or in your optional BYOK key).
        </span>
        <span className="dp-inline-note" style={{ marginTop: 6 }}>
          Tokens today: {meter.totalTokens.toLocaleString()} ({meter.inputTokens.toLocaleString()} in / {meter.outputTokens.toLocaleString()} out)
          {' · '}calls: {meter.calls}
          {' · '}{meter.actualCalls} measured by provider, {meter.estimatedCalls} estimated.
        </span>
        {savedNote && <span className="dp-inline-note dp-inline-note--ok" style={{ marginTop: 6 }}>{savedNote}</span>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
          <button type="button" className="dp-btn dp-btn--sm" onClick={refresh}>
            <RefreshCw size={12} /> Refresh
          </button>
          <button type="button" className="dp-btn dp-btn--sm" onClick={handleExport}>
            <Download size={12} /> Export local stats
          </button>
          <button type="button" className="dp-btn dp-btn--sm dp-btn--danger" onClick={handleReset}>
            <Trash2 size={12} /> Reset today
          </button>
        </div>
      </div>

      <div className="dp-settings-card">
        <div className="dp-settings-head">
          <span className="dp-label">Today&apos;s Request Routing</span>
          <span className="dp-local-badge">{stats.total} total</span>
        </div>
        <span className="dp-inline-note">
          Local counters only. No queries, prompts or file contents are stored or uploaded.
        </span>
        <div style={{ marginTop: 8 }}>
          <div className="dp-settings-head">
            <span className="dp-inline-note">Online free cascade</span>
            <span className="dp-inline-note">{stats.freeCascade} ({stats.freeCascadePercent}%)</span>
          </div>
          {pctBar(stats.freeCascadePercent, '#38BDF8')}
          <div className="dp-settings-head" style={{ marginTop: 8 }}>
            <span className="dp-inline-note">BYOK / Pro escalation</span>
            <span className="dp-inline-note">{stats.escalated} ({stats.escalatedPercent}%)</span>
          </div>
          {pctBar(stats.escalatedPercent, '#A78BFA')}
          <div className="dp-settings-head" style={{ marginTop: 8 }}>
            <span className="dp-inline-note">Cached replies</span>
            <span className="dp-inline-note">{stats.cache} ({stats.cachePercent}%)</span>
          </div>
          {pctBar(stats.cachePercent, '#34D399')}
          <div className="dp-settings-head" style={{ marginTop: 8 }}>
            <span className="dp-inline-note">Legacy local tool actions</span>
            <span className="dp-inline-note">{stats.local} ({stats.localPercent}%)</span>
          </div>
          {pctBar(stats.localPercent, '#FBBF24')}
        </div>
      </div>
    </>
  );
}
