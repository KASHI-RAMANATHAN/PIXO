import { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import { PixelSprite, SPRITES, FILE_ROWS, FOLDER_ROWS, HEADPHONE_ROWS } from './pixelSprites';

const TABS = [
  { id: 'clean', label: 'Panic Clean', hint: '8 files → folders in 0.5s' },
  { id: 'locked', label: 'Locked In', hint: '25:00 deep-work timer' },
  { id: 'stash', label: 'Pocket Stash', hint: 'drag a link, it eats it' },
];

const MESSY_FILES = [
  'Screenshot_2026_final.png',
  'assignment_v3.pdf',
  'random.zip',
  'untitled(12).png',
  'essay_FINAL_v9.docx',
  'temp_dump.mp4',
  'new_folder_2.lnk',
  'cats_042.jpg',
];

const STASH_SLOTS = ['youtube.com/lecture…', 'github.com/pr…', 'docs.dev/…', 'figma.com/…', ''];

function TabButtons({ active, onPick }) {
  return (
    <div className="showcase__tabs">
      {TABS.map((t, i) => (
        <button
          key={t.id}
          type="button"
          className={`showcase__tab ${active === t.id ? 'showcase__tab--active' : ''}`}
          onClick={() => onPick(t.id)}
        >
          <span className="showcase__tab-num">0{i + 1}</span>
          {t.label}
          <span className="showcase__tab-hint">{t.hint}</span>
        </button>
      ))}
    </div>
  );
}

export default function Showcase({ petConfig, scrollerRef }) {
  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const petRef = useRef(null);
  const petBubbleRef = useRef(null);
  const timerRef = useRef(null);
  const waveRef = useRef(null);
  const stashChipRef = useRef(null);
  const [tab, setTab] = useState('clean');
  const [cleaned, setCleaned] = useState(false);
  const [seconds, setSeconds] = useState(25 * 60);
  const [stashed, setStashed] = useState(false);

  const name = (petConfig?.petName || 'Bit').trim() || 'Bit';
  const vibe = petConfig?.vibe || 'bestie';
  const activeSprite = SPRITES[petConfig?.petType] || SPRITES.bitbot;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ctx = gsap.context(() => {
      gsap.from(el.querySelectorAll('.showcase__reveal'), {
        scrollTrigger: {
          trigger: el,
          scroller: scrollerRef?.current || undefined,
          start: 'top 85%',
        },
        y: 28,
        opacity: 0,
        duration: 0.6,
        stagger: 0.1,
        ease: 'power3.out',
      });
    }, rootRef);
    return () => ctx.revert();
  }, [scrollerRef]);

  useEffect(() => {
    if (tab !== 'locked' || seconds <= 0) return;
    const id = setInterval(() => setSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [tab, seconds]);

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  const say = (text) => {
    const el = petBubbleRef.current;
    if (!el) return;
    el.textContent = text;
    gsap.killTweensOf(el);
    gsap.set(el, { display: 'block' });
    gsap.fromTo(
      el,
      { scale: 0.6, opacity: 0, y: 8 },
      { scale: 1, opacity: 1, y: 0, duration: 0.3, ease: 'back.out(2)' }
    );
    gsap.to(el, {
      opacity: 0,
      delay: 2,
      duration: 0.4,
      onComplete: () => gsap.set(el, { display: 'none' }),
    });
  };

  const runClean = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const nodes = stage.querySelectorAll('.showcase__file');
    const folders = stage.querySelectorAll('.showcase__folder');
    setCleaned(false);

    gsap.killTweensOf(nodes);
    gsap.set(nodes, { clearProps: 'all' });

    const w = stage.offsetWidth;
    const h = stage.offsetHeight;

    nodes.forEach((n, i) => {
      gsap.set(n, { left: '50%', top: '50%', x: 0, y: 0, opacity: 1, rotation: 0 });
      gsap.to(n, {
        left: gsap.utils.random(60, Math.max(120, w - 100)),
        top: gsap.utils.random(60, Math.max(120, h - 110)),
        rotation: gsap.utils.random(-30, 30),
        duration: 0.5,
        delay: i * 0.03,
        ease: 'power2.out',
      });
    });
    say(vibe === 'hype' ? 'SWEEPING EVERYTHING!' : vibe === 'silent' ? 'Cleaning.' : 'got this. sweeping now.');

    gsap.delayedCall(1.05, () => {
      nodes.forEach((n, i) => {
        const f = folders[i % folders.length];
        if (!f) return;
        const fr = f.getBoundingClientRect();
        const sr = stage.getBoundingClientRect();
        gsap.to(n, {
          left: fr.left - sr.left + fr.width / 2,
          top: fr.top - sr.top + fr.height / 2,
          x: '-50%',
          y: '-50%',
          rotation: 0,
          scale: 0.3,
          opacity: 0,
          duration: 0.5,
          delay: i * 0.02,
          ease: 'power2.in',
        });
      });
      for (let i = 0; i < 12; i++) {
        const p = document.createElement('div');
        p.className = 'showcase__broom';
        p.textContent = '▚';
        stage.appendChild(p);
        gsap.set(p, {
          position: 'absolute',
          left: gsap.utils.random(40, Math.max(80, w - 40)),
          top: gsap.utils.random(40, Math.max(80, h - 60)),
          fontSize: 10,
          color: '#B8FF3B',
          opacity: 1,
        });
        gsap.to(p, {
          opacity: 0,
          y: '-=24',
          x: `+=${gsap.utils.random(-30, 30)}`,
          duration: 0.7,
          delay: 0.1 + i * 0.03,
          onComplete: () => p.remove(),
        });
      }
      if (petRef.current) {
        gsap.fromTo(
          petRef.current,
          { scaleY: 0.85, scaleX: 1.1 },
          { scaleY: 1, scaleX: 1, duration: 0.5, ease: 'elastic.out(1, 0.4)' }
        );
      }
      say(
        vibe === 'hype'
          ? 'DESKTOP IS IMMACULATE.'
          : vibe === 'silent'
            ? '8 files organized.'
            : 'clean! drink some water btw.'
      );
      setCleaned(true);
    });
  };

  const runStash = () => {
    const stage = stageRef.current;
    const chip = stashChipRef.current;
    if (!stage || !chip) return;
    setStashed(false);
    gsap.killTweensOf(chip);

    const stageRect = stage.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    const petRect = petRef.current?.getBoundingClientRect();
    if (!petRect) return;

    const ghost = chip.cloneNode(true);
    ghost.className = 'showcase__chip-ghost';
    ghost.style.position = 'absolute';
    ghost.style.left = `${chipRect.left - stageRect.left}px`;
    ghost.style.top = `${chipRect.top - stageRect.top}px`;
    stage.appendChild(ghost);

    gsap.set(chip, { opacity: 0.3 });
    const targetX = petRect.left + petRect.width / 2 - (chipRect.left + chipRect.width / 2);
    const targetY = petRect.top + petRect.height * 0.4 - (chipRect.top + chipRect.height / 2);

    gsap.to(ghost, {
      x: targetX,
      y: targetY,
      scale: 0.5,
      rotation: 8,
      duration: 0.55,
      ease: 'power2.in',
      onComplete: () => {
        ghost.remove();
        gsap.set(chip, { opacity: 1 });
        gsap.fromTo(
          petRef.current,
          { scaleY: 1 },
          {
            scaleY: 0.72,
            duration: 0.1,
            yoyo: true,
            repeat: 1,
            onComplete: () => {
              gsap.to(petRef.current, { scaleY: 1, duration: 0.25, ease: 'elastic.out(1, 0.4)' });
              say(vibe === 'hype' ? 'CHOMPED & STASHED!' : vibe === 'silent' ? 'Saved.' : 'nom. tucked in my pocket.');
              setStashed(true);
            },
          }
        );
      },
    });
  };

  const handleTab = (id) => {
    setTab(id);
    setSeconds(25 * 60);
    setStashed(false);
    setCleaned(false);
  };

  return (
    <section className="showcase" ref={rootRef}>
      <div className="adopt__header showcase__reveal">
        <span className="adopt__slot">SLOT 03 // WORK PROOF</span>
        <h2 className="adopt__title">NOT A TOY. AN ACTUAL WORKER.</h2>
        <p className="adopt__sub">
          Three real jobs {name} runs locally on your machine, animated live. Click a tab to preview.
        </p>
      </div>

      <div className="showcase__body showcase__reveal">
        <TabButtons active={tab} onPick={handleTab} />

        <div className="showcase__stage" ref={stageRef}>
          <div className="showcase__bar">
            <span>{name.toUpperCase()}-OS · {tab === 'clean' ? 'CLEANER' : tab === 'locked' ? 'LOCK-IN' : 'STASH'}</span>
            <span className="showcase__bar-clock">{mm}:{ss}</span>
          </div>

          {tab === 'clean' && (
            <div className="showcase__pane showcase__pane--clean">
              {MESSY_FILES.map((f, i) => (
                <div key={f} className="showcase__file" data-i={i}>
                  <PixelSprite rows={FILE_ROWS} className="showcase__file-icon" />
                  <span>{f}</span>
                </div>
              ))}
              <div className="showcase__folders">
                {['Docs', 'Images', 'Zips', 'Installers'].map((folderLabel) => (
                  <div key={folderLabel} className="showcase__folder">
                    <PixelSprite rows={FOLDER_ROWS} className="showcase__folder-icon" />
                    <span>{folderLabel}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'locked' && (
            <div className="showcase__pane showcase__pane--locked">
              <div className="showcase__pet-wrap">
                <div ref={petBubbleRef} className="adopt__bubble showcase__pet-bubble" />
                <div ref={petRef} className="showcase__pet">
                  <PixelSprite rows={activeSprite.rows} className="showcase__pet-sprite" />
                  <PixelSprite rows={HEADPHONE_ROWS} className="showcase__pet-phones" />
                </div>
                <div className="adopt__nametag">{name}</div>
              </div>
              <div className="showcase__focus">
                <div ref={waveRef} className="showcase__wave">
                  {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                    <span key={i} className="showcase__wave-bar" style={{ animationDelay: `${i * 0.12}s` }} />
                  ))}
                </div>
                <div ref={timerRef} className="showcase__timer">{mm}:{ss}</div>
                <div className="showcase__focus-label">DEEP WORK · BROWN NOISE ON</div>
              </div>
            </div>
          )}

          {tab === 'stash' && (
            <div className="showcase__pane showcase__pane--stash">
              <div className="showcase__pet-wrap showcase__pet-wrap--stash">
                <div ref={petBubbleRef} className="adopt__bubble showcase__pet-bubble" />
                <div ref={petRef} className="showcase__pet">
                  <PixelSprite rows={activeSprite.rows} className="showcase__pet-sprite" />
                </div>
                <div className="adopt__nametag">{name}</div>
              </div>
              <button
                ref={stashChipRef}
                type="button"
                className="showcase__chip"
                onClick={runStash}
              >
                🔗 youtube.com/lecture…
              </button>
              <div className="showcase__stash-slots">
                {STASH_SLOTS.map((s, i) => (
                  <div key={i} className={`showcase__stash-slot ${stashed && i === 0 ? 'showcase__stash-slot--filled' : ''}`}>
                    {stashed && i === 0 ? '🔗 youtube.com/lecture…' : s || 'slot ' + (i + 1)}
                  </div>
                ))}
              </div>
              <span className="showcase__stash-hint">click the chip — {name} eats it into slot 1</span>
            </div>
          )}

          {tab === 'clean' && (
            <div className="showcase__pet-wrap showcase__pet-wrap--corner">
              <div ref={petBubbleRef} className="adopt__bubble showcase__pet-bubble" />
              <div ref={petRef} className="showcase__pet">
                <PixelSprite rows={activeSprite.rows} className="showcase__pet-sprite" />
              </div>
              <div className="adopt__nametag">{name}</div>
            </div>
          )}

          <button
            type="button"
            className="showcase__run"
            onClick={tab === 'clean' ? runClean : tab === 'stash' ? runStash : undefined}
          >
            {tab === 'clean' && (cleaned ? '↻ RUN AGAIN' : '▶ RUN CLEAN')}
            {tab === 'locked' && (seconds === 0 ? '✓ SESSION DONE' : '● FOCUS RUNNING')}
            {tab === 'stash' && (stashed ? '✓ STASHED' : '▶ STASH IT')}
          </button>
        </div>
      </div>
    </section>
  );
}
