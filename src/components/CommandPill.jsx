import React, { useState, useEffect, useRef } from 'react';
import { PetSprite } from './PetSprite';
import { CodeBuilder } from './CodeBuilder';
import { ChatTab } from './ChatTab';
import { FreeModePanel } from './FreeModePanel';
import { PET_TYPES, VIBE_OPTIONS } from '../state/petConfig';
import { FREE_DAILY_TOKEN_LIMIT, formatTokens } from '../state/usageStore';
import { PIXEL_PROPS, XP_INTERVAL_MS } from '../state/xpStore';
import { isSafeHttpUrl } from '../desktop/tauriBridge';
import { normalizeTag } from '../desktop/pocketStash';
import { CLIPBOARD_SAMPLES } from '../desktop/clipboardWatcher';
import { PixelPropIcon } from './DeskProps';
import { EyedropperButton } from './OsSuperpowersLayer';
import { ProGateModal } from './ProGateModal';

function formatTimer(totalSec) {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function CommandPill({
  pillRef,
  inputRef,
  style,
  petConfig,
  onUpdateConfig,
  petState,
  activeTab,
  onChangeTab,
  onClose,
  command,
  onChangeCommand,
  onSubmitCommand,
  isBusy,
  result,
  onCopyText,
  chat,
  onOpenLink,
  lastCleanUndo,
  onPanicClean,
  onUndoPanicClean,
  focusActive,
  focusSecondsLeft,
  focusStreakCount,
  onToggleLockedIn,
  onTldrScreen,
  vibeSyncActive,
  mediaStatus,
  audioVolumes,
  soundActive,
  onToggleVibeSync,
  onToggleAudioChannel,
  onChangeVolume,
  stash,
  manualNote,
  onChangeManualNote,
  onAddManualStash,
  onRemoveStash,
  onOpenSafeUrl,
  onSummarizeStash,
  onOpenMemoryStash,
  onTestDevSample,
  onRunDevMacro,
  pendingConfirm,
  onConfirmTool,
  onCancelConfirm,
  clipboardTool,
  onCheckClipboard,
  onApplyClipboardTool,
  onDismissClipboardTool,
  onOpenFile,
  onRevealFile,
  usage,
  proState,
  byokState,
  upgradePrompt,
  onDismissUpgrade,
  onOpenProActivation,
  onRequestProUpgrade,
  onTriggerProFeature,
  onActivateLicense,
  onDeactivateLicense,
  onSaveByok,
  onClearByok,
  licenseInputRef,
  buildUsage,
  tokenUsage,
  onUpdateTokenUsage,
  onConsumeFreeBuild,
  onRefreshBuildUsage,
  onStartCoding,
  onUpdateCodingProgress,
  onFinishCoding,
  onStopCoding,
  onFixCode,
  onReadScreen,
  onAiExplainPage,
  onOpenNotePreview,
  targetRole,
  onChangeTargetRole,
  activeFilePath,
  onChangeActiveFilePath,
  onWriteFixToFile,
  onInsertIntoVscode,
  xpState,
  onBuyOrToggleProp,
  keepAwake,
  onToggleKeepAwake,
  onPickColor,
  onComparePricing,
  isOffline,
  isTauri,
}) {
  const [devPackExpanded, setDevPackExpanded] = useState(Boolean(petConfig.devPackEnabled));
  const [byokExpanded, setByokExpanded] = useState(Boolean(byokState?.active));

  // Routines state
  const [routines, setRoutines] = useState([]);
  const [routineName, setRoutineName] = useState('');
  const [routineSchedule, setRoutineSchedule] = useState('every_day_9am');
  const [routinePrompt, setRoutinePrompt] = useState('');
  const [routineCheckInterval, setRoutineCheckInterval] = useState(null);
  const [licenseInput, setLicenseInput] = useState('');
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [licenseMsg, setLicenseMsg] = useState({ kind: '', text: '' });
  const [byokInput, setByokInput] = useState('');
  const [byokProvider, setByokProvider] = useState(
    byokState?.provider === 'openrouter'
      ? 'openrouter'
      : byokState?.provider === 'groq'
        ? 'groq'
        : 'gemini'
  );
  const [byokMsg, setByokMsg] = useState('');
  const [roleRowOpen, setRoleRowOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [lastMenuTab, setLastMenuTab] = useState(activeTab !== 'chat' ? activeTab : 'home');
  const chatTabRef = useRef(null);
  const menuTabRef = useRef(null);
  const menuListRef = useRef(null);

  const menuItems = [
    { id: 'home', label: 'Home' },
    { id: 'build', label: 'Build' },
    { id: 'stash', label: `Stash${stash.length ? ` (${stash.length})` : ''}` },
    { id: 'settings', label: 'Settings' },
  ];

  useEffect(() => {
    if (activeTab !== 'chat') setLastMenuTab(activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event) => {
      const target = event.target;
      if (menuListRef.current?.contains(target)) return;
      if (menuTabRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  // Keep keyboard focus inside the open pill (focus trap).
  useEffect(() => {
    const pill = pillRef?.current;
    if (!pill) return undefined;
    const getFocusable = () =>
      Array.from(
        pill.querySelectorAll(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter(
        (el) =>
          !el.hasAttribute('hidden') &&
          el.getAttribute('aria-hidden') !== 'true' &&
          el.getAttribute('role') !== 'menuitemradio'
      );

    const onKeyDown = (event) => {
      if (event.key !== 'Tab') return;
      const items = getFocusable();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !pill.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !pill.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    pill.addEventListener('keydown', onKeyDown);
    return () => pill.removeEventListener('keydown', onKeyDown);
  }, [pillRef]);

  const focusMenuItem = (id) => {
    window.setTimeout(() => {
      const item = menuListRef.current?.querySelector(`[data-menu-id="${id}"]`);
      if (item) item.focus();
    }, 0);
  };

  const openMenuDropdown = () => {
    if (activeTab === 'chat') {
      onChangeTab(lastMenuTab);
      setMenuOpen(true);
      focusMenuItem(lastMenuTab);
      return;
    }
    setMenuOpen(true);
    focusMenuItem(activeTab);
  };

  const handleMenuTabClick = () => {
    if (menuOpen) {
      setMenuOpen(false);
      menuTabRef.current?.focus();
      return;
    }
    openMenuDropdown();
  };

  const handleTopTabKeyDown = (event, id) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (id === 'chat') {
        if (activeTab === 'chat') onChangeTab(lastMenuTab);
        setMenuOpen(false);
        menuTabRef.current?.focus();
      } else {
        setMenuOpen(false);
        onChangeTab('chat');
        chatTabRef.current?.focus();
      }
      return;
    }
    if (id === 'menu' && event.key === 'ArrowDown') {
      event.preventDefault();
      openMenuDropdown();
    }
  };

  const selectMenuScreen = (id) => {
    setMenuOpen(false);
    onChangeTab(id);
    window.setTimeout(() => menuTabRef.current?.focus(), 0);
  };

  const handleMenuListKeyDown = (event) => {
    const items = Array.from(
      menuListRef.current?.querySelectorAll('[role="menuitemradio"]') || []
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
      menuTabRef.current?.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex =
        currentIndex < 0
          ? 0
          : (currentIndex + delta + items.length) % items.length;
      items[nextIndex].focus();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus();
      return;
    }
    if (event.key === 'Tab') {
      setMenuOpen(false);
    }
  };

  const isUnlimited = Boolean(proState?.active || byokState?.active);
  const showRoleRow = roleRowOpen || Boolean(result?.isResume) || Boolean(String(targetRole || '').trim());
  const tokenLimit = tokenUsage?.limit ?? FREE_DAILY_TOKEN_LIMIT;
  const remainingTokens = tokenUsage?.remaining ?? tokenLimit;
  const fuelPct = isUnlimited ? 100 : (tokenUsage?.percentRemaining ?? 100);

  const toggleDevPack = () => {
    const next = !devPackExpanded;
    setDevPackExpanded(next);
    onUpdateConfig({ devPackEnabled: next });
  };

  const handleLicenseSubmit = async (e) => {
    e.preventDefault();
    if (!licenseInput.trim() || licenseBusy) return;
    setLicenseBusy(true);
    setLicenseMsg({ kind: '', text: '' });
    const res = await onActivateLicense(licenseInput.trim());
    setLicenseBusy(false);
    if (res?.ok) {
      setLicenseInput('');
      setLicenseMsg({ kind: 'ok', text: res.message || 'Pro Pass unlocked!' });
    } else {
      setLicenseMsg({ kind: 'err', text: res?.error || 'Invalid license key.' });
    }
  };

  const handleByokSave = (e) => {
    e.preventDefault();
    const cleaned = byokInput.trim();
    if (!cleaned) return;
    const saved = onSaveByok(cleaned, byokProvider);
    setByokProvider(
      saved.provider === 'openrouter'
        ? 'openrouter'
        : saved.provider === 'groq'
          ? 'groq'
          : 'gemini'
    );
    setByokInput('');
    const label =
      saved.provider === 'openrouter'
        ? 'OpenRouter'
        : saved.provider === 'groq'
          ? 'Groq'
          : 'Google AI Studio';
    setByokMsg(`Saved locally (${label} · ${saved.keyMasked}).`);
  };

  const handleByokClear = () => {
    onClearByok();
    setByokInput('');
    setByokMsg('BYOK key cleared from this browser.');
  };

  const formatSchedule = (schedule) => {
    const scheduleMap = {
      'every_day_9am': 'Daily 9:00 AM',
      'every_day_noon': 'Daily 12:00 PM',
      'every_day_6pm': 'Daily 6:00 PM',
      'every_2_hours': 'Every 2 hours',
      'every_hour': 'Every hour',
      'every_30_minutes': 'Every 30 min',
      'every_week_monday': 'Every Monday',
      'every_week_friday': 'Every Friday',
    };
    return scheduleMap[schedule] || schedule;
  };

  const loadRoutines = async () => {
    try {
      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
        const result = await window.__TAURI_INTERNALS__.invoke('manage_routine', { action: 'list' });
        setRoutines(Array.isArray(result) ? result : []);
      }
    } catch (err) {
      console.error('Failed to load routines:', err);
    }
  };

  const saveRoutine = async () => {
    if (!routineName.trim() || !routinePrompt.trim()) return;
    try {
      const result = await window.__TAURI_INTERNALS__.invoke('manage_routine', {
        action: 'add',
        task: {
          name: routineName.trim(),
          schedule: routineSchedule,
          prompt: routinePrompt.trim(),
          enabled: true,
          id: '',
          last_run: null,
          last_result: null,
        },
      });
      setRoutines(Array.isArray(result) ? result : []);
      setRoutineName('');
      setRoutinePrompt('');
      // Phase 5: structured log entry for the saved routine.
      onAddManualStash?.({
        id: `routine_${Date.now()}`,
        task: `${routineName.trim()} routine`,
        status: 'saved',
        time: Date.now(),
      });
    } catch (err) {
      console.error('Failed to save routine:', err);
    }
  };

  const toggleRoutine = async (id) => {
    try {
      const result = await window.__TAURI_INTERNALS__.invoke('manage_routine', {
        action: 'toggle',
        task: { id },
      });
      setRoutines(Array.isArray(result) ? result : []);
    } catch (err) {
      console.error('Failed to toggle routine:', err);
    }
  };

  const deleteRoutine = async (id) => {
    try {
      const result = await window.__TAURI_INTERNALS__.invoke('manage_routine', {
        action: 'remove',
        task: { id },
      });
      setRoutines(Array.isArray(result) ? result : []);
    } catch (err) {
      console.error('Failed to delete routine:', err);
    }
  };

  const runRoutineNow = async (id) => {
    try {
      const result = await window.__TAURI_INTERNALS__.invoke('run_routine_task', { task_id: id });
      if (result?.ok && result?.output) {
        // Phase 5: structured log entry for the routine run result.
        onAddManualStash?.({
          id: `routine_run_${Date.now()}`,
          task: `Routine: ${result.task_id || 'run'}`,
          status: 'completed',
          time: Date.now(),
          outputSnippet: result.output.substring(0, 1200),
        });
        // Trigger pet speech bubble with the result
        if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
          await window.__TAURI_INTERNALS__.invoke('set_agent_state', {
            state: 'running',
            source: 'routine',
          });
        }
      }
    } catch (err) {
      console.error('Failed to run routine:', err);
    }
  };

  // Start the 30-second interval checker for scheduled tasks
  useEffect(() => {
    loadRoutines();
    
    // Check for scheduled tasks every 30 seconds
    const interval = setInterval(async () => {
      try {
        const triggered = await window.__TAURI_INTERNALS__.invoke('check_scheduled_tasks');
        if (Array.isArray(triggered) && triggered.length > 0) {
          for (const task of triggered) {
            // Run each triggered task
            await window.__TAURI_INTERNALS__.invoke('run_routine_task', { task_id: task.id });
            
            // Send to /ai/route for processing
            const response = await fetch('/ai/route', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prompt: task.prompt }),
            });
            const data = await response.json();
            
            // Phase 5: structured log entry for the scheduled task result.
            onAddManualStash?.({
              id: `scheduled_${Date.now()}_${task.id}`,
              task: `Scheduled: ${task.name}`,
              status: 'completed',
              time: Date.now(),
              outputSnippet: (data.text || data.reply || 'Completed').substring(0, 1200),
            });
            
            // Show pet speech bubble
            if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
              const sanitizedText = (data.text || data.reply || 'Task completed').substring(0, 100);
              await window.__TAURI_INTERNALS__.invoke('set_agent_state', {
                state: 'success',
                source: 'scheduled',
              });
            }
          }
        }
      } catch (err) {
        console.error('Routine check failed:', err);
      }
    }, 30000);
    
    setRoutineCheckInterval(interval);
    
    return () => {
      if (interval) clearInterval(interval);
    };
  }, []);

  return (
    <div
      ref={pillRef}
      className="dp-pill"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Dynamic header branded with user's chosen petName */}
      <div className="dp-pill-header">
        <div className="dp-pill-identity">
          <img className="dp-pill-logo" src="/PIXO.svg" alt="PIXO" width={18} height={18} />
          <span className="dp-pill-name">{petConfig.petName}</span>
          <span className="dp-pill-vibe-tag">{petConfig.vibe}</span>
        </div>

        <div className="dp-tabs" role="tablist" aria-label={`${petConfig.petName} menu`}>
          <button
            ref={chatTabRef}
            id="dp-tab-chat"
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            aria-controls="dp-panel-chat"
            tabIndex={activeTab === 'chat' ? 0 : -1}
            className={`dp-tab ${activeTab === 'chat' ? 'dp-tab--active' : ''}`}
            onClick={() => {
              setMenuOpen(false);
              onChangeTab('chat');
            }}
            onKeyDown={(e) => handleTopTabKeyDown(e, 'chat')}
          >
            Chat
          </button>
          <button
            ref={menuTabRef}
            id="dp-tab-menu"
            type="button"
            role="tab"
            aria-selected={activeTab !== 'chat'}
            aria-controls="dp-panel-menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            tabIndex={activeTab !== 'chat' ? 0 : -1}
            className={`dp-tab ${activeTab !== 'chat' ? 'dp-tab--active' : ''}`}
            onClick={handleMenuTabClick}
            onKeyDown={(e) => handleTopTabKeyDown(e, 'menu')}
          >
            Menu
          </button>
        </div>

        <button
          type="button"
          className="dp-icon-btn"
          aria-label={`Close ${petConfig.petName}`}
          onClick={onClose}
        >
          ×
        </button>

        {menuOpen && (
          <div
            ref={menuListRef}
            id="dp-menu-switcher"
            className="dp-menu-switcher"
            role="menu"
            aria-label="Choose a screen"
            onKeyDown={handleMenuListKeyDown}
          >
            {menuItems.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={activeTab === item.id}
                data-menu-id={item.id}
                className={`dp-menu-item ${activeTab === item.id ? 'dp-menu-item--active' : ''}`}
                onClick={() => selectMenuScreen(item.id)}
              >
                <span>{item.label}</span>
                <span className="dp-menu-check" aria-hidden="true">
                  {activeTab === item.id ? '●' : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={`dp-pill-body ${activeTab === 'chat' ? 'dp-pill-body--chat' : ''}`}>
        {activeTab === 'chat' && (
          <div
            className="dp-panel dp-panel--chat"
            id="dp-panel-chat"
            role="tabpanel"
            aria-labelledby="dp-tab-chat"
          >
            <ChatTab
              messages={chat?.messages || []}
              activeId={chat?.activeId || null}
              isBusy={Boolean(chat?.isBusy)}
              petName={petConfig.petName}
              onSend={chat?.send}
              onCancel={chat?.cancel}
              onRetry={chat?.retry}
              onClear={chat?.clear}
              onCopyText={onCopyText}
              onOpenLink={onOpenLink}
            />
          </div>
        )}

        {activeTab !== 'chat' && (
          <div
            className="dp-panel"
            id="dp-panel-menu"
            role="tabpanel"
            aria-labelledby="dp-tab-menu"
            tabIndex={-1}
          >
        {/* === HOME TAB: Clean front door with 4 real Gen Z actions === */}
        {activeTab === 'home' && (
          <>
            <form className="dp-input-row" onSubmit={onSubmitCommand}>
              <input
                ref={inputRef}
                className="dp-input"
                type="text"
                value={command}
                onChange={(e) => onChangeCommand(e.target.value)}
                placeholder={`tldr, summarize <url>, find, yt, or ask ${petConfig.petName}…`}
              />
              <EyedropperButton onClick={onPickColor} disabled={isBusy} />
              <button
                type="submit"
                className="dp-btn dp-btn--accent dp-btn--sm"
                disabled={!command.trim() || isBusy}
              >
                Go
              </button>
            </form>

            {/* Zero-token clipboard helper pill (auto-checked on open or via quick chip) */}
            {clipboardTool ? (
              <div className="dp-clip-bar" role="status" aria-live="polite">
                <div className="dp-clip-meta">
                  <span className="dp-clip-title">
                    {clipboardTool.swatch && (
                      <span className="dp-swatch" style={{ background: clipboardTool.swatch }} />
                    )}
                    <span>{clipboardTool.label}</span>
                  </span>
                  <span className="dp-clip-preview" title={clipboardTool.preview}>
                    {clipboardTool.preview}
                  </span>
                </div>
                <div className="dp-clip-actions">
                  <button
                    type="button"
                    className="dp-btn dp-btn--accent dp-btn--sm"
                    onClick={onApplyClipboardTool}
                  >
                    {clipboardTool.actionLabel}
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    aria-label="Dismiss clipboard suggestion"
                    onClick={onDismissClipboardTool}
                  >
                    ×
                  </button>
                </div>
              </div>
            ) : (
              <div className="dp-quick-chip-row">
                <div className="dp-row-tight">
                  <button
                    type="button"
                    className="dp-quick-chip dp-quick-chip--accent"
                    onClick={() => onReadScreen(false)}
                    disabled={isBusy}
                    title="Read foreground screen, PDF, or clipboard with zero screenshots"
                  >
                    Read Screen
                  </button>
                  <button
                    type="button"
                    className="dp-quick-chip dp-quick-chip--accent"
                    onClick={() => {
                      setRoleRowOpen(true);
                      onReadScreen(true);
                    }}
                    disabled={isBusy}
                    title="Audit open resume or CV for ATS metrics, verbs, and keywords"
                  >
                    ATS Check
                  </button>
                  <button
                    type="button"
                    className="dp-quick-chip"
                    onClick={onFixCode}
                    disabled={isBusy}
                  >
                    Fix Code
                  </button>
                  <button
                    type="button"
                    className="dp-quick-chip"
                    onClick={onCheckClipboard}
                  >
                    Clip
                  </button>
                </div>
              </div>
            )}

            {showRoleRow && (
              <form
                className="dp-role-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isUnlimited) {
                    onRequestProUpgrade('Target Job Description Match');
                    return;
                  }
                  onReadScreen(true, targetRole);
                }}
              >
                {isUnlimited ? (
                  <input
                    className="dp-key-input"
                    type="text"
                    value={targetRole}
                    onChange={(e) => onChangeTargetRole(e.target.value)}
                    maxLength={2400}
                    placeholder="Target Job Description (Pro) — paste job listing…"
                    aria-label="Target Job Description (Pro)"
                  />
                ) : (
                  <button
                    type="button"
                    className="dp-jd-lock-btn"
                    onClick={() => onRequestProUpgrade('Target Job Description Match')}
                    title="Pro lets you match your resume directly against any pasted job listing"
                  >
                    <span className="dp-jd-lock-text">Target Job Description (Pro)</span>
                    <span className="dp-pro-tag">PRO</span>
                  </button>
                )}
                <button
                  type="submit"
                  className="dp-btn dp-btn--accent dp-btn--sm"
                  disabled={isBusy}
                >
                  Match JD
                </button>
              </form>
            )}

            {/* 4 signature Gen Z quick workflows */}
            <div className="dp-action-grid">
              <button
                type="button"
                className="dp-action-card"
                onClick={onPanicClean}
                disabled={isBusy}
              >
                <span className="dp-action-title">Panic Clean</span>
                <span className="dp-action-sub">Sort Downloads &amp; Desktop</span>
              </button>

              <button
                type="button"
                className={`dp-action-card ${focusActive ? 'dp-action-card--active' : ''}`}
                onClick={onToggleLockedIn}
              >
                <span className="dp-action-title">
                  {focusActive ? `Locked In · ${formatTimer(focusSecondsLeft)}` : 'Locked In'}
                </span>
                <span className="dp-action-sub">
                  {focusActive
                    ? 'Brown noise on · tap to pause'
                    : `25m focus · ${focusStreakCount} streak`}
                </span>
              </button>

              <button
                type="button"
                className="dp-action-card"
                onClick={onTldrScreen}
                disabled={isBusy}
              >
                <span className="dp-action-title">TL;DR Screen</span>
                <span className="dp-action-sub">0-token instant summary</span>
              </button>

              <button
                type="button"
                className={`dp-action-card ${vibeSyncActive ? 'dp-action-card--active' : ''}`}
                onClick={onToggleVibeSync}
              >
                <span className="dp-action-title">Vibe Sync</span>
                <span className="dp-action-sub">
                  {mediaStatus?.playing && mediaStatus?.title
                    ? mediaStatus.title
                    : vibeSyncActive
                      ? 'Rain + lo-fi active'
                      : 'Sync media & lo-fi'}
                </span>
              </button>
            </div>

            {/* Compact Pro badge features */}
            <div className="dp-pro-strip">
              <button
                type="button"
                className="dp-pro-chip"
                onClick={() => onTriggerProFeature('pdf_tldr')}
                disabled={isBusy}
              >
                <span className="dp-pro-chip-label">Full PDF TL;DR</span>
                <span className={`dp-pro-tag ${proState?.active ? 'dp-pro-tag--unlocked' : ''}`}>
                  {proState?.active ? 'ON' : 'PRO'}
                </span>
              </button>
              <button
                type="button"
                className="dp-pro-chip"
                onClick={() => onTriggerProFeature('email_rewrite')}
                disabled={isBusy}
              >
                <span className="dp-pro-chip-label">AI Email Rewrite</span>
                <span className={`dp-pro-tag ${proState?.active ? 'dp-pro-tag--unlocked' : ''}`}>
                  {proState?.active ? 'ON' : 'PRO'}
                </span>
              </button>
            </div>

            {/* Non-intrusive Pro gate modal when hitting 0 fuel, large file (>6k chars), or clicking a Pro feature */}
            <ProGateModal
              upgradePrompt={upgradePrompt}
              isPro={Boolean(proState?.active)}
              onDismiss={onDismissUpgrade}
              onComparePricing={onComparePricing}
              onOpenProActivation={onOpenProActivation}
            />

            {/* Slim inline volume bar when Vibe Sync or Locked In audio is active */}
            {(vibeSyncActive || focusActive) && (
              <div className="dp-audio-strip">
                <div className="dp-audio-pills">
                  {[
                    { key: 'brown', label: 'Brown' },
                    { key: 'rain', label: 'Rain' },
                    { key: 'drone', label: 'Lo-Fi' },
                  ].map((ch) => (
                    <button
                      key={ch.key}
                      type="button"
                      className={`dp-mini-pill ${soundActive[ch.key] ? 'dp-mini-pill--on' : ''}`}
                      onClick={() => onToggleAudioChannel(ch.key)}
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>
                <input
                  className="dp-slider"
                  type="range"
                  min="0"
                  max="1"
                  step="0.02"
                  value={soundActive.brown ? audioVolumes.brown : soundActive.rain ? audioVolumes.rain : audioVolumes.drone}
                  aria-label="Ambient audio volume"
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onChangeVolume('brown', v);
                    onChangeVolume('rain', v);
                    onChangeVolume('drone', Math.min(0.85, v * 0.8));
                  }}
                />
              </div>
            )}

            {/* Confirmation pill for destructive Dev Pack tools */}
            {pendingConfirm && (
              <div className="dp-confirm-box" role="alertdialog" aria-label={`Confirm ${pendingConfirm.label}`}>
                <div className="dp-confirm-text">
                  <strong>{pendingConfirm.label}:</strong> {pendingConfirm.warning}
                </div>
                <div className="dp-row">
                  <button
                    type="button"
                    className="dp-btn dp-btn--amber dp-btn--sm"
                    onClick={() => onConfirmTool(pendingConfirm.toolId)}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={onCancelConfirm}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Undo banner for Panic Clean */}
            {lastCleanUndo && (
              <div className="dp-undo-bar">
                <span>
                  {lastCleanUndo.movedCount} file{lastCleanUndo.movedCount === 1 ? '' : 's'} moved to dated folders
                </span>
                <button
                  type="button"
                  className="dp-btn dp-btn--amber dp-btn--sm"
                  onClick={onUndoPanicClean}
                >
                  Undo
                </button>
              </div>
            )}

            {/* Dynamic vibe-styled result card */}
            {result && (
              <div className={`dp-result ${result.kind === 'error' ? 'dp-result--error' : ''}`}>
                <div className="dp-result-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {result.swatch && (
                      <span className="dp-swatch" style={{ background: result.swatch }} />
                    )}
                    <span>{result.headline}</span>
                  </span>
                  {result.badge && (
                    <span className="dp-local-badge">{result.badge}</span>
                  )}
                </div>
                {result.bullets.length > 0 && (
                  <ul className="dp-bullets">
                    {result.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                )}
                {result.aiExplainText && (
                  <div className="dp-row">
                    <button
                      type="button"
                      className="dp-quick-chip dp-quick-chip--accent"
                      onClick={() => onAiExplainPage(result.aiExplainText, result.aiExplainTitle)}
                      disabled={isBusy}
                      title="Send only the stripped article text (max 4,500 chars) to Gemini Flash Lite"
                    >
                      {isUnlimited ? 'AI Explain (Unlimited)' : 'AI Explain (Uses ~400 fuel)'}
                    </button>
                  </div>
                )}
                {!isUnlimited && (result.isMultiPagePdf || result.screenTruncated) && (
                  <button
                    type="button"
                    className="dp-pro-chip dp-pro-chip--inline"
                    onClick={() => onRequestProUpgrade('Multi-Page PDF Read')}
                  >
                    <span className="dp-pro-chip-label">Read full multi-page PDF (12k)</span>
                    <span className="dp-pro-tag">PRO</span>
                  </button>
                )}
                {Array.isArray(result.files) && result.files.length > 0 && (
                  <div className="dp-file-list">
                    {result.files.map((file) => (
                      <div key={file.path} className="dp-file-item">
                        <div className="dp-file-top">
                          <span className="dp-file-ext">{file.ext || 'FILE'}</span>
                          <div className="dp-file-meta">
                            <span className="dp-file-name" title={file.path}>
                              {file.name}
                            </span>
                            <span className="dp-file-sub" title={file.path}>
                              {file.folder} · {formatFileSize(file.sizeBytes)}
                              {file.lineNumber ? ` · L${file.lineNumber}` : ''}
                            </span>
                            {file.snippet && (
                              <span
                                className="dp-file-sub"
                                style={{ color: '#F4F4F0', opacity: 0.88 }}
                                title={file.snippet}
                              >
                                {file.snippet}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="dp-file-actions">
                          <button
                            type="button"
                            className="dp-btn dp-btn--accent dp-btn--sm"
                            onClick={() => onOpenFile(file)}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn--sm"
                            onClick={() => onRevealFile(file)}
                          >
                            Show in Folder
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {(result.url || result.altUrl) && (
                  <div className="dp-row">
                    {result.url && (
                      <button
                        type="button"
                        className="dp-btn dp-btn--accent dp-btn--sm"
                        onClick={() => onOpenSafeUrl(result.url)}
                      >
                        Open Link ↗
                      </button>
                    )}
                    {result.altUrl && (
                      <button
                        type="button"
                        className="dp-btn dp-btn--sm"
                        onClick={() => onOpenSafeUrl(result.altUrl)}
                      >
                        {result.altLabel || 'Mail App'}
                      </button>
                    )}
                  </div>
                )}
                {result.fixSnippet && (
                  <>
                    <pre className="dp-code">{result.fixSnippet}</pre>
                    <div className="dp-row">
                      <button
                        type="button"
                        className="dp-btn dp-btn--accent dp-btn--sm"
                        onClick={() => onCopyText(result.fixSnippet)}
                      >
                        {result.copyLabel || 'Copy'}
                      </button>
                      {result.kind === 'notepad' && onOpenNotePreview && (
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm"
                          onClick={() =>
                            onOpenNotePreview(
                              result.noteFilename || 'deskpet-note.txt',
                              result.notePath || '~/Desktop/DeskPet-Notes/deskpet-note.txt',
                              result.fixSnippet
                            )
                          }
                        >
                          Open Preview
                        </button>
                      )}
                      {!result.isResume && result.kind !== 'notepad' && (
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm"
                          onClick={() => onInsertIntoVscode(result.fixSnippet, activeFilePath)}
                        >
                          Insert into VS Code
                        </button>
                      )}
                    </div>
                    {!result.isResume && result.kind !== 'notepad' && (
                      <input
                        className="dp-key-input"
                        type="text"
                        value={activeFilePath || ''}
                        onChange={(e) => onChangeActiveFilePath(e.target.value)}
                        placeholder="Target file (optional — auto-creates snippet file)"
                        aria-label="Target file path for VS Code insert"
                        spellCheck={false}
                      />
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {/* === BUILD TAB: Full multi-file architecture planner + live VS Code streaming === */}
        {activeTab === 'build' && (
          <CodeBuilder
            petConfig={petConfig}
            proState={proState}
            byokState={byokState}
            tokenUsage={tokenUsage}
            onUpdateTokenUsage={onUpdateTokenUsage}
            onSaveByok={onSaveByok}
            onOpenProActivation={onOpenProActivation}
            onStartCoding={onStartCoding}
            onUpdateCodingProgress={onUpdateCodingProgress}
            onFinishCoding={onFinishCoding}
            onStopCoding={onStopCoding}
            onActiveFileChange={onChangeActiveFilePath}
            onCopyText={onCopyText}
          />
        )}

        {/* === STASH TAB: Drag-and-drop Pocket Stash (last 5 auto-tagged items) === */}
        {activeTab === 'stash' && (
          <>
            <form className="dp-input-row" onSubmit={onAddManualStash}>
              <input
                className="dp-input"
                type="text"
                value={manualNote}
                onChange={(e) => onChangeManualNote(e.target.value)}
                placeholder={`Drop or paste onto ${petConfig.petName}…`}
              />
              <button type="submit" className="dp-btn dp-btn--sm" disabled={!manualNote.trim()}>
                Save
              </button>
            </form>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, margin: '6px 0' }}>
              <span className="dp-inline-note">Long-term memory (facts, episodes, outcomes) stays on this computer.</span>
              <button
                type="button"
                className="dp-btn dp-btn--sm"
                onClick={() => onOpenMemoryStash && onOpenMemoryStash()}
              >
                Open Memory STASH
              </button>
            </div>

            {stash.length === 0 ? (
              <div className="dp-empty">
                Drag notes, links, or files straight onto {petConfig.petName}. Last 5 items stay tucked here.
              </div>
            ) : (
              <>
                <div className="dp-stash-list">
                  {stash.map((item) => {
                    const tag = normalizeTag(item);
                    const canOpen = isSafeHttpUrl(item.value);
                    return (
                      <div key={item.id} className="dp-stash-item">
                        <span className={`dp-tag dp-tag--${tag}`}>{tag}</span>
                        <span className="dp-stash-value" title={item.value}>
                          {item.value}
                        </span>
                        <div className="dp-row-tight">
                          {canOpen && (
                            <button
                              type="button"
                              className="dp-icon-btn"
                              title="Open link"
                              aria-label="Open link"
                              onClick={() => onOpenSafeUrl(item.value)}
                            >
                              ↗
                            </button>
                          )}
                          <button
                            type="button"
                            className="dp-icon-btn"
                            title="Copy"
                            aria-label="Copy item"
                            onClick={() => onCopyText(item.value)}
                          >
                            ⧉
                          </button>
                          <button
                            type="button"
                            className="dp-icon-btn"
                            title="Remove"
                            aria-label="Remove item"
                            onClick={() => onRemoveStash(item.id)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="dp-btn dp-btn--accent dp-btn--full"
                  onClick={onSummarizeStash}
                  disabled={isBusy}
                >
                  Summarize Stashed Notes
                </button>
              </>
            )}

            {/* Routines / Scheduled Tasks */}
            <div className="dp-routines-section">
              <div className="dp-routines-head">
                <div>
                  <span className="dp-label">Routines</span>
                  <span className="dp-sublabel">Scheduled tasks that run automatically (local only)</span>
                </div>
                <span className="dp-local-badge">Cron Engine</span>
              </div>

              <div className="dp-routines-form">
                <input
                  className="dp-input"
                  type="text"
                  placeholder="Task name (e.g. Daily AI News)"
                  value={routineName}
                  onChange={(e) => setRoutineName(e.target.value)}
                  disabled={isBusy}
                />
                <select
                  className="dp-select"
                  value={routineSchedule}
                  onChange={(e) => setRoutineSchedule(e.target.value)}
                  disabled={isBusy}
                >
                  <option value="every_day_9am">Every day at 9:00 AM</option>
                  <option value="every_day_noon">Every day at 12:00 PM</option>
                  <option value="every_day_6pm">Every day at 6:00 PM</option>
                  <option value="every_2_hours">Every 2 hours</option>
                  <option value="every_hour">Every hour</option>
                  <option value="every_30_minutes">Every 30 minutes</option>
                  <option value="every_week_monday">Every Monday</option>
                  <option value="every_week_friday">Every Friday</option>
                </select>
                <input
                  className="dp-input"
                  type="text"
                  placeholder="Prompt (e.g. Summarize top AI news)"
                  value={routinePrompt}
                  onChange={(e) => setRoutinePrompt(e.target.value)}
                  disabled={isBusy}
                />
                <button
                  type="button"
                  className="dp-btn dp-btn--accent dp-btn--sm"
                  onClick={saveRoutine}
                  disabled={!routineName.trim() || !routinePrompt.trim() || isBusy}
                >
                  Save Routine
                </button>
              </div>

              {routines.length > 0 && (
                <div className="dp-routines-list">
                  {routines.map((routine) => (
                    <div key={routine.id} className="dp-routine-item">
                      <div className="dp-routine-info">
                        <span className="dp-routine-name">{routine.name}</span>
                        <span className="dp-routine-schedule">{formatSchedule(routine.schedule)}</span>
                        {routine.last_run && (
                          <span className="dp-routine-last">Last: {routine.last_run}</span>
                        )}
                      </div>
                      <div className="dp-routine-actions">
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm"
                          onClick={() => toggleRoutine(routine.id)}
                          title={routine.enabled ? 'Disable' : 'Enable'}
                        >
                          {routine.enabled ? '⏸' : '▶'}
                        </button>
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm dp-btn--accent"
                          onClick={() => runRoutineNow(routine.id)}
                          title="Run now"
                        >
                          ▶
                        </button>
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm dp-btn--danger"
                          onClick={() => deleteRoutine(routine.id)}
                          title="Delete"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {routines.length === 0 && (
                <div className="dp-empty">
                  No routines yet. Add a scheduled task above.
                </div>
              )}

              <span className="dp-inline-note">
                Routines run locally when PIXO is open. Triggers send the prompt to /ai/route and log results in Stash.
              </span>
            </div>

            {/* Focus XP & Pixel Shop (0-token local desk props + Coffee Mode quick switch) */}
            <div className="dp-xp-shop">
              <div className="dp-xp-head">
                <div>
                  <span className="dp-label">Focus XP &amp; Pixel Shop</span>
                  <div className="dp-xp-sub">
                    +10 XP / 5m in VS Code, Figma, Docs, Terminal
                    {xpState?.productiveMs > 0
                      ? ` · ${Math.max(1, Math.ceil((XP_INTERVAL_MS - xpState.productiveMs) / 60000))}m to next`
                      : ''}
                  </div>
                </div>
                <span className="dp-local-badge">{xpState?.xp ?? 0} XP</span>
              </div>

              <div className="dp-xp-toolbar">
                <button
                  type="button"
                  className={`dp-chip ${keepAwake ? 'dp-chip--active' : ''}`}
                  onClick={onToggleKeepAwake}
                  title="Keep screen awake (`coffee` / `stay awake`)"
                >
                  Coffee Mode {keepAwake ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="dp-xp-grid">
                {PIXEL_PROPS.map((prop) => {
                  const owned = Boolean(xpState?.ownedPropIds?.includes(prop.id));
                  const equipped = Boolean(xpState?.equippedPropIds?.includes(prop.id));
                  const canAfford = (xpState?.xp ?? 0) >= prop.cost;
                  return (
                    <div
                      key={prop.id}
                      className={`dp-xp-card ${equipped ? 'dp-xp-card--equipped' : ''}`}
                    >
                      <div className="dp-xp-card-top">
                        <PixelPropIcon propId={prop.id} size={20} animated={equipped} />
                        <span className="dp-xp-cost">{owned ? 'Owned' : `${prop.cost} XP`}</span>
                      </div>
                      <span className="dp-xp-name">{prop.label}</span>
                      <button
                        type="button"
                        className={`dp-btn dp-btn--sm ${equipped ? 'dp-btn--accent' : ''}`}
                        disabled={!owned && !canAfford}
                        onClick={() => onBuyOrToggleProp?.(prop.id)}
                      >
                        {equipped ? 'Equipped' : owned ? 'Equip' : 'Unlock'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* === SETTINGS TAB: Pet Name, Shell Picker, Vibe, and collapsible Dev Pack === */}
        {activeTab === 'settings' && (
          <>
            <div className="dp-field">
              <label className="dp-label" htmlFor="dp-pet-name-input">
                Pet Name
              </label>
              <input
                id="dp-pet-name-input"
                className="dp-text-input"
                type="text"
                maxLength={20}
                value={petConfig.petName}
                onChange={(e) => onUpdateConfig({ petName: e.target.value })}
                placeholder="Bit"
              />
            </div>

            <div className="dp-field">
              <span className="dp-label">Choose Shell</span>
              <div className="dp-pet-grid">
                {PET_TYPES.map((shell) => {
                  const locked = !proState?.active && shell.id !== 'bitbot';
                  return (
                    <button
                      key={shell.id}
                      type="button"
                      className={`dp-pet-card ${petConfig.petType === shell.id ? 'dp-pet-card--active' : ''}`}
                      onClick={() => {
                        if (locked) {
                          onRequestProUpgrade(`${shell.label} Shell`);
                          return;
                        }
                        onUpdateConfig({ petType: shell.id });
                      }}
                    >
                      <PetSprite
                        petType={shell.id}
                        petName={shell.label}
                        state="idle"
                        size={44}
                        facing={1}
                      />
                      <span className="dp-pet-card-label">
                        {shell.label}
                        {locked ? ' · PRO' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="dp-field">
              <span className="dp-label">Personality Vibe</span>
              <div className="dp-vibe-row">
                {VIBE_OPTIONS.map((opt) => {
                  const locked = !proState?.active && opt.id !== 'bestie';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`dp-vibe-btn ${petConfig.vibe === opt.id ? 'dp-vibe-btn--active' : ''}`}
                      onClick={() => {
                        if (locked) {
                          onRequestProUpgrade(`${opt.label} Vibe`);
                          return;
                        }
                        onUpdateConfig({ vibe: opt.id });
                      }}
                      title={opt.desc}
                    >
                      {opt.label}
                      {locked ? ' · PRO' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Phase A: optional local brain + privacy-first local stats */}
            <FreeModePanel />

            {/* Collapsible Dev Pack tucked safely inside Settings */}
            <div className="dp-devpack">
              <button
                type="button"
                className="dp-devpack-toggle"
                aria-expanded={devPackExpanded}
                onClick={toggleDevPack}
              >
                <span>Dev Pack</span>
                <span className="dp-devpack-state">{devPackExpanded ? 'Hide' : 'Show'}</span>
              </button>

              {devPackExpanded && (
                <div className="dp-devpack-body">
                  <span className="dp-sublabel">Clipboard Helpers</span>
                  <div className="dp-chip-grid">
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onTestDevSample(CLIPBOARD_SAMPLES.json)}
                    >
                      Format JSON
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onTestDevSample(CLIPBOARD_SAMPLES.timestamp)}
                    >
                      Timestamp
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onTestDevSample(CLIPBOARD_SAMPLES.color)}
                    >
                      Hex
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onTestDevSample(CLIPBOARD_SAMPLES.url)}
                    >
                      Clean Link
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onTestDevSample(CLIPBOARD_SAMPLES.error)}
                    >
                      Error Trace
                    </button>
                  </div>

                  <span className="dp-sublabel">OS Macros</span>
                  <div className="dp-chip-grid">
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onRunDevMacro('git_status')}
                    >
                      git status
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm"
                      onClick={() => onRunDevMacro('toggle_dark_mode')}
                    >
                      Dark Mode
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm dp-btn--danger"
                      onClick={() => onRunDevMacro('kill_port_3000')}
                    >
                      Free Port 3000
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn--sm dp-btn--danger"
                      onClick={() => onRunDevMacro('empty_trash')}
                    >
                      Empty Trash
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Agent Sidekick Hooks Card */}
            <div className="dp-settings-card">
              <div className="dp-settings-head">
                <span className="dp-label">Agent Sidekick Hooks</span>
                <span className="dp-local-badge">MCP v1</span>
              </div>

              <div className="dp-hook-status">
                <span className="dp-status-line">
                  <span className="dp-status-dot dp-status-dot--ok" />
                  127.0.0.1:47621 Active
                </span>
              </div>

              <div className="dp-hook-actions">
                <button
                  type="button"
                  className="dp-btn dp-btn--sm dp-btn--accent"
                  onClick={() => {
                    // Cycle through states: running -> editing -> failed -> success
                    const states = ['running', 'editing', 'failed', 'success'];
                    let i = 0;
                    const interval = setInterval(() => {
                      if (i >= states.length) {
                        clearInterval(interval);
                        return;
                      }
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('set_agent_state', {
                          state: states[i],
                          source: 'pixo-test'
                        }).catch(() => {});
                      }
                      i++;
                    }, 800);
                  }}
                >
                  Test Bubble & States
                </button>

                <div className="dp-hook-buttons">
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('install_agent_hooks', { agent: 'claude-code' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'Claude Code hooks installed');
                            } else {
                              alert(result.error || 'Failed to install hooks');
                            }
                          })
                          .catch(() => alert('Failed to install Claude Code hooks'));
                      }
                    }}
                  >
                    Connect Claude Code
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('install_agent_hooks', { agent: 'cursor' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'Cursor hook configured');
                            } else {
                              alert(result.error || 'Failed to configure hook');
                            }
                          })
                          .catch(() => alert('Failed to configure Cursor hook'));
                      }
                    }}
                  >
                    Connect Cursor
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('install_agent_hooks', { agent: 'opencode' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'OpenCode hook configured');
                            } else {
                              alert(result.error || 'Failed to configure hook');
                            }
                          })
                          .catch(() => alert('Failed to configure OpenCode hook'));
                      }
                    }}
                  >
                    Connect OpenCode
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('install_agent_hooks', { agent: 'gemini-cli' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'Gemini CLI hook configured');
                            } else {
                              alert(result.error || 'Failed to configure hook');
                            }
                          })
                          .catch(() => alert('Failed to configure Gemini CLI hook'));
                      }
                    }}
                  >
                    Connect Gemini CLI
                  </button>
                </div>

                <div className="dp-hook-backup-ui">
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm dp-btn--secondary"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('backup_agent_hooks', { agent: 'claude-code' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'Claude Code hook config backed up');
                            } else {
                              alert(result.error || 'Failed to backup hook config');
                            }
                          })
                          .catch(() => alert('Failed to backup Claude Code hooks'));
                      }
                    }}
                  >
                    Backup Claude Code Hooks
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm dp-btn--danger"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                        window.__TAURI_INTERNALS__.invoke('uninstall_agent_hooks', { agent: 'claude-code' })
                          .then((result) => {
                            if (result?.ok) {
                              alert(result.value || 'Claude Code hooks removed and settings restored');
                            } else {
                              alert(result.error || 'Failed to uninstall hooks');
                            }
                          })
                          .catch(() => alert('Failed to uninstall Claude Code hooks'));
                      }
                    }}
                  >
                    Uninstall Claude Code Hooks
                  </button>
                </div>
              </div>

              <span className="dp-inline-note">
                Hooks connect your IDE/CLI agents to PIXO's pet reactions. Claude Code uses settings.json hooks; others use pixo-hook.js MCP server.
              </span>
            </div>

            {/* 1. Pro Pass Activation */}
            <div className={`dp-settings-card ${proState?.active ? 'dp-settings-card--pro' : ''}`}>
              <div className="dp-settings-head">
                <span className="dp-label">Pro Pass Activation</span>
                <span className={`dp-pro-tag ${proState?.active ? 'dp-pro-tag--unlocked' : ''}`}>
                  {proState?.active ? 'Active Pro Pass' : 'LIFETIME'}
                </span>
              </div>

              {proState?.active ? (
                <>
                  <span className="dp-inline-note dp-inline-note--ok">
                    Fuel caps removed. All 4 pet shells &amp; personality vibes unlocked ({proState.keyMasked}).
                  </span>
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => {
                      onDeactivateLicense();
                      setLicenseMsg({ kind: '', text: 'Reverted to Free plan (25k free fuel/day).' });
                    }}
                  >
                    Remove License
                  </button>
                </>
              ) : (
                <form className="dp-field" onSubmit={handleLicenseSubmit}>
                  <div className="dp-key-row">
                    <input
                      ref={licenseInputRef}
                      className="dp-key-input"
                      type="text"
                      value={licenseInput}
                      onChange={(e) => setLicenseInput(e.target.value)}
                      placeholder="License key"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="submit"
                      className="dp-btn dp-btn--accent dp-btn--sm"
                      disabled={!licenseInput.trim() || licenseBusy}
                    >
                      {licenseBusy ? '…' : 'Activate'}
                    </button>
                  </div>
                  <span className="dp-inline-note">
                    Validates via Dodo Payments. Removes fuel caps &amp; unlocks all 4 shells and vibes.
                  </span>
                </form>
              )}

              {licenseMsg.text && (
                <span
                  className={`dp-inline-note ${
                    licenseMsg.kind === 'ok'
                      ? 'dp-inline-note--ok'
                      : licenseMsg.kind === 'err'
                        ? 'dp-inline-note--err'
                        : ''
                  }`}
                >
                  {licenseMsg.text}
                </span>
              )}
            </div>

            {/* 2. Optional BYOK (Free Power-User Mode) — collapsible, localStorage only */}
            <div className="dp-devpack">
              <button
                type="button"
                className="dp-devpack-toggle"
                aria-expanded={byokExpanded}
                onClick={() => setByokExpanded((v) => !v)}
              >
                <span>Optional BYOK (Free Power-User)</span>
                <span className="dp-devpack-state">
                  {byokState?.active
                    ? `${byokState.provider === 'openrouter' ? 'OR' : byokState.provider === 'groq' ? 'GROQ' : 'GEMINI'} ON`
                    : byokExpanded
                      ? 'Hide'
                      : 'Show'}
                </span>
              </button>

              {byokExpanded && (
                <div className="dp-devpack-body">
                  <div className="dp-provider-row">
                    {[
                      { id: 'gemini', label: 'Google AI Studio' },
                      { id: 'groq', label: 'Groq' },
                      { id: 'openrouter', label: 'OpenRouter' },
                    ].map((prov) => (
                      <button
                        key={prov.id}
                        type="button"
                        className={`dp-mini-pill ${byokProvider === prov.id ? 'dp-mini-pill--on' : ''}`}
                        onClick={() => setByokProvider(prov.id)}
                      >
                        {prov.label}
                      </button>
                    ))}
                  </div>
                  <form className="dp-key-row" onSubmit={handleByokSave}>
                    <input
                      className="dp-key-input"
                      type="password"
                      value={byokInput}
                      onChange={(e) => setByokInput(e.target.value)}
                      placeholder={
                        byokProvider === 'openrouter'
                          ? 'Paste OpenRouter key (sk-or-...)'
                          : byokProvider === 'groq'
                            ? 'Paste Groq key (gsk_...)'
                            : 'Paste Google AI Studio key...'
                      }
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="submit"
                      className="dp-btn dp-btn--sm"
                      disabled={!byokInput.trim()}
                    >
                      Save
                    </button>
                  </form>
                  <div className="dp-key-links">
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="dp-key-link"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenSafeUrl?.('https://aistudio.google.com/apikey');
                      }}
                    >
                      Get Free Gemini Key ↗
                    </a>
                    <a
                      href="https://console.groq.com/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="dp-key-link"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenSafeUrl?.('https://console.groq.com/keys');
                      }}
                    >
                      Get Free Groq Key ↗
                    </a>
                    <a
                      href="https://openrouter.ai/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="dp-key-link"
                      onClick={(e) => {
                        e.preventDefault();
                        onOpenSafeUrl?.('https://openrouter.ai/keys');
                      }}
                    >
                      Get Free OpenRouter Key ↗
                    </a>
                  </div>
                  {byokState?.active && (
                    <div className="dp-settings-head">
                      <span className="dp-inline-note dp-inline-note--ok">
                        Active: {byokState.provider === 'openrouter' ? 'OpenRouter' : byokState.provider === 'groq' ? 'Groq' : 'Google AI Studio'} ({byokState.keyMasked})
                      </span>
                      <button
                        type="button"
                        className="dp-btn dp-btn--sm dp-btn--danger"
                        onClick={handleByokClear}
                      >
                        Clear
                      </button>
                    </div>
                  )}
                  <span className="dp-inline-note">
                    Stored in localStorage only. Sent as headers to the PIXO agent endpoint. Server provider order is Gemini then Groq then OpenRouter.
                  </span>
                  {byokMsg && <span className="dp-inline-note dp-inline-note--ok">{byokMsg}</span>}
                </div>
              )}
            </div>
          </>
        )}
          </div>
        )}
      </div>

      <div className="dp-pill-footer">
        <span className="dp-status-line">
          <span
            className={`dp-status-dot ${
              isOffline
                ? 'dp-status-dot--alert'
                : petState === 'alert'
                  ? 'dp-status-dot--alert'
                  : petState === 'executing'
                    ? 'dp-status-dot--busy'
                    : ''
            }`}
          />
          {isOffline
            ? 'OFFLINE • LOCAL TOOLS READY'
            : focusActive
              ? 'locked in'
              : petState}
        </span>
        <div className="dp-footer-fuel" aria-label="Daily token fuel">
          <div className="dp-fuel-track">
            <div
              className={`dp-fuel-fill ${
                isUnlimited
                  ? ''
                  : fuelPct <= 0
                    ? 'dp-fuel-fill--empty'
                    : fuelPct <= 25
                      ? 'dp-fuel-fill--low'
                      : ''
              }`}
              style={{ width: `${Math.max(0, Math.min(100, fuelPct))}%` }}
            />
          </div>
          <span
            className={`dp-footer-counter ${
              isUnlimited
                ? 'dp-footer-counter--pro'
                : fuelPct <= 0
                  ? 'dp-footer-counter--empty'
                  : fuelPct <= 25
                    ? 'dp-footer-counter--low'
                    : ''
            }`}
          >
            {proState?.active
              ? 'PRO · Unlimited'
              : byokState?.active
                ? 'BYOK · Unlimited'
                : `${formatTokens(remainingTokens)} / ${formatTokens(tokenLimit)} free fuel`}
          </span>
        </div>
      </div>
    </div>
  );
}
