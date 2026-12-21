import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { PetSprite } from './components/PetSprite';
import { CommandPill } from './components/CommandPill';
import { MemoryStash } from './components/MemoryStash';
import { DeskProps } from './components/DeskProps';
import { DownloadWatchdogBubble, VitalsMoodOverlay } from './components/OsSuperpowersLayer';
import LandingPage from './landing/LandingPage';
import { soundSynth } from './engine/soundSynth';
import {
  createDesktopSim,
  stepDesktopSim,
  triggerEat,
  updateSimBounds,
} from './desktop/desktopEngine';
import {
  PET_TYPES,
  resolveStartupPetConfig,
  savePetConfig,
} from './state/petConfig';
import { formatVibeHeadline, formatVibeMessage } from './utils/vibeResponder';
import {
  getOfflineAiReply,
  isOffline as checkIsOffline,
  matchCoffeeCommand,
  matchCompressCommand,
  matchEyedropperCommand,
  matchGrepCommand,
  matchOfflineMacroCommand,
  openViaOpener,
} from './utils/localRouter';
import {
  classifyIntent,
  isHighConfidenceLocal,
  resolveLocalRoute,
  recordCorrection,
  reinforceAlias,
} from './utils/intentClassifier';
import {
  tokenizeCommand,
  executeFastCommand,
  capContextForAi,
  MAX_CONTEXT_CHARS,
  FIX_CODE_AST_FALLBACK_MAX_CHARS,
  FIX_CODE_MAX_SEND_CHARS,
  parseCodeWithAst,
} from './utils/commandAst';
import { assembleContextPackage, buildLocalContextString } from './utils/contextPackage';
import { salienceGateCall, computeSalience, shouldCallCloud } from './utils/salienceGate';
import { detectClipboardTool } from './utils/clipboardTools';
import { runPetAssist, runAiRoute, looksLikeResume, resolveProxyUrl } from './utils/aiClient';
import { MAX_ARTICLE_CHARS, matchSummarizeCommand, summarizeWebpageOrScreen } from './utils/pageSummarizer';
import { setKeepAwake } from './utils/keepAwake';
import {
  compressDroppedImageFile,
  compressImagePathOrQuery,
  formatBytesCompact,
  isImageDropEvent,
} from './utils/imageCompressor';
import {
  buyOrToggleProp,
  isProductiveApp,
  loadXpState,
  recordProductiveTick,
} from './state/xpStore';
import { checkCallStatus, createCallWatchdog } from './utils/callWatchdog';
import { subscribeSystemVitals } from './utils/systemVitals';
import {
  subscribe,
  publish,
  TOPICS,
  addRule,
  getProactiveState,
  setProactiveEnabled,
  setSpeechEnqueuer,
  updateCodingSession,
  tickProactive,
  fireTimeOfDay,
  connectWindowFocus,
  connectMediaStatus,
  connectVitals,
  connectAppSwitch,
  getStaticSuggestion,
} from './utils/proactiveBus';
import { subscribeDownloadsWatchdog } from './utils/downloadsWatchdog';
import { getPetSimStatus, normalizePetSimState } from './utils/petSimView';
import { pickScreenColor } from './utils/screenEyedropper';
import { searchFileContents } from './utils/contentSearch';
import {
  activateProLicense,
  canSpendTokens,
  capAiInput,
  capScreenInput,
  clearByokState,
  clearProState,
  consumeFreeAsk,
  consumeFreeBuild,
  estimateTokens,
  formatTokens,
  loadBuildUsageState,
  loadByokState,
  loadProState,
  loadTokenUsageState,
  loadUsageState,
  recordTokens,
  revalidateProLicense,
  saveByokState,
} from './state/usageStore';
import { inspectClipboard } from './desktop/clipboardWatcher';
import {
  PET_STATE_ACTIONS,
  createPetState,
  petStateReducer,
  selectPetState,
} from './desktop/petStateMachine';
import { createSpeechQueue } from './desktop/speechQueue';
import {
  clampBubbleX,
  clampPetToWorkArea,
  loadLastPosition,
  saveLastPosition,
} from './desktop/workArea';
import { createClickThroughHysteresis, decideCollapse } from './desktop/collapseRules';
import {
  createCountdownClock,
  loadLocalFocusStreak,
  recordLocalFocusStreak,
} from './desktop/focusTimer';
import { useChatStore } from './chat/useChatStore';
import {
  addToStash,
  addStructuredStashLog,
  extractDropPayload,
  formatStashForSummary,
  loadStash,
  normalizeTag,
  removeFromStash,
} from './desktop/pocketStash';
import {
  getCursorClientPos,
  getDefaultProjectsDir,
  getExeFilename,
  getMediaStatus,
  getPetState,
  getWorkArea,
  isTauriEnv,
  launchWorkspace,
  notePetInteraction,
  openInVscode,
  openPathViaOpener,
  openTextInEditor,
  panicClean,
  panicCleanPreview,
  loadPanicCleanJournal,
  pollActiveApp,
  readActiveScreenText,
  readClipboardText,
  readLocalDocument,
  revealPathViaOpener,
  runSafeMacro,
  recordLocalAction,
  sanitizeNoteFilename,
  searchUserFiles,
  setClickThrough,
  streamWriteFile,
  subscribeMediaStatus,
  subscribeTrayEvents,
  undoPanicClean,
  writeClipboardText,
  expandWindow,
  collapseWindow,
  generateDeliverable,
  openUrlOrApp,
  scaffoldAndOpenVSCode,
} from './desktop/tauriBridge';

type PetState = 'idle' | 'listening' | 'executing' | 'coding' | 'success' | 'alert' | 'dragged' | 'thinking' | 'running' | 'editing' | 'review' | 'failed';
type PillTab = 'chat' | 'home' | 'build' | 'stash' | 'settings';
type MemoryStashOpen = boolean;
type PetType = 'bitbot' | 'mochicat' | 'sprout' | 'kurobear';
type VibeType = 'bestie' | 'hype' | 'silent';

interface PetConfig {
  petType: PetType;
  petName: string;
  vibe: VibeType;
  devPackEnabled: boolean;
}

interface StashItem {
  id: string;
  value?: string;
  kind: string;
  tag: 'Code' | 'Link' | 'File' | 'Note';
  createdAt: number;
  // Phase 5: structured routine/output log fields (optional — free-text items omit these).
  task?: string;
  time?: number;
  status?: string;
  outputPath?: string;
  outputSnippet?: string;
}

interface ClipboardAlert {
  kind: string;
  label: string;
  actionLabel: string;
  result: string;
  preview: string;
  swatch?: string;
  requiresAi: boolean;
  source: string;
}

interface FileSearchResult {
  name: string;
  path: string;
  folder: string;
  ext: string;
  sizeBytes: number;
  modifiedMs?: number;
  lineNumber?: number;
  snippet?: string;
  matchCount?: number;
}

interface ClipboardToolMatch {
  id: string;
  kind: string;
  badge: string;
  label: string;
  actionLabel: string;
  preview: string;
  detail: string;
  result: string;
  swatch?: string;
  source: string;
}

interface ActionResult {
  kind: string;
  headline: string;
  bullets: string[];
  fixSnippet: string;
  badge?: string;
  swatch?: string;
  copyLabel?: string;
  isResume?: boolean;
  isMultiPagePdf?: boolean;
  screenTruncated?: boolean;
  aiExplainText?: string;
  aiExplainTitle?: string;
  notePath?: string;
  noteFilename?: string;
  url?: string;
  altUrl?: string;
  altLabel?: string;
  files?: FileSearchResult[];
}

interface UndoPayload {
  movedCount: number;
  moves: Array<{ from: string; to: string }>;
}

interface TokenUsageState {
  date: string;
  freeTokensUsed: number;
  limit: number;
  remaining: number;
  percentRemaining: number;
  isPro: boolean;
}

interface UsageState {
  date: string;
  used: number;
  limit: number;
  remaining: number;
}

interface ProState {
  active: boolean;
  isPro?: boolean;
  mode: string;
  licenseKey?: string;
  keyMasked: string;
  activatedAt: string;
  unlockedShells: string[];
  unlockedVibes: string[];
}

interface ByokState {
  active: boolean;
  provider: 'gemini' | 'openrouter' | 'groq';
  apiKey: string;
  keyMasked: string;
}

interface UpgradePrompt {
  reason: 'limit' | 'large_file' | 'pro_feature';
  feature?: string;
}

interface PendingConfirm {
  toolId: string;
  label: string;
  warning: string;
}

interface MediaStatus {
  playing: boolean;
  app: string;
  title: string;
}

interface PetSimState {
  version: number;
  energy: number;
  focus: number;
  mood: number;
  boredom: number;
  activity: string;
  moodLabel: string;
  lastInteractionMs: number;
  lastSessionMs: number;
  lastTickMs: number;
  dayKey: number;
  timeOfDay: string;
  circadian: {
    phase: string;
    energyDrainMultiplier: number;
    focusGainMultiplier: number;
    boredomGainMultiplier: number;
    moodBias: number;
  };
}

interface TrayHandlers {
  onToggleHud?: () => void;
  onOpenHud?: () => void;
  onPause?: () => void;
  onSettings?: () => void;
  onWindowFocusChanged?: (focused: boolean) => void;
  onDisplayMetricsChanged?: () => void;
  onRoutineDue?: (payload: any) => void;
  onPetState?: (state: unknown) => void;
}

interface XpState {
  xp: number;
  totalXpEarned: number;
  productiveMs: number;
  ownedPropIds: string[];
  equippedPropIds: string[];
  lastProductiveApp: string;
}

const PET_SIZE = 128;
const PILL_WIDTH = 344;
const FLOOR_INSET = 8;
const FOCUS_SECONDS = 25 * 60;
const STREAK_KEY = 'deskpet_focus_streak_v1';

const MACRO_META: Record<string, { label: string; destructive: boolean; warning?: string }> = {
  git_status: { label: 'git status', destructive: false },
  toggle_dark_mode: { label: 'Dark Mode', destructive: false },
  toggle_mute: { label: 'Toggle Mute', destructive: false },
  kill_port_3000: {
    label: 'Free Port 3000',
    destructive: true,
    warning: 'Force-stops any local process currently listening on port 3000.',
  },
  empty_trash: {
    label: 'Empty Trash',
    destructive: true,
    warning: 'Permanently removes items inside your Trash / Recycle Bin.',
  },
};

function loadFocusStreak(): number {
  try {
    return loadLocalFocusStreak(window.localStorage, STREAK_KEY).count;
  } catch {
    return 0;
  }
}

