import { useRef, useState } from 'react';
import { ArrowRight, Check, Hand, Heart, Lock, Music, ShieldCheck, Smile } from 'lucide-react';
import {
  FREE_VS_PRO_FEATURES,
  getLocalRobotReply,
  SPECIES_OPTIONS,
  type PetSpecies,
} from '../lib/petCatalog';
import { PetRoom, type PetActivity } from './PetRoom';

interface CompanionLandingProps {
  onSignIn: () => void;
  authLoading: boolean;
  authError: string | null;
}

const EXAMPLE_TASKS = [
  {
    title: '5-Day Meal Prep Under $55',
    category: 'Planning',
    petLine: '“*boop* pulled out my tiny notebook—dinner all week for $52.”',
    result: '4 balanced recipes, aisle-sorted grocery list, and a 90-minute Sunday cook timeline.',
  },
  {
    title: 'Cancel Plans Without Drama',
    category: 'Messaging',
    petLine: '“Warm, honest, zero fake excuses. (^‿^)”',
    result: 'A copy-paste iMessage draft that keeps the friendship strong while protecting your energy.',
  },
  {
    title: 'Finals Week Rescue Schedule',
    category: 'Study',
    petLine: '“Broke 3 exams into calm 45-minute sprints with real breaks.”',
    result: '4-day priority block calendar with active recall prompts and realistic sleep cutoffs.',
  },
  {
    title: 'Refund & Billing Pushback Script',
    category: 'Money',
    petLine: '“Wrote the exact message support reps actually say yes to.”',
    result: 'Step-by-step refund checklist plus a polite, firm dispute email ready to send.',
  },
  {
    title: 'Weekend Trip Budget + Split',
    category: 'Errands',
    petLine: '“Split Airbnb, gas, and food evenly across 4 friends.”',
    result: 'Clean per-person breakdown with a ready-to-paste group chat summary.',
  },
  {
    title: 'Viral Video Hook Generator',
    category: 'Creator',
    petLine: '“Five scroll-stopping openings for your thrift flip post.”',
    result: 'First-3-second hooks, shot list, and concise caption angle tailored to short-form video.',
  },
] as const;

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function CompanionLanding({ onSignIn, authLoading, authError }: CompanionLandingProps) {
  const [previewSpecies, setPreviewSpecies] = useState<PetSpecies>('shiba');
  const [previewActivity, setPreviewActivity] = useState<PetActivity>('wave');
  const [previewSpeech, setPreviewSpeech] = useState(
    'Tap my head to pat, screen to boop, or try a gesture! (^‿^)'
  );
  const timerRef = useRef<number | null>(null);

  // Founder revenue simulator
  const [activeUsers, setActiveUsers] = useState(15000);
  const [passRatePct, setPassRatePct] = useState(4.5);
  const [cosmeticRatePct, setCosmeticRatePct] = useState(8);
  const [avgPackUsd, setAvgPackUsd] = useState(2.99);

  const passSubscribers = Math.round(activeUsers * (passRatePct / 100));
  const passMrr = Math.round(passSubscribers * 6.99);
  const cosmeticMrr = Math.round(activeUsers * (cosmeticRatePct / 100) * avgPackUsd);
  const totalMrr = passMrr + cosmeticMrr;

  function playPreview(nextActivity: PetActivity, message: string, durationMs = 1500) {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setPreviewActivity(nextActivity);
    setPreviewSpeech(message);
    if (durationMs > 0) {
      timerRef.current = window.setTimeout(() => setPreviewActivity('idle'), durationMs);
    }
  }

  function triggerDemoWork() {
    playPreview('working', 'Walking to my pixel desk to plan your week...', 1700);
    window.setTimeout(() => {
      playPreview('celebrating', 'Done! 5 steps + copy-ready draft inside! (^‿^)', 1600);
    }, 1750);
  }

  const activeName = SPECIES_OPTIONS.find((s) => s.id === previewSpecies)?.name || 'Pip Bot';

  return (
    <div className="min-h-screen bg-[#F5F6F2] text-[#11181C]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#F5F6F2]/95 backdrop-blur border-b border-[#DCE2DA]">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a href="#top" className="font-display text-xl font-bold tracking-tight text-[#11181C] whitespace-nowrap shrink-0">
            ClearDue
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]">
            <a href="#tasks" className="hover:text-[#11181C] transition-colors whitespace-nowrap shrink-0">
              Tasks
            </a>
            <a href="#pricing" className="hover:text-[#11181C] transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <a href="#business" className="hover:text-[#11181C] transition-colors whitespace-nowrap shrink-0">
              Revenue Math
            </a>
            <a href="#security" className="hover:text-[#11181C] transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <button
            type="button"
            onClick={onSignIn}
            disabled={authLoading}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#11181C] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {authLoading ? 'Opening...' : 'Adopt Free'}
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero Split with LIVE Interactive Pixel Robot Room */}
        <section className="max-w-[1200px] mx-auto px-6 pt-10 pb-14 lg:pt-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-5 flex flex-col justify-between py-2">
              <div>
                <p className="font-pixel text-[11px] text-[#0B6B45] mb-4">
                  PIXEL ROBOT · 0-TOKEN CARE · AI ERRANDS
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-[#11181C] leading-[1.04] mb-5"
                  style={{ fontSize: 'clamp(2.35rem, 4.2vw, 3.6rem)', textWrap: 'balance' }}
                >
                  A tiny pixel robot that runs your messy day.
                </h1>
                <p className="text-base lg:text-lg text-[#475569] leading-relaxed mb-7">
                  Pet, boop, wave, and chat inside a cozy retro pixel box for zero tokens—endlessly free. When life gets messy, send your robot to its desk for real multi-step AI tasks.
                </p>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={authLoading}
                    className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-[#0B6B45] rounded-lg hover:bg-[#085234] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    Adopt Free With Google
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={triggerDemoWork}
                    className="text-sm font-medium text-[#11181C] underline underline-offset-4 decoration-[#CBD5E1] hover:decoration-[#11181C] transition-colors whitespace-nowrap shrink-0"
                  >
                    Watch it work a task
                  </button>
                </div>

                {authError && (
                  <p className="mt-4 text-sm text-[#B91C1C]" role="alert">
                    {authError}
                  </p>
                )}
              </div>

              <div className="mt-8 pt-5 border-t border-[#DCE2DA]">
                <p className="text-xs text-[#64748B] mb-2.5">Try a robot chassis right now:</p>
                <div className="flex flex-wrap gap-2">
                  {SPECIES_OPTIONS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        setPreviewSpecies(sp.id);
                        playPreview('wave', `Hi! I'm ${sp.unitCode}. Tap my head or floor! (^‿^)`, 1400);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                        previewSpecies === sp.id
                          ? 'bg-[#11181C] text-white border-[#11181C]'
                          : 'bg-white text-[#475569] border-[#DCE2DA] hover:text-[#11181C]'
                      }`}
                    >
                      {sp.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center gap-3">
              <PetRoom
                name={activeName}
                species={previewSpecies}
                roomTheme="sunny_loft"
                equippedHat={previewSpecies === 'cat' ? 'hat_beret' : previewSpecies === 'capy' ? 'hat_leaf' : 'hat_headphones'}
                unlockedItems={['decor_plant', 'decor_matcha', 'decor_vinyl']}
                activity={previewActivity}
                speechText={previewSpeech}
                onPetClick={() => playPreview('petting', getLocalRobotReply('pet', { humor: 'witty', speech: 'kaomoji' }), 1500)}
                onBoopClick={() => playPreview('boop', getLocalRobotReply('boop', { humor: 'chaotic', speech: 'kaomoji' }), 900)}
                onChatClick={() => setPreviewSpeech(getLocalRobotReply('chat', { humor: 'witty', speech: 'kaomoji' }))}
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => playPreview('petting', getLocalRobotReply('pet', { humor: 'cozy', speech: 'kaomoji' }), 1500)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] whitespace-nowrap"
                >
                  <Heart className="w-3.5 h-3.5 text-[#BE123C]" />
                  Pat
                </button>
                <button
                  type="button"
                  onClick={() => playPreview('boop', getLocalRobotReply('boop', { humor: 'witty', speech: 'beeps' }), 900)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] whitespace-nowrap"
                >
                  <Smile className="w-3.5 h-3.5 text-[#DB2777]" />
                  Boop
                </button>
                <button
                  type="button"
                  onClick={() => playPreview('wave', getLocalRobotReply('wave', { humor: 'witty', speech: 'kaomoji' }), 1500)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] whitespace-nowrap"
                >
                  <Hand className="w-3.5 h-3.5 text-[#0B6B45]" />
                  Wave
                </button>
                <button
                  type="button"
                  onClick={() => playPreview('dance', getLocalRobotReply('dance', { humor: 'chaotic', speech: 'beeps' }), 2000)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1B2328] bg-white border-2 border-[#1B2328] rounded-md pixel-box-sm hover:bg-[#FAFBF6] whitespace-nowrap"
                >
                  <Music className="w-3.5 h-3.5 text-[#B45309]" />
                  Dance
                </button>
              </div>
            </div>
          </div>

          <div className="mt-12 pt-9 border-t border-[#DCE2DA] grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="font-mono text-2xl font-semibold text-[#11181C] tabular-nums">0 tokens</p>
              <p className="mt-1 text-sm text-[#475569]">Walking, pats, boops, waves, dance & pixel chat stay free forever</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#11181C] tabular-nums">3 humor modes</p>
              <p className="mt-1 text-sm text-[#475569]">Soft & Cozy, Dry & Witty, or Goblin Mode with kaomoji or beeps</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#11181C] tabular-nums">3 AI / day</p>
              <p className="mt-1 text-sm text-[#475569]">Included on Free; Pro unlocks 50/day funded by subscriptions</p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#11181C] tabular-nums">$6.99/mo</p>
              <p className="mt-1 text-sm text-[#475569]">Companion Pass plus optional $1.99–$3.99 cosmetic room drops</p>
            </div>
          </div>
        </section>

        {/* What It Actually Does */}
        <section id="tasks" className="bg-white border-y border-[#DCE2DA] py-20">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Smart token-splitting design</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#11181C]" style={{ textWrap: 'balance' }}>
                Alive all day for zero cost. AI-powered when you need real work done.
              </h2>
            </div>

            <div className="bg-[#F5F6F2] border border-[#DCE2DA] rounded-2xl overflow-hidden mb-10">
              <div className="divide-y divide-[#DCE2DA] text-sm">
                {FREE_VS_PRO_FEATURES.map((row) => (
                  <div key={row.label} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#11181C]">{row.label}</p>
                      <p className="font-mono text-xs text-[#64748B]">{row.cost}</p>
                    </div>
                    <div className="flex items-center gap-6 text-xs sm:text-sm">
                      <span className="text-[#475569]">
                        Free: <strong className="text-[#11181C] font-mono">{row.freeIncluded}</strong>
                      </span>
                      <span className="text-[#475569]">
                        Pro: <strong className="text-[#0B6B45] font-mono">{row.proIncluded}</strong>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {EXAMPLE_TASKS.map((item) => (
                <article key={item.title} className="bg-[#F5F6F2] border border-[#DCE2DA] rounded-2xl p-6 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-[#64748B] mb-2">{item.category}</p>
                    <h3 className="font-display text-lg font-bold text-[#11181C] mb-2">{item.title}</h3>
                    <p className="text-sm text-[#475569] leading-relaxed mb-4">{item.result}</p>
                  </div>
                  <p className="font-pixel text-[10px] text-[#0B6B45] pt-3 border-t border-[#DCE2DA] leading-relaxed">{item.petLine}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="max-w-[1200px] mx-auto px-6 py-20">
          <div className="max-w-2xl mb-12">
            <p className="text-sm font-medium text-[#0B6B45] mb-2">Self-funding model</p>
            <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#11181C]" style={{ textWrap: 'balance' }}>
              Free keeps users hooked daily. Pro easily covers AI costs and profit.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
            <div className="bg-white border border-[#DCE2DA] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-[#475569] mb-1">Endless robot care</p>
                <h3 className="font-display text-2xl font-bold mb-4">Free</h3>
                <p className="font-mono text-4xl font-semibold tabular-nums mb-1">$0</p>
                <p className="text-xs text-[#64748B] mb-6">Zero API drain · always alive</p>
                <ul className="space-y-3 text-sm text-[#334155]">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Unlimited walking, pats, boops, waves & dance</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Unlimited pixel chat with humor & cute speech</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> 3 AI multi-step errands every day</li>
                </ul>
              </div>
              <button type="button" onClick={onSignIn} className="mt-8 w-full py-2.5 text-sm font-semibold text-[#11181C] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F5F6F2]">
                Adopt Free
              </button>
            </div>

            <div className="bg-[#11181C] text-white border border-[#11181C] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-emerald-300 mb-1">Core recurring engine</p>
                <h3 className="font-display text-2xl font-bold mb-4">Companion Pass</h3>
                <p className="font-mono text-4xl font-semibold tabular-nums mb-1">$6.99</p>
                <p className="text-xs text-slate-300 mb-6">Per month · auto-funded via server key</p>
                <ul className="space-y-3 text-sm text-slate-200">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> 50 AI multi-step errands every day</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> All 3 pixel robot chassis + voice modes</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> Seasonal hats & cozy room themes</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> Saved checklists synced across devices</li>
                </ul>
              </div>
              <button type="button" onClick={onSignIn} className="mt-8 w-full py-2.5 text-sm font-semibold text-[#11181C] bg-white rounded-lg hover:bg-slate-100">
                Start Companion Pass
              </button>
            </div>

            <div className="bg-white border border-[#DCE2DA] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-[#475569] mb-1">High-margin impulse adds</p>
                <h3 className="font-display text-2xl font-bold mb-4">Cosmetic Drops</h3>
                <p className="font-mono text-4xl font-semibold tabular-nums mb-1">$1.99–$3.99</p>
                <p className="text-xs text-[#64748B] mb-6">One-time aesthetic packs (0 token cost)</p>
                <ul className="space-y-3 text-sm text-[#334155]">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Limited Kyoto & Rainy Loft rooms</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Seasonal pixel outfits & desk props</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Shareable clips built for Reels & TikTok</li>
                </ul>
              </div>
              <button type="button" onClick={onSignIn} className="mt-8 w-full py-2.5 text-sm font-semibold text-[#11181C] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F5F6F2]">
                Browse Room Shop
              </button>
            </div>
          </div>
        </section>

        {/* Founder Income Simulator */}
        <section id="business" className="bg-white border-y border-[#DCE2DA] py-20">
          <div className="max-w-[1200px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Your revenue math</p>
              <h2 className="font-display text-3xl font-bold tracking-tight text-[#11181C] mb-3" style={{ textWrap: 'balance' }}>
                Recurring subscription + zero-token cosmetic drops.
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed mb-6">
                Cosmetics cost zero AI tokens to run forever. Paying subscribers fund your lightweight model bill in pennies while leaving healthy margin.
              </p>

              <div className="space-y-4 text-sm">
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="p-users" className="font-medium">Monthly active users</label>
                    <span className="font-mono font-semibold tabular-nums">{activeUsers.toLocaleString()}</span>
                  </div>
                  <input id="p-users" type="range" min={1000} max={100000} step={1000} value={activeUsers} onChange={(e) => setActiveUsers(Number(e.target.value))} className="w-full accent-[#0B6B45]" />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="p-pass" className="font-medium">Companion Pass ($6.99/mo)</label>
                    <span className="font-mono font-semibold tabular-nums">{passRatePct}%</span>
                  </div>
                  <input id="p-pass" type="range" min={1} max={12} step={0.5} value={passRatePct} onChange={(e) => setPassRatePct(Number(e.target.value))} className="w-full accent-[#0B6B45]" />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="p-cos" className="font-medium">Monthly cosmetic pack buyers</label>
                    <span className="font-mono font-semibold tabular-nums">{cosmeticRatePct}%</span>
                  </div>
                  <input id="p-cos" type="range" min={0} max={25} step={1} value={cosmeticRatePct} onChange={(e) => setCosmeticRatePct(Number(e.target.value))} className="w-full accent-[#0B6B45]" />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="p-avg" className="font-medium">Avg cosmetic spend / buyer</label>
                    <span className="font-mono font-semibold tabular-nums">${avgPackUsd.toFixed(2)}</span>
                  </div>
                  <input id="p-avg" type="range" min={1.99} max={9.99} step={0.5} value={avgPackUsd} onChange={(e) => setAvgPackUsd(Number(e.target.value))} className="w-full accent-[#0B6B45]" />
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#F5F6F2] border border-[#DCE2DA] rounded-2xl overflow-hidden">
              <div className="p-6 lg:p-8 border-b border-[#DCE2DA] bg-[#11181C] text-white">
                <p className="text-xs text-emerald-300 mb-1">Projected monthly revenue</p>
                <p className="font-mono text-4xl font-semibold tabular-nums">
                  {formatUsd(totalMrr)}
                  <span className="text-base font-normal text-slate-300"> / mo</span>
                </p>
                <p className="text-sm text-slate-300 mt-1">{formatUsd(totalMrr * 12)} annualized income</p>
              </div>
              <div className="divide-y divide-[#DCE2DA] text-sm">
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">Companion Pass ({passSubscribers.toLocaleString()} × $6.99)</span>
                  <span className="font-mono font-semibold tabular-nums">{formatUsd(passMrr)}</span>
                </div>
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">Cosmetic room & outfit packs</span>
                  <span className="font-mono font-semibold tabular-nums">{formatUsd(cosmeticMrr)}</span>
                </div>
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">Physical inventory or shipping cost</span>
                  <span className="font-mono font-semibold text-[#0B6B45] tabular-nums">$0</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Security Promise */}
        <section id="security" className="max-w-[1200px] mx-auto px-6 py-16">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
            <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-[#11181C]">
              Built safe for everyday users.
            </h2>
            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#11181C] rounded-lg hover:bg-[#1E293B] whitespace-nowrap shrink-0"
            >
              <Lock className="w-4 h-4" />
              Adopt With Google
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-6 border-t border-[#DCE2DA] text-sm text-[#475569]">
            <div>
              <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2" />
              <p className="font-semibold text-[#11181C] mb-1">Private per-account room</p>
              <p className="leading-relaxed">Verified Google sign-in and strict database rules ensure only you see your robot companion and checklists.</p>
            </div>
            <div>
              <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2" />
              <p className="font-semibold text-[#11181C] mb-1">Server-side task engine</p>
              <p className="leading-relaxed">AI requests run securely through our rate-limited server route without storing your task prompts upstream.</p>
            </div>
            <div>
              <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2" />
              <p className="font-semibold text-[#11181C] mb-1">Bounded inputs & daily quotas</p>
              <p className="leading-relaxed">Strict payload limits, server timestamps, and daily request guards protect both your account and service capacity.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#DCE2DA] py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#64748B]">
          <span className="font-display text-sm font-bold text-[#11181C]">ClearDue</span>
          <p>Assistant outputs are practical suggestions, not medical, legal, or guaranteed financial advice.</p>
        </div>
      </footer>
    </div>
  );
}
