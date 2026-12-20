// STASH UI: view, delete, export, and clear local memories.
// This is the mandatory user-control panel for the local memory system.
// Zero cloud dependency — all operations hit the local SQLite file.

import { useState, useEffect, useCallback } from 'react';
import {
  Search, Trash2, Download, Eye, Slash, Inspector,
  FileText, Clock, Wrench, Tag, ChevronDown, ChevronUp, X, AlertTriangle
} from 'lucide-react';
import { useMemoryStore } from '../state/memoryStore';
import { autoExtractFactFromAction, injectMemoryPrompt } from '../state/memoryStore';

export function MemoryStash({ onClose }) {
  const [activeTab, setActiveTab] = useState('facts');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [promptResult, setPromptResult] = useState('');
  const [promptLoading, setPromptLoading] = useState(false);
  const [exportData, setExportData] = useState(null);
  const [exporting, setExporting] = useState(false);

  const store = useMemoryStore();

  // Load initial data (handled by the hook's useEffect)

  const handleSearch = useCallback(async () => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const result = await store.onSearch(searchQuery, 20);
      setSearchResults(result.hits || []);
    } catch (err) {
      console.error('Memory search failed:', err);
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }, [searchQuery]);

  const handleDeleteFact = useCallback(async (id) => {
    if (!window.confirm('Delete this fact?')) return;
    await store.onDeleteFact(id);
  }, []);

  const handleDeleteEpisode = useCallback(async (id) => {
    if (!window.confirm('Delete this episode?')) return;
    await store.onDeleteEpisode(id);
  }, []);

  const handleDeleteOutcome = useCallback(async (id) => {
    if (!window.confirm('Delete this tool outcome?')) return;
    await store.onDeleteOutcome(id);
  }, []);

  const handleClearAll = useCallback(async () => {
    if (!window.confirm('Clear ALL local memory? This cannot be undone.')) return;
    await store.onClearAll();
  }, []);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const result = await store.onExport();
      if (result.export) {
        const json = JSON.stringify(result.export, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pixo_memory_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setExportData({ success: true, size: json.length });
      }
    } catch (err) {
      console.error('Export failed:', err);
      setExportData({ success: false, error: String(err) });
    } finally {
      setExporting(false);
    }
  }, []);

  const handleInjectPrompt = useCallback(async () => {
    if (!searchQuery.trim()) return;
    setPromptLoading(true);
    try {
      const result = await store.onBuildPrompt(searchQuery, 10);
      setPromptResult(result.prompt || '(no relevant memory)');
    } catch (err) {
      setPromptResult(`Error: ${err}`);
    } finally {
      setPromptLoading(false);
    }
  }, [searchQuery]);

  const formatTime = (ms) => {
    if (!ms) return 'unknown';
    const d = new Date(ms);
    return d.toLocaleString();
  };

  const renderFact = (fact) => (
    <div key={fact.id} className="mem-fact border border-gray-200 rounded-lg p-3 bg-white hover:bg-gray-50 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
            <Tag className="w-3.5 h-3.5" />
            <span className="font-medium text-gray-700">{fact.kind}</span>
            <span className="text-gray-400">/</span>
            <span className="text-gray-500">{fact.slot}</span>
            <span className="text-gray-400">/</span>
            <span className="text-gray-500">{fact.value}</span>
          </div>
          <p className="text-sm text-gray-800 break-words">{fact.text}</p>
          <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
            <span>Importance: {fact.importance}/100</span>
            <span>Confidence: {fact.confidence}/100</span>
            <span>Updated: {formatTime(fact.updated_ms)}</span>
          </div>
        </div>
        <button
          onClick={() => handleDeleteFact(fact.id)}
          className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors"
          title="Delete fact"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  const renderEpisode = (ep) => (
    <div key={ep.id} className="mem-episode border border-gray-200 rounded-lg p-3 bg-white hover:bg-gray-50 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
            <Wrench className="w-3.5 h-3.5" />
            <span className="font-medium text-gray-700">{ep.verb}</span>
            <span className={`px-1.5 py-0.5 rounded text-xs ${ep.ok ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
              {ep.ok ? 'success' : 'failed'}
            </span>
          </div>
          <p className="text-sm text-gray-800 break-words">
            <span className="text-gray-500">Query: </span>{ep.query}
            <span className="block mt-0.5 text-gray-500">Result: </span>{ep.result}
          </p>
          <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
            <span>Took: {ep.ms}ms</span>
            <span>At: {formatTime(ep.created_ms)}</span>
          </div>
        </div>
        <button
          onClick={() => handleDeleteEpisode(ep.id)}
          className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors"
          title="Delete episode"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  const renderOutcome = (out) => (
    <div key={out.id} className="mem-outcome border border-gray-200 rounded-lg p-3 bg-white hover:bg-gray-50 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
            <Eye className="w-3.5 h-3.5" />
            <span className="font-medium text-gray-700">{out.tool}</span>
            <span className={`px-1.5 py-0.5 rounded text-xs ${out.successful ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
              {out.successful ? 'success' : 'failed'}
            </span>
            <span className="text-gray-400">× {out.count}</span>
          </div>
          <p className="text-sm text-gray-800 break-words">
            <span className="text-gray-500">Query: </span>{out.query}
            <span className="block mt-0.5 text-gray-500">Answer: </span>{out.answer}
          </p>
          <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
            <span>Last: {formatTime(out.last_ms)}</span>
            <span>Created: {formatTime(out.created_ms)}</span>
          </div>
        </div>
        <button
          onClick={() => handleDeleteOutcome(out.id)}
          className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors"
          title="Delete outcome"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  const renderSearchHit = (hit) => (
    <div key={hit.id} className="mem-hit border border-gray-200 rounded-lg p-3 bg-white hover:bg-gray-50 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 text-xs text-gray-500 mb-1">
            <Inspector className="w-3.5 h-3.5" />
            <span className="font-medium text-gray-700">{hit.kind}</span>
            {hit.slot && <><span className="text-gray-400">/</span><span className="text-gray-500">{hit.slot}</span></>}
          </div>
          <p className="text-sm text-gray-800 break-words">{hit.text}</p>
          <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
            <span>Score: {hit.score.toFixed(0)}</span>
            <span>Updated: {formatTime(hit.updated_ms)}</span>
          </div>
        </div>
      </div>
    </div>
  );

  const renderPrompt = () => (
    <div className="mem-prompt border border-blue-200 rounded-lg p-3 bg-blue-50">
      <div className="flex items-center gap-2 text-xs text-blue-700 font-medium mb-2">
        <Search className="w-3.5 h-3.5" />
        <span>INJECTED MEMORY PROMPT</span>
      </div>
      <pre className="text-sm text-gray-700 whitespace-pre-wrap font-mono bg-white rounded p-2 border border-blue-100 max-h-48 overflow-y-auto">
        {promptResult}
      </pre>
    </div>
  );

  return (
    <div className="mem-stash fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="mem-stash-panel w-full max-w-3xl max-h-[90vh] bg-white rounded-xl shadow-2xl border border-gray-200 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
              <Inspector className="w-5 h-5 text-gray-500" />
              Memory STASH
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Local memory — zero cloud dependency
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { setActiveTab('facts'); store.loadAll(); }}
              className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${activeTab === 'facts' ? 'bg-gray-100 border-gray-300 text-gray-900' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
            >
              Facts
            </button>
            <button
              onClick={() => { setActiveTab('episodes'); store.loadAll(); }}
              className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${activeTab === 'episodes' ? 'bg-gray-100 border-gray-300 text-gray-900' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
            >
              Episodes
            </button>
            <button
              onClick={() => { setActiveTab('outcomes'); store.loadAll(); }}
              className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${activeTab === 'outcomes' ? 'bg-gray-100 border-gray-300 text-gray-900' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
            >
              Outcomes
            </button>
            <button
              onClick={() => { setActiveTab('search'); }}
              className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${activeTab === 'search' ? 'bg-gray-100 border-gray-300 text-gray-900' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
            >
              Search
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors ml-2"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === 'facts' && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-medium text-gray-700">
                  Facts ({store.facts.length})
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleExport}
                    disabled={exporting}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded transition-colors disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {exporting ? 'Exporting...' : 'Export JSON'}
                  </button>
                  <button
                    onClick={handleClearAll}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear All
                  </button>
                </div>
              </div>
              {store.loading ? (
                <div className="text-center text-gray-400 text-sm py-8">Loading memory...</div>
              ) : store.error ? (
                <div className="text-center text-red-500 text-sm py-8">Error: {store.error}</div>
              ) : store.facts.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-8 border border-dashed border-gray-200 rounded-lg">
                  <FileText className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                  <p>No facts stored yet.</p>
                  <p className="text-xs mt-1">Facts are auto-extracted from successful local actions.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {store.facts.map(renderFact)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'episodes' && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-medium text-gray-700">
                  Episodes ({store.episodes.length})
                </h3>
                <button
                  onClick={handleClearAll}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              </div>
              {store.loading ? (
                <div className="text-center text-gray-400 text-sm py-8">Loading...</div>
              ) : store.error ? (
                <div className="text-center text-red-500 text-sm py-8">Error: {store.error}</div>
              ) : store.episodes.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-8 border border-dashed border-gray-200 rounded-lg">
                  <Clock className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                  <p>No episodes recorded yet.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {store.episodes.map(renderEpisode)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'outcomes' && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-medium text-gray-700">
                  Tool Outcomes ({store.outcomes.length})
                </h3>
                <button
                  onClick={handleClearAll}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-red-600 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              </div>
              {store.loading ? (
                <div className="text-center text-gray-400 text-sm py-8">Loading...</div>
              ) : store.error ? (
                <div className="text-center text-red-500 text-sm py-8">Error: {store.error}</div>
              ) : store.outcomes.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-8 border border-dashed border-gray-200 rounded-lg">
                  <Wrench className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                  <p>No tool outcomes recorded yet.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {store.outcomes.map(renderOutcome)}
                </div>
              )}
            </div>
          )}

          {activeTab === 'search' && (
            <div>
              <div className="mb-3">
                <div className="flex items-center gap-2">
                  <div className="flex-1 relative">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                      placeholder="Search memory (facts, episodes, outcomes)..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-300"
                    />
                  </div>
                  <button
                    onClick={handleSearch}
                    disabled={searching || !searchQuery.trim()}
                    className="px-3 py-2 text-xs bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {searching ? 'Searching...' : 'Search'}
                  </button>
                </div>
                <div className="flex items-center gap-2 mt-2">
                  <button
                    onClick={handleInjectPrompt}
                    disabled={promptLoading || !searchQuery.trim()}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors disabled:opacity-50"
                  >
                    <Slash className="w-3.5 h-3.5" />
                    {promptLoading ? 'Building prompt...' : 'Inject as prompt'}
                  </button>
                  <span className="text-xs text-gray-400">
                    (prepares a memory blob for the next LLM call)
                  </span>
                </div>
              </div>

              {searchResults.length > 0 && (
                <div className="mb-3 p-2 bg-gray-100 rounded-lg">
                  <span className="text-xs text-gray-500">
                    {searchResults.length} hit{h.searchResults.length !== 1 ? 's' : ''} for "{searchQuery}"
                  </span>
                </div>
              )}

              {searchResults.length === 0 && searchQuery.trim() && !searching ? (
                <div className="text-center text-gray-400 text-sm py-8 border border-dashed border-gray-200 rounded-lg">
                  <p>No results for "{searchQuery}"</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {searchResults.map(renderSearchHit)}
                </div>
              )}

              {promptResult && (
                <div className="mt-4">
                  {renderPrompt()}
                  <button
                    onClick={() => setPromptResult('')}
                    className="mt-2 text-xs text-gray-400 hover:text-gray-600"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-3 border-t border-gray-200 bg-gray-50 rounded-b-xl">
          <div className="flex items-center gap-3 text-xs text-gray-500">
            <span className="flex items-center gap-1">
              <Tag className="w-3 h-3" />
              {store.facts.length} facts
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {store.episodes.length} episodes
            </span>
            <span className="flex items-center gap-1">
              <Wrench className="w-3 h-3" />
              {store.outcomes.length} outcomes
            </span>
            {store.getMemoryPath() && (
              <span className="flex items-center gap-1 text-gray-400">
                <Eye className="w-3 h-3" />
                {store.getMemoryPath()}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                handleExport();
              }}
              className="text-xs text-blue-600 hover:text-blue-700"
            >
              Export all
            </a>
            <span className="text-gray-300">|</span>
            <button
              onClick={onClose}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
