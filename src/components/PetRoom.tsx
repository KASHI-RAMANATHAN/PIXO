import { useEffect, useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { ROOM_THEME_META, type PetSpecies, type RoomTheme } from '../lib/petCatalog';

export type PetActivity =
  | 'idle'
  | 'working'
  | 'celebrating'
  | 'petting'
  | 'boop'
  | 'wave'
  | 'dance'
  | 'snack'
  | 'sleeping';

interface PetRoomProps {
  name: string;
  species: PetSpecies;
  roomTheme: RoomTheme;
  equippedHat: string;
  unlockedItems: string[];
  activity: PetActivity;
  speechText: string | null;
  onPetClick?: () => void;
  onBoopClick?: () => void;
  onWalkStart?: () => void;
  onChatClick?: () => void;
  compact?: boolean;
  showDialogueBox?: boolean;
}

const OUTLINE = '#1B2328';

function getChassisPalette(species: PetSpecies) {
  if (species === 'cat') {
    return {
      shell: '#EEF4F1',
      shade: '#C6D9D2',
      highlight: '#FFFFFF',
      earAccent: '#48A98A',
      eyeColor: '#5EEAD4',
      ledColor: '#34D399',
      chestBadge: '#0B6B45',
      shoe: '#2B3A40',
    };
  }
  if (species === 'capy') {
    return {
      shell: '#E8EEE0',
      shade: '#BDCBB0',
      highlight: '#F8FAF4',
      earAccent: '#86A36E',
      eyeColor: '#FDE68A',
      ledColor: '#F59E0B',
      chestBadge: '#5F7A4D',
      shoe: '#3B4236',
    };
  }
  return {
    shell: '#F7EFE2',
    shade: '#DFCCB0',
    highlight: '#FFFBF3',
    earAccent: '#E8925B',
    eyeColor: '#6EE7B7',
    ledColor: '#F472B6',
    chestBadge: '#0B6B45',
    shoe: '#293038',
  };
}

function PixelHat({ hatId }: { hatId: string }) {
  if (!hatId) return null;
  if (hatId === 'hat_beret') {
    return (
      <g>
        <rect x="9" y="4" width="14" height="2" fill="#0B6B45" />
        <rect x="7" y="5" width="17" height="2" fill="#138256" />
        <rect x="14" y="2" width="2" height="2" fill="#085234" />
        <rect x="9" y="5" width="4" height="1" fill="#34D399" />
      </g>
    );
  }
  if (hatId === 'hat_headphones') {
    return (
      <g>
        <rect x="8" y="4" width="16" height="2" fill="#1E293B" />
        <rect x="6" y="6" width="2" height="5" fill="#1E293B" />
        <rect x="24" y="6" width="2" height="5" fill="#1E293B" />
        <rect x="4" y="10" width="3" height="6" fill="#0B6B45" />
        <rect x="4" y="11" width="1" height="4" fill="#34D399" />
        <rect x="25" y="10" width="3" height="6" fill="#0B6B45" />
        <rect x="27" y="11" width="1" height="4" fill="#34D399" />
      </g>
    );
  }
  if (hatId === 'hat_leaf') {
    return (
      <g>
        <rect x="15" y="3" width="2" height="3" fill="#0B6B45" />
        <rect x="11" y="2" width="4" height="2" fill="#22A06B" />
        <rect x="17" y="1" width="4" height="2" fill="#138256" />
        <rect x="12" y="1" width="2" height="1" fill="#6EE7B7" />
      </g>
    );
  }
  if (hatId === 'hat_bucket') {
    return (
      <g>
        <rect x="9" y="3" width="14" height="3" fill="#E9C882" />
        <rect x="9" y="5" width="14" height="1" fill="#0B6B45" />
        <rect x="5" y="6" width="22" height="2" fill="#F2DCA6" />
        <rect x="6" y="7" width="20" height="1" fill="#C49F57" />
      </g>
    );
  }
  return null;
}

function PixelEyesAndMouth({
  activity,
  eyeColor,
}: {
  activity: PetActivity;
  eyeColor: string;
}) {
  // Happy ^ ^ curved pixel eyes + rosy blush
  if (activity === 'petting' || activity === 'celebrating' || activity === 'snack') {
    return (
      <g>
        {/* Left ^ */}
        <rect x="10" y="12" width="1" height="2" fill={eyeColor} />
        <rect x="11" y="11" width="2" height="1" fill={eyeColor} />
        <rect x="13" y="12" width="1" height="2" fill={eyeColor} />
        {/* Right ^ */}
        <rect x="18" y="12" width="1" height="2" fill={eyeColor} />
        <rect x="19" y="11" width="2" height="1" fill={eyeColor} />
        <rect x="21" y="12" width="1" height="2" fill={eyeColor} />
        {/* Blush pixels */}
        <rect x="9" y="14" width="2" height="1" fill="#F472B6" />
        <rect x="21" y="14" width="2" height="1" fill="#F472B6" />
        {/* Smile / munch */}
        {activity === 'snack' ? (
          <rect x="14" y="15" width="4" height="2" fill={eyeColor} />
        ) : (
          <>
            <rect x="14" y="15" width="1" height="1" fill={eyeColor} />
            <rect x="15" y="16" width="2" height="1" fill={eyeColor} />
            <rect x="17" y="15" width="1" height="1" fill={eyeColor} />
          </>
        )}
      </g>
    );
  }

  // Booped > < squint + o mouth
  if (activity === 'boop') {
    return (
      <g>
        {/* > */}
        <rect x="10" y="11" width="1" height="1" fill="#F9A8D4" />
        <rect x="11" y="12" width="1" height="1" fill="#F9A8D4" />
        <rect x="12" y="12" width="1" height="1" fill="#F9A8D4" />
        <rect x="11" y="13" width="1" height="1" fill="#F9A8D4" />
        <rect x="10" y="14" width="1" height="1" fill="#F9A8D4" />
        {/* < */}
        <rect x="21" y="11" width="1" height="1" fill="#F9A8D4" />
        <rect x="20" y="12" width="1" height="1" fill="#F9A8D4" />
        <rect x="19" y="12" width="1" height="1" fill="#F9A8D4" />
        <rect x="20" y="13" width="1" height="1" fill="#F9A8D4" />
        <rect x="21" y="14" width="1" height="1" fill="#F9A8D4" />
        {/* Blush */}
        <rect x="9" y="15" width="2" height="1" fill="#F472B6" />
        <rect x="21" y="15" width="2" height="1" fill="#F472B6" />
        {/* o mouth */}
        <rect x="15" y="15" width="2" height="2" fill={eyeColor} />
      </g>
    );
  }

  // Waving playful wink
  if (activity === 'wave') {
    return (
      <g>
        {/* Left bright eye */}
        <rect x="10" y="11" width="3" height="3" fill={eyeColor} />
        <rect x="11" y="11" width="1" height="1" fill="#FFFFFF" />
        {/* Right wink ^ */}
        <rect x="18" y="12" width="1" height="1" fill={eyeColor} />
        <rect x="19" y="11" width="2" height="1" fill={eyeColor} />
        <rect x="21" y="12" width="1" height="1" fill={eyeColor} />
        {/* Blush */}
        <rect x="9" y="14" width="2" height="1" fill="#F9A8D4" opacity="0.85" />
        <rect x="21" y="14" width="2" height="1" fill="#F9A8D4" opacity="0.85" />
        {/* Cute smile */}
        <rect x="14" y="15" width="1" height="1" fill={eyeColor} />
        <rect x="15" y="16" width="2" height="1" fill={eyeColor} />
        <rect x="17" y="15" width="1" height="1" fill={eyeColor} />
      </g>
    );
  }

  // Dancing sparkling star eyes
  if (activity === 'dance') {
    return (
      <g>
        {/* Left + star */}
        <rect x="11" y="10" width="1" height="4" fill="#FDE68A" />
        <rect x="10" y="11" width="3" height="2" fill="#FDE68A" />
        {/* Right + star */}
        <rect x="20" y="10" width="1" height="4" fill="#FDE68A" />
        <rect x="19" y="11" width="3" height="2" fill="#FDE68A" />
        {/* Blush */}
        <rect x="9" y="14" width="2" height="1" fill="#F472B6" />
        <rect x="21" y="14" width="2" height="1" fill="#F472B6" />
        {/* Big happy D smile */}
        <rect x="14" y="15" width="4" height="1" fill={eyeColor} />
        <rect x="15" y="16" width="2" height="1" fill={eyeColor} />
      </g>
    );
  }

  // Focused working eyes
  if (activity === 'working') {
    return (
      <g>
        <rect x="10" y="12" width="4" height="2" fill="#6EE7B7" />
        <rect x="18" y="12" width="4" height="2" fill="#6EE7B7" />
        <rect x="13" y="12" width="1" height="1" fill="#FFFFFF" />
        <rect x="21" y="12" width="1" height="1" fill="#FFFFFF" />
        <rect x="14" y="15" width="4" height="1" fill="#6EE7B7" />
      </g>
    );
  }

  // Sleeping closed pixel eyes
  if (activity === 'sleeping') {
    return (
      <g>
        <rect x="10" y="13" width="4" height="1" fill="#94A3B8" />
        <rect x="18" y="13" width="4" height="1" fill="#94A3B8" />
        <rect x="15" y="16" width="2" height="1" fill="#94A3B8" />
      </g>
    );
  }

  // Default cute blinking glossy pixel eyes + tiny smile
  return (
    <g className="pet-anim-eye">
      <rect x="10" y="11" width="3" height="3" fill={eyeColor} />
      <rect x="10" y="11" width="1" height="1" fill="#FFFFFF" />
      <rect x="19" y="11" width="3" height="3" fill={eyeColor} />
      <rect x="19" y="11" width="1" height="1" fill="#FFFFFF" />
      <rect x="9" y="14" width="2" height="1" fill="#F472B6" opacity="0.45" />
      <rect x="21" y="14" width="2" height="1" fill="#F472B6" opacity="0.45" />
      <rect x="14" y="15" width="1" height="1" fill={eyeColor} />
      <rect x="15" y="16" width="2" height="1" fill={eyeColor} />
      <rect x="17" y="15" width="1" height="1" fill={eyeColor} />
    </g>
  );
}

function PixelRobotCharacter({
  species,
  equippedHat,
  activity,
  isWalking,
  onHeadPat,
  onFaceBoop,
  name,
}: {
  species: PetSpecies;
  equippedHat: string;
  activity: PetActivity;
  isWalking: boolean;
  onHeadPat?: () => void;
  onFaceBoop?: () => void;
  name: string;
}) {
  const pal = getChassisPalette(species);

  const animClass =
    activity === 'celebrating' || activity === 'petting'
      ? 'pet-anim-jump'
      : activity === 'boop'
        ? 'pet-anim-boop'
        : activity === 'dance'
          ? 'pet-anim-dance'
          : activity === 'working'
            ? 'pet-anim-work'
            : isWalking
              ? 'pet-anim-walk'
              : 'pet-anim-idle';

  return (
    <svg
      viewBox="0 -4 34 38"
      className={`w-28 h-32 sm:w-32 sm:h-36 overflow-visible select-none pixel-crisp ${animClass}`}
      aria-label={`${name} pixel robot companion`}
    >
      {/* Pixel Ground Shadow */}
      <rect x="7" y="31" width="18" height="2" fill="rgba(27,35,40,0.16)" />

      {/* Floating Pixel Hearts when petting / celebrating */}
      {(activity === 'petting' || activity === 'celebrating') && (
        <g className="pet-anim-heart">
          <rect x="4" y="1" width="1" height="1" fill="#F43F5E" />
          <rect x="6" y="1" width="1" height="1" fill="#F43F5E" />
          <rect x="3" y="2" width="5" height="1" fill="#F43F5E" />
          <rect x="4" y="3" width="3" height="1" fill="#F43F5E" />
          <rect x="5" y="4" width="1" height="1" fill="#F43F5E" />
          <rect x="25" y="-1" width="1" height="1" fill="#EC4899" />
          <rect x="27" y="-1" width="1" height="1" fill="#EC4899" />
          <rect x="24" y="0" width="5" height="1" fill="#EC4899" />
          <rect x="25" y="1" width="3" height="1" fill="#EC4899" />
          <rect x="26" y="2" width="1" height="1" fill="#EC4899" />
        </g>
      )}

      {/* Floating Music Notes when dancing */}
      {activity === 'dance' && (
        <g className="pet-anim-heart">
          <rect x="26" y="0" width="1" height="4" fill="#0B6B45" />
          <rect x="27" y="0" width="2" height="1" fill="#0B6B45" />
          <rect x="24" y="3" width="2" height="2" fill="#0B6B45" />
          <rect x="3" y="3" width="1" height="4" fill="#D97706" />
          <rect x="1" y="6" width="2" height="2" fill="#D97706" />
        </g>
      )}

      {/* Sleep Zzz */}
      {activity === 'sleeping' && (
        <g className="pet-anim-zzz">
          <text x="24" y="4" fontSize="6" fontWeight="700" fill="#475569" fontFamily="Silkscreen, monospace">
            z
          </text>
          <text x="28" y="-1" fontSize="5" fontWeight="700" fill="#64748B" fontFamily="Silkscreen, monospace">
            Z
          </text>
        </g>
      )}

      {/* Antenna (hidden under bucket hat/beret) */}
      {!equippedHat && (
        <g>
          <rect x="15" y="2" width="2" height="4" fill={OUTLINE} />
          <rect x="14" y="0" width="4" height="2" fill={pal.ledColor} className="pet-anim-antenna" />
          <rect x="15" y="0" width="1" height="1" fill="#FFFFFF" opacity="0.8" />
        </g>
      )}

      {/* Species Ears */}
      {species === 'cat' ? (
        <g>
          <rect x="6" y="3" width="4" height="4" fill={OUTLINE} />
          <rect x="7" y="4" width="2" height="3" fill={pal.earAccent} />
          <rect x="22" y="3" width="4" height="4" fill={OUTLINE} />
          <rect x="23" y="4" width="2" height="3" fill={pal.earAccent} />
        </g>
      ) : species === 'capy' ? (
        <g>
          <rect x="5" y="6" width="3" height="3" fill={OUTLINE} />
          <rect x="6" y="7" width="1" height="1" fill={pal.earAccent} />
          <rect x="24" y="6" width="3" height="3" fill={OUTLINE} />
          <rect x="25" y="7" width="1" height="1" fill={pal.earAccent} />
        </g>
      ) : (
        <g>
          {/* Cute tall Pip bunny/pup bot ears */}
          <rect x="8" y="1" width="3" height="5" fill={OUTLINE} />
          <rect x="9" y="2" width="1" height="4" fill={pal.earAccent} />
          <rect x="21" y="1" width="3" height="5" fill={OUTLINE} />
          <rect x="22" y="2" width="1" height="4" fill={pal.earAccent} />
        </g>
      )}

      {/* Feet */}
      <g className={isWalking ? 'pet-anim-step-l' : ''}>
        <rect x="10" y="28" width="5" height="3" fill={OUTLINE} />
        <rect x="11" y="29" width="3" height="1" fill={pal.shoe} />
      </g>
      <g className={isWalking ? 'pet-anim-step-r' : ''}>
        <rect x="17" y="28" width="5" height="3" fill={OUTLINE} />
        <rect x="18" y="29" width="3" height="1" fill={pal.shoe} />
      </g>

      {/* Left Arm */}
      <g>
        <rect x="5" y="21" width="3" height="5" fill={OUTLINE} />
        <rect x="6" y="22" width="1" height="3" fill={pal.shade} />
      </g>

      {/* Right Arm (animated wave!) */}
      <g className={activity === 'wave' ? 'pet-anim-wave-arm' : ''}>
        <rect x="24" y={activity === 'wave' ? '16' : '21'} width="3" height="5" fill={OUTLINE} />
        <rect x="25" y={activity === 'wave' ? '17' : '22'} width="1" height="3" fill={pal.shade} />
      </g>

      {/* Torso / Body Chassis */}
      <rect x="8" y="20" width="16" height="9" fill={OUTLINE} />
      <rect x="9" y="21" width="14" height="7" fill={pal.shell} />
      <rect x="9" y="26" width="14" height="2" fill={pal.shade} />
      {/* Tiny Chest Display / Heart LED */}
      <rect x="12" y="22" width="8" height="4" fill="#1E293B" />
      <rect x="13" y="23" width="2" height="2" fill={pal.chestBadge} />
      <rect x="16" y="23" width="3" height="1" fill={pal.ledColor} className="pet-anim-antenna" />
      <rect x="16" y="25" width="2" height="1" fill="#94A3B8" />

      {/* Head Chassis (chunky rounded pixel box) */}
      <rect x="6" y="6" width="20" height="1" fill={OUTLINE} />
      <rect x="5" y="7" width="22" height="12" fill={OUTLINE} />
      <rect x="6" y="19" width="20" height="1" fill={OUTLINE} />
      <rect x="6" y="7" width="20" height="12" fill={pal.shell} />
      <rect x="6" y="7" width="20" height="1" fill={pal.highlight} />
      <rect x="6" y="17" width="20" height="2" fill={pal.shade} />

      {/* Dark CRT Screen Face */}
      <rect x="8" y="9" width="16" height="9" fill="#152024" />
      <rect x="9" y="10" width="14" height="7" fill="#1F2E34" />
      {/* Tiny glass glint pixel */}
      <rect x="9" y="9" width="2" height="1" fill="#3B535D" />

      {/* Expressive Pixel Eyes & Mouth */}
      <PixelEyesAndMouth activity={activity} eyeColor={pal.eyeColor} />

      {/* Pixel Hat Accessory */}
      <PixelHat hatId={equippedHat} />

      {/* Mini Pixel Laptop When Working */}
      {activity === 'working' && (
        <g>
          <rect x="20" y="21" width="10" height="6" fill={OUTLINE} />
          <rect x="21" y="22" width="8" height="4" fill="#6EE7B7" />
          <rect x="22" y="23" width="4" height="1" fill="#0B6B45" />
          <rect x="19" y="27" width="12" height="2" fill="#475569" />
        </g>
      )}

      {/* Pixel Matcha Cookie Snack */}
      {activity === 'snack' && (
        <g>
          <rect x="24" y="19" width="6" height="5" fill="#1B2328" />
          <rect x="25" y="20" width="4" height="3" fill="#86EFAC" />
          <rect x="26" y="21" width="1" height="1" fill="#0B6B45" />
          <rect x="28" y="22" width="1" height="1" fill="#0B6B45" />
        </g>
      )}

      {/* Interactive Hit Zone: Head Pat (top of head/ears) */}
      <rect
        x="5"
        y="0"
        width="22"
        height="9"
        fill="transparent"
        className="cursor-grab active:cursor-grabbing"
        onClick={(e) => {
          e.stopPropagation();
          onHeadPat?.();
        }}
      >
        <title>Pat {name}&apos;s head</title>
      </rect>

      {/* Interactive Hit Zone: Face Boop (CRT screen) */}
      <rect
        x="8"
        y="9"
        width="16"
        height="9"
        fill="transparent"
        className="cursor-pointer"
        onClick={(e) => {
          e.stopPropagation();
          onFaceBoop?.();
        }}
      >
        <title>Boop {name}&apos;s screen</title>
      </rect>
    </svg>
  );
}

function PixelDialogueBox({
  name,
  activity,
  speechText,
  onChatClick,
}: {
  name: string;
  activity: PetActivity;
  speechText: string | null;
  onChatClick?: () => void;
}) {
  const fullText = speechText || 'Tap my head to pat, screen to boop, or floor to walk!';
  const [displayed, setDisplayed] = useState(fullText);

  useEffect(() => {
    setDisplayed('');
    let idx = 0;
    const step = window.setInterval(() => {
      idx += 2;
      if (idx >= fullText.length) {
        setDisplayed(fullText);
        window.clearInterval(step);
      } else {
        setDisplayed(fullText.slice(0, idx));
      }
    }, 24);
    return () => window.clearInterval(step);
  }, [fullText]);

  const statusGlyph =
    activity === 'petting' || activity === 'celebrating'
      ? '♥'
      : activity === 'dance'
        ? '♪'
        : activity === 'sleeping'
          ? 'zZ'
          : activity === 'working'
            ? '...'
            : activity === 'boop'
              ? '!'
              : '•';

  return (
    <div className="bg-[#FAFBF6] border-2 border-[#1B2328] rounded-md px-3.5 py-2.5 pixel-box">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="font-pixel text-[10px] text-[#0B6B45] uppercase tracking-wide">
          {name} [{statusGlyph}]
        </span>
        {onChatClick ? (
          <button
            type="button"
            onClick={onChatClick}
            className="inline-flex items-center gap-1 font-pixel text-[10px] text-[#1B2328] bg-[#E8F5EE] hover:bg-[#D1FAE5] border border-[#1B2328] rounded-xs px-2 py-0.5 transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-2.5 h-2.5" />
            Say Hi (0 tok)
          </button>
        ) : (
          <span className="font-pixel text-[9px] text-[#64748B]">0 TOKENS</span>
        )}
      </div>
      <p className="font-pixel text-[11px] sm:text-xs text-[#1B2328] leading-relaxed min-h-[2.2rem]">
        {displayed}
        <span className="inline-block w-2 h-3 bg-[#0B6B45] align-middle ml-1 pixel-cursor" />
      </p>
    </div>
  );
}

export function PetRoom({
  name,
  species,
  roomTheme,
  equippedHat,
  unlockedItems,
  activity,
  speechText,
  onPetClick,
  onBoopClick,
  onWalkStart,
  onChatClick,
  compact = false,
  showDialogueBox = true,
}: PetRoomProps) {
  const theme = ROOM_THEME_META[roomTheme] || ROOM_THEME_META.sunny_loft;
  const stageRef = useRef<HTMLDivElement>(null);

  const [posX, setPosX] = useState(48);
  const [facing, setFacing] = useState<1 | -1>(1);
  const [isWalking, setIsWalking] = useState(false);
  const walkTimerRef = useRef<number | null>(null);

  function walkTo(targetPercent: number, notify = false) {
    const clamped = Math.max(18, Math.min(82, targetPercent));
    if (Math.abs(clamped - posX) < 3) return;
    setFacing(clamped >= posX ? 1 : -1);
    setIsWalking(true);
    setPosX(clamped);
    if (notify) onWalkStart?.();
    if (walkTimerRef.current) window.clearTimeout(walkTimerRef.current);
    walkTimerRef.current = window.setTimeout(() => {
      setIsWalking(false);
    }, 950);
  }

  useEffect(() => {
    if (activity === 'working') {
      walkTo(26);
    } else if (activity === 'sleeping') {
      walkTo(74);
    }
  }, [activity]);

  useEffect(() => {
    if (activity !== 'idle') return;
    const interval = window.setInterval(() => {
      const next = 20 + Math.random() * 60;
      walkTo(next);
    }, 4500);
    return () => {
      window.clearInterval(interval);
    };
  }, [activity, posX]);

  useEffect(() => {
    return () => {
      if (walkTimerRef.current) window.clearTimeout(walkTimerRef.current);
    };
  }, []);

  function handleFloorClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!stageRef.current || activity === 'sleeping' || activity === 'working') return;
    const rect = stageRef.current.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    walkTo(pct, true);
  }

  const hasPlant = unlockedItems.includes('decor_plant');
  const hasVinyl = unlockedItems.includes('decor_vinyl');
  const hasMatcha = unlockedItems.includes('decor_matcha');

  return (
    <div className="space-y-3">
      <div
        ref={stageRef}
        onClick={handleFloorClick}
        className={`relative w-full overflow-hidden rounded-xl border-2 border-[#1B2328] select-none pixel-box ${
          compact ? 'h-56' : 'h-68 sm:h-76'
        }`}
        style={{
          background: `linear-gradient(180deg, ${theme.wallTop} 0%, ${theme.wallBottom} 67%, ${theme.floor} 67%, ${theme.floor} 100%)`,
          cursor: activity === 'idle' ? 'pointer' : 'default',
        }}
      >
        {/* Pixel Floor Planks */}
        <div
          className="absolute inset-x-0 bottom-0 h-[33%] pointer-events-none"
          style={{
            borderTop: `3px solid ${theme.floorLine}`,
            backgroundImage: `repeating-linear-gradient(180deg, transparent, transparent 20px, ${theme.floorLine}66 20px, ${theme.floorLine}66 23px)`,
          }}
        />

        {/* Baseboard */}
        <div className="absolute inset-x-0 top-[64%] h-3 bg-white/80 border-t-2 border-[#1B2328]/15 pointer-events-none" />

        {/* Pixel Window */}
        <div
          className="absolute left-1/2 -translate-x-1/2 top-5 w-36 sm:w-48 h-24 sm:h-28 border-[4px] border-[#1B2328] bg-white p-1 pointer-events-none"
        >
          <div className="relative w-full h-full overflow-hidden" style={{ backgroundColor: theme.windowSky }}>
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-1.5 bg-white" />
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 bg-white" />
            {roomTheme === 'sunny_loft' && (
              <>
                <div className="absolute right-4 top-3 w-6 h-6 bg-[#FEF3C7]" />
                <div className="absolute left-4 bottom-4 w-8 h-3 bg-white/80" />
              </>
            )}
            {roomTheme === 'rainy_studio' && (
              <div
                className="w-full h-full opacity-40"
                style={{
                  backgroundImage: 'repeating-linear-gradient(-20deg, transparent, transparent 9px, #FFFFFF 10px, transparent 11px)',
                }}
              />
            )}
          </div>
        </div>

        {/* Pixel Desk (Left) */}
        <div className="absolute left-4 sm:left-9 bottom-[26%] w-28 sm:w-36 pointer-events-none">
          {/* CRT Pixel Monitor */}
          <div className="mx-auto w-14 h-9 bg-[#1B2328] p-1 mb-0.5">
            <div className="w-full h-full bg-[#1F2E34] flex items-center justify-center gap-1">
              <div className="w-1.5 h-1.5 bg-[#6EE7B7]" />
              <div className="w-4 h-1 bg-[#34D399]" />
            </div>
          </div>
          <div className="mx-auto w-4 h-2 bg-[#334155]" />
          {hasMatcha && (
            <div className="absolute -top-0.5 right-3 w-4 h-5 bg-[#86EFAC] border-2 border-[#1B2328]">
              <div className="w-1 h-3 bg-[#0B6B45] absolute -top-3 left-1" />
            </div>
          )}
          <div className="h-3 bg-[#A67B53] border-2 border-[#1B2328]" />
          <div className="flex justify-between px-2">
            <div className="w-2.5 h-12 bg-[#8C643F] border-x-2 border-b-2 border-[#1B2328]" />
            <div className="w-2.5 h-12 bg-[#8C643F] border-x-2 border-b-2 border-[#1B2328]" />
          </div>
        </div>

        {/* Pixel Cozy Rug */}
        <div
          className="absolute left-1/2 -translate-x-1/2 bottom-4 w-48 sm:w-64 h-7 pointer-events-none border-2 border-[#1B2328]/25"
          style={{ backgroundColor: roomTheme === 'rainy_studio' ? '#CBD5E1' : '#E7EDE4' }}
        />

        {/* Robot Charging Dock (Right) */}
        <div className="absolute right-5 sm:right-11 bottom-[14%] w-24 h-7 bg-[#DCE6DA] border-2 border-[#1B2328] pointer-events-none flex items-center justify-center">
          <div className="w-3 h-1.5 bg-[#34D399] pet-anim-antenna" />
        </div>

        {/* Unlocked Pixel Vinyl Player */}
        {hasVinyl && (
          <div className="absolute right-7 sm:right-12 top-11 w-14 h-9 bg-[#7C5B3E] border-2 border-[#1B2328] flex items-center justify-center pointer-events-none">
            <div className="w-6 h-6 bg-[#1B2328] flex items-center justify-center">
              <div className="w-2 h-2 bg-[#F59E0B]" />
            </div>
          </div>
        )}

        {/* Unlocked Pixel Monstera */}
        {hasPlant && (
          <div className="absolute left-[40%] sm:left-[37%] bottom-[32%] pointer-events-none flex flex-col items-center">
            <svg viewBox="0 0 12 12" className="w-9 h-9 -mb-0.5 pixel-crisp">
              <rect x="5" y="6" width="2" height="6" fill="#0B6B45" />
              <rect x="2" y="3" width="3" height="3" fill="#22A06B" />
              <rect x="7" y="4" width="3" height="3" fill="#138256" />
              <rect x="4" y="1" width="4" height="3" fill="#34D399" />
            </svg>
            <div className="w-7 h-6 bg-[#C27D57] border-2 border-[#1B2328]" />
          </div>
        )}

        {/* Quiet Room Label */}
        <div className="absolute top-3 left-3.5 pointer-events-none">
          <p className="font-pixel text-[10px] text-[#1B2328]/80">
            {name} · {theme.label}
          </p>
        </div>

        {/* Walking Pixel Robot */}
        <div
          className="absolute bottom-5 sm:bottom-6 -translate-x-1/2"
          style={{
            left: `${posX}%`,
            transition: 'left 0.95s cubic-bezier(0.25, 0.46, 0.45, 0.94)',
          }}
        >
          <div style={{ transform: `scaleX(${facing})` }}>
            <PixelRobotCharacter
              name={name}
              species={species}
              equippedHat={equippedHat}
              activity={activity}
              isWalking={isWalking}
              onHeadPat={onPetClick}
              onFaceBoop={onBoopClick || onPetClick}
            />
          </div>
        </div>
      </div>

      {/* Retro Pixelated Dialogue Box */}
      {showDialogueBox && (
        <PixelDialogueBox
          name={name}
          activity={activity}
          speechText={speechText}
          onChatClick={onChatClick}
        />
      )}
    </div>
  );
}
