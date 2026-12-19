import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CheckSquare,
  Coffee,
  Copy,
  Hand,
  Heart,
  LogOut,
  Moon,
  Music,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Smile,
  Square,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  CUTE_SPEECH_OPTIONS,
  FREE_VS_PRO_FEATURES,
  getDailyAiLimit,
  getEffectiveDailyUsed,
  getEvolutionStage,
  getLocalRobotReply,
  HUMOR_OPTIONS,
  PERSONALITY_OPTIONS,
  QUICK_ERRAND_PROMPTS,
  SHOP_ITEMS,
  SPECIES_OPTIONS,
  todayIsoDate,
  xpForNextLevel,
  type CompanionPlanTier,
  type CuteSpeech,
  type HumorLevel,
  type PersonalityMode,
  type PetProfile,
  type PetSpecies,
  type PetTaskRecord,
  type RobotEvent,
  type ShopItem,
} from '../lib/petCatalog';
import {
  createDefaultPetProfile,
  createPetTask,
  deletePetTask,
  fetchPetProfile,
  fetchPetTasks,
  updatePetProfile,
  updatePetTaskProgress,
} from '../lib/petStore';
import { PetRoom, type PetActivity } from './PetRoom';

interface CompanionAppProps {
  user: User;
  onSignOut: () => void;
}

type AppTab = 'tasks' | 'shop' | 'settings';

