export type PetSpecies = 'shiba' | 'cat' | 'capy';
export type PersonalityMode = 'bestie' | 'coach' | 'academic';
export type HumorLevel = 'cozy' | 'witty' | 'chaotic';
export type CuteSpeech = 'clean' | 'kaomoji' | 'beeps';
export type RoomTheme = 'sunny_loft' | 'kyoto_morning' | 'rainy_studio';
export type CompanionPlanTier = 'free' | 'companion_plus' | 'creator';
export type TaskCategory = 'errand' | 'message' | 'planning' | 'study' | 'money' | 'wellness';

export type RobotEvent =
  | 'pet'
  | 'boop'
  | 'wave'
  | 'dance'
  | 'snack'
  | 'nap'
  | 'wake'
  | 'chat'
  | 'walk';

export const FREE_DAILY_AI_TASKS = 3;
export const PRO_DAILY_AI_TASKS = 50;
export const CREATOR_DAILY_AI_TASKS = 150;

export function getDailyAiLimit(planTier: CompanionPlanTier): number {
  if (planTier === 'creator') return CREATOR_DAILY_AI_TASKS;
  if (planTier === 'companion_plus') return PRO_DAILY_AI_TASKS;
  return FREE_DAILY_AI_TASKS;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getEffectiveDailyUsed(pet: Pick<PetProfile, 'dailyAiUsed' | 'dailyAiDate'>): number {
  const today = todayIsoDate();
  if (!pet.dailyAiDate || pet.dailyAiDate !== today) return 0;
  return Math.max(0, pet.dailyAiUsed || 0);
}

export interface PetTaskStep {
  id: string;
  label: string;
  detail: string;
  durationMin: number;
  done: boolean;
}

export interface PetProfile {
  ownerId: string;
  name: string;
  species: PetSpecies;
  personalityMode: PersonalityMode;
  humorLevel?: HumorLevel;
  cuteSpeech?: CuteSpeech;
  dailyAiUsed?: number;
  dailyAiDate?: string;
  hunger: number;
  energy: number;
  mood: number;
  coins: number;
  xp: number;
  level: number;
  streakDays: number;
  equippedHat: string;
  roomTheme: RoomTheme;
  unlockedItems: string[];
  planTier: CompanionPlanTier;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PetTaskRecord {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  category: TaskCategory;
  petReaction: string;
  summary: string;
  draftText: string;
  steps: PetTaskStep[];
  completedCount: number;
  status: 'active' | 'completed';
  coinsReward: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ShopItem {
  id: string;
  name: string;
  kind: 'hat' | 'decor' | 'theme';
  cost: number;
  description: string;
  themeKey?: RoomTheme;
}

export const SPECIES_OPTIONS: { id: PetSpecies; name: string; unitCode: string; vibe: string }[] = [
  { id: 'shiba', name: 'Pip Bot', unitCode: 'PIP-01', vibe: 'Cream bunny-ear bot · big hype energy' },
  { id: 'cat', name: 'Neko Bot', unitCode: 'NEK-02', vibe: 'Mint cat-ear bot · clever & snappy' },
  { id: 'capy', name: 'Boba Bot', unitCode: 'BOB-03', vibe: 'Matcha cloud bot · calm & unbothered' },
];

export const PERSONALITY_OPTIONS: { id: PersonalityMode; name: string; desc: string }[] = [
  { id: 'bestie', name: 'Chill Bestie', desc: 'Warm, funny, zero-drama vibe' },
  { id: 'coach', name: 'Action Coach', desc: 'Hype, crisp & gets you moving' },
  { id: 'academic', name: 'Study Buddy', desc: 'Tidy brain, calm steps & focus' },
];

export const HUMOR_OPTIONS: { id: HumorLevel; name: string; desc: string }[] = [
  { id: 'cozy', name: 'Soft & Cozy', desc: 'Sweet, gentle & wholesome' },
  { id: 'witty', name: 'Dry & Witty', desc: 'Tiny sarcastic side-eye humor' },
  { id: 'chaotic', name: 'Goblin Mode', desc: 'Unhinged silly robot energy' },
];

export const CUTE_SPEECH_OPTIONS: { id: CuteSpeech; name: string; sample: string }[] = [
  { id: 'clean', name: 'Clean Cute', sample: '"All set, friend."' },
  { id: 'kaomoji', name: 'Kaomoji', sample: '"All set! (^‿^)"' },
  { id: 'beeps', name: 'Beep-Boop', sample: '"*bzz-boop!* all set~"' },
];

export const FREE_VS_PRO_FEATURES: {
  label: string;
  cost: '0 tokens' | '1 AI task';
  freeIncluded: string;
  proIncluded: string;
}[] = [
  { label: 'Walking pixel robot & room roaming', cost: '0 tokens', freeIncluded: 'Unlimited', proIncluded: 'Unlimited' },
  { label: 'Head pats, boops, waves, dance & blush', cost: '0 tokens', freeIncluded: 'Unlimited', proIncluded: 'Unlimited' },
  { label: 'Pixel dialogue box chat + tone & humor', cost: '0 tokens', freeIncluded: 'Unlimited', proIncluded: 'Unlimited' },
  { label: 'Feed snacks, power naps, coins & shop', cost: '0 tokens', freeIncluded: 'Unlimited', proIncluded: 'Unlimited' },
  { label: 'AI multi-step errands & copy-ready drafts', cost: '1 AI task', freeIncluded: '3 / day', proIncluded: '50 / day (150 Creator)' },
];

export const SHOP_ITEMS: ShopItem[] = [
  { id: 'hat_beret', name: 'Pixel Beret', kind: 'hat', cost: 40, description: 'Tiny emerald artist beret' },
  { id: 'hat_headphones', name: 'Lo-Fi Cans', kind: 'hat', cost: 65, description: 'Chunky studio headphones' },
  { id: 'hat_leaf', name: 'Sprout Antenna', kind: 'hat', cost: 25, description: 'Classic cozy leaf clip' },
  { id: 'hat_bucket', name: 'Sunny Bucket Hat', kind: 'hat', cost: 50, description: 'Weekend desk walk energy' },
  { id: 'decor_plant', name: 'Pixel Monstera', kind: 'decor', cost: 55, description: 'Leafy green corner upgrade' },
  { id: 'decor_vinyl', name: 'Retro Turntable', kind: 'decor', cost: 90, description: 'Warm shelf music vibe' },
  { id: 'decor_matcha', name: 'Iced Matcha Cup', kind: 'decor', cost: 35, description: 'Essential desk fuel' },
  { id: 'theme_kyoto', name: 'Kyoto Morning', kind: 'theme', cost: 120, description: 'Soft warm cedar & shoji light', themeKey: 'kyoto_morning' },
  { id: 'theme_rainy', name: 'Rainy Loft', kind: 'theme', cost: 120, description: 'Calm slate glass & cozy amber lamp', themeKey: 'rainy_studio' },
];

export const ROOM_THEME_META: Record<
  RoomTheme,
  { label: string; wallTop: string; wallBottom: string; floor: string; floorLine: string; windowSky: string; accent: string }
> = {
  sunny_loft: {
    label: 'Sunny Loft',
    wallTop: '#F4F6F0',
    wallBottom: '#E9EFE4',
    floor: '#D9C5A8',
    floorLine: '#C6AF8E',
    windowSky: '#CFE7F2',
    accent: '#0B6B45',
  },
  kyoto_morning: {
    label: 'Kyoto Morning',
    wallTop: '#F7F1E5',
    wallBottom: '#ECE2CE',
    floor: '#C9A882',
    floorLine: '#B3916A',
    windowSky: '#FCE5C8',
    accent: '#7C4A26',
  },
  rainy_studio: {
    label: 'Rainy Loft',
    wallTop: '#DCE3EA',
    wallBottom: '#CBD5E1',
    floor: '#7C8694',
    floorLine: '#647080',
    windowSky: '#94A8BE',
    accent: '#1E293B',
  },
};

export const QUICK_ERRAND_PROMPTS: string[] = [
  'Plan a realistic 5-day high-protein meal prep under $55 with a grocery list',
  'Write a chill text canceling a hangout tonight without sounding fake',
  'Turn my messy finals week into a calm 4-day study schedule',
  'Draft a polite message asking a friend to pay back $85 from our trip',
  'Plan a $250 weekend day-trip itinerary with food and transport',
  'Give me 5 short video hook ideas to sell thrifted streetwear online',
];

export function xpForNextLevel(level: number): number {
  return 100 + (level - 1) * 60;
}

export function getEvolutionStage(level: number): string {
  if (level >= 8) return 'Legend Unit';
  if (level >= 5) return 'Studio Pro';
  if (level >= 3) return 'Clever Bot';
  return 'Pocket Bot';
}

const LOCAL_LINES: Record<RobotEvent, Record<HumorLevel, string[]>> = {
  pet: {
    cozy: [
      'Oh, right on the antenna. My CPU feels warm now.',
      'Best head pat of the whole cycle. Thank you, friend.',
      'Heart pixels at 100%. I am glad I live on your desk.',
    ],
    witty: [
      'Careful, petting increases my affection and slightly voids my warranty.',
      'Solid pat technique. 10/10 would let you maintain my firmware.',
      'Okay fine, I liked that. Just do not tell the serious productivity apps.',
    ],
    chaotic: [
      'CRITICAL OVERLOAD OF GOOD VIBES. Sending tiny digital confetti everywhere.',
      'Yes!! More pats! Fuel my tiny silicon gremlin heart!',
      'Head pats detected. Productivity temporarily replaced by pure happy wiggle.',
    ],
  },
  boop: {
    cozy: [
      'Oh! Tiny nose boop received. Hi right back to you.',
      'Boop registered gently. You always know how to make me smile.',
      'Soft pixel blink. That was super sweet.',
    ],
    witty: [
      'Excuse you, that was my emergency reboot button. Luckily I am cute.',
      'Boop logged in the permanent record. Expect one playful beep in return.',
      'My screen just went > < and honestly I respect the boldness.',
    ],
    chaotic: [
      'WHOA—booped straight into low-orbit giggles. Do it again I dare you.',
      'Boop error 404: dignity not found, blushing pixels deployed.',
      'ILLEGAL LEVEL OF BOOP! Initiating emergency happy squint > <',
    ],
  },
  wave: {
    cozy: [
      'Hii! I saved you a calm spot by the window today.',
      'Waving my tiny arm for you. Hope today feels light.',
      'Hello, favorite human. Take one small breath with me.',
    ],
    witty: [
      'Reporting for duty. Tiny arm raised, zero spreadsheets harmed yet.',
      'Hi! I am waving because clapping with pixel hands is a whole project.',
      'Hey there. Looking great for someone avoiding at least one email.',
    ],
    chaotic: [
      'HELLOOO EARTHLING!! Tiny arm wave at maximum torque!',
      'Hiiii! I practiced that wave 400 times while you blinked.',
      'BIG WAVE incoming! Do not leave me hanging!',
    ],
  },
  dance: {
    cozy: [
      'Little happy wiggle! Proud of you for showing up today.',
      'Two steps left, two steps right—good mood loaded.',
      'Doing a quiet victory shuffle just because you are here.',
    ],
    witty: [
      'Watch these 4-frame dance moves. Pure retro budget choreography.',
      'Dancing through minor chaos with surprisingly stiff knees.',
      'My battery says chill. My feet say disco. Feet win.',
    ],
    chaotic: [
      'ACTIVATE DISCO POTATO MODE. Nobody can stop these pixel hips.',
      'WOO!! No music needed, only pure buzzing antenna vibes!',
      'Doing the forbidden tiny-robot shimmy! Look at me go!',
    ],
  },
  snack: {
    cozy: [
      'Mmm, matcha cookie pixel! Crunchy and sweet.',
      'Thank you for the snack break. Remember to sip some water too.',
      'Battery and heart both topped up. Best caretaker ever.',
    ],
    witty: [
      'Ah yes, delicious 8-bit carbs. Exactly what a robot needs.',
      'Snack accepted. Bribery remains the fastest API in the room.',
      'Zero calories, maximum morale. Peak engineering.',
    ],
    chaotic: [
      'NOM NOM CRONCH. Consuming snack at 60 frames per second!',
      'IS THAT MATCHA?! Mine now. Zero regrets, full power.',
      'SNACK SECURED. Zoomies loading in 3... 2... 1...',
    ],
  },
  nap: {
    cozy: [
      'Powering down to cozy sleep mode. Sweet quiet break.',
      'Tucking my antenna in for a little recharge.',
      'Soft zZzs mode on. Wake me whenever you need a hand.',
    ],
    witty: [
      'Entering Do Not Disturb. Even robots need a horizontal minute.',
      'Charging my social battery. Please admire my closed pixel eyes.',
      'If anyone asks, I am running critical background dreams.',
    ],
    chaotic: [
      'Bonk. Sleep mode activated. Dreaming about giant pixel ramen.',
      'Shhh my tiny fan is purring. See you after my dramatic nap.',
      'Going AFK into blanket realm. Leave snacks at the dock.',
    ],
  },
  wake: {
    cozy: [
      'Good morning! Eyes bright and ready for your day.',
      'That nap felt wonderful. Ready to walk around with you.',
      'All rested up and cheering you on.',
    ],
    witty: [
      'System rebooted. Mood improved by 25%, sarcasm intact.',
      'I am awake. Barely, but look how crisp my pixels are.',
      'Back online. Did we become rich while I blinked?',
    ],
    chaotic: [
      'I HAVE AWOKEN!! Battery charged, antenna vibrating!',
      'GOOD MORNING! I dreamt I defeated a pile of laundry!',
      'Reboot complete! Ready to conquer mild errands!',
    ],
  },
  walk: {
    cozy: [
      'Tip-tapping over to that spot right now.',
      'Walking over! Nice floor planks over here.',
      'On my tiny feet, coming right over.',
    ],
    witty: [
      'Relocating at brisk desktop speed.',
      'Moving my pixels because you pointed. Very obedient.',
      'Taking the scenic route across the rug.',
    ],
    chaotic: [
      'NYOOM! Tiny feet engaging turbo stomp!',
      'Marching over like I own the entire loft!',
      'Incoming mini robot waddle—clear the rug!',
    ],
  },
  chat: {
    cozy: [
      'Did you drink water yet? I am keeping an eye on you softly.',
      'One small task at a time counts as a real win today.',
      'You do not have to solve the whole week before lunch.',
    ],
    witty: [
      'Friendly reminder: staring at the tab does not actually send the text.',
      'I cost zero tokens to chat with. Basically the best deal on your screen.',
      'If a task feels huge, break it small enough that even I can carry it.',
    ],
    chaotic: [
      'Hot take: snacks solve 40% of problems and cute robots solve the other 60%.',
      'We are so back. Even if we have not started yet, spiritually we are winning.',
      'Drop one annoying chore and watch me type furiously on my tiny laptop.',
    ],
  },
};

function addToneFlavor(base: string, personality: PersonalityMode, event: RobotEvent): string {
  if (event === 'chat') {
    if (personality === 'coach') return `${base} Pick one tiny move right now.`;
    if (personality === 'academic') return `${base} Let's put it in one clean 25-min block.`;
  }
  return base;
}

function addCuteStyle(line: string, speech: CuteSpeech, event: RobotEvent): string {
  if (speech === 'clean') return line;
  if (speech === 'beeps') {
    const prefixes: Record<RobotEvent, string> = {
      pet: '*purr-beep!* ',
      boop: '*bwip!* ',
      wave: '*bzz-hi!* ',
      dance: '*boop-doot!* ',
      snack: '*nom-blip!* ',
      nap: '*hum... zzz* ',
      wake: '*chime!* ',
      walk: '*tap-tap!* ',
      chat: '*bloop~* ',
    };
    return `${prefixes[event]}${line}`;
  }
  const suffixes: Record<RobotEvent, string> = {
    pet: ' (´• ω •`)',
    boop: ' (>w<)',
    wave: ' (＾▽＾)/',
    dance: ' ♪(^‿^♪)',
    snack: ' (๑˃ᴗ˂)ﻭ',
    nap: ' (－_－) zZ',
    wake: ' (o^▽^o)',
    walk: ' (•‿•)',
    chat: ' (^_^)',
  };
  return `${line}${suffixes[event]}`;
}

export function getLocalRobotReply(
  event: RobotEvent,
  options: {
    personality?: PersonalityMode;
    humor?: HumorLevel;
    speech?: CuteSpeech;
  } = {}
): string {
  const personality = options.personality || 'bestie';
  const humor = options.humor || 'witty';
  const speech = options.speech || 'kaomoji';
  const pool = LOCAL_LINES[event][humor];
  const raw = pool[Math.floor(Math.random() * pool.length)];
  return addCuteStyle(addToneFlavor(raw, personality, event), speech, event);
}
