import { DESKTOP_STATES } from '../desktop/desktopEngine';
import { getFurHex } from '../lib/catalog';

// Lightweight layered SVG sprite for the transparent desktop pet overlay.
// Automatically switches outfits & props for coding, listening, design, sleep (blanket), eating, and boss fights.
export function DesktopPetSprite({
  species = 'blob_cat',
  furColor = 'cream',
  state = DESKTOP_STATES.IDLE,
  walkOffset = 0,
  size = 112,
}) {
  const fill = getFurHex(furColor);
  const stroke = '#18181B';
  const footL = Math.max(0, Math.sin(walkOffset) * 5);
  const footR = Math.max(0, -Math.sin(walkOffset) * 5);

  const isCoding = state === DESKTOP_STATES.CODING;
  const isListening = state === DESKTOP_STATES.LISTENING;
  const isDesign = state === DESKTOP_STATES.DESIGN;
  const isSleep = state === DESKTOP_STATES.SLEEP;
  const isEating = state === DESKTOP_STATES.EATING;
  const isBoss = state === DESKTOP_STATES.BOSS_FIGHT;
  const isDragged = state === DESKTOP_STATES.DRAGGED;

  const animClass = isListening
    ? 'dp-anim-bob'
    : isCoding
      ? 'dp-anim-type'
      : isEating
        ? 'dp-anim-chomp'
        : isBoss
          ? 'dp-anim-ready'
          : isSleep
            ? 'dp-anim-sleep'
            : 'dp-anim-idle';

  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={animClass}
      style={{ overflow: 'visible', display: 'block' }}
      aria-label={`${species} desktop pet`}
    >
      {/* Tail */}
      {species !== 'pixel_spirit' && (
        <path
          d={
            species === 'cyber_fox'
              ? 'M26 76 C8 68 8 44 22 42 C28 40 34 52 32 68 Z'
              : 'M28 76 C12 72 10 50 22 48'
          }
          fill={species === 'cyber_fox' ? fill : 'none'}
          stroke={stroke}
          strokeWidth={species === 'cyber_fox' ? '2.5' : '9'}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={isSleep ? '' : 'dp-anim-tail'}
        />
      )}
      {species === 'blob_cat' && (
        <path
          d="M28 76 C12 72 10 50 22 48"
          fill="none"
          stroke={fill}
          strokeWidth="5"
          strokeLinecap="round"
          className={isSleep ? '' : 'dp-anim-tail'}
        />
      )}

      {/* Feet */}
      <ellipse cx="44" cy={100 - footL} rx="10" ry="6" fill="#FFFFFF" stroke={stroke} strokeWidth="2.4" />
      <ellipse cx="76" cy={100 - footR} rx="10" ry="6" fill="#FFFFFF" stroke={stroke} strokeWidth="2.4" />

      {/* Ears */}
      {species === 'cyber_fox' ? (
        <g>
          <polygon points="34,42 25,13 52,32" fill={fill} stroke={stroke} strokeWidth="2.5" strokeLinejoin="round" />
          <polygon points="35,38 30,22 46,33" fill="#4ADE80" opacity="0.65" />
          <polygon points="86,42 95,13 68,32" fill={fill} stroke={stroke} strokeWidth="2.5" strokeLinejoin="round" />
          <polygon points="85,38 90,22 74,33" fill="#4ADE80" opacity="0.65" />
        </g>
      ) : species === 'pixel_spirit' ? (
        <g>
          <rect x="43" y="18" width="9" height="9" rx="2" fill="#C4B5FD" stroke={stroke} strokeWidth="2" />
          <rect x="68" y="18" width="9" height="9" rx="2" fill="#4ADE80" stroke={stroke} strokeWidth="2" />
        </g>
      ) : (
        <g>
          <path d="M32 45 Q29 22 48 34 Z" fill={fill} stroke={stroke} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M35 41 Q34 29 44 35 Z" fill="#F9A8D4" opacity="0.65" />
          <path d="M88 45 Q91 22 72 34 Z" fill={fill} stroke={stroke} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M85 41 Q86 29 76 35 Z" fill="#F9A8D4" opacity="0.65" />
        </g>
      )}

      {/* Main Body */}
      {species === 'pixel_spirit' ? (
        <rect x="26" y="28" width="68" height="72" rx="20" fill={fill} stroke={stroke} strokeWidth="2.6" />
      ) : (
        <path
          d="M24 76 C22 44 36 30 60 30 C84 30 98 44 96 76 C96 94 80 101 60 101 C40 101 24 94 24 76 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth="2.6"
        />
      )}

      {/* Belly */}
      <ellipse cx="60" cy="83" rx="22" ry="13" fill="#FFFFFF" opacity="0.65" />

      {/* Cheeks */}
      <ellipse cx="38" cy="67" rx="6" ry="3.8" fill="#F472B6" opacity={isEating ? '0.8' : '0.45'} />
      <ellipse cx="82" cy="67" rx="6" ry="3.8" fill="#F472B6" opacity={isEating ? '0.8' : '0.45'} />

      {/* Face Expressions */}
      {isSleep ? (
        <g stroke={stroke} strokeWidth="2.8" fill="none" strokeLinecap="round">
          <path d="M40 58 Q46 62 52 58" />
          <path d="M68 58 Q74 62 80 58" />
          <path d="M56 70 Q60 72 64 70" strokeWidth="2.2" />
        </g>
      ) : isEating ? (
        <g>
          <path d="M40 58 Q46 51 52 58" fill="none" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
          <path d="M68 58 Q74 51 80 58" fill="none" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
          <ellipse cx="60" cy="70" rx="6.5" ry="6" fill="#E11D48" stroke={stroke} strokeWidth="2" />
        </g>
      ) : isDragged ? (
        <g>
          <circle cx="46" cy="57" r="5.5" fill="#FFFFFF" stroke={stroke} strokeWidth="2.2" />
          <circle cx="46" cy="57" r="2.4" fill={stroke} />
          <circle cx="74" cy="57" r="5.5" fill="#FFFFFF" stroke={stroke} strokeWidth="2.2" />
          <circle cx="74" cy="57" r="2.4" fill={stroke} />
          <ellipse cx="60" cy="70" rx="4" ry="4.5" fill={stroke} />
        </g>
      ) : isBoss ? (
        <g>
          <line x1="39" y1="50" x2="52" y2="54" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
          <line x1="81" y1="50" x2="68" y2="54" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
          <circle cx="46" cy="59" r="4.6" fill={stroke} />
          <circle cx="45" cy="57.5" r="1.4" fill="#FFFFFF" />
          <circle cx="74" cy="59" r="4.6" fill={stroke} />
          <circle cx="73" cy="57.5" r="1.4" fill="#FFFFFF" />
          <path d="M53 70 L60 66 L67 70" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ) : (
        <g>
          <circle cx="46" cy="57" r="4.8" fill={stroke} />
          <circle cx="44.5" cy="55" r="1.6" fill="#FFFFFF" />
          <circle cx="74" cy="57" r="4.8" fill={stroke} />
          <circle cx="72.5" cy="55" r="1.6" fill="#FFFFFF" />
          <path d="M54 67 Q57 71 60 67 Q63 71 66 67" fill="none" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {/* Boss Focus Headband */}
      {isBoss && (
        <g>
          <rect x="26" y="38" width="68" height="8" rx="3" fill="#E11D48" stroke={stroke} strokeWidth="2" />
          <path d="M26 42 L10 34 L14 48 Z" fill="#E11D48" stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
        </g>
      )}

      {/* Active-App Vibe Mirroring: Coding -> tiny glasses + laptop */}
      {isCoding && (
        <g>
          <circle cx="46" cy="57" r="9.5" fill="rgba(74,222,128,0.16)" stroke={stroke} strokeWidth="2.2" />
          <circle cx="74" cy="57" r="9.5" fill="rgba(74,222,128,0.16)" stroke={stroke} strokeWidth="2.2" />
          <line x1="55.5" y1="57" x2="64.5" y2="57" stroke={stroke} strokeWidth="2.2" />
          {/* Tiny laptop */}
          <g transform="translate(56, 78)">
            <rect x="0" y="0" width="38" height="22" rx="3" fill="#1E293B" stroke={stroke} strokeWidth="2" />
            <rect x="4" y="4" width="30" height="14" rx="1" fill="#10B981" opacity="0.88" />
            <line x1="8" y1="8" x2="22" y2="8" stroke="#ECFDF5" strokeWidth="1.8" />
            <line x1="8" y1="13" x2="28" y2="13" stroke="#ECFDF5" strokeWidth="1.8" />
          </g>
        </g>
      )}

      {/* Active-App Vibe Mirroring: Listening -> headphones + music notes */}
      {isListening && (
        <g>
          <path d="M24 54 C24 18 96 18 96 54" fill="none" stroke={stroke} strokeWidth="5.5" strokeLinecap="round" />
          <rect x="17" y="46" width="11" height="20" rx="5" fill="#4ADE80" stroke={stroke} strokeWidth="2" />
          <rect x="92" y="46" width="11" height="20" rx="5" fill="#4ADE80" stroke={stroke} strokeWidth="2" />
          <text x="94" y="24" fontSize="14" fontWeight="800" fill="#7C3AED" className="dp-anim-note">♪</text>
          <text x="12" y="28" fontSize="11" fontWeight="800" fill="#059669" className="dp-anim-note-delay">♫</text>
        </g>
      )}

      {/* Active-App Vibe Mirroring: Design -> beret + paintbrush */}
      {isDesign && (
        <g>
          <ellipse cx="58" cy="29" rx="28" ry="9" fill="#2D6A4F" stroke={stroke} strokeWidth="2.2" />
          <ellipse cx="55" cy="26" rx="22" ry="7" fill="#4ADE80" opacity="0.55" />
          <line x1="58" y1="19" x2="60" y2="12" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
          <g transform="translate(88, 62) rotate(-25)">
            <rect x="0" y="0" width="6" height="30" rx="2" fill="#B45309" stroke={stroke} strokeWidth="1.6" />
            <path d="M-1 0 Q3 -12 7 0 Z" fill="#EC4899" stroke={stroke} strokeWidth="1.6" />
          </g>
        </g>
      )}

      {/* Late-night / Sleep Blanket + zzz */}
      {isSleep && (
        <g>
          <path
            d="M22 72 Q60 62 98 72 L96 102 Q60 108 24 102 Z"
            fill="#818CF8"
            stroke={stroke}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path d="M26 78 Q60 70 94 78" fill="none" stroke="#E0E7FF" strokeWidth="3" opacity="0.7" />
          <text x="86" y="34" fontSize="14" fontWeight="800" fill="#6366F1" fontFamily="monospace" className="dp-anim-zzz">z</text>
          <text x="98" y="20" fontSize="11" fontWeight="800" fill="#818CF8" fontFamily="monospace" className="dp-anim-zzz-delay">Z</text>
        </g>
      )}
    </svg>
  );
}