export function CompanionApp({ user, onSignOut }: CompanionAppProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pet, setPet] = useState<PetProfile | null>(null);
  const [tasks, setTasks] = useState<PetTaskRecord[]>([]);

  // Onboarding state
  const [adoptName, setAdoptName] = useState('Pip');
  const [adoptSpecies, setAdoptSpecies] = useState<PetSpecies>('shiba');
  const [adopting, setAdopting] = useState(false);

  // Room & care state
  const [tab, setTab] = useState<AppTab>('tasks');
  const [activity, setActivity] = useState<PetActivity>('idle');
  const [speech, setSpeech] = useState<string | null>('Tap my head to pat, screen to boop, or floor to walk! (•‿•)');
  const [promptInput, setPromptInput] = useState('');
  const [runningTask, setRunningTask] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [petNameDraft, setPetNameDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  const actTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (actTimerRef.current) window.clearTimeout(actTimerRef.current);
    };
  }, []);

  function replyLocally(event: RobotEvent, overridePet?: PetProfile): string {
    const active = overridePet || pet;
    return getLocalRobotReply(event, {
      personality: active?.personalityMode || 'bestie',
      humor: active?.humorLevel || 'witty',
      speech: active?.cuteSpeech || 'kaomoji',
    });
  }

  function runGesture(nextActivity: PetActivity, message: string, durationMs = 1550) {
    if (actTimerRef.current) window.clearTimeout(actTimerRef.current);
    setActivity(nextActivity);
    setSpeech(message);
    if (durationMs > 0) {
      actTimerRef.current = window.setTimeout(() => {
        setActivity((curr) => (curr === nextActivity ? 'idle' : curr));
      }, durationMs);
    }
  }

  async function loadAll() {
    setLoading(true);
    setLoadError(null);
    try {
      const [loadedPet, loadedTasks] = await Promise.all([
        fetchPetProfile(user.uid),
        fetchPetTasks(user.uid),
      ]);
      setPet(loadedPet);
      if (loadedPet) {
        setPetNameDraft(loadedPet.name);
        setSpeech(replyLocally('wave', loadedPet));
      }
      setTasks(loadedTasks);
    } catch {
      setLoadError('Could not load your companion yet. Make sure your Google email is verified and try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [user.uid]);

  async function handleAdopt(e: React.FormEvent) {
    e.preventDefault();
    setAdopting(true);
    try {
      const created = await createDefaultPetProfile(user.uid, {
        name: adoptName,
        species: adoptSpecies,
      });
      setPet(created);
      setPetNameDraft(created.name);
      runGesture('wave', `Hi! I'm ${created.name}. Gestures & chat are free forever—hand me a task anytime! (^‿^)`, 2400);
    } catch {
      setLoadError('Could not create your companion right now. Please try again.');
    } finally {
      setAdopting(false);
    }
  }

  async function applyPetPatch(patch: Partial<PetProfile>) {
    if (!pet) return;
    const optimistic = { ...pet, ...patch };
    setPet(optimistic);
    try {
      await updatePetProfile(user.uid, patch);
    } catch {
      setPet(pet);
      setTaskError('Could not save that update. Please check your connection.');
    }
  }

  async function handleHeadPat() {
    if (!pet || activity === 'sleeping' || activity === 'working') return;
    runGesture('petting', replyLocally('pet'), 1700);
    await applyPetPatch({ mood: Math.min(100, pet.mood + 6) });
  }

  async function handleFaceBoop() {
    if (!pet || activity === 'sleeping' || activity === 'working') return;
    runGesture('boop', replyLocally('boop'), 900);
    await applyPetPatch({ mood: Math.min(100, pet.mood + 3) });
  }

  function handleWave() {
    if (!pet || activity === 'sleeping' || activity === 'working') return;
    runGesture('wave', replyLocally('wave'), 1600);
  }

  async function handleDance() {
    if (!pet || activity === 'sleeping' || activity === 'working') return;
    runGesture('dance', replyLocally('dance'), 2200);
    await applyPetPatch({ mood: Math.min(100, pet.mood + 5) });
  }

  function handleQuickChat() {
    if (!pet || activity === 'working') return;
    setSpeech(replyLocally(activity === 'sleeping' ? 'nap' : 'chat'));
  }

  async function handleFeedSnack() {
    if (!pet || activity === 'sleeping' || activity === 'working') return;
    const snackCost = 5;
    if (pet.coins < snackCost) {
      setSpeech('Need 5 coins for a pixel snack—check off a task step to earn more! (•‿•)');
      return;
    }
    runGesture('snack', replyLocally('snack'), 1800);
    await applyPetPatch({
      coins: pet.coins - snackCost,
      hunger: Math.min(100, pet.hunger + 22),
      mood: Math.min(100, pet.mood + 6),
    });
  }

  async function handleToggleNap() {
    if (!pet || activity === 'working') return;
    if (activity === 'sleeping') {
      runGesture('wave', replyLocally('wake'), 1500);
      await applyPetPatch({ energy: Math.min(100, pet.energy + 25) });
    } else {
      if (actTimerRef.current) window.clearTimeout(actTimerRef.current);
      setActivity('sleeping');
      setSpeech(replyLocally('nap'));
    }
  }

  async function handleRunTask(customPrompt?: string) {
    if (!pet || runningTask) return;
    const cleanPrompt = (customPrompt ?? promptInput).trim();
    if (cleanPrompt.length < 3) {
      setTaskError('Write a real task (at least 3 characters) for your robot assistant.');
      return;
    }

    const dailyLimit = getDailyAiLimit(pet.planTier);
    const dailyUsed = getEffectiveDailyUsed(pet);
    if (dailyUsed >= dailyLimit) {
      setTaskError(
        `Daily AI allowance reached (${dailyUsed}/${dailyLimit}). Your robot gestures, care, and pixel chat stay unlimited for free—check Settings for Companion Pass info.`
      );
      setSpeech('My AI brain is recharging for today! Still down for pats, waves & free chat! (^‿^)');
      return;
    }

    setTaskError(null);
    setRunningTask(true);
    if (actTimerRef.current) window.clearTimeout(actTimerRef.current);
    setActivity('working');
    setSpeech(`Walking to the desk to crunch "${cleanPrompt.slice(0, 32)}${cleanPrompt.length > 32 ? '...' : ''}"`);

    try {
      const response = await fetch('/api/companion/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          petName: pet.name,
          species: pet.species,
          personalityMode: pet.personalityMode,
          humorLevel: pet.humorLevel || 'witty',
          cuteSpeech: pet.cuteSpeech || 'kaomoji',
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        title?: string;
        category?: PetTaskRecord['category'];
        petReaction?: string;
        summary?: string;
        steps?: PetTaskRecord['steps'];
        draftText?: string;
        coinsReward?: number;
      };

      if (!response.ok) {
        throw new Error(payload.error || 'Could not complete that task right now.');
      }

      const saved = await createPetTask(user.uid, {
        title: payload.title || cleanPrompt.slice(0, 60),
        prompt: cleanPrompt,
        category: payload.category || 'errand',
        petReaction: payload.petReaction || `${pet.name} mapped this out for you.`,
        summary: payload.summary || '',
        draftText: payload.draftText || '',
        steps: payload.steps || [],
        coinsReward: payload.coinsReward || 25,
      });

      setTasks((prev) => [saved, ...prev]);
      setPromptInput('');
      runGesture('celebrating', saved.petReaction, 1600);

      const energyNext = Math.max(10, pet.energy - 6);
      await applyPetPatch({
        energy: energyNext,
        mood: Math.min(100, pet.mood + 4),
        dailyAiUsed: dailyUsed + 1,
        dailyAiDate: todayIsoDate(),
      });
    } catch (err) {
      setActivity('idle');
      setSpeech('Uh-oh, tiny wire hiccup! Try asking again in a second.');
      setTaskError(err instanceof Error ? err.message : 'Something went wrong while working on that task.');
    } finally {
      setRunningTask(false);
    }
  }

  async function handleToggleStep(task: PetTaskRecord, stepId: string) {
    if (!pet || task.status === 'completed') return;
    const nextSteps = task.steps.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s));
    const wasDone = task.steps.find((s) => s.id === stepId)?.done;

    try {
      const result = await updatePetTaskProgress(task.id, nextSteps);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? { ...t, steps: nextSteps, completedCount: result.completedCount, status: result.status }
            : t
        )
      );

      if (result.status === 'completed') {
        const gainedXp = 45;
        const gainedCoins = task.coinsReward;
        const totalXp = pet.xp + gainedXp;
        const needed = xpForNextLevel(pet.level);
        const leveledUp = totalXp >= needed;
        runGesture(
          'celebrating',
          leveledUp
            ? `LEVEL ${pet.level + 1}! +${gainedCoins} coins! (^▽^)/`
            : `Task crushed! +${gainedCoins} coins & +${gainedXp} XP!`,
          2000
        );
        await applyPetPatch({
          coins: pet.coins + gainedCoins,
          xp: leveledUp ? totalXp - needed : totalXp,
          level: leveledUp ? Math.min(99, pet.level + 1) : pet.level,
          mood: Math.min(100, pet.mood + 12),
        });
      } else if (!wasDone) {
        runGesture('celebrating', '+5 coins for checking that step off! (•‿•)', 1300);
        await applyPetPatch({
          coins: pet.coins + 5,
          xp: pet.xp + 12,
        });
      }
    } catch {
      setTaskError('Could not update checklist progress.');
    }
  }

  async function handleDeleteTask(taskId: string) {
    try {
      await deletePetTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch {
      setTaskError('Could not remove task.');
    }
  }

  async function handleCopyDraft(taskId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(taskId);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setTaskError('Could not access clipboard. Select and copy manually.');
    }
  }

  async function handleBuyOrEquip(item: ShopItem) {
    if (!pet) return;
    const owned = pet.unlockedItems.includes(item.id);
    if (!owned) {
      if (pet.coins < item.cost) {
        setSpeech(`Need ${item.cost - pet.coins} more coins—finish a task step to earn them!`);
        return;
      }
      const unlockedItems = [...pet.unlockedItems, item.id];
      const patch: Partial<PetProfile> = {
        coins: pet.coins - item.cost,
        unlockedItems,
      };
      if (item.kind === 'hat') patch.equippedHat = item.id;
      if (item.kind === 'theme' && item.themeKey) patch.roomTheme = item.themeKey;
      runGesture('celebrating', `Equipped new ${item.name}! Looking sharp!`);
      await applyPetPatch(patch);
      return;
    }

    if (item.kind === 'hat') {
      const nextHat = pet.equippedHat === item.id ? '' : item.id;
      await applyPetPatch({ equippedHat: nextHat });
      setSpeech(nextHat ? `Wearing ${item.name}!` : 'Antenna out for fresh air.');
    } else if (item.kind === 'theme' && item.themeKey) {
      await applyPetPatch({ roomTheme: item.themeKey });
      setSpeech(`Switched room to ${item.name}.`);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!pet) return;
    setSavedNotice(false);
    await applyPetPatch({ name: petNameDraft });
    setSavedNotice(true);
    runGesture('wave', `Roger! Call me ${petNameDraft.trim() || pet.name}.`);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F6F2] flex items-center justify-center p-6">
        <p className="font-pixel text-sm text-[#1B2328]">Booting up your pixel robot...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#F5F6F2] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#DCE2DA] rounded-2xl p-8">
          <p className="text-sm text-[#B91C1C] mb-4">{loadError}</p>
          <div className="flex gap-3">
            <button onClick={loadAll} className="px-4 py-2 text-sm font-semibold text-white bg-[#11181C] rounded-lg">
              Try Again
            </button>
            <button onClick={onSignOut} className="px-4 py-2 text-sm font-medium text-[#475569] border border-[#DCE2DA] rounded-lg">
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // First-time Adoption Screen
  if (!pet) {
    return (
      <div className="min-h-screen bg-[#F5F6F2] flex items-center justify-center p-6">
        <div className="max-w-2xl w-full bg-white border border-[#DCE2DA] rounded-2xl p-6 sm:p-8 space-y-6">
          <div>
            <p className="font-pixel text-[11px] text-[#0B6B45] mb-1.5">WELCOME TO CLEARDUE</p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#11181C]">
              Boot up your pocket robot companion.
            </h1>
            <p className="text-sm text-[#475569] mt-2">
              Pick a pixelated bot that walks around your room, reacts to pats & boops endlessly for free, and handles AI errands when you need real help.
            </p>
          </div>

          <PetRoom
            name={adoptName || 'Pip'}
            species={adoptSpecies}
            roomTheme="sunny_loft"
            equippedHat="hat_leaf"
            unlockedItems={['decor_matcha']}
            activity="wave"
            speechText={`Hi! Pick me and let's run your day! (^‿^)`}
            compact
          />

          <form onSubmit={handleAdopt} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {SPECIES_OPTIONS.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setAdoptSpecies(sp.id)}
                  className={`p-3.5 text-left rounded-xl border transition-colors ${
                    adoptSpecies === sp.id
                      ? 'bg-[#11181C] text-white border-[#11181C]'
                      : 'bg-[#F5F6F2] text-[#11181C] border-[#DCE2DA] hover:bg-white'
                  }`}
                >
                  <p className="font-pixel text-[10px] opacity-75">{sp.unitCode}</p>
                  <p className="font-display text-sm font-bold mt-0.5">{sp.name}</p>
                  <p className={`text-xs mt-0.5 ${adoptSpecies === sp.id ? 'text-slate-300' : 'text-[#475569]'}`}>
                    {sp.vibe}
                  </p>
                </button>
              ))}
            </div>

            <div>
              <label htmlFor="adopt-name" className="block text-xs font-medium text-[#475569] mb-1.5">
                Give your robot a name
              </label>
              <input
                id="adopt-name"
                type="text"
                maxLength={32}
                value={adoptName}
                onChange={(e) => setAdoptName(e.target.value)}
                placeholder="Pip, Neko, Boba..."
                className="w-full px-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-lg"
                required
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={onSignOut}
                className="text-xs font-medium text-[#64748B] hover:text-[#11181C]"
              >
                Sign out
              </button>
              <button
                type="submit"
                disabled={adopting}
                className="px-6 py-3 text-sm font-semibold text-white bg-[#0B6B45] rounded-lg hover:bg-[#085234] transition-colors disabled:opacity-60"
              >
                {adopting ? 'Preparing room...' : `Activate ${adoptName.trim() || 'Robot'}`}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  const nextXp = xpForNextLevel(pet.level);
  const xpPct = Math.min(100, Math.round((pet.xp / nextXp) * 100));
  const dailyLimit = getDailyAiLimit(pet.planTier);
  const dailyUsed = getEffectiveDailyUsed(pet);
  const dailyLeft = Math.max(0, dailyLimit - dailyUsed);

  return (
    <div className="min-h-screen bg-[#F5F6F2] text-[#11181C] pb-16">
      {/* Clean 3-zone header */}
      <header className="sticky top-0 z-20 bg-[#F5F6F2]/95 backdrop-blur border-b border-[#DCE2DA]">
        <div className="max-w-[1180px] mx-auto px-5 h-16 flex items-center justify-between gap-6">
          <span className="font-display text-xl font-bold tracking-tight text-[#11181C] whitespace-nowrap shrink-0">
            ClearDue
          </span>

          <div className="flex items-center gap-1 p-1 bg-white border border-[#DCE2DA] rounded-lg">
            {(
              [
                ['tasks', 'Tasks', CheckSquare],
                ['shop', 'Room Shop', ShoppingBag],
                ['settings', 'Settings', SlidersHorizontal],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  tab === key ? 'bg-[#11181C] text-white' : 'text-[#475569] hover:text-[#11181C]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#11181C] whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      <main className="max-w-[1180px] mx-auto px-5 pt-6 space-y-6">
        {/* Live Pixel Robot Room + Care Gestures + Stats */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-8 flex flex-col gap-3">
            <PetRoom
              name={pet.name}
              species={pet.species}
              roomTheme={pet.roomTheme}
              equippedHat={pet.equippedHat}
              unlockedItems={pet.unlockedItems}
              activity={activity}
              speechText={speech}
              onPetClick={handleHeadPat}
              onBoopClick={handleFaceBoop}
              onWalkStart={() => {
                if (activity === 'idle') setSpeech(replyLocally('walk'));
              }}
              onChatClick={handleQuickChat}
            />

            {/* Zero-Token Endless Gesture & Care Strip */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleHeadPat}
                disabled={activity === 'sleeping' || activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Heart className="w-3.5 h-3.5 text-[#BE123C]" />
                Pat
              </button>
              <button
                type="button"
                onClick={handleFaceBoop}
                disabled={activity === 'sleeping' || activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Smile className="w-3.5 h-3.5 text-[#DB2777]" />
                Boop
              </button>
              <button
                type="button"
                onClick={handleWave}
                disabled={activity === 'sleeping' || activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Hand className="w-3.5 h-3.5 text-[#0B6B45]" />
                Wave
              </button>
              <button
                type="button"
                onClick={handleDance}
                disabled={activity === 'sleeping' || activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Music className="w-3.5 h-3.5 text-[#B45309]" />
                Dance
              </button>
              <button
                type="button"
                onClick={handleFeedSnack}
                disabled={activity === 'sleeping' || activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Coffee className="w-3.5 h-3.5 text-[#0B6B45]" />
                Snack (5c)
              </button>
              <button
                type="button"
                onClick={handleToggleNap}
                disabled={activity === 'working'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {activity === 'sleeping' ? <Sun className="w-3.5 h-3.5 text-[#B45309]" /> : <Moon className="w-3.5 h-3.5 text-[#475569]" />}
                {activity === 'sleeping' ? 'Wake' : 'Nap'}
              </button>
            </div>
          </div>

          {/* Stats & Token Allowance Card */}
          <div className="lg:col-span-4 bg-white border border-[#DCE2DA] rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-3 mb-5">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#11181C]">{pet.name}</h1>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Level {pet.level} · {getEvolutionStage(pet.level)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-xl font-semibold text-[#0B6B45] tabular-nums">{pet.coins}</p>
                  <p className="text-xs text-[#64748B]">Coins</p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#475569]">Mood</span>
                    <span className="font-mono font-medium tabular-nums">{pet.mood}%</span>
                  </div>
                  <div className="h-2 bg-[#EEF1EC] rounded-full overflow-hidden">
                    <div className="h-full bg-[#0B6B45] rounded-full transition-all" style={{ width: `${pet.mood}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#475569]">Battery</span>
                    <span className="font-mono font-medium tabular-nums">{pet.energy}%</span>
                  </div>
                  <div className="h-2 bg-[#EEF1EC] rounded-full overflow-hidden">
                    <div className="h-full bg-[#1E293B] rounded-full transition-all" style={{ width: `${pet.energy}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#475569]">Fullness</span>
                    <span className="font-mono font-medium tabular-nums">{pet.hunger}%</span>
                  </div>
                  <div className="h-2 bg-[#EEF1EC] rounded-full overflow-hidden">
                    <div className="h-full bg-[#B45309] rounded-full transition-all" style={{ width: `${pet.hunger}%` }} />
                  </div>
                </div>
              </div>

              {/* XP Bar */}
              <div className="pt-4 mt-4 border-t border-[#EEF1EC]">
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-[#11181C]">XP to Level {pet.level + 1}</span>
                  <span className="font-mono text-[#64748B] tabular-nums">
                    {pet.xp} / {nextXp}
                  </span>
                </div>
                <div className="h-2 bg-[#EEF1EC] rounded-full overflow-hidden">
                  <div className="h-full bg-[#0B6B45] rounded-full transition-all" style={{ width: `${xpPct}%` }} />
                </div>
              </div>
            </div>

            {/* Free vs AI Token Allowance */}
            <div className="pt-4 mt-5 border-t border-[#DCE2DA] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#11181C]">Daily AI errands</span>
                <span className="font-mono font-semibold text-[#0B6B45] tabular-nums">
                  {dailyLeft} / {dailyLimit} left
                </span>
              </div>
              <div className="h-2 bg-[#EEF1EC] rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${dailyLeft === 0 ? 'bg-[#B91C1C]' : 'bg-[#0B6B45]'}`}
                  style={{ width: `${Math.round((dailyLeft / dailyLimit) * 100)}%` }}
                />
              </div>
              <p className="text-[11px] text-[#64748B] leading-snug">
                Room walking, gestures, care & pixel chat use <span className="font-medium text-[#11181C]">0 tokens</span> and stay unlimited.
              </p>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="text-xs font-medium text-[#0B6B45] hover:underline underline-offset-4"
              >
                Tune humor, speech & plan ({pet.planTier === 'companion_plus' ? 'Pro' : pet.planTier === 'creator' ? 'Creator' : 'Free'})
              </button>
            </div>
          </div>
        </section>

        {/* Tab 1: Multi-Step Human Task Assistant */}
        {tab === 'tasks' && (
          <section className="space-y-6">
            <div className="bg-white border border-[#DCE2DA] rounded-2xl p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                <h2 className="font-display text-lg font-bold text-[#11181C]">
                  Hand {pet.name} a real-life AI errand
                </h2>
                <span className="font-mono text-xs text-[#64748B] tabular-nums">
                  Uses 1 AI errand · {dailyLeft} remaining today
                </span>
              </div>
              <p className="text-xs text-[#64748B] mb-4">
                Ask for a meal plan + grocery list, awkward text draft, refund script, study schedule, trip budget, or video hooks. Check off steps to earn coins.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRunTask();
                }}
                className="flex flex-col sm:flex-row gap-3"
              >
                <input
                  type="text"
                  maxLength={800}
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  placeholder={`Tell ${pet.name} what needs to get done...`}
                  className="flex-1 px-4 py-3 text-sm bg-[#F5F6F2] border border-[#DCE2DA] rounded-xl text-[#11181C] focus:outline-none focus:bg-white focus:border-[#0B6B45]"
                />
                <button
                  type="submit"
                  disabled={runningTask}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0B6B45] rounded-xl hover:bg-[#085234] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {runningTask ? `${pet.name} is working...` : 'Send Task'}
                </button>
              </form>

              {taskError && (
                <p className="mt-3 text-sm text-[#B91C1C]" role="alert">
                  {taskError}
                </p>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                {QUICK_ERRAND_PROMPTS.slice(0, 4).map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={runningTask}
                    onClick={() => handleRunTask(sample)}
                    className="px-3 py-1.5 text-xs text-[#334155] bg-[#F5F6F2] border border-[#DCE2DA] rounded-lg hover:bg-white hover:text-[#11181C] transition-colors text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            {tasks.length === 0 ? (
              <div className="bg-white border border-[#DCE2DA] rounded-2xl p-10 text-center">
                <p className="font-display text-base font-bold text-[#11181C] mb-1">
                  No errands yet—try tapping one of the prompts above
                </p>
                <p className="text-xs text-[#64748B]">
                  {pet.name} will walk over to the pixel desk, break it into steps, write copy-ready drafts, and reward you with coins.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {tasks.map((task) => (
                  <article key={task.id} className="bg-white border border-[#DCE2DA] rounded-2xl p-6 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#64748B] font-mono mb-1">
                          {task.category} · {task.completedCount}/{task.steps.length} done ·{' '}
                          {task.status === 'completed' ? 'Completed' : `+${task.coinsReward} coins`}
                        </p>
                        <h3 className="font-display text-xl font-bold text-[#11181C]">{task.title}</h3>
                        {task.summary && <p className="text-sm text-[#475569] mt-1">{task.summary}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task.id)}
                        aria-label="Delete task"
                        className="p-2 text-[#64748B] hover:text-[#B91C1C]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="divide-y divide-[#EEF1EC] border border-[#DCE2DA] rounded-xl overflow-hidden">
                      {task.steps.map((step) => (
                        <button
                          key={step.id}
                          type="button"
                          onClick={() => handleToggleStep(task, step.id)}
                          disabled={task.status === 'completed'}
                          className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-[#FAFBF9] transition-colors disabled:opacity-75"
                        >
                          {step.done ? (
                            <CheckSquare className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" />
                          ) : (
                            <Square className="w-4 h-4 text-[#94A3B8] shrink-0 mt-0.5" />
                          )}
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm font-medium ${step.done ? 'line-through text-[#64748B]' : 'text-[#11181C]'}`}>
                              {step.label}
                            </p>
                            {step.detail && (
                              <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">{step.detail}</p>
                            )}
                          </div>
                          <span className="font-mono text-xs text-[#64748B] shrink-0 tabular-nums">
                            {step.durationMin}m
                          </span>
                        </button>
                      ))}
                    </div>

                    {task.draftText && (
                      <div className="bg-[#F5F6F2] border border-[#DCE2DA] rounded-xl p-4">
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <p className="text-xs font-semibold text-[#11181C]">Ready-to-copy draft</p>
                          <button
                            type="button"
                            onClick={() => handleCopyDraft(task.id, task.draftText)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#0B6B45] bg-white border border-[#DCE2DA] rounded-md hover:bg-[#FAFBF9]"
                          >
                            {copiedId === task.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedId === task.id ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <p className="text-xs sm:text-sm text-[#334155] whitespace-pre-wrap font-mono leading-relaxed">
                          {task.draftText}
                        </p>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Cosmetics & Room Shop */}
        {tab === 'shop' && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold text-[#11181C]">Room & Cosmetic Shop</h2>
                <p className="text-xs text-[#64748B]">Spend coins earned from real-life tasks to upgrade {pet.name}&apos;s pixel look and desk.</p>
              </div>
              <p className="font-mono text-lg font-semibold text-[#0B6B45] tabular-nums">{pet.coins} coins</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {SHOP_ITEMS.map((item) => {
                const owned = pet.unlockedItems.includes(item.id);
                const equipped =
                  (item.kind === 'hat' && pet.equippedHat === item.id) ||
                  (item.kind === 'theme' && pet.roomTheme === item.themeKey);

                return (
                  <div key={item.id} className="bg-white border border-[#DCE2DA] rounded-2xl p-5 flex flex-col justify-between">
                    <div>
                      <p className="text-xs text-[#64748B] mb-1">
                        {item.kind === 'hat' ? 'Accessory' : item.kind === 'theme' ? 'Room Theme' : 'Room Decor'}
                      </p>
                      <h3 className="font-display text-base font-bold text-[#11181C]">{item.name}</h3>
                      <p className="text-xs text-[#475569] mt-1">{item.description}</p>
                    </div>
                    <div className="mt-5 pt-4 border-t border-[#EEF1EC] flex items-center justify-between">
                      <span className="font-mono text-sm font-semibold text-[#11181C] tabular-nums">
                        {owned ? 'Owned' : `${item.cost} coins`}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleBuyOrEquip(item)}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                          equipped
                            ? 'bg-[#E8F5EE] text-[#0B6B45]'
                            : owned
                              ? 'bg-[#11181C] text-white hover:bg-[#1E293B]'
                              : pet.coins >= item.cost
                                ? 'bg-[#0B6B45] text-white hover:bg-[#085234]'
                                : 'bg-[#EEF1EC] text-[#64748B]'
                        }`}
                      >
                        {item.kind === 'decor' && owned ? 'Placed' : equipped ? 'Equipped' : owned ? 'Equip' : 'Unlock'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Tab 3: Personality, Humor, Cute Speech & Plan/Quota Split */}
        {tab === 'settings' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form onSubmit={handleSaveSettings} className="lg:col-span-7 bg-white border border-[#DCE2DA] rounded-2xl p-6 space-y-5">
              <h2 className="font-display text-lg font-bold text-[#11181C]">Robot voice & personality</h2>

              <div>
                <label htmlFor="pet-rename" className="block text-xs font-medium text-[#475569] mb-1">
                  Robot name
                </label>
                <input
                  id="pet-rename"
                  type="text"
                  maxLength={32}
                  value={petNameDraft}
                  onChange={(e) => setPetNameDraft(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-[#CBD5E1] rounded-lg"
                />
              </div>

              <div>
                <p className="text-xs font-medium text-[#475569] mb-2">Robot chassis</p>
                <div className="grid grid-cols-3 gap-2.5">
                  {SPECIES_OPTIONS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        applyPetPatch({ species: sp.id });
                        runGesture('wave', `Chassis swapped to ${sp.unitCode}!`);
                      }}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                        pet.species === sp.id
                          ? 'bg-[#11181C] text-white border-[#11181C]'
                          : 'bg-[#F5F6F2] text-[#11181C] border-[#DCE2DA]'
                      }`}
                    >
                      {sp.name}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-[#475569] mb-2">Tone mode</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {PERSONALITY_OPTIONS.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        const updated = { ...pet, personalityMode: mode.id as PersonalityMode };
                        applyPetPatch({ personalityMode: mode.id as PersonalityMode });
                        setSpeech(replyLocally('chat', updated));
                      }}
                      className={`p-3 text-left rounded-xl border transition-colors ${
                        pet.personalityMode === mode.id
                          ? 'bg-[#0B6B45] text-white border-[#0B6B45]'
                          : 'bg-[#F5F6F2] text-[#11181C] border-[#DCE2DA]'
                      }`}
                    >
                      <p className="text-xs font-bold">{mode.name}</p>
                      <p className={`text-[11px] mt-0.5 ${pet.personalityMode === mode.id ? 'text-emerald-100' : 'text-[#64748B]'}`}>
                        {mode.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-[#475569] mb-2">Humor setting</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {HUMOR_OPTIONS.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => {
                        const updated = { ...pet, humorLevel: h.id as HumorLevel };
                        applyPetPatch({ humorLevel: h.id as HumorLevel });
                        runGesture('dance', replyLocally('chat', updated), 1500);
                      }}
                      className={`p-3 text-left rounded-xl border transition-colors ${
                        (pet.humorLevel || 'witty') === h.id
                          ? 'bg-[#11181C] text-white border-[#11181C]'
                          : 'bg-[#F5F6F2] text-[#11181C] border-[#DCE2DA]'
                      }`}
                    >
                      <p className="text-xs font-bold">{h.name}</p>
                      <p className={`text-[11px] mt-0.5 ${(pet.humorLevel || 'witty') === h.id ? 'text-slate-300' : 'text-[#64748B]'}`}>
                        {h.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-[#475569] mb-2">Cute language style (pixel box)</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {CUTE_SPEECH_OPTIONS.map((cs) => (
                    <button
                      key={cs.id}
                      type="button"
                      onClick={() => {
                        const updated = { ...pet, cuteSpeech: cs.id as CuteSpeech };
                        applyPetPatch({ cuteSpeech: cs.id as CuteSpeech });
                        setSpeech(replyLocally('wave', updated));
                      }}
                      className={`p-3 text-left rounded-xl border transition-colors ${
                        (pet.cuteSpeech || 'kaomoji') === cs.id
                          ? 'bg-[#0B6B45] text-white border-[#0B6B45]'
                          : 'bg-[#F5F6F2] text-[#11181C] border-[#DCE2DA]'
                      }`}
                    >
                      <p className="text-xs font-bold">{cs.name}</p>
                      <p className={`font-pixel text-[9px] mt-1 ${(pet.cuteSpeech || 'kaomoji') === cs.id ? 'text-emerald-100' : 'text-[#64748B]'}`}>
                        {cs.sample}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="plan-tier" className="block text-xs font-medium text-[#475569] mb-1">
                  Plan tier (controls preview daily AI quota)
                </label>
                <select
                  id="plan-tier"
                  value={pet.planTier}
                  onChange={(e) => applyPetPatch({ planTier: e.target.value as CompanionPlanTier })}
                  className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-lg bg-white"
                >
                  <option value="free">Free Starter ($0/mo · 3 AI errands/day, endless pet)</option>
                  <option value="companion_plus">Companion Pass ($6.99/mo · 50 AI errands/day)</option>
                  <option value="creator">Creator Studio ($14/mo · 150 AI errands/day)</option>
                </select>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#11181C] rounded-lg hover:bg-[#1E293B]"
                >
                  Save Name
                </button>
                {savedNotice && <span className="text-xs font-medium text-[#0B6B45]">Saved</span>}
              </div>
            </form>

            {/* Free vs Pro Token Architecture Card */}
            <div className="lg:col-span-5 bg-white border border-[#DCE2DA] rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-[#DCE2DA]">
                <h3 className="font-display text-base font-bold text-[#11181C]">
                  Zero-token free vs. Pro AI quota
                </h3>
                <p className="text-xs text-[#64748B] mt-1">
                  Everything that keeps your robot cute and alive runs locally with zero API cost. Subscriptions fund heavy AI errands automatically on the server.
                </p>
              </div>
              <div className="divide-y divide-[#EEF1EC] text-xs">
                {FREE_VS_PRO_FEATURES.map((row) => (
                  <div key={row.label} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-[#11181C]">{row.label}</p>
                      <p className="font-mono text-[10px] text-[#64748B]">{row.cost}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono font-semibold text-[#0B6B45]">{row.freeIncluded}</p>
                      <p className="text-[10px] text-[#64748B]">Pro: {row.proIncluded}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="p-5 bg-[#F5F6F2] border-t border-[#DCE2DA] text-xs text-[#475569] leading-relaxed">
                <p className="font-semibold text-[#11181C] mb-1">How Pro tokens work behind the scenes</p>
                <p>
                  Paying users never paste API keys. One server-side billing-enabled key serves all subscribers through our rate-limited API route, while the database tracks each account&apos;s daily allowance.
                </p>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
