import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { PixelSprite, SPRITES, LEAF_ROWS } from './pixelSprites';

const NAME_POOL = ['Pookie', 'Bmo', 'Chotu', 'Kuro', 'Pixel', 'Miso', 'Nori'];

const VIBES = [
  {
    id: 'bestie',
    label: 'Bestie',
    lines: [
      '{n} here — saved you a seat and made tea.',
      'you did great today, {n} saw everything. proud of you.',
      'reminder: shoulders down, {n} has snacks.',
    ],
  },
  {
    id: 'hype',
    label: 'Hype',
    lines: [
      '{n} SAYS GO GO GO — WHO NEEDS SLEEP ANYWAY?!',
      '{n} believes in you SO LOUDLY the neighbors complained.',
      'EMOTIONAL SUPPORT GREMLIN {n} ACTIVATED.',
    ],
  },
  {
    id: 'silent',
    label: 'Silent',
    lines: [
      '{n} closed 14 tabs.',
      '{n} nods once.',
      'Chaos filed.',
    ],
  },
];

export default function AdoptConsole({
  petConfig,
  onUpdateConfig,
  scrollerRef,
  ext = 'exe',
  onDownloadClick,
}) {
  const rootRef = useRef(null);
  const bubbleRef = useRef(null);
  const previewRef = useRef(null);

  const spriteId = SPRITES[petConfig.petType] ? petConfig.petType : 'bitbot';
  const vibeId = petConfig.vibe || 'bestie';
  const sprite = SPRITES[spriteId];
  const displayName = (petConfig.petName || '').trim() || 'Bit';

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ctx = gsap.context(() => {
      gsap.from(el.querySelectorAll('.adopt__reveal'), {
        scrollTrigger: {
          trigger: el,
          scroller: scrollerRef?.current || undefined,
          start: 'top 85%',
        },
        y: 28,
        opacity: 0,
        duration: 0.6,
        stagger: 0.08,
        ease: 'power3.out',
      });
    }, rootRef);
    return () => ctx.revert();
  }, [scrollerRef]);

  const popSprite = () => {
    if (!previewRef.current) return;
    gsap.fromTo(
      previewRef.current,
      { scale: 0.8, opacity: 0.45 },
      { scale: 1, opacity: 1, duration: 0.35, ease: 'elastic.out(1, 0.45)' }
    );
  };

  const showBubble = (text) => {
    const el = bubbleRef.current;
    if (!el) return;
    el.textContent = text;
    gsap.killTweensOf(el);
    gsap.set(el, { display: 'block' });
    gsap.fromTo(
      el,
      { scale: 0.6, y: 6, opacity: 0 },
      { scale: 1, y: 0, opacity: 1, duration: 0.28, ease: 'back.out(2.1)' }
    );
    gsap.to(el, {
      opacity: 0,
      y: -6,
      delay: 2.6,
      duration: 0.35,
      ease: 'power2.in',
      onComplete: () => gsap.set(el, { display: 'none' }),
    });
  };

  const handleSpritePick = (id) => {
    onUpdateConfig({ petType: id });
    popSprite();
    const who = (petConfig.petName || '').trim() || SPRITES[id].name;
    showBubble(`hey!! i'm ${who}. ready on your dock.`);
  };

  const handleVibePick = (vibe) => {
    onUpdateConfig({ vibe: vibe.id });
    const line = vibe.lines[Math.floor(Math.random() * vibe.lines.length)].replace('{n}', displayName);
    showBubble(line);
  };

  const randomizeName = () => {
    const pool = NAME_POOL.filter((n) => n.toLowerCase() !== (petConfig.petName || '').trim().toLowerCase());
    const next = pool[Math.floor(Math.random() * pool.length)];
    onUpdateConfig({ petName: next });
    showBubble(`call me ${next}!`);
  };

  const handleContinue = () => {
    onUpdateConfig({
      petType: spriteId,
      petName: displayName,
      vibe: vibeId,
    });
    if (onDownloadClick) {
      onDownloadClick();
    } else {
      document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <section className="adopt" ref={rootRef} id="customize">
      <div className="adopt__header adopt__reveal">
        <span className="adopt__slot">SLOT 02 // ADOPT CONSOLE</span>
        <h2 className="adopt__title">ADOPT &amp; NAME YOUR CREATURE.</h2>
        <p className="adopt__sub">
          Pick one of four tiny machines, give it a name and set its vibe. Changes lock directly into your personal installer bundle — no signup, no cloud save.
        </p>
      </div>

      <div className="adopt__console adopt__reveal">
        {/* left: sprite picker */}
        <div className="adopt__col adopt__col--pick">
          <div className="adopt__col-label">01 · CHOOSE SPECIMEN</div>
          <div className="adopt__grid">
            {Object.entries(SPRITES).map(([id, s]) => (
              <button
                key={id}
                type="button"
                className={`adopt__slot-card ${id === spriteId ? 'adopt__slot-card--active' : ''}`}
                onClick={() => handleSpritePick(id)}
              >
                <PixelSprite rows={s.rows} className="adopt__sprite" />
                <span className="adopt__slot-name">{s.name}</span>
                <span className="adopt__slot-desc">{s.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {/* center: preview + nametag + bubble */}
        <div className="adopt__col adopt__col--preview">
          <div className="adopt__col-label">02 · LIVE PREVIEW</div>
          <div className="adopt__podium">
            {spriteId === 'sprout' && (
              <PixelSprite rows={LEAF_ROWS} className="adopt__leaf" />
            )}
            <div ref={bubbleRef} className="adopt__bubble" />
            <div ref={previewRef} className="adopt__preview-wrap">
              <PixelSprite
                key={spriteId}
                rows={sprite.rows}
                className="adopt__preview-sprite"
              />
            </div>
            <div className="adopt__nametag">{displayName}</div>
            <div className="adopt__podium-base" />
          </div>
          <div className="adopt__scanline">
            {sprite.name.toUpperCase()} · {vibeId.toUpperCase()} LOCKED
          </div>
        </div>

        {/* right: name + vibe */}
        <div className="adopt__col">
          <div className="adopt__col-label">03 · NAME &amp; VIBE</div>
          <label className="adopt__field">
            <span className="adopt__field-label">NAME YOUR CREATURE_</span>
            <input
              className="adopt__input"
              value={petConfig.petName}
              maxLength={18}
              placeholder="type a name..."
              onChange={(e) => onUpdateConfig({ petName: e.target.value })}
              spellCheck="false"
            />
          </label>
          <button type="button" className="adopt__dice" onClick={randomizeName}>
            <span aria-hidden="true">⚄</span> ROLL THE DICE
          </button>

          <div className="adopt__col-label" style={{ marginTop: 20 }}>VIBE MODULE</div>
          <div className="adopt__vibes">
            {VIBES.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`toggle adopt__vibe-toggle ${vibeId === v.id ? 'adopt__vibe-toggle--on' : ''}`}
                onClick={() => handleVibePick(v)}
              >
                <span>{v.label}</span>
                <span className={`toggle__state ${vibeId === v.id ? '' : 'toggle__state--off'}`}>
                  {vibeId === v.id ? 'ON' : 'OFF'}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="adopt__footer adopt__reveal">
        <button type="button" className="cta adopt__cta" onClick={handleContinue}>
          Download {displayName}.{ext}
          <span className="cta__os">Choose Tier Below</span>
        </button>
        <span className="adopt__footer-note">
          Saves {displayName} ({sprite.name} · {vibeId}) and scrolls to Free Tier vs. Pro Pass.
        </span>
      </div>
    </section>
  );
}