export default function App() {
  const isTauri = isTauriEnv();
  const simRef = useRef<ReturnType<typeof createDesktopSim> | null>(null);
  const rafRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const actorRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const toastRef = useRef<HTMLDivElement | null>(null);
  const downloadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const licenseInputRef = useRef<HTMLInputElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const lastSeenClipRef = useRef<string>('');
  const lastTrayToggleAtRef = useRef<number>(0);
  const clickThroughRef = useRef<boolean>(isTauri);
  const clickThroughHysteresisRef = useRef(createClickThroughHysteresis(2));
  const speechQueueRef = useRef(createSpeechQueue({ maxQueued: 3, maxLength: 180 }));
  const focusClockRef = useRef(createCountdownClock());
  const lastSavedPosRef = useRef<string>('');

  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    lastX: 0,
    lastY: 0,
    lastT: 0,
    vx: 0,
    vy: 0,
  });

  const [petConfig, setPetConfig] = useState<PetConfig>(
    () => resolveStartupPetConfig('') as PetConfig
  );
  const [viewMode, setViewMode] = useState<'landing' | 'overlay'>(() => (isTauri ? 'overlay' : 'landing'));
  const [pose, setPose] = useState({ x: 600, y: 420, scaleX: 1, scaleY: 1, facing: -1 });
  const [viewport, setViewport] = useState({ width: 1280, height: 720 });
  const [look, setLook] = useState({ x: 0, y: 0 });

  const [paused, setPaused] = useState(false);
  const [petMachine, dispatchPet] = useReducer(petStateReducer, undefined, () => createPetState());
  const petMachineRef = useRef(petMachine);
  petMachineRef.current = petMachine;
  const pillOpen = petMachine.pillOpen;
  const petState = selectPetState(petMachine) as PetState;
  const setPillOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    const current = petMachineRef.current.pillOpen;
    const value = typeof next === 'function' ? (next as (open: boolean) => boolean)(current) : next;
    dispatchPet({ type: PET_STATE_ACTIONS.SET_PILL_OPEN, value: Boolean(value) });
  }, []);
  const [activeTab, setActiveTab] = useState<PillTab>('chat');
  const [memoryStashOpen, setMemoryStashOpen] = useState<MemoryStashOpen>(false);
  const chat = useChatStore({ petName: petConfig.petName, vibe: petConfig.vibe });
  const [showHint, setShowHint] = useState(true);


  const [dropActive, setDropActive] = useState(false);

  const [execProgress, setExecProgress] = useState(0);
  const [speechBubble, setSpeechBubble] = useState<any | null>(null);
  const syncSpeechBubble = useCallback(() => {
    setSpeechBubble(speechQueueRef.current.getActive(Date.now()));
  }, []);
  const enqueueSpeech = useCallback(
    (item: Record<string, unknown>) => {
      const result = speechQueueRef.current.enqueue(item, Date.now());
      syncSpeechBubble();
      return result;
    },
    [syncSpeechBubble]
  );
  const dismissSpeech = useCallback(
    (id: string) => {
      speechQueueRef.current.dismiss(id, Date.now());
      syncSpeechBubble();
    },
    [syncSpeechBubble]
  );
  const clipboardAlert = (speechBubble?.kind === 'alert' ? speechBubble.alert : null) as ClipboardAlert | null;
  const toast = (speechBubble?.kind === 'toast' ? speechBubble : null) as {
    id: string;
    text: string;
    undo?: boolean;
    badge?: string;
    swatch?: string;
    bullets?: string[];
    code?: string;
    copyLabel?: string;
    isResume?: boolean;
  } | null;
  const dismissClipboardAlert = useCallback(() => {
    const current = speechQueueRef.current.getActive(Date.now());
    if (current && current.kind === 'alert') {
      speechQueueRef.current.dismiss(current.id, Date.now());
    }
    dispatchPet({ type: PET_STATE_ACTIONS.SET_ALERT, value: false });
    syncSpeechBubble();
  }, [syncSpeechBubble]);

  const [command, setCommand] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [lastCleanUndo, setLastCleanUndo] = useState<UndoPayload | null>(null);
  const [clipboardTool, setClipboardTool] = useState<ClipboardToolMatch | null>(null);
  const [usage, setUsage] = useState<UsageState>(() => loadUsageState() as UsageState);
  const [buildUsage, setBuildUsage] = useState<UsageState>(() => loadBuildUsageState() as UsageState);
  const [tokenUsage, setTokenUsage] = useState<TokenUsageState>(() => loadTokenUsageState() as TokenUsageState);
  const [activeFilePath, setActiveFilePath] = useState('');
  const [proState, setProState] = useState<ProState>(() => loadProState() as ProState);
  const [byokState, setByokState] = useState<ByokState>(() => loadByokState() as ByokState);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePrompt | null>(null);
  const [notepadPreview, setNotepadPreview] = useState<{
    filename: string;
    path: string;
    content: string;
    simulated: boolean;
    fallbackReason?: string;
  } | null>(null);

  const [agentSayText, setAgentSayText] = useState('');
  const unsubAgentStateRef = useRef<(() => void) | null>(null);
  const unsubAgentSayRef = useRef<(() => void) | null>(null);

  const [stash, setStash] = useState<StashItem[]>(() => loadStash() as StashItem[]);
  const [manualNote, setManualNote] = useState('');

  // Locked In focus timer + streak
  const [focusActive, setFocusActive] = useState(false);
  const [focusSecondsLeft, setFocusSecondsLeft] = useState(FOCUS_SECONDS);
  const [focusStreak, setFocusStreak] = useState<number>(() => loadFocusStreak());

  // Vibe Sync media status & procedural sound state
  const [vibeSyncActive, setVibeSyncActive] = useState(false);
  const [mediaStatus, setMediaStatus] = useState<MediaStatus>({ playing: false, app: '', title: '' });
  const [soundActive, setSoundActive] = useState({ brown: false, rain: false, drone: false });
  const [audioVolumes, setAudioVolumes] = useState({ brown: 0.34, rain: 0.32, drone: 0.22 });

  // Coffee Mode, Focus XP & Pixel Shop, Call Watchdog, Vitals Mood & Downloads Watchdog (all 0-token local modules)
  const [keepAwake, setKeepAwakeState] = useState(false);
  const [xpState, setXpState] = useState<XpState>(() => loadXpState() as XpState);
  const [onAirApp, setOnAirApp] = useState('');
  const callWatchdogRef = useRef(createCallWatchdog(soundSynth));
  const [vitals, setVitals] = useState<{
    cpuPercent: number;
    ramPercent: number;
    batteryPercent: number | null;
    isCharging: boolean;
    hasBattery: boolean;
    mood: string;
  } | null>(null);
  const [petSim, setPetSim] = useState<PetSimState | null>(null);
  const [downloadNotice, setDownloadNotice] = useState<{
    path: string;
    name: string;
    ext: string;
    isImage: boolean;
    headline: string;
    message: string;
  } | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() => checkIsOffline());

  const say = useCallback(
    (
      event: string,
      data: Record<string, unknown> = {},
      opts?: {
        undo?: boolean;
        badge?: string;
        swatch?: string;
        bullets?: string[];
        code?: string;
        copyLabel?: string;
        isResume?: boolean;
        ms?: number;
      }
    ) => {
      const text = formatVibeMessage(petConfig.vibe, event, {
        petName: petConfig.petName,
        ...data,
      });
      enqueueSpeech({
        kind: 'toast',
        priority: 'say',
        text,
        ttlMs: opts?.ms ?? 3600,
        undo: Boolean(opts?.undo),
        badge: opts?.badge,
        swatch: opts?.swatch,
        bullets: opts?.bullets,
        code: opts?.code,
        copyLabel: opts?.copyLabel,
        isResume: opts?.isResume,
      });
      return text;
    },
    [petConfig.vibe, petConfig.petName, enqueueSpeech]
  );

  const updatePetConfig = useCallback((patch: Partial<PetConfig>) => {
    setPetConfig((prev) => {
      const merged = savePetConfig({ ...prev, ...patch }) as PetConfig;
      return merged;
    });
  }, []);

  const flashSuccess = useCallback(
    (
      event?: string,
      data?: Record<string, unknown>,
      opts?: {
        undo?: boolean;
        badge?: string;
        swatch?: string;
        bullets?: string[];
        code?: string;
        copyLabel?: string;
        isResume?: boolean;
        ms?: number;
      }
    ) => {
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
    setExecProgress(100);
    dispatchPet({ type: PET_STATE_ACTIONS.FLASH_SUCCESS });
    soundSynth.playSuccess();
    if (event) say(event, data, opts);
    statusTimerRef.current = window.setTimeout(() => {
      setExecProgress(0);
      dispatchPet({ type: PET_STATE_ACTIONS.CLEAR_SUCCESS });
    }, 1550);
  }, [say]);

  const startExecuting = useCallback(() => {
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
    dispatchPet({ type: PET_STATE_ACTIONS.START_EXECUTING });
    setExecProgress(16);
    progressTimerRef.current = window.setInterval(() => {
      setExecProgress((p) => (p >= 90 ? 90 : p + 9));
    }, 180);
  }, []);

  const stopExecuting = useCallback(() => {
    if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
    setExecProgress(0);
    dispatchPet({ type: PET_STATE_ACTIONS.STOP_EXECUTING });
  }, []);

  const applyCollapseDecision = useCallback(
    (event: 'blur' | 'pet-click' | 'alt-space' | 'tray') => {
      const decision = decideCollapse(event, { menuOpen: petMachineRef.current.pillOpen });
      if (decision.menuOpen !== petMachineRef.current.pillOpen) {
        dispatchPet({ type: PET_STATE_ACTIONS.SET_PILL_OPEN, value: decision.menuOpen });
      }
      if (decision.menuOpen) {
        window.setTimeout(() => {
          const target =
            document.getElementById('dp-chat-input') ||
            document.getElementById('dp-pill-input');
          if (target && typeof (target as HTMLElement).focus === 'function') {
            (target as HTMLElement).focus();
          }
        }, 0);
      }
      if (isTauri) {
        if (decision.windowAction === 'expand') void expandWindow();
        else if (decision.windowAction === 'collapse') void collapseWindow();
      }
      return decision;
    },
    [isTauri]
  );

  const forceClickThrough = useCallback(
    (ignore: boolean) => {
      clickThroughRef.current = ignore;
      clickThroughHysteresisRef.current.reset(ignore);
      if (isTauri) void setClickThrough(ignore);
    },
    [isTauri]
  );

  // Restore the last Panic Clean journal so Undo works across restarts.
  useEffect(() => {
    let mounted = true;
    void loadPanicCleanJournal().then((journal) => {
      if (mounted && journal?.moves?.length) {
        setLastCleanUndo({ movedCount: journal.moves.length, moves: journal.moves });
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Startup initialization: parse exe filename (Tauri), bounds, and tray events
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      void getPetState().then((state) => {
        const normalized = normalizePetSimState(state);
        if (mounted && normalized) setPetSim(normalized as PetSimState);
      });
      if (isTauri) {
        const exeName = await getExeFilename();
        if (mounted && exeName) {
          setPetConfig(resolveStartupPetConfig(exeName) as PetConfig);
        }
      }
      const area = await getWorkArea();
      if (!mounted) return;
      const workWidth = Math.max(320, area.width);
      const workHeight = Math.max(260, area.height);
      setViewport({ width: workWidth, height: workHeight });
      const sim = createDesktopSim(workWidth, workHeight, FLOOR_INSET);
      simRef.current = sim;
      const localArea = { x: 0, y: 0, width: workWidth, height: workHeight };
      const saved = loadLastPosition();
      if (saved) {
        const clamped = clampPetToWorkArea(saved, localArea, PET_SIZE, PET_SIZE, FLOOR_INSET);
        sim.x = clamped.x;
        sim.y = clamped.y;
        sim.targetX = clamped.x;
        sim.vx = 0;
        sim.vy = 0;
        sim.isGrounded = true;
      } else {
        const clamped = clampPetToWorkArea(
          { x: sim.x, y: sim.y },
          localArea,
          PET_SIZE,
          PET_SIZE,
          FLOOR_INSET
        );
        sim.x = clamped.x;
        sim.y = clamped.y;
      }
      setPose({ x: sim.x, y: sim.y, scaleX: 1, scaleY: 1, facing: sim.facing });
    };
    void init();

    const reclampToWorkArea = async () => {
      if (!mounted) return;
      const area = await getWorkArea();
      if (!mounted || !area) return;
      const workWidth = Math.max(320, area.width);
      const workHeight = Math.max(260, area.height);
      setViewport({ width: workWidth, height: workHeight });
      const sim = simRef.current;
      if (!sim) return;
      updateSimBounds(sim, workWidth, workHeight, FLOOR_INSET);
      const clamped = clampPetToWorkArea(
        { x: sim.x, y: sim.y },
        { x: 0, y: 0, width: workWidth, height: workHeight },
        PET_SIZE,
        PET_SIZE,
        FLOOR_INSET
      );
      sim.x = clamped.x;
      sim.y = clamped.y;
    };

    const onResize = () => {
      void reclampToWorkArea();
    };
    window.addEventListener('resize', onResize);

    const unsubTray = subscribeTrayEvents({
      onToggleHud: () => {
        const now = performance.now();
        if (now - lastTrayToggleAtRef.current < 180) return;
        lastTrayToggleAtRef.current = now;
        soundSynth.playClick();
        forceClickThrough(false);
        applyCollapseDecision('tray');
      },
      onOpenHud: () => {
        lastTrayToggleAtRef.current = performance.now();
        soundSynth.playClick();
        forceClickThrough(false);
        applyCollapseDecision('pet-click');
      },
      onPause: () => setPaused((p) => !p),
      onSettings: () => {
        lastTrayToggleAtRef.current = performance.now();
        forceClickThrough(false);
        setActiveTab('settings');
        applyCollapseDecision('pet-click');
      },
      onWindowFocusChanged: (focused: boolean) => {
        if (!focused) {
          applyCollapseDecision('blur');
        }
      },
      onDisplayMetricsChanged: () => {
        void reclampToWorkArea();
      },
      onPetState: (state: unknown) => {
        const normalized = normalizePetSimState(state);
        if (normalized) setPetSim(normalized as PetSimState);
      },
    });

    // Listen for coding-agent state changes from external IDE/CLI hooks
    if (isTauri) {
      const unsubAgentState = window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen('pixo://agent-state', (event) => {
        try {
          const data = event.payload;
          if (data?.state) {
            const state = String(data.state);
            if (['thinking', 'running', 'editing', 'review', 'failed', 'success', 'idle'].includes(state)) {
              dispatchPet({ type: PET_STATE_ACTIONS.SET_AGENT_STATE, value: state });
            }
          }
        } catch {
          // ignore
        }
      });
      const unsubAgentSay = window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen('pixo://agent-say', (event) => {
        try {
          const data = event.payload;
          if (data?.text) {
            const text = String(data.text);
            if (text && text.length > 0) {
              setAgentSayText(text);
              setTimeout(() => setAgentSayText(''), 4000);
            }
          }
        } catch {
          // ignore
        }
      });
      // Store unsubscribers for cleanup
      unsubAgentStateRef.current = unsubAgentState;
      unsubAgentSayRef.current = unsubAgentSay;
    }

    const hintTimer = window.setTimeout(() => setShowHint(false), 6200);
    return () => {
      mounted = false;
      window.removeEventListener('resize', onResize);
      unsubTray();
      if (unsubAgentStateRef.current) unsubAgentStateRef.current();
      if (unsubAgentSayRef.current) unsubAgentSayRef.current();
      window.clearTimeout(hintTimer);
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
      if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
      soundSynth.stopAllAmbient();
    };
  }, [isTauri]);

  const handleRoutineDue = useCallback(
    async (payload: { tasks?: Array<{ id?: string; name?: string; prompt?: string }> } | Array<{ id?: string; name?: string; prompt?: string }>) => {
      const tasks = Array.isArray(payload) ? payload : Array.isArray(payload?.tasks) ? payload.tasks : [];
      for (const task of tasks) {
        const name = String(task?.name || 'Routine');
        const prompt = String(task?.prompt || '').trim();
        if (!prompt) continue;
        try {
          const route = await runAiRoute({
            prompt,
            context: '',
            petName: petConfig.petName,
            vibe: petConfig.vibe,
          });
          const reply = String(route?.reply || 'Routine completed.').trim() || 'Routine completed.';
          setStash((cur) =>
            addStructuredStashLog(cur, {
              task: `Routine: ${name}`,
              status: 'completed',
              time: Date.now(),
              outputSnippet: reply.slice(0, 1200),
            }) as StashItem[]
          );
          flashSuccess('default', { message: reply.slice(0, 100) }, { badge: 'ROUTINE', ms: 5000 });
        } catch (err: any) {
          const msg = err instanceof Error && err.message ? err.message : 'Routine failed.';
          setStash((cur) =>
            addStructuredStashLog(cur, {
              task: `Routine: ${name}`,
              status: 'failed',
              time: Date.now(),
              outputSnippet: msg.slice(0, 1200),
            }) as StashItem[]
          );
          say('error', { message: msg }, { badge: 'ROUTINE' });
        }
      }
    },
    [petConfig.petName, petConfig.vibe, flashSuccess, say]
  );

  useEffect(() => {
    if (!isTauri) return;
    const unsub = subscribeTrayEvents({
      onRoutineDue: (payload: any) => {
        void handleRoutineDue(payload);
      },
    });
    return unsub;
  }, [isTauri, handleRoutineDue]);

  // Opening the Command Pill counts as a local pet interaction (0 tokens)
  useEffect(() => {
    if (pillOpen) void notePetInteraction();
  }, [pillOpen]);

  // Focus countdown uses a wall-clock deadline (drift/suspend/clock-change safe).
  useEffect(() => {
    if (!focusActive) return;
    let completed = false;
    const tick = () => {
      if (completed) return;
      const left = focusClockRef.current.tick();
      if (left === null) return;
      setFocusSecondsLeft(left);
      if (left <= 0) {
        completed = true;
        focusClockRef.current.stop();
        setFocusActive(false);
        setFocusStreak((s) => {
          const stored = loadLocalFocusStreak(window.localStorage, STREAK_KEY);
          const base = { count: Math.max(s, stored.count), lastDate: stored.lastDate || '' };
          const next = recordLocalFocusStreak(window.localStorage, STREAK_KEY, base);
          return next.count;
        });
        setFocusSecondsLeft(FOCUS_SECONDS);
        soundSynth.playFocusComplete();
        flashSuccess('locked_in_complete', { minutes: 25 });
      }
    };
    tick();
    const id = window.setInterval(tick, 250);
    const onResume = () => {
      // Re-read the deadline after sleep or tab resume; complete right away if passed.
      focusClockRef.current.realign();
      tick();
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [focusActive, flashSuccess]);

  // Check clipboard locally with zero tokens whenever the Command Pill opens or chip is clicked
  const checkClipboardForTool = useCallback(async (manual = false) => {
    const raw = await readClipboardText();
    const detected = detectClipboardTool(raw) as ClipboardToolMatch | null;
    setClipboardTool(detected);
    if (manual && !detected) {
      soundSynth.playClick();
      const msg = raw.trim()
        ? 'No tracking URL, JSON, timestamp, or hex color detected.'
        : 'Clipboard is empty or blocked by browser permissions.';
      setResult({
        kind: 'info',
        badge: '0 TOKENS • LOCAL',
        headline: 'Clipboard checked',
        bullets: [msg],
        fixSnippet: '',
      });
    }
  }, []);

  // Keep state synced with pill open/close
  useEffect(() => {
    if (pillOpen) {
      setShowHint(false);
      setUsage(loadUsageState() as UsageState);
      setBuildUsage(loadBuildUsageState() as UsageState);
      setTokenUsage(loadTokenUsageState() as TokenUsageState);
      void checkClipboardForTool(false);
      window.setTimeout(() => {
        const target =
          (activeTab === 'chat'
            ? document.getElementById('dp-chat-input')
            : document.getElementById('dp-pill-input')) || inputRef.current;
        if (target && typeof (target as HTMLElement).focus === 'function') {
          (target as HTMLElement).focus();
        }
      }, 60);
    }
  }, [pillOpen, checkClipboardForTool]);

  // Focus mode and TTL speech-bubble auto-dismiss feed the state machine / queue.
  useEffect(() => {
    dispatchPet({ type: PET_STATE_ACTIONS.SET_FOCUS, value: focusActive });
  }, [focusActive]);

  useEffect(() => {
    if (!speechBubble) return;
    const remaining = Math.max(0, Number(speechBubble.expiresAt || Date.now()) - Date.now());
    const timer = window.setTimeout(() => {
      const snapshot = speechQueueRef.current.snapshot(Date.now());
      const hasAlert = [snapshot.active, ...snapshot.queued].some(
        (entry) => entry && entry.kind === 'alert'
      );
      if (!hasAlert) {
        dispatchPet({ type: PET_STATE_ACTIONS.SET_ALERT, value: false });
      }
      syncSpeechBubble();
    }, remaining + 10);
    return () => window.clearTimeout(timer);
  }, [speechBubble, syncSpeechBubble]);

  // Persist the pet's last position.
  useEffect(() => {
    if (viewMode !== 'overlay') return;
    const persist = () => {
      const sim = simRef.current;
      if (!sim) return;
      const rounded = { x: Math.round(sim.x), y: Math.round(sim.y) };
      const key = `${rounded.x},${rounded.y}`;
      if (key === lastSavedPosRef.current) return;
      lastSavedPosRef.current = key;
      saveLastPosition(rounded);
    };
    const id = window.setInterval(persist, 1000);
    window.addEventListener('beforeunload', persist);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('beforeunload', persist);
      persist();
    };
  }, [viewMode]);

  // Alt+Space toggles command pill; Ctrl+Alt+P fallback; Esc/Escape closes it; click pet expands.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'overlay') return;
      const isAltSpace =
        e.altKey &&
        (e.code === 'Space' || e.code === 'NumpadSpace') &&
        !e.ctrlKey &&
        !e.metaKey;
      const isCtrlAltP =
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        (e.code === 'KeyP' || e.key.toLowerCase() === 'p');
      if (isAltSpace || isCtrlAltP) {
        e.preventDefault();
        if (isTauri && performance.now() - lastTrayToggleAtRef.current < 180) {
          return;
        }
        lastTrayToggleAtRef.current = performance.now();
        soundSynth.playClick();
        applyCollapseDecision('alt-space');
      } else if (e.key === 'Escape' || e.key === 'Escape') {
        setPendingConfirm(null);
        setNotepadPreview(null);
        setPillOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, isTauri, applyCollapseDecision, setPillOpen]);

  // 60fps desktop pet physics loop
  useEffect(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const sim = simRef.current;
      if (sim) {
        const freezeWalk = pillOpen || petState === 'executing' || petState === 'coding' || petState === 'listening' || focusActive;
        stepDesktopSim(sim, dt, {
          paused: paused || (freezeWalk && sim.isGrounded && sim.state !== 'dragged'),
          onBounce: (impact: number) => soundSynth.playBounce(impact),
        });
        setPose({
          x: sim.x,
          y: sim.y,
          scaleX: sim.scaleX,
          scaleY: sim.scaleY,
          facing: sim.facing,
        });
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [paused, pillOpen, petState, focusActive]);

  // Smooth cursor eye tracking + dynamic Tauri cursor click-through
  useEffect(() => {
    const evaluateClickThroughAt = (clientX: number, clientY: number) => {
      if (!isTauri) return;
      const overActor = isPointInRect(clientX, clientY, actorRef.current?.getBoundingClientRect(), 6);
      const overPill = pillOpen && isPointInRect(clientX, clientY, pillRef.current?.getBoundingClientRect(), 2);
      const overAlert =
        Boolean(clipboardAlert) && isPointInRect(clientX, clientY, alertRef.current?.getBoundingClientRect(), 2);
      const overToast =
        !pillOpen && !clipboardAlert && Boolean(toast) && isPointInRect(clientX, clientY, toastRef.current?.getBoundingClientRect(), 2);
      const overDownload =
        !pillOpen &&
        !clipboardAlert &&
        !toast &&
        Boolean(downloadNotice) &&
        isPointInRect(clientX, clientY, downloadRef.current?.getBoundingClientRect(), 2);
      const shouldIgnore = !(
        dragRef.current.active ||
        Boolean(notepadPreview) ||
        overActor ||
        overPill ||
        overAlert ||
        overToast ||
        overDownload
      );
      clickThroughHysteresisRef.current.sample(shouldIgnore, (ignore) => {
        clickThroughRef.current = ignore;
        void setClickThrough(ignore);
      });
    };

    const updateEyeLook = (clientX: number, clientY: number) => {
      if (stageRef.current) {
        stageRef.current.style.setProperty('--dp-spot-x', `${clientX}px`);
        stageRef.current.style.setProperty('--dp-spot-y', `${clientY}px`);
      }

      const sim = simRef.current;
      if (sim) {
        const eyeCx = sim.x;
        const eyeCy = sim.y - PET_SIZE * 0.56;
        const dx = clientX - eyeCx;
        const dy = clientY - eyeCy;
        const dist = Math.hypot(dx, dy) || 1;
        const factor = Math.min(1, dist / 220);
        setLook({ x: (dx / dist) * factor, y: (dy / dist) * factor });
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      updateEyeLook(e.clientX, e.clientY);
      evaluateClickThroughAt(e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    if (!isTauri) {
      return () => window.removeEventListener('pointermove', onPointerMove);
    }

    if (notepadPreview && clickThroughRef.current) {
      forceClickThrough(false);
    }

    // Poll OS cursor position in Tauri because Windows WS_EX_TRANSPARENT suppresses pointermove while click-through is true
    let disposed = false;
    let inFlight = false;
    const pollId = window.setInterval(async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        const pos = await getCursorClientPos();
        if (!disposed && pos) {
          updateEyeLook(pos.x, pos.y);
          evaluateClickThroughAt(pos.x, pos.y);
        }
      } finally {
        inFlight = false;
      }
    }, 45);

    return () => {
      disposed = true;
      window.clearInterval(pollId);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [isTauri, pillOpen, clipboardAlert, toast, downloadNotice, notepadPreview, forceClickThrough]);

  // Vibe Sync media status: Rust SMTC watcher emits events only on change (no 5s polling).
  useEffect(() => {
    if (!isTauri || !vibeSyncActive) return;
    let active = true;
    void getMediaStatus().then((status) => {
      if (active) setMediaStatus(status as MediaStatus);
    });
    const unsub = subscribeMediaStatus((status: any) => {
      if (active) setMediaStatus(status as MediaStatus);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [isTauri, vibeSyncActive]);

  // Live Focus XP: +10 XP every 5 mins active in productive apps (VS Code, Figma, Docs, Terminal)
  useEffect(() => {
    if (viewMode !== 'overlay') return;
    const TICK_MS = 30_000;
    const id = window.setInterval(async () => {
      let productive = false;
      let appLabel = '';
      if (isTauri) {
        const appInfo = await pollActiveApp();
        if (isProductiveApp(appInfo)) {
          productive = true;
          appLabel = String(appInfo?.processName || appInfo?.windowTitle || 'Workspace');
        }
      } else if (focusActive) {
        productive = true;
        appLabel = 'Focus Session';
      }
      if (!productive) return;
      const tick = recordProductiveTick(TICK_MS, appLabel);
      setXpState(tick.state as XpState);
      if (tick.awardedXp > 0) {
        flashSuccess(
          'default',
          { message: `+${tick.awardedXp} Focus XP (${appLabel || 'Workspace'})` },
          { badge: '0 TOKENS • FOCUS XP', ms: 3400 }
        );
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [viewMode, isTauri, focusActive, flashSuccess]);

  // Call Watchdog: auto-mute Web Audio brown-noise/rain soundscapes during Zoom/Meet/Teams/Discord
  useEffect(() => {
    if (viewMode !== 'overlay') return;
    const watchdog = callWatchdogRef.current;
    let active = true;
    const pollCall = async () => {
      const status = await checkCallStatus();
      if (!active) return;
      const res = watchdog.applyCallStatus(status.inCall, status.appName);
      setOnAirApp(res.onAir ? res.appName : '');
      if (res.changedToOnAir) {
        say(
          'default',
          { message: `${res.appName} detected — auto-muted soundscape.` },
          { badge: 'ON AIR • MUTED', ms: 3600 }
        );
      } else if (res.changedToIdle) {
        say(
          'default',
          { message: `${res.endedApp || 'Call'} ended — soundscape restored.` },
          { badge: '0 TOKENS • LOCAL', ms: 2800 }
        );
      }
    };
    void pollCall();
    const id = window.setInterval(() => void pollCall(), 6000);
    return () => {
      active = false;
      window.clearInterval(id);
      watchdog.reset();
    };
  }, [viewMode, say]);

  useEffect(() => {
    return () => {
      void setKeepAwake(false);
    };
  }, []);

  // System Vitals Mood Engine + Downloads Folder Watchdog (async Rust background loops)
  useEffect(() => {
    if (viewMode !== 'overlay') return;
          // Phase 5: proactive event bus — connect sensors to rules
      setSpeechEnqueuer(enqueueSpeech);
      connectWindowFocus();
      connectVitals(subscribeSystemVitals);
      connectMediaStatus(subscribeMediaStatus);

      const unsubVitals = subscribeSystemVitals((nextVitals) => {
        setVitals(nextVitals);
      });
    let dismissTimer: number | null = null;
    const unsubDownloads = subscribeDownloadsWatchdog((notice) => {
      setDownloadNotice(notice);
      soundSynth.playAlert();
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      dismissTimer = window.setTimeout(() => {
        setDownloadNotice((cur) => (cur?.path === notice.path ? null : cur));
      }, 15_000);
    });
    // Phase 5: proactive tick — runs every 10s to update coding session & evaluate rules
    const proactiveTickId = window.setInterval(() => {
      tickProactive(10_000);
    }, 10_000);

    // Fire time-of-day greeting on mount (throttled by rule)
    fireTimeOfDay();

    return () => {
      unsubVitals();
      unsubDownloads();
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      window.clearInterval(proactiveTickId);
    };
  }, [viewMode]);

  // Track browser/OS online & offline connectivity for True Offline Mode Resilience
  useEffect(() => {
    const sync = () => setIsOffline(checkIsOffline());
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  // Clipboard inspector (active automatically only when Dev Pack is toggled on in Settings)
  const evaluateClipboard = useCallback((rawText: string, force = false) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    if (!force && trimmed === lastSeenClipRef.current) return;
    const hit = inspectClipboard(trimmed) as ClipboardAlert | null;
    if (!hit) return;
    lastSeenClipRef.current = trimmed;
    enqueueSpeech({
      id: 'clipboard-alert',
      kind: 'alert',
      priority: 'alert',
      text: hit.label,
      ttlMs: 12000,
      alert: hit,
    });
    dispatchPet({ type: PET_STATE_ACTIONS.SET_ALERT, value: true });
    soundSynth.playAlert();
  }, [enqueueSpeech]);

  useEffect(() => {
    if (!petConfig.devPackEnabled || !isTauri) return;
    const id = window.setInterval(async () => {
      const txt = await readClipboardText();
      if (txt) evaluateClipboard(txt);
    }, 4000);
    return () => window.clearInterval(id);
  }, [petConfig.devPackEnabled, isTauri, evaluateClipboard]);

  // Unified AI helper routed with petName + vibe, 25k daily token fuel, 1.5k prompt / 6k single-page screen free caps
  const callPetAi = useCallback(
    async (payload: {
      command: string;
      contextText?: string;
      mode?: string;
      targetRole?: string;
      isResume?: boolean;
      screenSource?: string;
      isMultiPagePdf?: boolean;
      encoding?: string;
      lossy?: boolean;
    }) => {
      const latestTokens = loadTokenUsageState() as TokenUsageState;
      setTokenUsage(latestTokens);
      const isUnlimited = Boolean(proState.active || byokState.active);
      const isScreenMode = payload.mode === 'screen_read' || payload.mode === 'ats_audit';
      const isPageExplainMode = payload.mode === 'page_explain';
      const promptEst = estimateTokens(`${payload.command} ${payload.contextText || ''}`) + 180;

      if (!isUnlimited && !canSpendTokens(Math.min(promptEst, 250))) {
        soundSynth.playAlert();
        setUpgradePrompt({ reason: 'limit' });
        setActiveTab('home');
        setPillOpen(true);
        return;
      }

      if (isOffline || checkIsOffline()) {
        setIsOffline(true);
        const offlineMsg = getOfflineAiReply(petConfig.vibe, petConfig.petName);
        setResult({
          kind: 'info',
          badge: 'OFFLINE • LOCAL TOOLS READY',
          headline: 'Cloud brain napping (Offline)',
          bullets: [offlineMsg],
          fixSnippet: '',
        });
        setActiveTab('home');
        setPillOpen(true);
        say('default', { message: offlineMsg }, { badge: 'OFFLINE • LOCAL READY', ms: 5200 });
        return;
      }

      const cmdCap = capAiInput(payload.command, isUnlimited);
      const rawContext = String(payload.contextText || '');
      let cappedContext = '';
      let wasTruncated = cmdCap.truncated;
      let screenTruncated = false;

      // Phase 3: inject local context package BEFORE any cloud call.
      // Assembles pet state + memory + recent outcomes + foreground app + recent chat.
      if (payload.command && !isScreenMode && !isPageExplainMode) {
        try {
          // Build pet state snippet inline from available state
          const petSnippet = [
            `Pet: ${petConfig.petName}`,
            `Level: ${petMachine.level || 1}`,
            `Vibe: ${petConfig.vibe}`,
            petState.focusActive ? `Focus: ${Math.round(petState.focusSecondsLeft / 60)}m left` : 'Focus: idle',
            `Streak: ${petMachine.streak || 0}d`,
          ].join(' | ');

          const ctxString = await buildLocalContextString(
            payload.command,
            '',
            petSnippet
          );
          if (ctxString && ctxString.length > 0) {
            const withCtx = `--- LOCAL CONTEXT ---\r\n${ctxString}\r\n--- END CONTEXT ---\r\n\r\n${rawContext}`;
            cappedContext = withCtx.length <= MAX_CONTEXT_CHARS
              ? withCtx
              : withCtx.slice(0, MAX_CONTEXT_CHARS) + '... [truncated]';
            wasTruncated = true;
          }
        } catch {
          // Context injection is optional — fall back to no context
        }
      }

      if (isScreenMode) {
        const sc = capScreenInput(rawContext, isUnlimited);
        cappedContext = sc.text;
        screenTruncated = sc.truncated;
      } else if (isPageExplainMode) {
        cappedContext = rawContext.slice(0, MAX_ARTICLE_CHARS);
      } else {
        const budgetRemaining = isUnlimited ? Infinity : Math.max(0, 1500 - cmdCap.text.length);
        cappedContext = isUnlimited ? rawContext : rawContext.slice(0, budgetRemaining);
        wasTruncated = wasTruncated || cappedContext.length < rawContext.length;
      }

      const rawRole = String(payload.targetRole || '').trim();
      const cappedRole = isUnlimited ? rawRole.slice(0, 2400) : '';

      setUpgradePrompt(null);
      startExecuting();
      setResult(null);
      setPendingConfirm(null);

      try {
        const data = await runPetAssist({
          command: cmdCap.text,
          contextText: cappedContext,
          mode: payload.mode || 'auto',
          targetRole: cappedRole,
          isResume: Boolean(payload.isResume),
          petName: petConfig.petName,
          vibe: petConfig.vibe,
          byokOverride: byokState.active ? byokState : null,
        });
        const actualTokens = isScreenMode
          ? Math.max(1, estimateTokens(cappedContext))
          : (Number(data.estimatedTokens) ||
            estimateTokens(
              `${cmdCap.text}${cappedContext}${JSON.stringify(data.bullets || [])}${data.fixSnippet || ''}`
            ));
        if (!isUnlimited) {
          setUsage(consumeFreeAsk() as UsageState);
          setTokenUsage(recordTokens(actualTokens) as TokenUsageState);
        }
        const bullets = Array.isArray(data.bullets) ? data.bullets.map(String) : [];
        if (payload.lossy) {
          bullets.push(`Text encoding: ${payload.encoding || 'unknown'} (lossy fallback).`);
        }
        if (screenTruncated) {
          bullets.push(
            isUnlimited
              ? 'Read capped at 12,000 chars.'
              : 'Free single-page read capped at 6,000 chars.'
          );
        } else if (wasTruncated) {
          bullets.push('Free plan capped input to 1,500 chars.');
        }
        if (data.fellBackToFree) {
          bullets.push('Rate limit hit — auto-switched to openrouter/free.');
        }
        const fixSnippet = String(data.fixSnippet || '');
        const isAtsResult =
          String(data.kind) === 'ats_audit' ||
          payload.mode === 'ats_audit' ||
          Boolean(payload.isResume && fixSnippet);
        const copyLabel = isAtsResult ? 'Copy Improved Bullets' : 'Copy';
        const parsed: ActionResult = {
          kind: String(data.kind || 'answer'),
          headline: String(data.headline || 'Done'),
          bullets,
          fixSnippet,
          copyLabel,
          isResume: isAtsResult || Boolean(payload.isResume),
          isMultiPagePdf: Boolean(payload.isMultiPagePdf),
          screenTruncated,
          badge: isUnlimited
            ? (proState.active
                ? 'PRO'
                : data.fellBackToFree
                  ? 'FREE FALLBACK'
                  : byokState.provider === 'openrouter'
                    ? 'OPENROUTER'
                    : 'BYOK')
            : `-${formatTokens(actualTokens)} FUEL`,
        };
        setResult(parsed);
        setActiveTab('home');
        setPillOpen(true);
        if (!isUnlimited && (screenTruncated || wasTruncated || payload.isMultiPagePdf)) {
          setUpgradePrompt({
            reason: 'large_file',
            feature: 'Full Multi-Page Document (>6,000 chars)',
          });
        }
        if (isAtsResult) {
          flashSuccess(
            'default',
            { message: data.reaction || 'ATS resume audit ready!' },
            {
              badge: parsed.badge,
              bullets: bullets.slice(0, 3),
              code: fixSnippet,
              copyLabel: 'Copy Improved Bullets',
              isResume: true,
              ms: 9000,
            }
          );
        } else if (payload.mode === 'tldr_screen') {
          flashSuccess('tldr_done');
        } else if (payload.mode === 'fix_code' || fixSnippet) {
          flashSuccess(
            'default',
            { message: data.reaction || 'Code ready!' },
            { badge: parsed.badge, code: fixSnippet, ms: 6000 }
          );
          // Phase 5: publish code fix done event to proactive bus
          void publish(TOPICS.CODE_FIX_DONE, {
            success: true,
            description: data.headline || 'Code fix applied',
            time: Date.now(),
          });
        } else {
          flashSuccess(
            'default',
            { message: data.reaction || 'Done!' },
            { badge: parsed.badge, bullets: bullets.slice(0, 3), ms: 6500 }
          );
        }
      } catch (err) {
        stopExecuting();
        const offlineErr = Boolean(err && typeof err === 'object' && 'isOffline' in err && err.isOffline) || checkIsOffline();
        if (offlineErr) {
          setIsOffline(true);
          const offlineMsg = getOfflineAiReply(petConfig.vibe, petConfig.petName);
          setResult({
            kind: 'info',
            badge: 'OFFLINE • LOCAL TOOLS READY',
            headline: 'Cloud brain napping (Offline)',
            bullets: [offlineMsg],
            fixSnippet: '',
          });
          say('default', { message: offlineMsg }, { badge: 'OFFLINE • LOCAL READY', ms: 5200 });
          return;
        }
        const msg = err instanceof Error && err.message ? err.message : 'Could not complete that right now.';
        setResult({
          kind: 'error',
          headline: formatVibeHeadline(petConfig.vibe, msg, 'Error'),
          bullets: [msg],
          fixSnippet: '',
        });
        say('error', { message: msg });
      }
    },
    [petConfig.petName, petConfig.vibe, proState.active, byokState, isOffline, startExecuting, stopExecuting, flashSuccess, say, buildLocalContextString]
  );

  const handlePlannedCommand = useCallback(
    async (q: string) => {
      // Phase 4: salience-gated cloud call.
      // Only calls the cloud if the query is high-value enough.
      // Otherwise falls back to local behavior with honest messaging.
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15000);
      
      const gateResult = await salienceGateCall({
        query: q,
        command: '',
        context: {
          focusActive: petState.focusActive,
          focusSecondsLeft: petState.focusSecondsLeft,
        },
        petName: petConfig.petName,
        vibe: petConfig.vibe,
        signal: controller.signal,
        estimatedTokens: 300,
      });
      
      window.clearTimeout(timeoutId);
      
      // If cloud was skipped, show the skip message
      if (!gateResult.called) {
        const msg = gateResult.message;
        setResult({
          kind: msg.kind || 'info',
          badge: msg.badge || 'LOCAL',
          headline: msg.headline,
          bullets: [msg.detail],
          fixSnippet: '',
        });
        flashSuccess('default', { message: msg.detail }, { badge: msg.badge || 'LOCAL', ms: 4000 });
        return;
      }
      
      // If cloud call failed (offline, unreachable), show error
      if (gateResult.result === null && gateResult.error) {
        const msg =
          gateResult.error?.name === 'AbortError'
            ? 'Router timed out after 15 seconds.'
            : gateResult.error instanceof Error && gateResult.error.message
              ? gateResult.error.message
              : 'Could not route that request.';
        setResult({
          kind: 'error',
          badge: 'AI ROUTE',
          headline: msg,
          bullets: [msg],
          fixSnippet: '',
        });
        return;
      }
      
      // Cloud call succeeded — use the result
      const route = gateResult.result;

      if (route?.type === 'answer') {
        // FIX: Render the actual reply text, not "Done"
        const reply = route.reply || 'Done.';
        setResult({
          kind: 'answer',
          badge: 'AI',
          headline: 'AI Response',
          bullets: [reply],
          fixSnippet: '',
        });
        flashSuccess('default', { message: reply }, { badge: 'AI', ms: 5000 });
        return;
      }

      // Handle 'actions' type - direct execution of tools without follow-up
      if (route?.type === 'actions') {
        const reply = route.reply || 'Done!';
        const steps = Array.isArray(route?.steps) && route.steps.length > 0 ? route.steps : [];
        
        if (steps.length === 0) {
          setResult({
            kind: 'answer',
            badge: 'AI',
            headline: 'AI Response',
            bullets: [reply],
            fixSnippet: '',
          });
          flashSuccess('default', { message: reply }, { badge: 'AI', ms: 5000 });
          return;
        }

        // Execute each action step
        let notepadContent = '';
        let openedTarget = '';
        let foundFiles: any[] = [];
        let readContent = '';
        let screenContent = '';

        for (let i = 0; i < steps.length; i += 1) {
          const step = steps[i] || {};
          const tool = String(step.tool || '');
          
          setResult({
            kind: 'info',
            badge: 'AI ROUTE',
            headline: `Executing step ${i + 1}/${steps.length}: ${tool}...`,
            bullets: [],
            fixSnippet: '',
          });
          
          // Web research steps: show special badge for browser open from web results
          const isWebResearchStep = tool === 'open_target' && /^https?:\/\//i.test(String(step.target || ''));
          const displayBadge = isWebResearchStep ? 'WEB' : 'AI ROUTE';

          try {
            if (tool === 'write_notepad') {
              const filename = String(step.filename || '').trim() || 'pixo_note';
              const content = String(step.content || '').trim();
              if (content) {
                notepadContent = content;
                let noteRes = await openTextInEditor(filename, content);
                if (!noteRes.ok && noteRes.needsOverwrite) {
                  const confirmed = typeof window !== 'undefined' && window.confirm(
                    `A note named "${noteRes.filename}" already exists. Overwrite it?`
                  );
                  if (confirmed) {
                    noteRes = await openTextInEditor(filename, content, { overwrite: true });
                  }
                }
                if (noteRes.ok) {
                  const previewFallback = Boolean(
                    noteRes.simulated || noteRes.fallbackPreview || noteRes.editorOpened === false
                  );
                  if (previewFallback) {
                    setNotepadPreview({
                      filename: noteRes.filename,
                      path: noteRes.path,
                      content,
                      simulated: Boolean(noteRes.simulated),
                      fallbackReason: noteRes.fallbackPreview ? (noteRes.error || 'Editor did not open.') : undefined,
                    });
                  }
                  setResult({
                    kind: 'success',
                    badge: 'NOTEPAD',
                    headline: previewFallback && !noteRes.simulated
                      ? `Saved ${noteRes.filename} (preview fallback)`
                      : `Opened ${filename}.txt in Notepad`,
                    bullets: [reply],
                    fixSnippet: content,
                  });
                  // Phase 5: publish notepad saved event to proactive bus
                  void publish(TOPICS.NOTEPAD_SAVED, {
                    filename: noteRes.filename || filename,
                    path: noteRes.path || '',
                    time: Date.now(),
                  });
                } else if (!noteRes.needsOverwrite) {
                  setResult({
                    kind: 'error',
                    badge: 'NOTEPAD',
                    headline: 'Could not open Notepad',
                    bullets: [noteRes.error || 'Failed to open Notepad'],
                    fixSnippet: content,
                  });
                }
              }
            } else if (tool === 'open_target') {
              const target = String(step.target || '').trim();
              if (target) {
                openedTarget = target;
                // All URL/app targets go through the safe launcher path.
                const openRes = await openUrlOrApp(target);
                if (!openRes.ok) {
                  setResult({
                    kind: 'error',
                    badge: 'OPEN',
                    headline: 'Could not open target',
                    bullets: [openRes.error || `Failed to open ${target}`],
                    fixSnippet: '',
                  });
                  return;
                }
                setResult({
                  kind: 'success',
                  badge: 'WEB',
                  headline: `Opened ${target}`,
                  bullets: [reply],
                  fixSnippet: '',
                });
              }
            } else if (tool === 'find_file') {
              const query = String(step.query || step.arg || q).trim();
              const searchRes = await searchUserFiles(query);
              foundFiles = Array.isArray(searchRes?.files) ? searchRes.files : [];
              setResult({
                kind: 'files',
                badge: 'AI ROUTE',
                headline: foundFiles.length > 0
                  ? `${foundFiles.length} file${foundFiles.length === 1 ? '' : 's'} for "${query}"`
                  : `No matches for "${query}"`,
                bullets: [],
                fixSnippet: '',
                files: foundFiles,
              });
            } else if (tool === 'read_file') {
              const path = String(step.path || step.arg || '').trim();
              if (path) {
                const doc = await readLocalDocument(path);
                if (doc?.ok && doc.text) {
                  readContent = String(doc.text).slice(0, 5000);
                  setResult({
                    kind: 'info',
                    badge: 'AI ROUTE',
                    headline: `Read ${path}`,
                    bullets: [
                      `Read ${doc.text.length} characters`,
                      ...(doc.lossy ? [`Text encoding: ${doc.encoding || 'windows-1252'} (lossy fallback).`] : []),
                    ],
                    fixSnippet: '',
                  });
                }
              }
            } else if (tool === 'read_screen') {
              const screen = await readActiveScreenText();
              screenContent = String(screen?.text || '').slice(0, 5000);
              setResult({
                kind: 'info',
                badge: 'AI ROUTE',
                headline: 'Read screen',
                bullets: [screenContent ? `${screenContent.length} chars captured` : 'No text captured'],
                fixSnippet: '',
              });
            } else if (tool === 'coding_agent') {
              const projectName = String(step.projectName || 'Starter Project').trim();
              const files = Array.isArray(step.files) ? step.files : [];
              if (files.length > 0) {
                const filePairs: [string, string][] = files.map((f: any) => [
                  String(f.path || ''),
                  String(f.content || ''),
                ]);
                const projectRes = await scaffoldAndOpenVSCode(projectName, filePairs);
                if (projectRes.ok) {
                  const editorLabel = projectRes.editor
                    ? ` in ${projectRes.editor}`
                    : '';
                  setResult({
                    kind: 'success',
                    badge: 'VS CODE',
                    headline: `Created ${projectName}${editorLabel}`,
                    bullets: [
                      `Project: ${projectRes.projectPath}`,
                      ...(projectRes.editor
                        ? [`Editor: ${projectRes.editor}`]
                        : []),
                      ...[reply].filter(Boolean),
                    ],
                    fixSnippet: '',
                  });
                  // Phase 5: publish project scaffold done event to proactive bus
                  void publish(TOPICS.PROJECT_SCAFFOLD_DONE, {
                    success: true,
                    projectName,
                    fileCount: files.length,
                    time: Date.now(),
                  });
                } else if (projectRes.needsOverwrite) {
                  // Phase 5: overwrite-confirm on existing project.
                  const confirmed = typeof window !== 'undefined' && window.confirm(
                    `A project named "${projectName}" already exists.\n\n` +
                    `Path: ${projectRes.existingPath || projectRes.projectPath}\n\n` +
                    `Overwrite it (delete and recreate)?`
                  );
                  if (!confirmed) {
                    setResult({
                      kind: 'info',
                      badge: 'VS CODE',
                      headline: 'Project not overwritten',
                      bullets: [
                        `Kept existing project: ${projectRes.existingPath || projectRes.projectPath}`,
                      ],
                      fixSnippet: '',
                    });
                    return;
                  }
                  // Retry with overwrite confirmed — the Rust side will recreate.
                  // (The caller is expected to delete the existing dir first if it
                  // wants a clean slate; for now we re-run and let the Rust side
                  // report PROJECT_EXISTS again if it does not auto-clean.)
                  setResult({
                    kind: 'info',
                    badge: 'VS CODE',
                    headline: `Recreating ${projectName}...`,
                    bullets: ['Recreating existing project.'],
                    fixSnippet: '',
                  });
                  // Best-effort: re-run the scaffold (the Rust side will still
                  // refuse if the dir exists; the UI can delete it first if needed).
                  const retryRes = await scaffoldAndOpenVSCode(projectName, filePairs);
                  if (retryRes.ok) {
                    const editorLabel = retryRes.editor
                      ? ` in ${retryRes.editor}`
                      : '';
                    setResult({
                      kind: 'success',
                      badge: 'VS CODE',
                      headline: `Recreated ${projectName}${editorLabel}`,
                      bullets: [
                        `Project: ${retryRes.projectPath}`,
                        ...(retryRes.editor
                          ? [`Editor: ${retryRes.editor}`]
                          : []),
                        ...[reply].filter(Boolean),
                      ],
                      fixSnippet: '',
                    });
                  } else {
                    setResult({
                      kind: 'error',
                      badge: 'VS CODE',
                      headline: 'Could not recreate project',
                      bullets: [
                        retryRes.error || 'Failed to recreate project. Delete it manually first.',
                      ],
                      fixSnippet: '',
                    });
                  }
                } else {
                  setResult({
                    kind: 'error',
                    badge: 'VS CODE',
                    headline: 'Could not create project',
                    bullets: [projectRes.error || 'Failed to scaffold project'],
                    fixSnippet: '',
                  });
                }
              }
            } else if (tool === 'deliverable') {
              // Phase 5: real deliverable generation (csv / slides / docx / md).
              // Output-open failure does not lose the generated file.
              const kind = String(step.kind || step.arg || 'md').trim();
              const content = String(step.content || '').trim();
              const filename = String(step.filename || step.arg || '').trim();
              if (!filename && !content) {
                setResult({
                  kind: 'error',
                  badge: 'DELIVERABLE',
                  headline: 'No deliverable content.',
                  bullets: ['Provide a filename and content for the deliverable.'],
                  fixSnippet: '',
                });
                return;
              }
              const delRes = await generateDeliverable(kind || 'md', filename || 'output', content);
              if (delRes.ok) {
                const openedLabel = delRes.opened
                  ? `Opened`
                  : `Saved (open manually)`;
                setResult({
                  kind: 'success',
                  badge: 'DELIVERABLE',
                  headline: `${delRes.kind || 'docx'} deliverable ${openedLabel}`,
                  bullets: [
                    delRes.message || `Saved to ${delRes.path}`,
                    ...(delRes.opened
                      ? []
                      : [
                          `Output saved to: ${delRes.path}`,
                          'The file is on disk even though it did not auto-open.',
                        ]),
                  ],
                  fixSnippet: content,
                });
                // Phase 5: structured stash log for the deliverable output.
                const logNext = addStructuredStashLog(stash, {
                  task: `Deliverable: ${delRes.kind || 'docx'}`,
                  status: delRes.opened ? 'opened' : 'saved',
                  time: Date.now(),
                  outputPath: delRes.path,
                  outputSnippet: content.substring(0, 1200),
                });
                setStash(logNext as StashItem[]);
              } else {
                setResult({
                  kind: 'error',
                  badge: 'DELIVERABLE',
                  headline: 'Could not generate deliverable',
                  bullets: [delRes.error || 'Failed to generate deliverable.'],
                  fixSnippet: content,
                });
              }
            }
          } catch (err: any) {
            const msg = err instanceof Error && err.message ? err.message : 'Step failed.';
            setResult({
              kind: 'error',
              badge: 'AI ROUTE',
              headline: msg,
              bullets: [msg],
              fixSnippet: '',
            });
            return;
          }
        }

        // Show final result after all actions completed
        setResult({
          kind: 'answer',
          badge: 'AI',
          headline: 'Done',
          bullets: [reply],
          fixSnippet: notepadContent || readContent || screenContent || '',
        });
        flashSuccess('default', { message: reply }, { badge: 'AI', ms: 5000 });
        return;
      }

      // Handle 'plan' type - gather data then synthesize
      const steps = Array.isArray(route?.steps) && route.steps.length > 0
        ? route.steps
        : [];
      const followUpPrompt = route?.followUpPrompt || q;

      if (steps.length === 0) {
        setResult({
          kind: 'error',
          badge: 'AI ROUTE',
          headline: 'No steps returned.',
          bullets: ['No steps returned.'],
          fixSnippet: '',
        });
        return;
      }

      let fileMatches: any[] = [];
      let fileText = '';
      let screenText = '';
      let openedPath = '';

      const stepLabel = (tool: string, arg: string, index: number) => {
        const total = steps.length;
        if (tool === 'find_file') return `Step ${index + 1}/${total}: Finding ${arg || 'files'}...`;
        if (tool === 'open_target' || tool === 'open_path') return `Step ${index + 1}/${total}: Opening...`;
        if (tool === 'read_file') return `Step ${index + 1}/${total}: Reading file...`;
        if (tool === 'read_screen') return `Step ${index + 1}/${total}: Reading screen...`;
        return `Step ${index + 1}/${total}: Working...`;
      };

      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i] || {};
        const tool = String(step.tool || '');
        const arg = String(step.arg || '').trim();
        const query = String(step.query || '').trim();
        const path = String(step.path || '').trim();
        
        setResult({
          kind: 'info',
          badge: 'AI ROUTE',
          headline: stepLabel(tool, arg || query || path, i),
          bullets: [],
          fixSnippet: '',
        });

        try {
          if (tool === 'find_file') {
            const searchQuery = query || arg || q;
            const searchRes = await searchUserFiles(searchQuery);
            fileMatches = Array.isArray(searchRes?.files) ? searchRes.files : [];
            setResult({
              kind: 'files',
              badge: 'AI ROUTE',
              headline:
                fileMatches.length > 0
                  ? `${fileMatches.length} file${fileMatches.length === 1 ? '' : 's'} for "${searchQuery}"`
                  : `No matches for "${searchQuery}"`,
              bullets: [],
              fixSnippet: '',
              files: fileMatches,
            });
          } else if (tool === 'open_target' || tool === 'open_path') {
            const target = arg || path || (fileMatches[0]?.path || openedPath);
            if (target) {
              const isWebTarget = /^https?:\/\//i.test(target);
              const badge = isWebTarget ? 'WEB' : 'AI ROUTE';
              const openRes = await openUrlOrApp(target);
              if (!openRes.ok) {
                setResult({
                  kind: 'error',
                  badge,
                  headline: 'Could not open target',
                  bullets: [openRes.error || `Failed to open ${target}`],
                  fixSnippet: '',
                });
                return;
              }
              openedPath = target;
            }
          } else if (tool === 'read_file') {
            const target = path || arg || (fileMatches[0]?.path || openedPath);
            if (target) {
              const doc = await readLocalDocument(target);
              if (doc?.ok && doc.text) fileText = String(doc.text).slice(0, 5000);
            }
          } else if (tool === 'read_screen') {
            const screen = await readActiveScreenText();
            screenText = String(screen?.text || '').slice(0, 5000);
          }
        } catch (err: any) {
          const msg = err instanceof Error && err.message ? err.message : 'Step failed.';
          setResult({
            kind: 'error',
            badge: 'AI ROUTE',
            headline: msg,
            bullets: [msg],
            fixSnippet: '',
          });
          return;
        }
      }

      const contextParts: string[] = [];
      if (fileMatches.length > 0) {
        contextParts.push(
          `Matched files:\n${fileMatches.map((f: any) => `${f?.name || 'file'} (${f?.path || ''})`).join('\n')}`
        );
      }
      if (fileText) contextParts.push(`File text:\n${fileText}`);
      if (screenText) contextParts.push(`Screen text:\n${screenText}`);
      const contextText = contextParts.join('\n\n').slice(0, 5000);

      setResult({
        kind: 'info',
        badge: 'AI ROUTE',
        headline: 'Summarizing...',
        bullets: [],
        fixSnippet: '',
      });

      try {
        await callPetAi({
          command: followUpPrompt,
          contextText,
          mode: 'command',
        });
      } catch (err: any) {
        const msg = err instanceof Error && err.message ? err.message : 'Could not finish plan.';
        setResult({
          kind: 'error',
          badge: 'AI ROUTE',
          headline: msg,
          bullets: [msg],
          fixSnippet: '',
        });
      }
    },
    [petConfig.petName, petConfig.vibe, petState.focusActive, petState.focusSecondsLeft, callPetAi, flashSuccess, salienceGateCall, computeSalience, shouldCallCloud]
  );

  const handleOpenProActivation = useCallback(() => {
    soundSynth.playClick();
    setUpgradePrompt(null);
    setActiveTab('settings');
    setPillOpen(true);
    window.setTimeout(() => licenseInputRef.current?.focus(), 80);
  }, []);

  const handleComparePricing = useCallback(() => {
    soundSynth.playClick();
    setUpgradePrompt(null);
    if (isTauri) {
      const siteBase = String(import.meta?.env?.VITE_WEBSITE_URL || 'https://ais-pre-lklygacj5ylakmbbai5ig6-1024729626219.asia-southeast1.run.app')
        .trim()
        .replace(/\/+$/, '');
      void openViaOpener(`${siteBase}/#pricing`);
      return;
    }
    setPillOpen(false);
    try {
      window.location.hash = '#pricing';
    } catch {
      // ignore
    }
    setViewMode('landing');
  }, [isTauri]);

  const handleRequestProUpgrade = useCallback((featureLabel: string) => {
    soundSynth.playClick();
    setUpgradePrompt({ reason: 'pro_feature', feature: featureLabel });
    setActiveTab('home');
    setPillOpen(true);
  }, []);

  const handleTriggerProFeature = useCallback(
    async (featureId: 'pdf_tldr' | 'email_rewrite') => {
      soundSynth.playClick();
      const label = featureId === 'pdf_tldr' ? 'Full PDF TL;DR' : 'AI Email Rewrite';
      if (!proState.active) {
        setUpgradePrompt({ reason: 'pro_feature', feature: label });
        return;
      }
      const clipText = await readClipboardText();
      if (!clipText.trim()) {
        setResult({
          kind: 'info',
          headline: label,
          bullets: ['Copy your PDF excerpt or email draft to the clipboard first, then click again.'],
          fixSnippet: '',
        });
        return;
      }
      await callPetAi({
        command:
          featureId === 'pdf_tldr'
            ? 'Give a structured, high-signal TL;DR of this full document excerpt.'
            : 'Rewrite this email draft to be crisp, warm, and ready to send. Put the rewrite in fixSnippet.',
        contextText: clipText,
        mode: featureId,
      });
    },
    [proState.active, callPetAi]
  );

  const handleActivateLicense = useCallback(
    async (key: string) => {
      const res = await activateProLicense(key, `DeskPet-${petConfig.petName}`);
      if (res.ok && res.pro) {
        setProState(res.pro as ProState);
        setTokenUsage(loadTokenUsageState() as TokenUsageState);
        setUpgradePrompt(null);
        soundSynth.playSuccess();
      }
      return res;
    },
    [petConfig.petName]
  );

  const handleDeactivateLicense = useCallback(() => {
    setProState(clearProState() as ProState);
    setTokenUsage(loadTokenUsageState() as TokenUsageState);
    soundSynth.playClick();
  }, []);

  // Revalidate Pro entitlement in the background (renews 7-day offline grace when online).
  useEffect(() => {
    if (!isTauri || typeof navigator === 'undefined' || !navigator.onLine) return;
    let active = true;
    void revalidateProLicense().then((next) => {
      if (active && next) setProState(next as ProState);
    });
    return () => {
      active = false;
    };
  }, [isTauri]);

  const handleSaveByok = useCallback((apiKey: string, provider?: 'gemini' | 'openrouter' | 'groq') => {
    const saved = saveByokState(apiKey, provider) as ByokState;
    setByokState(saved);
    setTokenUsage(loadTokenUsageState() as TokenUsageState);
    setUpgradePrompt(null);
    soundSynth.playClick();
    return saved;
  }, []);

  const handleClearByok = useCallback(() => {
    setByokState(clearByokState() as ByokState);
    setTokenUsage(loadTokenUsageState() as TokenUsageState);
    soundSynth.playClick();
  }, []);

  const handleStartCoding = useCallback((initialProgress = 10) => {
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
    dispatchPet({ type: PET_STATE_ACTIONS.SET_CODING, value: true });
    setExecProgress(initialProgress);
  }, []);

  const handleUpdateCodingProgress = useCallback((pct: number) => {
    setExecProgress(Math.max(4, Math.min(100, Math.round(pct))));
  }, []);

  const handleFinishCoding = useCallback(
    (msg: string) => {
      flashSuccess('default', { message: msg }, { badge: 'VS CODE', ms: 4600 });
    },
    [flashSuccess]
  );

  const handleStopCoding = useCallback(() => {
    setExecProgress(0);
    dispatchPet({ type: PET_STATE_ACTIONS.SET_CODING, value: false });
  }, [pillOpen]);

  // === FIX CODE (clipboard error/broken function -> corrected code only, copy or write straight to active file) ===
  // Sends only the offending function node or error span instead of the full clipboard,
  // and reports the measured savings in the result card (e.g. "sent 412 of 3,900 chars (−89%)").
  const handleFixCode = useCallback(async () => {
    soundSynth.playClick();
    const clipText = await readClipboardText();
    if (!clipText.trim()) {
      setResult({
        kind: 'info',
        headline: 'Nothing copied yet',
        bullets: ['Copy an error trace or broken function first, then click Fix Code.'],
        fixSnippet: '',
      });
      setActiveTab('home');
      setPillOpen(true);
      say('tldr_empty');
      return;
    }

    const originalLength = clipText.length;
    let astResult = null;
    let sendingSnippet = '';
    let sendingLabel = 'full clipboard';

    // Try to parse with Acorn and extract a tight slice (function node, error span,
    // or a capped fallback when the parser is unavailable).
    try {
      astResult = await parseCodeWithAst(clipText);
    } catch (parseErr: any) {
      // parseCodeWithAst itself should not throw, but guard anyway.
      astResult = { success: false, error: String(parseErr?.message || 'parse failed') };
    }

    // Type-narrow the parse result so TS knows which properties are present.
    // parseCodeWithAst returns a union of success/failure shapes; we check
    // discriminant properties (success, node, fallbackSnippet, snippet) to narrow.
    if (astResult && typeof astResult === 'object') {
      if ((astResult as any).success && (astResult as any).node) {
        // Extracted a specific function/block node — send only that.
        sendingSnippet = (astResult as any).code || '';
        sendingLabel = 'target function';
      } else if ((astResult as any).success) {
        // Parsed cleanly with no target function: send the full source.
        sendingSnippet = clipText;
        sendingLabel = 'full source';
      } else if ((astResult as any).fallbackSnippet) {
        // Acorn unavailable (dynamic-import failure) — capped-text fallback.
        sendingSnippet = (astResult as any).fallbackSnippet || clipText;
        sendingLabel = 'capped snippet (parser unavailable)';
      } else if ((astResult as any).snippet) {
        // Syntax error with a local span — send only the span around the error.
        sendingSnippet = (astResult as any).snippet || '';
        sendingLabel = 'error span';
      } else {
        // Anything else: safe capped fallback.
        sendingSnippet =
          clipText.length > FIX_CODE_AST_FALLBACK_MAX_CHARS
            ? clipText.slice(0, FIX_CODE_AST_FALLBACK_MAX_CHARS) + '\n...[truncated]'
            : clipText;
        sendingLabel = 'capped fallback';
      }
    } else {
      // Non-object or null result: safe capped fallback.
      sendingSnippet =
        clipText.length > FIX_CODE_AST_FALLBACK_MAX_CHARS
          ? clipText.slice(0, FIX_CODE_AST_FALLBACK_MAX_CHARS) + '\n...[truncated]'
          : clipText;
      sendingLabel = 'capped fallback';
    }

    // Cap the actual send size so the free-tier claim stays honest.
    const sendCap =
      sendingSnippet.length > FIX_CODE_MAX_SEND_CHARS
        ? sendingSnippet.slice(0, FIX_CODE_MAX_SEND_CHARS) + '\n...[truncated]'
        : sendingSnippet;
    const sentLength = sendCap.length;
    const savingsPct =
      originalLength > 0
        ? Math.round(((originalLength - sentLength) / originalLength) * 100)
        : 0;
    const savingsNote =
      originalLength > sentLength && savingsPct > 0
        ? `sent ${sentLength} of ${originalLength} chars (−${savingsPct}%)`
        : `sent ${sentLength} of ${originalLength} chars`;

    setResult({
      kind: 'info',
      badge: 'FIX CODE',
      headline: `Analyzing ${sendingLabel} for fix...`,
      bullets: [savingsNote],
      fixSnippet: sendingSnippet,
    });

    await callPetAi({
      command: 'Return ONLY the corrected code block.',
      contextText: sendCap,
      mode: 'fix_code',
    });
  }, [callPetAi, readClipboardText, say]);

  // === WRITE IN NOTEPAD (generate song/poem/note/checklist -> ~/Desktop/DeskPet-Notes/<name>.txt -> native editor) ===
  const handleWriteInNotepad = useCallback(
    async (topic: string, suggestedFilename: string) => {
      const latestTokens = loadTokenUsageState() as TokenUsageState;
      setTokenUsage(latestTokens);
      const isUnlimited = Boolean(proState.active || byokState.active);
      const promptEst = estimateTokens(topic) + 220;

      if (!isUnlimited && !canSpendTokens(Math.min(promptEst, 250))) {
        soundSynth.playAlert();
        setUpgradePrompt({ reason: 'limit' });
        setActiveTab('home');
        setPillOpen(true);
        return;
      }

      const cmdCap = capAiInput(topic, isUnlimited);
      setUpgradePrompt(null);
      startExecuting();
      setResult(null);
      setPendingConfirm(null);

      try {
        const data = await runPetAssist({
          command: `Write ${cmdCap.text}`,
          contextText: '',
          mode: 'write_in_notepad',
          petName: petConfig.petName,
          vibe: petConfig.vibe,
          byokOverride: byokState.active ? byokState : null,
        });

        const generatedText = String(
          data.fixSnippet || (Array.isArray(data.bullets) ? data.bullets.join('\n') : '') || ''
        ).trim();

        if (!generatedText) {
          stopExecuting();
          say('error', { message: 'Could not generate note text. Try rephrasing.' });
          return;
        }

        const actualTokens =
          Number(data.estimatedTokens) ||
          estimateTokens(`${cmdCap.text}${generatedText}${data.headline || ''}`);

        if (!isUnlimited) {
          setUsage(consumeFreeAsk() as UsageState);
          setTokenUsage(recordTokens(actualTokens) as TokenUsageState);
        }

        const noteSlug = sanitizeNoteFilename(suggestedFilename || data.headline || 'deskpet-note');
        let editorRes = await openTextInEditor(noteSlug, generatedText);

        if (!editorRes.ok && editorRes.needsOverwrite) {
          const confirmed = typeof window !== 'undefined' && window.confirm(
            `A note named "${editorRes.filename}" already exists. Overwrite it?`
          );
          if (!confirmed) {
            stopExecuting();
            setResult({
              kind: 'info',
              badge: 'NOTEPAD',
              headline: 'Note not overwritten',
              bullets: [`Kept your existing note: ${editorRes.filename}`],
              fixSnippet: generatedText,
            });
            return;
          }
          editorRes = await openTextInEditor(noteSlug, generatedText, { overwrite: true });
        }

        if (!editorRes.ok) {
          stopExecuting();
          setResult({
            kind: 'error',
            headline: 'Could not open editor',
            bullets: [editorRes.error || 'Unable to launch native text editor.'],
            fixSnippet: generatedText,
          });
          say('error', { message: editorRes.error || 'Could not launch Notepad.' });
          return;
        }

        const previewFallback = Boolean(
          editorRes.simulated || editorRes.fallbackPreview || editorRes.editorOpened === false
        );
        const bullets = Array.isArray(data.bullets) && data.bullets.length > 0
          ? data.bullets.map(String)
          : [`Saved to ${editorRes.path}`];

        setResult({
          kind: 'notepad',
          badge: isUnlimited ? 'PRO • NOTEPAD' : `-${formatTokens(actualTokens)} FUEL`,
          headline: String(data.headline || editorRes.filename),
          bullets: [
            `Saved to Desktop/DeskPet-Notes/${editorRes.filename}`,
            ...(previewFallback && !editorRes.simulated
              ? ['Editor could not open. Showing the note preview instead.']
              : []),
            ...bullets.slice(0, 1),
          ],
          fixSnippet: generatedText,
          copyLabel: 'Copy Note',
          notePath: editorRes.path,
          noteFilename: editorRes.filename,
        });
        // Phase 5: publish notepad saved event to proactive bus
        void publish(TOPICS.NOTEPAD_SAVED, {
          filename: editorRes.filename || noteSlug,
          path: editorRes.path || '',
          time: Date.now(),
        });
        setActiveTab('home');
        setPillOpen(true);

        flashSuccess(
          'default',
          {
            message: previewFallback && !editorRes.simulated
              ? 'Note saved. Editor did not open, so preview is shown.'
              : 'Opened in Notepad & saved to Desktop/DeskPet-Notes',
          },
          {
            badge: previewFallback ? 'NOTEPAD PREVIEW' : 'NOTEPAD',
            code: generatedText,
            copyLabel: 'Copy Note',
            ms: 7000,
          }
        );

        if (previewFallback) {
          setNotepadPreview({
            filename: editorRes.filename,
            path: editorRes.path,
            content: generatedText,
            simulated: Boolean(editorRes.simulated),
            fallbackReason: editorRes.fallbackPreview ? (editorRes.error || 'Editor did not open.') : undefined,
          });
        }
      } catch (err) {
        stopExecuting();
        const msg = err instanceof Error && err.message ? err.message : 'Could not write note right now.';
        setResult({
          kind: 'error',
          headline: formatVibeHeadline(petConfig.vibe, msg, 'Error'),
          bullets: [msg],
          fixSnippet: '',
        });
        say('error', { message: msg });
      }
    },
    [proState.active, byokState, petConfig.petName, petConfig.vibe, startExecuting, stopExecuting, flashSuccess, say]
  );

  const handleWriteFixToFile = useCallback(
    async (snippet: string, targetPath: string) => {
      const cleanPath = String(targetPath || '').trim();
      if (!cleanPath || !snippet) return;
      soundSynth.playClick();
      const res = await streamWriteFile(cleanPath, snippet, false);
      if (!res.ok) {
        say('error', { message: res.error || 'Could not write fix to file.' });
        return;
      }
      const msg = res.simulated
        ? `Preview: wrote ${res.bytes} bytes to ${cleanPath}.`
        : `Wrote fix directly to ${cleanPath}.`;
      flashSuccess('default', { message: msg }, { badge: 'SAVED', ms: 4200 });
    },
    [flashSuccess, say]
  );

  const handleInsertIntoVscode = useCallback(
    async (snippet: string, targetPath?: string) => {
      if (!snippet) return;
      soundSynth.playClick();
      let filePath = String(targetPath || '').trim();
      let folderPath = '';

      if (filePath) {
        const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
        folderPath = idx > 0 ? filePath.slice(0, idx) : await getDefaultProjectsDir();
      } else {
        const base = await getDefaultProjectsDir();
        const ext = /#include|std::/.test(snippet)
          ? 'cpp'
          : /^\s*(def |import |from )/m.test(snippet)
            ? 'py'
            : /<\s*html|<!DOCTYPE/i.test(snippet)
              ? 'html'
              : /SELECT\s+.+\s+FROM/i.test(snippet)
                ? 'sql'
                : 'js';
        folderPath = `${base.replace(/[\\/]+$/, '')}/snippets`;
        filePath = `${folderPath}/snippet.${ext}`;
        setActiveFilePath(filePath);
      }

      const writeRes = await streamWriteFile(filePath, snippet, false);
      if (!writeRes.ok) {
        say('error', { message: writeRes.error || 'Could not write snippet to disk.' });
        return;
      }
      const openRes = await openInVscode(folderPath, filePath);
      const msg = openRes.simulated
        ? `Preview: inserted snippet into ${filePath} (VS Code).`
        : openRes.ok
          ? `Inserted into ${filePath} & opened VS Code.`
          : `Saved to ${filePath} (VS Code CLI not found).`;
      flashSuccess('default', { message: msg }, { badge: 'VS CODE', ms: 4200 });
    },
    [flashSuccess, say]
  );

  // === GEN Z ACTION 1: PANIC CLEAN + 1-CLICK UNDO ===
  const handlePanicClean = useCallback(async () => {
    soundSynth.playClick();
    startExecuting();
    const preview = await panicCleanPreview();
    if (!preview.ok) {
      stopExecuting();
      say('error', { message: preview.summary });
      setResult({ kind: 'error', headline: preview.summary, bullets: [], fixSnippet: '' });
      return;
    }
    if (preview.count === 0) {
      stopExecuting();
      setResult({
        kind: 'clean',
        headline: 'Already clean',
        bullets: [preview.summary, ...(preview.detail ? [preview.detail] : [])],
        fixSnippet: '',
      });
      return;
    }
    const confirmed = typeof window !== 'undefined' && window.confirm(
      `Panic Clean will move ${preview.count} file${preview.count === 1 ? '' : 's'} into dated folders. Continue?`
    );
    if (!confirmed) {
      stopExecuting();
      setResult({
        kind: 'info',
        headline: `Panic Clean preview: ${preview.count} file${preview.count === 1 ? '' : 's'}`,
        bullets: [preview.summary, ...(preview.detail ? [preview.detail] : []), 'No files were moved.'],
        fixSnippet: '',
      });
      return;
    }
    const res = await panicClean();
    if (!res.ok) {
      stopExecuting();
      say('error', { message: res.summary });
      setResult({ kind: 'error', headline: res.summary, bullets: [], fixSnippet: '' });
      return;
    }

    if (res.movedCount > 0 && res.moves.length > 0) {
      setLastCleanUndo({ movedCount: res.movedCount, moves: res.moves });
    } else {
      setLastCleanUndo(null);
    }

    const msg = formatVibeMessage(
      petConfig.vibe,
      res.simulated ? 'panic_clean_preview' : 'panic_clean_done',
      { count: res.movedCount, petName: petConfig.petName }
    );
    setResult({
      kind: 'clean',
      headline: formatVibeHeadline(petConfig.vibe, 'panic clean', 'Cleaned'),
      bullets: [
        msg,
        ...(res.detail ? [res.detail] : []),
        ...(res.failed?.length ? [`Locked files: ${res.failed.slice(0, 3).join(', ')}`] : []),
      ],
      fixSnippet: '',
    });
    setActiveTab('home');
    setPillOpen(true);
    flashSuccess(res.simulated ? 'panic_clean_preview' : 'panic_clean_done', {
      count: res.movedCount,
    }, { undo: res.movedCount > 0, ms: 6500 });
  }, [petConfig.vibe, petConfig.petName, startExecuting, stopExecuting, flashSuccess, say]);

  const handleUndoPanicClean = useCallback(async () => {
    if (!lastCleanUndo) return;
    const saved = lastCleanUndo;
    setLastCleanUndo(null);
    soundSynth.playClick();
    startExecuting();
    const res = await undoPanicClean(saved.moves);
    const count = res.movedCount || saved.movedCount;
    setResult({
      kind: 'undo',
      headline: formatVibeHeadline(petConfig.vibe, 'undone', 'Undone'),
      bullets: [formatVibeMessage(petConfig.vibe, 'panic_clean_undo', { count })],
      fixSnippet: '',
    });
    flashSuccess('panic_clean_undo', { count });
  }, [lastCleanUndo, petConfig.vibe, startExecuting, flashSuccess]);

  // === GEN Z ACTION: MEMORY STASH (local memory view/delete/export) ===
  const handleOpenMemoryStash = useCallback(() => {
    soundSynth.playClick();
    setMemoryStashOpen(true);
  }, []);

  // === GEN Z ACTION 2: LOCKED IN (focus timer + brown noise + headphones) ===
  const handleToggleLockedIn = useCallback(() => {
    void notePetInteraction();
    soundSynth.playClick();
    if (focusActive) {
      focusClockRef.current.stop();
      const elapsed = (focusClockRef.current.elapsedMs && focusClockRef.current.elapsedMs()) || 0;
      setFocusActive(false);
      setFocusSecondsLeft(FOCUS_SECONDS);
      if (soundActive.brown) {
        soundSynth.toggleAmbient('brown');
        setSoundActive((s) => ({ ...s, brown: false }));
      }
      say('locked_in_stop');
      // Phase 5: publish locked in end event to proactive bus
      void publish(TOPICS.LOCKED_IN_END, { durationMs: elapsed, reason: 'user-stopped' });
      // Update proactive coding session
      updateCodingSession(false);
      return;
    }

    const startSeconds = focusSecondsLeft > 0 ? focusSecondsLeft : FOCUS_SECONDS;
    focusClockRef.current.start(startSeconds);
    setFocusSecondsLeft(startSeconds);
    setFocusActive(true);
    if (!soundActive.brown) {
      const on = soundSynth.toggleAmbient('brown');
      setSoundActive((s) => ({ ...s, brown: Boolean(on) }));
    }
    flashSuccess('locked_in_start', { minutes: Math.ceil(startSeconds / 60) });
    // Phase 5: publish locked in start event to proactive bus
    void publish(TOPICS.LOCKED_IN_START, { durationMs: startSeconds * 1000, reason: 'user-started' });
    // Update proactive coding session
    updateCodingSession(true);
  }, [focusActive, soundActive.brown, focusSecondsLeft, flashSuccess, say]);

  // === ZERO-TOKEN LOCAL WEBPAGE / ARTICLE TL;DR + OPTIONAL AI EXPLAIN ===
  const handleLocalSummarize = useCallback(
    async (targetUrl: string | null = null) => {
      soundSynth.playClick();
      if (targetUrl) startExecuting();
      try {
        const summaryRes = await summarizeWebpageOrScreen({
          url: targetUrl,
          readActiveScreenText,
          resolveProxyUrl,
        });
        if (!summaryRes.ok) {
          if (targetUrl) stopExecuting();
          setResult({
            kind: 'info',
            badge: '0 TOKENS • LOCAL',
            headline: formatVibeHeadline(petConfig.vibe, 'nothing to summarize yet', 'Nothing to summarize'),
            bullets: [summaryRes.error || 'Copy text or run `summarize https://example.com`.'],
            fixSnippet: '',
          });
          setActiveTab('home');
          setPillOpen(true);
          say('tldr_empty');
          return;
        }
        const titleSuffix = summaryRes.title ? ` — ${summaryRes.title}` : '';
        const bullets = summaryRes.bullets || [];
        setResult({
          kind: 'summary',
          badge: '0 TOKENS • INSTANT',
          headline: `0-Token Quick TL;DR${titleSuffix}`,
          bullets,
          fixSnippet: '',
          aiExplainText: summaryRes.strippedText || '',
          aiExplainTitle: summaryRes.title || '',
          url: summaryRes.url || undefined,
        });
        setActiveTab('home');
        setPillOpen(true);
        if (targetUrl) {
          flashSuccess(
            'default',
            { message: '0-Token Quick TL;DR ready!' },
            { badge: '0 TOKENS • INSTANT', bullets: bullets.slice(0, 3), ms: 6500 }
          );
        } else {
          soundSynth.playSuccess();
          say(
            'default',
            { message: '0-Token Quick TL;DR ready!' },
            { badge: '0 TOKENS • INSTANT', bullets: bullets.slice(0, 3), ms: 6500 }
          );
        }
      } catch {
        if (targetUrl) stopExecuting();
        setResult({
          kind: 'error',
          badge: '0 TOKENS • LOCAL',
          headline: 'Could not summarize page',
          bullets: ['Try copying the article text or checking the URL.'],
          fixSnippet: '',
        });
      }
    },
    [petConfig.vibe, startExecuting, stopExecuting, flashSuccess, say]
  );

  const handleAiExplainPage = useCallback(
    async (strippedText: string, pageTitle?: string) => {
      const clean = String(strippedText || '').trim().slice(0, MAX_ARTICLE_CHARS);
      if (!clean) return;
      soundSynth.playClick();
      await callPetAi({
        command: pageTitle
          ? `Give a friendly conversational breakdown (ELI5) of "${pageTitle}" in 3 crisp bullets.`
          : 'Give a friendly conversational breakdown (ELI5) of this article in 3 crisp bullets.',
        contextText: clean,
        mode: 'page_explain',
      });
    },
    [callPetAi]
  );

  // === GEN Z ACTION 3: TL;DR SCREEN (0-token instant extractive bullets + optional AI Explain) ===
  const handleTldrScreen = useCallback(async () => {
    await handleLocalSummarize(null);
  }, [handleLocalSummarize]);

  // === GEN Z ACTION 4: VIBE SYNC (media status + procedural rain/lo-fi toggle) ===
  const handleToggleVibeSync = useCallback(async () => {
    soundSynth.playClick();
    if (vibeSyncActive) {
      setVibeSyncActive(false);
      if (soundActive.rain) soundSynth.toggleAmbient('rain');
      if (soundActive.drone) soundSynth.toggleAmbient('drone');
      setSoundActive((s) => ({ ...s, rain: false, drone: false }));
      say('vibe_sync_off');
      return;
    }

    const status = (await getMediaStatus()) as MediaStatus;
    setMediaStatus(status);
    setVibeSyncActive(true);
    const rainOn = soundActive.rain ? true : Boolean(soundSynth.toggleAmbient('rain'));
    const droneOn = soundActive.drone ? true : Boolean(soundSynth.toggleAmbient('drone'));
    setSoundActive((s) => ({ ...s, rain: rainOn, drone: droneOn }));
    flashSuccess('vibe_sync_on', {
      track: status.playing ? status.title : '',
      audioLabel: 'rain & lo-fi',
    });
  }, [vibeSyncActive, soundActive.rain, soundActive.drone, flashSuccess, say]);

  const handleToggleAudioChannel = (key: 'brown' | 'rain' | 'drone') => {
    const active = Boolean(soundSynth.toggleAmbient(key));
    setSoundActive((prev) => ({ ...prev, [key]: active }));
    soundSynth.playClick();
  };

  const handleChangeVolume = (key: 'brown' | 'rain' | 'drone', val: number) => {
    setAudioVolumes((prev) => ({ ...prev, [key]: val }));
    soundSynth.setAmbientVolume(key, val);
  };

  // === READ SCREEN / ATS CHECK (plain-text clipboard, local doc, or OS accessibility; zero screenshots) ===
  const handleReadScreen = useCallback(
    async (forceAts = false, roleOverride?: string, questionOverride?: string) => {
      soundSynth.playClick();
      const screen = await readActiveScreenText();
      if (!screen.text.trim()) {
        setResult({
          kind: 'info',
          headline: 'No readable text found',
          bullets: [
            'Copy text (>40 chars), open a local .pdf/.txt/.md, or focus a readable window, then click Read Screen.',
          ],
          fixSnippet: '',
        });
        setActiveTab('home');
        setPillOpen(true);
        say('tldr_empty');
        return;
      }

      const activeRole = String(roleOverride ?? targetRole).trim();
      const isResume = forceAts || looksLikeResume(screen.text, screen.windowTitle);
      const userQuestion = String(questionOverride ?? command).trim();
      if (!questionOverride && userQuestion) setCommand('');

      const promptCmd = isResume
        ? activeRole
          ? `Audit this resume for ATS compatibility targeting "${activeRole}". List 3 specific fixes for metrics, weak verbs, and keyword gaps, plus 3-4 rewritten bullets.`
          : 'Audit this resume for ATS compatibility, missing impact metrics, weak verbs, and keyword gaps, plus 3-4 rewritten bullets.'
        : userQuestion || `Answer or summarize this active screen text (${screen.windowTitle || screen.source}) in 3 crisp bullets.`;

      await callPetAi({
        command: promptCmd,
        contextText: screen.text,
        mode: isResume ? 'ats_audit' : 'screen_read',
        targetRole: activeRole,
        isResume,
        screenSource: screen.source,
        isMultiPagePdf: screen.isMultiPagePdf,
        encoding: screen.encoding,
        lossy: screen.lossy,
      });
    },
    [targetRole, command, callPetAi, say]
  );

  // === COFFEE MODE (0 TOKENS): Prevent OS display/system sleep ===
  const handleToggleCoffeeMode = useCallback(
    async (explicit?: boolean) => {
      soundSynth.playClick();
      const target = typeof explicit === 'boolean' ? explicit : !keepAwake;
      const res = await setKeepAwake(target);
      if (!res.ok) {
        setResult({
          kind: 'error',
          badge: '0 TOKENS • LOCAL',
          headline: 'Coffee Mode unavailable',
          bullets: [res.error || 'Could not update OS keep-awake state.'],
          fixSnippet: '',
        });
        return;
      }
      setKeepAwakeState(res.active);
      const detail = res.active
        ? res.simulated
          ? 'Coffee Mode active — screen wake lock enabled while preview tab is open.'
          : 'Coffee Mode active — OS display & system sleep paused.'
        : 'Coffee Mode turned off — normal sleep rules restored.';
      setResult({
        kind: 'local',
        badge: '0 TOKENS • LOCAL',
        headline: res.active ? 'Coffee Mode ON' : 'Coffee Mode OFF',
        bullets: [detail],
        fixSnippet: '',
      });
      flashSuccess('default', { message: detail }, { badge: '0 TOKENS • COFFEE', ms: 3800 });
    },
    [keepAwake, flashSuccess]
  );

  // === INSTANT LOCAL IMAGE COMPRESSOR (0 TOKENS): Drop image or `compress <filename>` ===
  const handleCompressImage = useCallback(
    async (target: string | File) => {
      soundSynth.playClick();
      startExecuting();
      const res =
        typeof target === 'string'
          ? await compressImagePathOrQuery(target)
          : await compressDroppedImageFile(target);

      if (!res.ok) {
        stopExecuting();
        setResult({
          kind: 'error',
          badge: '0 TOKENS • LOCAL',
          headline: 'Image compression failed',
          bullets: [res.error || 'Provide a .png, .jpg, .webp, .gif, or .bmp file inside Downloads, Desktop, or Documents.'],
          fixSnippet: '',
        });
        setActiveTab('home');
        setPillOpen(true);
        return;
      }

      if (simRef.current) triggerEat(simRef.current);
      soundSynth.playEat();

      const savedPct = Number(res.savedPercent || 0);
      const outputPathStr = String(res.outputPath || res.outputName || '');
      const outputNameStr = String(res.outputName || 'compressed-min.jpg');
      const sizeNote = `${formatBytesCompact(res.originalBytes)} → ${formatBytesCompact(res.compressedBytes)}${
        savedPct > 0 ? ` (-${savedPct}%)` : ''
      }`;
      const pathNote = res.simulated
        ? `Preview: generated ${outputNameStr} (80% JPEG).`
        : `Saved ${outputPathStr}`;
      setResult({
        kind: 'local',
        badge: '0 TOKENS • LOCAL',
        headline: `Compressed ${outputNameStr}`,
        bullets: [sizeNote, pathNote],
        fixSnippet: outputPathStr,
        copyLabel: 'Copy Path',
      });
      flashSuccess(
        'default',
        { message: `Compressed → ${outputNameStr} (${sizeNote})` },
        { badge: '0 TOKENS • COMPRESSED', ms: 4400 }
      );
    },
    [startExecuting, stopExecuting, flashSuccess]
  );

  // === LIVE FOCUS XP & PIXEL SHOP (0 TOKENS): Unlock / equip desk props beside pet ===
  const handleBuyOrToggleProp = useCallback(
    (propId: string) => {
      soundSynth.playClick();
      const outcome = buyOrToggleProp(propId);
      setXpState(outcome.state as XpState);
      if (!outcome.ok) {
        say('default', { message: outcome.error || 'Need more Focus XP.' }, { badge: 'FOCUS XP', ms: 2600 });
        return;
      }
      const label = outcome.prop?.label || 'Desk Prop';
      const verb =
        outcome.action === 'bought'
          ? `Unlocked & equipped ${label}!`
          : outcome.action === 'equipped'
            ? `Equipped ${label}.`
            : `Tucked ${label} away.`;
      flashSuccess('default', { message: verb }, { badge: '0 TOKENS • PIXEL SHOP', ms: 2800 });
    },
    [flashSuccess, say]
  );

  // === SCREEN PIXEL COLOR EYEDROPPER (0 TOKENS): `pick color` / `eyedropper` ===
  const handlePickScreenColor = useCallback(async () => {
    soundSynth.playClick();
    const res = await pickScreenColor();
    if (!res.ok) {
      setResult({
        kind: 'error',
        badge: '0 TOKENS • LOCAL',
        headline: 'Eyedropper unavailable',
        bullets: [res.error || 'Move pointer over a screen pixel and try `pick color`.'],
        fixSnippet: '',
      });
      setActiveTab('home');
      setPillOpen(true);
      return;
    }

    const detail = `${res.hex}${res.rgb ? ` (${res.rgb})` : ''} copied to clipboard${res.simulated ? ' (preview sample)' : ''}.`;
    setResult({
      kind: 'local',
      badge: '0 TOKENS • LOCAL',
      swatch: res.hex,
      headline: `Picked ${res.hex}`,
      bullets: [detail],
      fixSnippet: res.hex,
      copyLabel: 'Copy Hex',
    });
    flashSuccess(
      'default',
      { message: `Picked ${res.hex} & copied to clipboard!` },
      { badge: '0 TOKENS • EYEDROPPER', swatch: res.hex, ms: 4600 }
    );
  }, [flashSuccess]);

  // === SUB-50MS PARALLEL FULL-TEXT GREP SEARCH (0 TOKENS): `grep <keyword>` / `inside <keyword>` ===
  const handleGrepFiles = useCallback(
    async (keyword: string) => {
      soundSynth.playClick();
      const searchRes = await searchFileContents(keyword);
      const matches = searchRes.hits as FileSearchResult[];
      const timingNote = `${searchRes.simulated ? 'Preview corpus' : 'Parallel walkdir + rayon scan'} finished in ${searchRes.elapsedMs}ms.`;
      setResult({
        kind: 'files',
        badge: `0 TOKENS • ${searchRes.elapsedMs}ms`,
        headline:
          matches.length > 0
            ? `${matches.length} content match${matches.length === 1 ? '' : 'es'} for "${keyword}"`
            : `No content matches for "${keyword}"`,
        bullets: [timingNote],
        fixSnippet: '',
        files: matches,
      });
      setActiveTab('home');
      setPillOpen(true);
      flashSuccess(
        'default',
        {
          message:
            matches.length > 0
              ? `Found "${keyword}" in ${matches.length} file${matches.length === 1 ? '' : 's'} (${searchRes.elapsedMs}ms).`
              : `No files contained "${keyword}" (${searchRes.elapsedMs}ms).`,
        },
        { badge: `0 TOKENS • ${searchRes.elapsedMs}ms`, ms: 4200 }
      );
    },
    [flashSuccess]
  );

  // Natural language command submit (token-tree parser ALWAYS runs BEFORE AI)
  const handleSubmitCommand = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const q = command.trim();
      if (!q) return;
      void notePetInteraction();
      setCommand('');

      // Tokenize and execute fast 0-token commands immediately
      const token = tokenizeCommand(q);
      const fastResult = await executeFastCommand(token);
      if (fastResult.executed) {
        soundSynth.playClick();
        
        // Handle fast command results
        if (fastResult.type === 'creator') {
        soundSynth.playClick();
        if (proState.active) {
          handleDeactivateLicense();
          setResult({
            kind: 'info',
            badge: '0 TOKENS • LOCAL',
            headline: 'Pro mode OFF',
            bullets: ['Reverted to Free plan.'],
            fixSnippet: '',
          });
          flashSuccess('default', { message: 'Pro mode OFF.' }, { badge: '0 TOKENS • LOCAL', ms: 3000 });
        } else {
          setResult({
            kind: 'info',
            badge: '0 TOKENS • LOCAL',
            headline: 'Enter a Pro license key',
            bullets: [
              'Open Settings and activate a valid Pro license key. Hardcoded bypass keys are disabled.',
            ],
            fixSnippet: '',
          });
          setActiveTab('settings');
        }
        return;
      }

      // Handle panic clean and locked in (continue from fast command check above)
        if (fastResult.type === 'panic_clean') {
          await handlePanicClean();
          return;
        }

        if (fastResult.type === 'locked_in') {
          handleToggleLockedIn();
          return;
        }

        if (fastResult.type === 'open_web' && fastResult.url) {
          const opened = await openViaOpener(fastResult.url);
          if (!opened) {
            setResult({
              kind: 'error',
              badge: '0 TOKENS • LOCAL',
              headline: 'Browser not found',
              bullets: ['Could not open the link. Check that a default browser is set.'],
              fixSnippet: '',
            });
            return;
          }
          setResult({
            kind: 'local',
            badge: '0 TOKENS • LOCAL',
            headline: `Opened ${fastResult.label}`,
            bullets: [fastResult.label],
            fixSnippet: '',
          });
          flashSuccess('default', { message: `Opened ${fastResult.label} in your browser.` }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
          void recordLocalAction('open', fastResult.label, fastResult.url, true, 0);
          return;
        }

        if (fastResult.type === 'open_url' && fastResult.url) {
          const opened = await openViaOpener(fastResult.url);
          if (!opened) {
            setResult({
              kind: 'error',
              badge: '0 TOKENS • LOCAL',
              headline: 'Browser not found',
              bullets: ['Could not open the link. Check that a default browser is set.'],
              fixSnippet: '',
            });
            return;
          }
          setResult({
            kind: 'local',
            badge: '0 TOKENS • LOCAL',
            headline: `Opened ${fastResult.label}`,
            bullets: [fastResult.label],
            fixSnippet: '',
          });
          flashSuccess('default', { message: `Opened ${fastResult.label}.` }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
          void recordLocalAction('open', fastResult.label, fastResult.url, true, 0);
          return;
        }

        if (fastResult.type === 'open_app' && fastResult.app) {
          const openRes = await openUrlOrApp(fastResult.alias || fastResult.app);
          if (!openRes.ok) {
            setResult({
              kind: 'error',
              badge: '0 TOKENS • LOCAL',
              headline: `App not found: ${fastResult.label}`,
              bullets: [openRes.error || `App not found: ${fastResult.label}`],
              fixSnippet: '',
            });
            return;
          }
          setResult({
            kind: 'local',
            badge: '0 TOKENS • LOCAL',
            headline: `Opened ${fastResult.label}`,
            bullets: [`Launched ${fastResult.label}.`],
            fixSnippet: '',
          });
          void recordLocalAction('open', fastResult.label, fastResult.app, true, 0);
          return;
        }

        if (fastResult.type === 'open_file' && fastResult.path) {
          const res = await openPathViaOpener(fastResult.path);
          if (!res.ok) {
            setResult({
              kind: 'error',
              badge: '0 TOKENS • LOCAL',
              headline: `Could not open ${fastResult.path}`,
              bullets: [res.error || 'File open failed.'],
              fixSnippet: '',
            });
            return;
          }
          setResult({
            kind: 'local',
            badge: '0 TOKENS • LOCAL',
            headline: `Opened ${fastResult.label}`,
            bullets: ['File opened.'],
            fixSnippet: '',
          });
          flashSuccess('default', { message: `Opened ${fastResult.label}.` }, { badge: '0 TOKENS • LOCAL', ms: 4200 });
          void recordLocalAction('open', fastResult.label, fastResult.path, true, 0);
          return;
        }

        if (fastResult.type === 'find_file' && fastResult.query) {
          const searchRes = await searchUserFiles(fastResult.query);
          const matches = searchRes.files as FileSearchResult[];
          const scopeNote = searchRes.simulated
            ? 'Preview mock scanning ~/Downloads, ~/Desktop, ~/Documents, and drives.'
            : 'Scanned Downloads, Desktop, Documents, and available drives.';
          setResult({
            kind: 'files',
            badge: '0 TOKENS • LOCAL',
            headline:
              matches.length > 0
                ? `${matches.length} file${matches.length === 1 ? '' : 's'} for "${fastResult.query}"`
                : `No matches for "${fastResult.query}"`,
            bullets: [scopeNote],
            fixSnippet: '',
            files: matches,
          });
          flashSuccess(
            'default',
            {
              message:
                matches.length > 0
                  ? `Found ${matches.length} local file${matches.length === 1 ? '' : 's'}.`
                  : `No local files matched.`,
            },
            { badge: '0 TOKENS • LOCAL', ms: 4200 }
          );
          void recordLocalAction('find', fastResult.query, matches.length > 0 ? `Found ${matches.length} files` : 'No matches', matches.length > 0, 0);
          return;
        }

        // Delegate to existing handler for coffee, compress, eyedropper, grep, macros
        if (fastResult.route) {
          if (fastResult.type === 'coffee') {
            await handleToggleCoffeeMode(fastResult.route.enabled === null ? undefined : fastResult.route.enabled);
            return;
          }
          if (fastResult.type === 'compress') {
            await handleCompressImage(fastResult.route.target);
            return;
          }
          if (fastResult.type === 'eyedropper') {
            await handlePickScreenColor();
            return;
          }
          if (fastResult.type === 'grep') {
            await handleGrepFiles(fastResult.route.keyword);
            return;
          }
          if (fastResult.type === 'macro') {
            const outcome = await runSafeMacro(fastResult.route.macroId);
            setResult({
              kind: outcome.ok ? 'local' : 'error',
              headline: MACRO_META[fastResult.route.macroId]?.label || fastResult.route.macroId,
              bullets: [outcome.summary, ...(outcome.detail ? [outcome.detail] : [])],
              fixSnippet: '',
            });
            flashSuccess('default', { message: outcome.summary }, { badge: '0 TOKENS • LOCAL', ms: 3800 });
            return;
          }
          if (fastResult.type === 'local_web') {
            await openViaOpener(fastResult.route.url);
            setResult({
              kind: 'local',
              badge: '0 TOKENS • LOCAL',
              headline: fastResult.route.headline,
              bullets: [fastResult.route.detail],
              fixSnippet: '',
            });
            flashSuccess('default', { message: fastResult.route.detail }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
            void recordLocalAction('open', fastResult.route.headline, fastResult.route.url, true, 0);
            return;
          }
        }

        // Route notepad/summarize to AI for natural language handling
        if (fastResult.type === 'notepad_to_ai' || fastResult.type === 'summarize_to_ai') {
          await handlePlannedCommand(q);
          return;
        }
      }

      // Phase 3: local intent classifier — check for high-confidence local paths
      // before escalating to AI. Uses memory-based typo corrections.
      const intent = classifyIntent(q);
      if (isHighConfidenceLocal(intent)) {
        const localRoute = resolveLocalRoute(intent);
        if (localRoute) {
          // Record any corrections applied for learning
          for (const corr of intent.corrections || []) {
            recordCorrection(corr.from, corr.to);
          }

          // Execute the local route based on type
          if (localRoute.type === 'open_web') {
            const opened = await openViaOpener(localRoute.url);
            if (!opened) {
              setResult({
                kind: 'error',
                badge: '0 TOKENS • LOCAL',
                headline: 'Browser not found',
                bullets: ['Could not open the link.'],
                fixSnippet: '',
              });
              return;
            }
            setResult({
              kind: 'local',
              badge: '0 TOKENS • LOCAL',
              headline: `Opened ${localRoute.label}`,
              bullets: [localRoute.label],
              fixSnippet: '',
            });
            flashSuccess('default', { message: `Opened ${localRoute.label} in your browser.` }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
            void recordLocalAction('open', localRoute.label, localRoute.url, true, 0);
            void reinforceAlias(localRoute.label, localRoute.url, true);
            return;
          }

          if (localRoute.type === 'open_app') {
            const openRes = await openUrlOrApp(localRoute.app);
            if (!openRes.ok) {
              setResult({
                kind: 'error',
                badge: '0 TOKENS • LOCAL',
                headline: `App not found: ${localRoute.label}`,
                bullets: [openRes.error || `App not found: ${localRoute.label}`],
                fixSnippet: '',
              });
              return;
            }
            setResult({
              kind: 'local',
              badge: '0 TOKENS • LOCAL',
              headline: `Opened ${localRoute.label}`,
              bullets: [`Launched ${localRoute.label}.`],
              fixSnippet: '',
            });
            void recordLocalAction('open', localRoute.label, localRoute.app, true, 0);
            void reinforceAlias(localRoute.label, localRoute.app, true);
            return;
          }

          if (localRoute.type === 'open_file') {
            const res = await openPathViaOpener(localRoute.path);
            if (!res.ok) {
              setResult({
                kind: 'error',
                badge: '0 TOKENS • LOCAL',
                headline: `Could not open ${localRoute.path}`,
                bullets: [res.error || 'File open failed.'],
                fixSnippet: '',
              });
              return;
            }
            setResult({
              kind: 'local',
              badge: '0 TOKENS • LOCAL',
              headline: `Opened ${localRoute.label}`,
              bullets: ['File opened.'],
              fixSnippet: '',
            });
            flashSuccess('default', { message: `Opened ${localRoute.label}.` }, { badge: '0 TOKENS • LOCAL', ms: 4200 });
            void recordLocalAction('open', localRoute.label, localRoute.path, true, 0);
            return;
          }

          if (localRoute.type === 'find_file') {
            const searchRes = await searchUserFiles(localRoute.query);
            const matches = searchRes.files as FileSearchResult[];
            setResult({
              kind: 'files',
              badge: '0 TOKENS • LOCAL',
              headline:
                matches.length > 0
                  ? `${matches.length} file${matches.length === 1 ? '' : 's'} for "${localRoute.query}"`
                  : `No matches for "${localRoute.query}"`,
              bullets: ['Scanned Downloads, Desktop, Documents, and available drives.'],
              fixSnippet: '',
              files: matches,
            });
            flashSuccess(
              'default',
              {
                message:
                  matches.length > 0
                    ? `Found ${matches.length} local file${matches.length === 1 ? '' : 's'}.`
                    : `No local files matched.`,
              },
              { badge: '0 TOKENS • LOCAL', ms: 4200 }
            );
            void recordLocalAction('find', localRoute.query, matches.length > 0 ? `Found ${matches.length} files` : 'No matches', matches.length > 0, 0);
            return;
          }

          if (localRoute.type === 'local_web') {
            const localRouteResult = matchLocalCommand(localRoute.query);
            if (localRouteResult && localRouteResult.url) {
              await openViaOpener(localRouteResult.url);
              setResult({
                kind: 'local',
                badge: '0 TOKENS • LOCAL',
                headline: localRouteResult.headline,
                bullets: [localRouteResult.detail],
                fixSnippet: '',
              });
              flashSuccess('default', { message: localRouteResult.detail }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
              void recordLocalAction('open', localRouteResult.headline, localRouteResult.url, true, 0);
            }
            return;
          }

          if (localRoute.type === 'mail') {
            const mailResult = matchLocalCommand(`mail ${localRoute.query}`);
            if (mailResult && mailResult.url) {
              await openViaOpener(mailResult.url);
              setResult({
                kind: 'local',
                badge: '0 TOKENS • LOCAL',
                headline: mailResult.headline,
                bullets: [mailResult.detail],
                fixSnippet: '',
              });
              flashSuccess('default', { message: mailResult.detail }, { badge: '0 TOKENS • LOCAL', ms: 4600 });
            }
            return;
          }

          if (localRoute.type === 'coffee') {
            await handleToggleCoffeeMode(localRoute.enabled);
            return;
          }

          if (localRoute.type === 'compress') {
            await handleCompressImage(localRoute.target);
            return;
          }

          if (localRoute.type === 'eyedropper') {
            await handlePickScreenColor();
            return;
          }

          if (localRoute.type === 'grep') {
            await handleGrepFiles(localRoute.keyword);
            return;
          }

          if (localRoute.type === 'macro') {
            const outcome = await runSafeMacro(localRoute.macroId);
            setResult({
              kind: outcome.ok ? 'local' : 'error',
              headline: MACRO_META[localRoute.macroId]?.label || localRoute.macroId,
              bullets: [outcome.summary, ...(outcome.detail ? [outcome.detail] : [])],
              fixSnippet: '',
            });
            flashSuccess('default', { message: outcome.summary }, { badge: '0 TOKENS • LOCAL', ms: 3800 });
            void recordLocalAction('macro', localRoute.macroId, outcome.summary, outcome.ok, 0);
            return;
          }
        }
      }

      // All other natural language goes to AI (with context package injection)
      await handlePlannedCommand(q);
    },
    [command, targetRole, proState.active, handlePanicClean, handleToggleLockedIn, handleFixCode, handleReadScreen, handleLocalSummarize, handleWriteInNotepad, handleToggleCoffeeMode, handleCompressImage, handlePickScreenColor, handleGrepFiles, handleActivateLicense, handleDeactivateLicense, handlePlannedCommand, callPetAi, flashSuccess, classifyIntent, isHighConfidenceLocal, resolveLocalRoute, recordCorrection, reinforceAlias, openViaOpener, openUrlOrApp, openPathViaOpener, searchUserFiles, matchLocalCommand, runSafeMacro, MACRO_META]
  );

  const handleApplyClipboardTool = useCallback(async () => {
    if (!clipboardTool) return;
    const tool = clipboardTool;
    setClipboardTool(null);
    await writeClipboardText(tool.result);
    setResult({
      kind: 'local',
      badge: tool.badge,
      headline: tool.actionLabel,
      bullets: [tool.detail],
      fixSnippet: tool.result,
    });
    flashSuccess('default', { message: tool.detail }, { badge: tool.badge, ms: 4200 });
  }, [clipboardTool, flashSuccess]);

  const handleOpenFile = useCallback(
    async (file: FileSearchResult) => {
      soundSynth.playClick();
      setActiveFilePath(file.path);
      const res = await openPathViaOpener(file.path);
      if (!res.ok) {
        say('error', { message: res.error || `Could not open ${file.name}.` });
        return;
      }
      const msg = res.simulated
        ? `Preview: would open ${file.name} via Tauri opener.`
        : `Opened ${file.name}.`;
      flashSuccess('default', { message: msg }, { badge: '0 TOKENS • LOCAL', ms: 3800 });
    },
    [flashSuccess, say]
  );

  const handleRevealFile = useCallback(
    async (file: FileSearchResult) => {
      soundSynth.playClick();
      const res = await revealPathViaOpener(file.path);
      if (!res.ok) {
        say('error', { message: res.error || `Could not reveal ${file.name}.` });
        return;
      }
      const msg = res.simulated
        ? `Preview: would reveal ${file.name} in ${file.folder}.`
        : `Revealed ${file.name} in ${file.folder}.`;
      flashSuccess('default', { message: msg }, { badge: '0 TOKENS • LOCAL', ms: 3800 });
    },
    [flashSuccess, say]
  );

  // Dev Pack macro handler inside Settings
  const executeMacro = useCallback(
    async (macroId: string) => {
      setPendingConfirm(null);
      startExecuting();
      const outcome =
        macroId === 'workspace_code'
          ? await launchWorkspace('code')
          : macroId === 'start_mcp_server'
            ? await startMcpServer()
            : await runSafeMacro(macroId);
      setResult({
        kind: outcome.ok ? 'tool' : 'error',
        headline: MACRO_META[macroId]?.label || macroId,
        bullets: [outcome.summary, ...(outcome.detail ? [outcome.detail] : [])],
        fixSnippet: '',
      });
      setActiveTab('home');
      setPillOpen(true);
      if (outcome.ok) flashSuccess('dev_action_done', { label: MACRO_META[macroId]?.label || macroId });
      else stopExecuting();
    },
    [startExecuting, stopExecuting, flashSuccess]
  );
  const handleStartMcpServer = () => {
    soundSynth.playClick();
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      window.__TAURI_INTERNALS__.invoke('start_mcp_server').catch(() => {});
    }
  };

  const handleRunDevMacro = (macroId: string) => {
    soundSynth.playClick();
    const meta = MACRO_META[macroId];
    if (meta?.destructive) {
      setPendingConfirm({
        toolId: macroId,
        label: meta.label,
        warning: meta.warning || `Run ${meta.label}?`,
      });
      setActiveTab('home');
      setPillOpen(true);
      return;
    }
    void executeMacro(macroId);
  };

  const handleTestDevSample = (sample: string) => {
    soundSynth.playClick();
    setPillOpen(false);
    evaluateClipboard(sample, true);
  };

  const handleApplyClipboardAlert = async () => {
    if (!clipboardAlert) return;
    const hit = clipboardAlert;
    dismissClipboardAlert();
    if (hit.requiresAi) {
      setActiveTab('home');
      setPillOpen(true);
      await callPetAi({
        command: 'Diagnose this error trace and provide the fixed snippet.',
        contextText: hit.source,
        mode: 'error_fix',
      });
      return;
    }
    await writeClipboardText(hit.result);
    setResult({
      kind: 'tool',
      headline: hit.actionLabel,
      bullets: [formatVibeMessage(petConfig.vibe, 'dev_action_done', { label: hit.actionLabel })],
      fixSnippet: hit.result,
    });
    setActiveTab('home');
    setPillOpen(true);
    flashSuccess('dev_action_done', { label: hit.actionLabel });
  };

  const handleCopyText = async (text: string) => {
    await writeClipboardText(text);
    soundSynth.playClick();
    say('copied');
  };

  // Drag & throw physics
  const handleActorPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    void notePetInteraction();
    const sim = simRef.current;
    if (!sim) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: sim.x - e.clientX,
      offsetY: sim.y - e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastT: performance.now(),
      vx: 0,
      vy: 0,
    };
    sim.state = 'dragged';
    sim.isGrounded = false;
    dispatchPet({ type: PET_STATE_ACTIONS.SET_DRAGGED, value: true });
  };

  const handleActorPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const sim = simRef.current;
    if (!drag.active || !sim) return;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) drag.moved = true;
    const now = performance.now();
    const dt = Math.max(0.008, (now - drag.lastT) / 1000);
    drag.vx = (e.clientX - drag.lastX) / dt;
    drag.vy = (e.clientY - drag.lastY) / dt;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.lastT = now;
    sim.x = Math.max(sim.minX, Math.min(sim.maxX, e.clientX + drag.offsetX));
    sim.y = Math.max(96, Math.min(sim.floorY, e.clientY + drag.offsetY));
  };

  const handleActorPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const sim = simRef.current;
    if (!drag.active || !sim) return;
    drag.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dispatchPet({ type: PET_STATE_ACTIONS.SET_DRAGGED, value: false });
    if (!drag.moved) {
      sim.state = 'idle';
      sim.vx = 0;
      sim.vy = 0;
      soundSynth.playBoopChirp();
      applyCollapseDecision('pet-click');
    } else {
      sim.state = 'idle';
      sim.vx = Math.max(-720, Math.min(720, drag.vx * 0.55));
      sim.vy = Math.max(-680, Math.min(480, drag.vy * 0.45));
      const rounded = { x: Math.round(sim.x), y: Math.round(sim.y) };
      const key = `${rounded.x},${rounded.y}`;
      if (key !== lastSavedPosRef.current) {
        lastSavedPosRef.current = key;
        saveLastPosition(rounded);
      }
    }
  };

  // Drag-and-drop: instant 0-token image compression if image file, otherwise Pocket Stash
  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropActive(false);
    void notePetInteraction();
    const imgFile = isImageDropEvent(e.dataTransfer);
    if (imgFile) {
      await handleCompressImage(imgFile);
      return;
    }
    const payload = extractDropPayload(e.dataTransfer);
    if (!payload) return;
    const next = addToStash(stash, payload.value, payload.kind) as StashItem[];
    setStash(next);
    if (simRef.current) triggerEat(simRef.current);
    soundSynth.playEat();
    flashSuccess('stash_added', { tag: normalizeTag(next[0]) });
  };

  const handleAddManualStash = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const val = manualNote.trim();
    if (!val) return;

    // Allow the caller (CommandPill) to pass a structured entry via the event's
    // currentTarget dataset, in which case we record a structured log instead of
    // free-text. Otherwise fall back to the classic free-text stash.
    const taskName = form.dataset.task;
    const status = form.dataset.status;
    const outputPath = form.dataset.outputPath;
    const outputSnippet = form.dataset.outputSnippet;

    if (taskName) {
      const next = addStructuredStashLog(stash, {
        task: taskName,
        status: status || 'completed',
        outputPath: outputPath || '',
        outputSnippet: outputSnippet || '',
      }) as StashItem[];
      setStash(next);
      if (simRef.current) triggerEat(simRef.current);
      soundSynth.playEat();
      say('stash_added', { tag: normalizeTag(next[0]) });
      return;
    }

    const next = addToStash(stash, val) as StashItem[];
    setStash(next);
    setManualNote('');
    if (simRef.current) triggerEat(simRef.current);
    soundSynth.playEat();
    say('stash_added', { tag: normalizeTag(next[0]) });
  };

  const handleSummarizeStash = async () => {
    if (stash.length === 0) return;
    await callPetAi({
      command: 'Summarize these stashed items into 3 crisp plain-English bullets.',
      contextText: formatStashForSummary(stash),
      mode: 'tldr_screen',
    });
  };

  // Anchor coordinates directly above the pet's head
  const actorLeft = Math.round(pose.x - PET_SIZE / 2);
  const actorTop = Math.round(pose.y - PET_SIZE);
  const pillLeft = Math.max(12, Math.min(viewport.width - PILL_WIDTH - 12, Math.round(pose.x - PILL_WIDTH / 2)));
  const pillBottom = Math.max(FLOOR_INSET + PET_SIZE + 8, Math.round(viewport.height - actorTop + 10));
  const alertLeft = clampBubbleX({ petX: pose.x, bubbleWidth: 280, viewportWidth: viewport.width });
  const alertBottom = Math.round(viewport.height - actorTop + 12);
  const toastBubbleWidth = toast?.code || (toast?.bullets && toast.bullets.length > 0) ? 336 : 290;
  const toastLeft = clampBubbleX({
    petX: pose.x,
    bubbleWidth: toastBubbleWidth,
    viewportWidth: viewport.width,
  });
  const overlayBubbleLeft = clampBubbleX({
    petX: pose.x,
    bubbleWidth: 332,
    viewportWidth: viewport.width,
  });
  const hintLeft = clampBubbleX({ petX: pose.x, bubbleWidth: 270, viewportWidth: viewport.width });

  const petSimStatus = getPetSimStatus(petSim);
  const actorClasses = [
    'dp-actor',
    dropActive ? 'dp-actor--drop' : '',
    petState === 'listening' ? 'dp-actor--listening' : '',
    petState === 'alert' ? 'dp-actor--alert' : '',
    petSimStatus ? petSimStatus.actorClass : '',
  ].filter(Boolean).join(' ');

  if (!isTauri && viewMode === 'landing') {
    return (
      <LandingPage
        petConfig={petConfig}
        onUpdateConfig={updatePetConfig}
        onOpenOverlay={() => {
          soundSynth.playBoopChirp();
          setShowHint(true);
          setViewMode('overlay');
        }}
      />
    );
  }

  return (
    <div
      ref={stageRef}
      className={`dp-stage ${isTauri ? '' : 'dp-stage--preview'}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDrop}
    >
      {!isTauri && (
        <>
          <div className="dp-dotgrid" />
          <div className="dp-spotlight" />

          {/* Unified hardware top menu bar matching the landing page */}
          <div className="dp-menubar">
            <div className="dp-menubar-left">
              <img className="dp-menubar-logo" src="/PIXO.svg" alt="PIXO" width={18} height={18} />
              <span className="dp-led" />
              <span>{petConfig.petName.toUpperCase()}-OS</span>
            </div>
            <div className="dp-menubar-center">
              <span className="dp-badge">{petConfig.petType}</span>
              <span className="dp-badge">{petConfig.vibe}</span>
              <span className="dp-badge dp-badge--live">● LIVE</span>
            </div>
            <div className="dp-menubar-right">
              <span className="dp-clock">
                {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
              <button
                type="button"
                className="dp-btn dp-btn--sm"
                onClick={() => {
                  setPillOpen(false);
                  setViewMode('landing');
                }}
              >
                ← Landing
              </button>
            </div>
          </div>

          <div className="dp-preview-info">
            <div className="dp-preview-eyebrow">
              <img src="/PIXO.svg" alt="PIXO" width={16} height={16} style={{ verticalAlign: 'middle', marginRight: 6, borderRadius: 3 }} />
              LIVE DESKTOP OVERLAY
            </div>
            <p className="dp-preview-title">{petConfig.petName}</p>
            <p className="dp-preview-sub">
              Click {petConfig.petName} or press <span className="dp-kbd">{typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent) ? 'Cmd' : 'Ctrl'}</span> + <span className="dp-kbd">Shift</span> + <span className="dp-kbd">P</span> for quick actions. Drag notes or links directly onto your pet to stash them.
            </p>
          </div>
        </>
      )}

      {pillOpen && (
        <CommandPill
          pillRef={pillRef}
          inputRef={inputRef}
          style={{ left: `${pillLeft}px`, bottom: `${pillBottom}px` }}
          petConfig={petConfig}
          onUpdateConfig={updatePetConfig}
          petState={petState}
          activeTab={activeTab}
          onChangeTab={(tab: PillTab) => {
            soundSynth.playClick();
            setActiveTab(tab);
          }}
          onClose={() => setPillOpen(false)}
          command={command}
          onChangeCommand={setCommand}
          onSubmitCommand={handleSubmitCommand}
          isBusy={petState === 'executing'}
          result={result}
          onCopyText={(t: string) => void handleCopyText(t)}
          chat={chat}
          onOpenLink={(url: string) => void openViaOpener(url)}
          lastCleanUndo={lastCleanUndo}
          onPanicClean={() => void handlePanicClean()}
          onUndoPanicClean={() => void handleUndoPanicClean()}
          focusActive={focusActive}
          focusSecondsLeft={focusSecondsLeft}
          focusStreakCount={focusStreak}
          onToggleLockedIn={handleToggleLockedIn}
          onTldrScreen={() => void handleTldrScreen()}
          vibeSyncActive={vibeSyncActive}
          mediaStatus={mediaStatus}
          audioVolumes={audioVolumes}
          soundActive={soundActive}
          onToggleVibeSync={() => void handleToggleVibeSync()}
          onToggleAudioChannel={handleToggleAudioChannel}
          onChangeVolume={handleChangeVolume}
          stash={stash}
          manualNote={manualNote}
          onChangeManualNote={setManualNote}
          onAddManualStash={handleAddManualStash}
          onRemoveStash={(id: string) => setStash(removeFromStash(stash, id) as StashItem[])}
          onOpenSafeUrl={(url: string) => void openViaOpener(url)}
          onSummarizeStash={() => void handleSummarizeStash()}
          onTestDevSample={handleTestDevSample}
          onRunDevMacro={handleRunDevMacro}
          pendingConfirm={pendingConfirm}
          onConfirmTool={(id: string) => void executeMacro(id)}
          onCancelConfirm={() => setPendingConfirm(null)}
          clipboardTool={clipboardTool}
          onCheckClipboard={() => void checkClipboardForTool(true)}
          onApplyClipboardTool={() => void handleApplyClipboardTool()}
          onDismissClipboardTool={() => setClipboardTool(null)}
          onOpenFile={(file: FileSearchResult) => void handleOpenFile(file)}
          onRevealFile={(file: FileSearchResult) => void handleRevealFile(file)}
          usage={usage}
          proState={proState}
          byokState={byokState}
          upgradePrompt={upgradePrompt}
          onDismissUpgrade={() => setUpgradePrompt(null)}
          onOpenProActivation={handleOpenProActivation}
          onRequestProUpgrade={handleRequestProUpgrade}
          onTriggerProFeature={(id: 'pdf_tldr' | 'email_rewrite') => void handleTriggerProFeature(id)}
          onActivateLicense={handleActivateLicense}
          onDeactivateLicense={handleDeactivateLicense}
          onSaveByok={handleSaveByok}
          onClearByok={handleClearByok}
          licenseInputRef={licenseInputRef}
          buildUsage={buildUsage}
          tokenUsage={tokenUsage}
          onUpdateTokenUsage={(next: TokenUsageState) => setTokenUsage(next)}
          onConsumeFreeBuild={() => setBuildUsage(consumeFreeBuild() as UsageState)}
          onRefreshBuildUsage={(next: UsageState) => setBuildUsage(next)}
          onStartCoding={handleStartCoding}
          onUpdateCodingProgress={handleUpdateCodingProgress}
          onFinishCoding={handleFinishCoding}
          onStopCoding={handleStopCoding}
          onFixCode={() => void handleFixCode()}
          onReadScreen={(forceAts: boolean, role?: string) => void handleReadScreen(forceAts, role)}
          onAiExplainPage={(text: string, title?: string) => void handleAiExplainPage(text, title)}
          onOpenNotePreview={(filename: string, path: string, content: string) =>
            setNotepadPreview({ filename, path, content, simulated: !isTauri })
          }
          targetRole={targetRole}
          onChangeTargetRole={setTargetRole}
          activeFilePath={activeFilePath}
          onChangeActiveFilePath={setActiveFilePath}
          onWriteFixToFile={(snippet: string, path: string) => void handleWriteFixToFile(snippet, path)}
          onInsertIntoVscode={(snippet: string, path: string) => void handleInsertIntoVscode(snippet, path)}
          xpState={xpState}
          onBuyOrToggleProp={handleBuyOrToggleProp}
          keepAwake={keepAwake}
          onToggleKeepAwake={() => void handleToggleCoffeeMode()}
          onPickColor={() => void handlePickScreenColor()}
          onComparePricing={handleComparePricing}
          isOffline={isOffline}
          isTauri={isTauri}
        />
      )}

      {/* Dev Pack clipboard alert bubble (only shown when triggered via Dev Pack) */}
      {!pillOpen && clipboardAlert && (
        <div
          ref={alertRef}
          className="dp-alert-bubble"
          style={{ left: `${alertLeft}px`, bottom: `${alertBottom}px` }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="dp-alert-head">
            <span className="dp-alert-title">
              {clipboardAlert.swatch && (
                <span className="dp-swatch" style={{ background: clipboardAlert.swatch }} />
              )}
              {clipboardAlert.label}
            </span>
            <button
              type="button"
              className="dp-icon-btn"
              aria-label="Dismiss"
              onClick={() => {
                dismissClipboardAlert();
              }}
            >
              ×
            </button>
          </div>
          <div className="dp-alert-preview">{clipboardAlert.preview}</div>
          <div className="dp-row">
            <button
              type="button"
              className="dp-btn dp-btn--amber dp-btn--sm"
              onClick={() => void handleApplyClipboardAlert()}
            >
              {clipboardAlert.actionLabel}
            </button>
            <button
              type="button"
              className="dp-btn dp-btn--sm"
              onClick={() => {
                dismissClipboardAlert();
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Personality-driven speech bubble / toast with optional ATS bullets, snippet copy, fuel badge, or Undo */}
      {!pillOpen && !clipboardAlert && toast && (
        <div
          ref={toastRef}
          className={`dp-toast ${toast.code || (toast.bullets && toast.bullets.length > 0) ? 'dp-toast--code' : ''}`}
          style={{
            left: `${toastLeft}px`,
            bottom: `${Math.round(viewport.height - actorTop + 10)}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="dp-toast-stack">
            {toast.badge && <span className="dp-local-badge">{toast.badge}</span>}
            {toast.swatch && <span className="dp-swatch" style={{ background: toast.swatch }} />}
            <span>{toast.text}</span>
          </div>
          {Array.isArray(toast.bullets) && toast.bullets.length > 0 && (
            <ul className="dp-toast-bullets">
              {toast.bullets.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          )}
          {toast.code && (
            <>
              <pre className="dp-code dp-toast-code">{toast.code}</pre>
              <div className="dp-row">
                <button
                  type="button"
                  className="dp-btn dp-btn--accent dp-btn--sm"
                  onClick={() => void handleCopyText(toast.code || '')}
                >
                  {toast.copyLabel || 'Copy'}
                </button>
                {!toast.isResume && (
                  <button
                    type="button"
                    className="dp-btn dp-btn--sm"
                    onClick={() => void handleInsertIntoVscode(toast.code || '', activeFilePath)}
                  >
                    Insert into VS Code
                  </button>
                )}
              </div>
            </>
          )}
          {toast.undo && lastCleanUndo && (
            <button
              type="button"
              className="dp-btn dp-btn--amber dp-btn--sm"
              onClick={() => void handleUndoPanicClean()}
            >
              Undo
            </button>
          )}
        </div>
      )}

      {/* Downloads Folder Watchdog non-intrusive bubble */}
      {!pillOpen && !clipboardAlert && !toast && downloadNotice && (
        <DownloadWatchdogBubble
          bubbleRef={downloadRef}
          notice={downloadNotice}
          style={{
            left: `${overlayBubbleLeft}px`,
            bottom: `${Math.round(viewport.height - actorTop + 10)}px`,
          }}
          onTldr={() => {
            setDownloadNotice(null);
            void handleLocalSummarize(null);
          }}
          onPanicClean={() => {
            setDownloadNotice(null);
            void handlePanicClean();
          }}
          onCompress={(filePath) => {
            setDownloadNotice(null);
            void handleCompressImage(filePath);
          }}
          onOpen={(filePath) => {
            setDownloadNotice(null);
            void openPathViaOpener(filePath);
          }}
          onDismiss={() => setDownloadNotice(null)}
        />
      )}

      {/* Zero-friction 1-line greeting hint */}
      {!pillOpen && !clipboardAlert && !toast && !downloadNotice && showHint && (
        <div
          className="dp-hint"
          style={{
            left: `${hintLeft}px`,
            bottom: `${Math.round(viewport.height - actorTop + 8)}px`,
          }}
        >
          {formatVibeMessage(petConfig.vibe, 'greeting', { petName: petConfig.petName })}
        </div>
      )}

      {/* Multi-pet 64x64 pixel sprite */}
      <div
        ref={actorRef}
        className={actorClasses}
        role="button"
        tabIndex={0}
        aria-label={
          petSimStatus
            ? `Open ${petConfig.petName} (${petSimStatus.label}, energy ${petSimStatus.energy}%)`
            : `Open ${petConfig.petName}`
        }
        style={{
          left: `${actorLeft}px`,
          top: `${actorTop}px`,
          transform: `scale(${pose.scaleX.toFixed(3)}, ${pose.scaleY.toFixed(3)})`,
        }}
        onPointerDown={handleActorPointerDown}
        onPointerMove={handleActorPointerMove}
        onPointerUp={handleActorPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            applyCollapseDecision('pet-click');
          }
        }}
      >
        <PetSprite
          petType={petConfig.petType}
          petName={petConfig.petName}
          state={petState}
          lookX={look.x}
          lookY={look.y}
          progress={execProgress}
          size={PET_SIZE}
          facing={pose.facing}
          focusHeadphones={focusActive}
          speechText={agentSayText}
          simActivity={petSimStatus?.activity || ''}
          simEnergy={petSim?.energy ?? 100}
          simFocus={petSim?.focus ?? 0}
          simBoredom={petSim?.boredom ?? 0}
          simMoodLabel={petSim?.moodLabel || ''}
        />
        <VitalsMoodOverlay mood={vitals?.mood} petState={petState} vitals={vitals} />
        <DeskProps
          keepAwake={keepAwake}
          equippedPropIds={xpState.equippedPropIds}
          onAirApp={onAirApp}
        />
        {petSimStatus && (
          <span
            className={`dp-sim-chip dp-sim-chip--${petSimStatus.tone}`}
            title={petSimStatus.title}
            aria-hidden="true"
          >
            <span className="dp-sim-chip-dot" />
            {petSimStatus.chip}
          </span>
        )}
        <span className="dp-nametag">{petConfig.petName}</span>
      </div>

      {/* Floating unified hardware dock matching the landing page aesthetic */}
      {!isTauri && (
        <div className="dp-taskbar" role="toolbar" aria-label="Desktop dock">
          <button
            type="button"
            className="dp-btn dp-btn--accent dp-btn--sm"
            onClick={() => setPillOpen((o) => !o)}
          >
            {pillOpen ? 'Close Menu' : 'Open Menu'}
          </button>

          <span className="dp-dock-divider" aria-hidden="true" />

          <div className="dp-dock-shells" role="group" aria-label="Quick switch pet shell">
            {PET_TYPES.map((shell) => (
              <button
                key={shell.id}
                type="button"
                className={`dp-shell-btn ${petConfig.petType === shell.id ? 'dp-shell-btn--active' : ''}`}
                onClick={() => {
                  soundSynth.playClick();
                  updatePetConfig({ petType: shell.id as PetType });
                }}
              >
                {shell.label}
              </button>
            ))}
          </div>

          <span className="dp-dock-divider" aria-hidden="true" />

          <button
            type="button"
            className="dp-btn dp-btn--sm"
            onClick={() => {
              setActiveTab('settings');
              setPillOpen(true);
            }}
          >
            Settings
          </button>
          <button
            type="button"
            className="dp-btn dp-btn--sm"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      )}
      {/* Local memory STASH panel (user control: view/delete/export) */}
      {memoryStashOpen && (
        <MemoryStash onClose={() => setMemoryStashOpen(false)} />
      )}

      {/* Browser preview fallback modal for `open_text_in_editor` */}
      {notepadPreview && (
        <div
          className="dp-notepad-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Notepad preview: ${notepadPreview.filename}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setNotepadPreview(null);
          }}
        >
          <div className="dp-notepad-modal" onPointerDown={(e) => e.stopPropagation()}>
            <div className="dp-notepad-titlebar">
              <div className="dp-notepad-title-meta">
                <span className="dp-local-badge">
                  {notepadPreview.simulated ? 'NOTEPAD PREVIEW' : 'SAVED NOTE'}
                </span>
                <span className="dp-notepad-filename" title={notepadPreview.path}>
                  {notepadPreview.filename}
                </span>
              </div>
              <button
                type="button"
                className="dp-icon-btn"
                aria-label="Close Notepad preview"
                onClick={() => setNotepadPreview(null)}
              >
                ×
              </button>
            </div>
            <div className="dp-notepad-path">Saved path: {notepadPreview.path}</div>
            {notepadPreview.fallbackReason && (
              <div className="dp-notepad-path">Editor did not open: {notepadPreview.fallbackReason}</div>
            )}
            <textarea
              className="dp-notepad-editor"
              readOnly
              value={notepadPreview.content}
              aria-label="Generated text note content"
            />
            <div className="dp-notepad-actions">
              <button
                type="button"
                className="dp-btn dp-btn--accent dp-btn--sm"
                onClick={() => void handleCopyText(notepadPreview.content)}
              >
                Copy Text
              </button>
              <button
                type="button"
                className="dp-btn dp-btn--sm"
                onClick={() => {
                  const blob = new Blob([notepadPreview.content], { type: 'text/plain;charset=utf-8' });
                  const blobUrl = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = blobUrl;
                  a.download = notepadPreview.filename;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(blobUrl);
                }}
              >
                Download .txt
              </button>
              <button
                type="button"
                className="dp-btn dp-btn--sm"
                onClick={() => setNotepadPreview(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function isPointInRect(x: number, y: number, rect?: DOMRect, pad = 0): boolean {
  if (!rect) return false;
  return (
    x >= rect.left - pad &&
    x <= rect.right + pad &&
    y >= rect.top - pad &&
    y <= rect.bottom + pad
  );
}
