import { useState } from 'react';
import { ArrowRight, Check, Copy, Lock, ShieldCheck } from 'lucide-react';
import { calculateGenZDrainProjection } from '../lib/finance';

interface LandingPageProps {
  onSignIn: () => void;
  authLoading: boolean;
  authError: string | null;
}

const HERO_IMG = '/src/assets/images/genz_hero_friends_1797674388317.jpg';
const ROOMMATES_IMG = '/src/assets/images/genz_roommates_1797674388562.jpg';
const CREATOR_IMG = '/src/assets/images/genz_creator_hustle_1797674390228.jpg';

const SAMPLE_TEXTS = [
  {
    id: 'chill',
    label: 'Chill Nudge',
    timing: 'Day 2',
    text: "hey Jordan! quick heads up on the $120 for the Airbnb + tickets. no rush at all—just dropping it here before we both forget haha. Venmo/Zelle whenever you're free!",
  },
  {
    id: 'playful',
    label: 'Playful Follow-Up',
    timing: 'Day 7',
    text: "hey Jordan, circling back on the $120 from the weekend trip—it's been a week and my bank account is looking at me funny. what day works best to send it over?",
  },
  {
    id: 'honest',
    label: 'Honest Check-In',
    timing: 'Day 21',
    text: "hey Jordan, i hate being that person texting about money, but I'm covering $120 right now. if sending it all at once is tight, totally down to split it into $30/week.",
  },
  {
    id: 'final',
    label: 'Final Text',
    timing: 'Day 45',
    text: "hey Jordan, I need to close out the $120 balance from the trip within the next 5 days so my rent stays on track. please send it over or text me a solid payback date today.",
  },
] as const;

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}

function EditorialImage({
  src,
  alt,
  fallbackTitle,
  className,
}: {
  src: string;
  alt: string;
  fallbackTitle: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex items-end p-6 bg-gradient-to-br from-[#090D12] via-[#1E293B] to-[#0B6B45] text-white ${className || ''}`}
      >
        <p className="font-display text-sm font-medium opacity-90">{fallbackTitle}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function LandingPage({ onSignIn, authLoading, authError }: LandingPageProps) {
  const [monthlySubs, setMonthlySubs] = useState(145);
  const [unpaidSplits, setUnpaidSplits] = useState(180);
  const [weeklyDelivery, setWeeklyDelivery] = useState(55);

  const [selectedTextIdx, setSelectedTextIdx] = useState(0);
  const [copiedText, setCopiedText] = useState(false);

  // Consumer viral revenue model state
  const [monthlyFreeUsers, setMonthlyFreeUsers] = useState(10000);
  const [plusConversionPct, setPlusConversionPct] = useState(4.5);
  const [hustleConversionPct, setHustleConversionPct] = useState(1.2);

  const drain = calculateGenZDrainProjection({
    monthlySubs,
    unpaidFriendSplits: unpaidSplits,
    weeklyImpulseDelivery: weeklyDelivery,
  });

  const activeText = SAMPLE_TEXTS[selectedTextIdx];

  const plusSubs = Math.round(monthlyFreeUsers * (plusConversionPct / 100));
  const hustleSubs = Math.round(monthlyFreeUsers * (hustleConversionPct / 100));
  const plusMrr = Math.round(plusSubs * 4.99);
  const hustleMrr = hustleSubs * 12;
  const totalMrr = plusMrr + hustleMrr;

  async function handleCopySample() {
    try {
      await navigator.clipboard.writeText(activeText.text);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 1800);
    } catch {
      // silent fallback
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFBF9] text-[#090D12]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#FAFBF9]/95 backdrop-blur border-b border-[#E4E8E3]">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-xl font-bold tracking-tight text-[#090D12] whitespace-nowrap shrink-0"
          >
            ClearDue
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]">
            <a href="#drain-calc" className="hover:text-[#090D12] transition-colors whitespace-nowrap shrink-0">
              Leak Check
            </a>
            <a href="#texts" className="hover:text-[#090D12] transition-colors whitespace-nowrap shrink-0">
              Reminders
            </a>
            <a href="#features" className="hover:text-[#090D12] transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#pricing" className="hover:text-[#090D12] transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <a href="#security" className="hover:text-[#090D12] transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <button
            type="button"
            onClick={onSignIn}
            disabled={authLoading}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {authLoading ? 'Opening...' : 'Start Free'}
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-12 lg:pt-16 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-2">
              <div>
                <p className="text-sm font-medium text-[#0B6B45] mb-4">
                  Split bills · Kill sneaky free trials · Zero awkward texts
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-[#090D12] leading-[1.04] mb-5"
                  style={{ fontSize: 'clamp(2.4rem, 4.4vw, 3.85rem)', textWrap: 'balance' }}
                >
                  Stop losing money to “I’ll pay you Friday.”
                </h1>
                <p className="text-base lg:text-lg text-[#475569] leading-relaxed max-w-[52ch] mb-8">
                  Built for real life—roommate rent, trip splits, concert tickets, forgotten free trials, and side-hustle deposits. Track who owes what, copy non-awkward follow-up texts, and keep every dollar you actually earned.
                </p>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={authLoading}
                    className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-[#0B6B45] rounded-lg hover:bg-[#085234] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    Open Free With Google
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <a
                    href="#drain-calc"
                    className="text-sm font-medium text-[#090D12] underline underline-offset-4 decoration-[#CBD5E1] hover:decoration-[#090D12] transition-colors whitespace-nowrap shrink-0"
                  >
                    Check your money leak
                  </a>
                </div>

                {authError && (
                  <p className="mt-4 text-sm text-[#B91C1C]" role="alert">
                    {authError}
                  </p>
                )}
              </div>

              <p className="mt-10 pt-5 border-t border-[#E4E8E3] text-xs text-[#64748B] leading-relaxed">
                Free forever for up to 3 splits · No bank login required · Strictly private per Google account
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[300px] lg:min-h-[430px] rounded-2xl overflow-hidden border border-[#E4E8E3] bg-white">
                <EditorialImage
                  src={HERO_IMG}
                  alt="Three young friends laughing over iced coffee and brunch while splitting the bill on a phone"
                  fallbackTitle="Split bills without the awkwardness"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* 4-column viral proof strip */}
          <div className="mt-14 pt-10 border-t border-[#E4E8E3] grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="font-mono text-2xl lg:text-3xl font-semibold text-[#090D12] tabular-nums">$1,400+</p>
              <p className="mt-1.5 text-sm text-[#475569] leading-snug">
                Average yearly cash lost to forgotten trials & unpaid splits
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl lg:text-3xl font-semibold text-[#090D12] tabular-nums">1 tap</p>
              <p className="mt-1.5 text-sm text-[#475569] leading-snug">
                Copy chill reminders straight into iMessage, WhatsApp, or DMs
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl lg:text-3xl font-semibold text-[#090D12] tabular-nums">No bank</p>
              <p className="mt-1.5 text-sm text-[#475569] leading-snug">
                Zero bank-password linking required—you control every entry
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl lg:text-3xl font-semibold text-[#090D12] tabular-nums">$0</p>
              <p className="mt-1.5 text-sm text-[#475569] leading-snug">
                To launch and run on free-tier infrastructure
              </p>
            </div>
          </div>
        </section>

        {/* Viral Interactive Money-Leak Calculator */}
        <section id="drain-calc" className="bg-white border-y border-[#E4E8E3] py-20">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Interactive leak check</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#090D12]" style={{ textWrap: 'balance' }}>
                How many flights are slipping out of your account every year?
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 bg-[#FAFBF9] border border-[#E4E8E3] rounded-2xl p-6 lg:p-8 space-y-6">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label htmlFor="drain-subs" className="text-sm font-medium text-[#090D12]">
                      Streaming, gym, editing & app subscriptions / mo
                    </label>
                    <span className="font-mono text-sm font-semibold text-[#090D12] tabular-nums">
                      {formatUsd(monthlySubs)}
                    </span>
                  </div>
                  <input
                    id="drain-subs"
                    type="range"
                    min={15}
                    max={400}
                    step={5}
                    value={monthlySubs}
                    onChange={(e) => setMonthlySubs(Number(e.target.value))}
                    className="w-full accent-[#0B6B45] cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label htmlFor="drain-splits" className="text-sm font-medium text-[#090D12]">
                      Unpaid friend splits, dinners & rides you cover
                    </label>
                    <span className="font-mono text-sm font-semibold text-[#090D12] tabular-nums">
                      {formatUsd(unpaidSplits)}
                    </span>
                  </div>
                  <input
                    id="drain-splits"
                    type="range"
                    min={0}
                    max={800}
                    step={10}
                    value={unpaidSplits}
                    onChange={(e) => setUnpaidSplits(Number(e.target.value))}
                    className="w-full accent-[#0B6B45] cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label htmlFor="drain-deliv" className="text-sm font-medium text-[#090D12]">
                      Weekly food delivery & impulse tap-to-pay
                    </label>
                    <span className="font-mono text-sm font-semibold text-[#090D12] tabular-nums">
                      {formatUsd(weeklyDelivery)}
                    </span>
                  </div>
                  <input
                    id="drain-deliv"
                    type="range"
                    min={0}
                    max={250}
                    step={5}
                    value={weeklyDelivery}
                    onChange={(e) => setWeeklyDelivery(Number(e.target.value))}
                    className="w-full accent-[#0B6B45] cursor-pointer"
                  />
                </div>
              </div>

              <div className="lg:col-span-5 bg-[#090D12] text-white rounded-2xl p-6 lg:p-8 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-medium text-emerald-300 mb-2">
                    Cash you could keep this year
                  </p>
                  <p className="font-mono text-4xl lg:text-5xl font-semibold tabular-nums tracking-tight mb-2">
                    {formatUsd(drain.totalBackInPocket)}
                  </p>
                  <p className="text-sm text-slate-300 mb-6">
                    Roughly <span className="font-semibold text-white">{drain.flightsEquivalent} round-trip flights</span> or{' '}
                    <span className="font-semibold text-white">{drain.concertPasses} concert passes</span>.
                  </p>

                  <div className="space-y-3.5 pt-5 border-t border-white/15 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Cutting unused trials & subs</span>
                      <span className="font-mono font-medium tabular-nums">{formatUsd(drain.recoverableSubs)}/yr</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Getting paid back on splits</span>
                      <span className="font-mono font-medium tabular-nums">{formatUsd(drain.annualUnpaidSplits)}/yr</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Trimming 35% of impulse fees</span>
                      <span className="font-mono font-medium tabular-nums">{formatUsd(drain.annualDeliveryCut)}/yr</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onSignIn}
                  className="mt-8 w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#090D12] bg-white rounded-lg hover:bg-slate-100 transition-colors"
                >
                  Save This Money Free
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Shareable Un-Awkward Reminder Previewer (Viral Feature!) */}
        <section id="texts" className="max-w-[1200px] mx-auto px-6 py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Built to stop the awkwardness</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#090D12] mb-4" style={{ textWrap: 'balance' }}>
                Copy-paste texts that get you paid without starting drama.
              </h2>
              <p className="text-base text-[#475569] leading-relaxed mb-6">
                Pick the vibe that fits—from a chill day-2 nudge for your best friend to a polite formal notice for a side-hustle photography or tutoring client.
              </p>

              <div className="flex flex-wrap gap-2">
                {SAMPLE_TEXTS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedTextIdx(idx);
                      setCopiedText(false);
                    }}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      selectedTextIdx === idx
                        ? 'bg-[#090D12] text-white'
                        : 'bg-white text-[#475569] border border-[#E4E8E3] hover:text-[#090D12]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-[#E4E8E3] rounded-2xl p-6 lg:p-8">
              <div className="flex items-center justify-between gap-4 pb-4 mb-5 border-b border-[#E4E8E3]">
                <div>
                  <p className="font-display text-base font-bold text-[#090D12]">{activeText.label}</p>
                  <p className="text-xs text-[#64748B]">Suggested timing: {activeText.timing}</p>
                </div>
                <button
                  type="button"
                  onClick={handleCopySample}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B6B45] bg-[#E8F5EE] rounded-lg hover:bg-[#D4ECDF] transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedText ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedText ? 'Copied text' : 'Copy Text'}
                </button>
              </div>
              <p className="text-base lg:text-lg text-[#090D12] leading-relaxed font-sans">
                {activeText.text}
              </p>
              <p className="mt-6 pt-4 border-t border-[#E4E8E3] text-xs text-[#64748B]">
                Inside your workspace, ClearDue auto-fills the exact amount owed, days late, and your Venmo, Zelle, Cash App, or bank details.
              </p>
            </div>
          </div>
        </section>

        {/* Everyday Scenarios Grid */}
        <section id="features" className="bg-white border-y border-[#E4E8E3] py-20">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Made for everyday life</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#090D12]" style={{ textWrap: 'balance' }}>
                One place for roommate rent, group trips, free trials, and side hustles.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <article className="border border-[#E4E8E3] rounded-2xl overflow-hidden bg-[#FAFBF9]">
                <div className="aspect-[4/3] overflow-hidden">
                  <EditorialImage
                    src={ROOMMATES_IMG}
                    alt="Two young roommates smiling in a bright kitchen with groceries and laptop"
                    fallbackTitle="Roommates & group trips"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-6 lg:p-7">
                  <p className="text-xs text-[#64748B] mb-2">Roommates · Trips · Dinners</p>
                  <h3 className="font-display text-xl font-bold text-[#090D12] mb-2">
                    01. Track splits & mini payback plans
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed">
                    Log shared Wi-Fi, electric bills, Uber rides, or festival tickets. If a friend is tight until payday, break the balance into 2–12 smaller scheduled paybacks and mark partial Venmo/Zelle transfers as they land.
                  </p>
                </div>
              </article>

              <article className="border border-[#E4E8E3] rounded-2xl overflow-hidden bg-[#FAFBF9]">
                <div className="aspect-[4/3] overflow-hidden">
                  <EditorialImage
                    src={CREATOR_IMG}
                    alt="Young independent photographer reviewing client bookings on her phone in a sunlit studio"
                    fallbackTitle="Creators & side hustles"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-6 lg:p-7">
                  <p className="text-xs text-[#64748B] mb-2">Side hustles · Creators · Freelancers</p>
                  <h3 className="font-display text-xl font-bold text-[#090D12] mb-2">
                    02. Switch to Pro mode when getting paid by clients
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed">
                    Photography, tutoring, nail sets, design gigs, or reselling? Toggle your reminder tone to Side-Hustle Mode for clean printable invoices, optional late fees, and formal follow-ups that get deposits cleared fast.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Consumer-Friendly Pricing + Viral Business Model */}
        <section id="pricing" className="max-w-[1200px] mx-auto px-6 py-20">
          <div className="max-w-2xl mb-12">
            <p className="text-sm font-medium text-[#0B6B45] mb-2">Simple pricing anyone can afford</p>
            <h2 className="font-display text-3xl lg:text-4xl font-bold tracking-tight text-[#090D12]" style={{ textWrap: 'balance' }}>
              Free to start. Less than one iced coffee a month to unlock everything.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch mb-16">
            <div className="bg-white border border-[#E4E8E3] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-[#475569] mb-1">Everyday starter</p>
                <h3 className="font-display text-2xl font-bold text-[#090D12] mb-4">Free</h3>
                <p className="font-mono text-4xl font-semibold text-[#090D12] tabular-nums mb-1">$0</p>
                <p className="text-xs text-[#64748B] mb-6">Forever free · No card needed</p>
                <ul className="space-y-3 text-sm text-[#334155]">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Up to 3 active splits or IOUs</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Subscription & trial leak tracker</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Chill Nudge & follow-up texts</li>
                </ul>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="mt-8 w-full py-2.5 px-4 text-sm font-semibold text-[#090D12] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#FAFBF9] transition-colors"
              >
                Start Free
              </button>
            </div>

            <div className="bg-[#090D12] text-white border border-[#090D12] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-emerald-300 mb-1">Most popular</p>
                <h3 className="font-display text-2xl font-bold mb-4">ClearDue+</h3>
                <p className="font-mono text-4xl font-semibold tabular-nums mb-1">$4.99</p>
                <p className="text-xs text-slate-300 mb-6">Per month (or $39/yr) · Impulse price</p>
                <ul className="space-y-3 text-sm text-slate-200">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> Unlimited splits, roommates & trips</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> Unlimited free-trial & sub audit</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> All 4 reminder vibes + payment plans</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> Remove branding on shared receipts</li>
                </ul>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="mt-8 w-full py-2.5 px-4 text-sm font-semibold text-[#090D12] bg-white rounded-lg hover:bg-slate-100 transition-colors"
              >
                Open ClearDue+
              </button>
            </div>

            <div className="bg-white border border-[#E4E8E3] rounded-2xl p-7 flex flex-col justify-between">
              <div>
                <p className="text-sm font-medium text-[#475569] mb-1">Creators & freelancers</p>
                <h3 className="font-display text-2xl font-bold text-[#090D12] mb-4">Side-Hustle</h3>
                <p className="font-mono text-4xl font-semibold text-[#090D12] tabular-nums mb-1">$12</p>
                <p className="text-xs text-[#64748B] mb-6">Per month · Replaces pricey invoice apps</p>
                <ul className="space-y-3 text-sm text-[#334155]">
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Everything in ClearDue+</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Client invoice mode & late-fee APR</li>
                  <li className="flex items-start gap-2.5"><Check className="w-4 h-4 text-[#0B6B45] shrink-0 mt-0.5" /> Safe CSV tax-season exports</li>
                </ul>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="mt-8 w-full py-2.5 px-4 text-sm font-semibold text-[#090D12] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#FAFBF9] transition-colors"
              >
                Try Side-Hustle Mode
              </button>
            </div>
          </div>

          {/* Founder Viral Growth Revenue Simulator */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-14 border-t border-[#E4E8E3]">
            <div className="lg:col-span-5">
              <p className="text-sm font-medium text-[#0B6B45] mb-2">Your business math (zero ad spend)</p>
              <h3 className="font-display text-2xl lg:text-3xl font-bold text-[#090D12] mb-3" style={{ textWrap: 'balance' }}>
                Built-in viral sharing turns every free split into new users.
              </h3>
              <p className="text-sm text-[#475569] leading-relaxed mb-6">
                Every roommate split, group-trip balance, and TikTok/Reels “I saved $1,400” leak check brings free organic signups at $0 customer acquisition cost. Small monthly pricing converts fast across millions of everyday users.
              </p>

              <div className="space-y-4 text-sm">
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="v-users" className="font-medium text-[#090D12]">Monthly active free users</label>
                    <span className="font-mono font-semibold tabular-nums">{monthlyFreeUsers.toLocaleString()}</span>
                  </div>
                  <input
                    id="v-users"
                    type="range"
                    min={1000}
                    max={100000}
                    step={1000}
                    value={monthlyFreeUsers}
                    onChange={(e) => setMonthlyFreeUsers(Number(e.target.value))}
                    className="w-full accent-[#090D12] cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="v-plus" className="font-medium text-[#090D12]">Upgrading to ClearDue+ ($4.99/mo)</label>
                    <span className="font-mono font-semibold tabular-nums">{plusConversionPct}%</span>
                  </div>
                  <input
                    id="v-plus"
                    type="range"
                    min={1}
                    max={12}
                    step={0.5}
                    value={plusConversionPct}
                    onChange={(e) => setPlusConversionPct(Number(e.target.value))}
                    className="w-full accent-[#090D12] cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <label htmlFor="v-hustle" className="font-medium text-[#090D12]">Upgrading to Side-Hustle ($12/mo)</label>
                    <span className="font-mono font-semibold tabular-nums">{hustleConversionPct}%</span>
                  </div>
                  <input
                    id="v-hustle"
                    type="range"
                    min={0.2}
                    max={5}
                    step={0.2}
                    value={hustleConversionPct}
                    onChange={(e) => setHustleConversionPct(Number(e.target.value))}
                    className="w-full accent-[#090D12] cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-[#E4E8E3] rounded-2xl overflow-hidden">
              <div className="p-6 lg:p-8 border-b border-[#E4E8E3]">
                <p className="text-xs text-[#64748B] mb-1">Projected monthly recurring revenue</p>
                <p className="font-mono text-4xl font-semibold text-[#090D12] tabular-nums">
                  {formatUsd(totalMrr)}
                  <span className="text-base font-normal text-[#64748B]"> / mo</span>
                </p>
                <p className="text-sm text-[#475569] mt-1">
                  {formatUsd(totalMrr * 12)} / year · Zero per-user AI API costs
                </p>
              </div>
              <div className="divide-y divide-[#E4E8E3] text-sm">
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">ClearDue+ members ({plusSubs.toLocaleString()} × $4.99)</span>
                  <span className="font-mono font-semibold tabular-nums">{formatUsd(plusMrr)}</span>
                </div>
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">Side-Hustle members ({hustleSubs.toLocaleString()} × $12)</span>
                  <span className="font-mono font-semibold tabular-nums">{formatUsd(hustleMrr)}</span>
                </div>
                <div className="px-6 lg:px-8 py-4 flex justify-between gap-4">
                  <span className="text-[#475569]">Required startup capital / ad budget</span>
                  <span className="font-mono font-semibold text-[#0B6B45] tabular-nums">$0</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Security Section */}
        <section id="security" className="bg-white border-t border-[#E4E8E3] py-16">
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10">
              <div>
                <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-[#090D12]">
                  Private by default. Never asks for your bank password.
                </h2>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#090D12] rounded-lg hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
              >
                <Lock className="w-4 h-4" />
                Sign In With Google
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-6 border-t border-[#E4E8E3] text-sm text-[#475569]">
              <div>
                <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2.5" />
                <p className="font-semibold text-[#090D12] mb-1">Only you see your splits</p>
                <p className="leading-relaxed">Strict per-account database rules verify your Google sign-in before any read or write goes through.</p>
              </div>
              <div>
                <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2.5" />
                <p className="font-semibold text-[#090D12] mb-1">Tamper-proof payback log</p>
                <p className="leading-relaxed">Every partial payment updates the balance atomically and locks settled splits so nobody loses track.</p>
              </div>
              <div>
                <ShieldCheck className="w-5 h-5 text-[#0B6B45] mb-2.5" />
                <p className="font-semibold text-[#090D12] mb-1">Safe data & exports</p>
                <p className="leading-relaxed">Strict input validation, server timestamps, and formula-safe CSV downloads protect your records.</p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-[#FAFBF9] border-t border-[#E4E8E3] py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#64748B]">
          <span className="font-display text-sm font-bold text-[#090D12]">ClearDue</span>
          <p>Reminder texts are everyday communication templates, not legal advice.</p>
        </div>
      </footer>
    </div>
  );
}
