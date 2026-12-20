import { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import './landing.css';
import AdoptConsole from './AdoptConsole';
import Showcase from './Showcase';
import PricingSection from './PricingSection';
import SafetyDocsModal from './SafetyDocsModal';
import ProCheckoutModal from './ProCheckoutModal';
import { PixelSprite, SPRITES } from './pixelSprites';

gsap.registerPlugin(ScrollTrigger);

const RELEASE_BASE_URL =
  'https://github.com/KASHI-RAMANATHAN/PIXO/releases/latest/download/';

function detectOS() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Mac|iPhone|iPad/i.test(ua)) return 'macos';
  if (/Win/i.test(ua)) return 'windows';
  return 'other';
}

function buildSafeSlug(raw) {
  const cleaned = String(raw || 'Bit').replace(/[^a-zA-Z0-9]+/g, '').slice(0, 20);
  return cleaned || 'Bit';
}

function HeroCreature({ petType, pupilX, pupilY }) {
  // BitBot keeps the signature oversized peeking head; other shells render crisp pixel sprites
  if (petType === 'bitbot') {
    const eyeLX = 14 + pupilX;
    const eyeLY = 25 + pupilY;
    const eyeRX = 44 + pupilX;
    const eyeRY = 25 + pupilY;
    return (
      <svg viewBox="0 0 64 64" shapeRendering="crispEdges" aria-hidden="true">
        <g fill="#111114" stroke="#242429" strokeWidth="2">
          <rect x="10" y="4" width="12" height="12" />
          <rect x="42" y="4" width="12" height="12" />
        </g>
        <rect x="14" y="8" width="4" height="4" fill="#B8FF3B" />
        <rect x="46" y="8" width="4" height="4" fill="#B8FF3B" />
        <rect x="6" y="14" width="52" height="40" fill="#111114" stroke="#242429" strokeWidth="2" />
        <rect x="10" y="18" width="4" height="2" fill="#1a1a1f" />
        <rect x="50" y="18" width="4" height="2" fill="#1a1a1f" />
        <g className="creature-eye">
          <rect x="10" y="22" width="14" height="14" fill="#F4F4F0" />
          <rect x={eyeLX} y={eyeLY} width="6" height="8" fill="#0A0A0B" />
          <rect x={eyeLX} y={eyeLY} width="2" height="2" fill="#B8FF3B" />
        </g>
        <g className="creature-eye">
          <rect x="40" y="22" width="14" height="14" fill="#F4F4F0" />
          <rect x={eyeRX} y={eyeRY} width="6" height="8" fill="#0A0A0B" />
          <rect x={eyeRX} y={eyeRY} width="2" height="2" fill="#B8FF3B" />
        </g>
        <rect x="8" y="40" width="4" height="2" fill="#2a2a31" />
        <rect x="52" y="40" width="4" height="2" fill="#2a2a31" />
        <rect x="26" y="42" width="12" height="2" fill="#242429" />
        <rect x="30" y="44" width="4" height="2" fill="#242429" />
        <g fill="#111114" stroke="#242429" strokeWidth="2">
          <rect x="4" y="54" width="16" height="10" />
          <rect x="44" y="54" width="16" height="10" />
        </g>
        <rect x="8" y="58" width="2" height="2" fill="#B8FF3B" />
        <rect x="12" y="58" width="2" height="2" fill="#B8FF3B" />
        <rect x="48" y="58" width="2" height="2" fill="#B8FF3B" />
        <rect x="52" y="58" width="2" height="2" fill="#B8FF3B" />
      </svg>
    );
  }

  const sprite = SPRITES[petType] || SPRITES.bitbot;
  return (
    <div style={{ transform: `translate(${pupilX}px, ${pupilY}px)` }}>
      <PixelSprite rows={sprite.rows} className="" />
    </div>
  );
}

export default function LandingPage({ petConfig, onUpdateConfig, onOpenOverlay }) {
  const rootRef = useRef(null);
  const creatureRef = useRef(null);
  const pupilRef = useRef({ x: 0, y: 0 });

  const [os] = useState(detectOS);
  const [mem, setMem] = useState(38);
  const [pupil, setPupil] = useState({ x: 0, y: 0 });
  const [sleepMode, setSleepMode] = useState(false);
  const [squeaks, setSqueaks] = useState(0);
  const [downloadModal, setDownloadModal] = useState(null);
  const [safetyDocsOpen, setSafetyDocsOpen] = useState(false);
  const [proCheckoutOpen, setProCheckoutOpen] = useState(false);
  const [studentSession, setStudentSession] = useState(null);
  const [downloadToast, setDownloadToast] = useState('');
  const toastTimerRef = useRef(null);

  const [selectedPlatform, setSelectedPlatform] = useState(() => (os === 'macos' ? 'macos' : 'windows'));

  const displayName = (petConfig?.petName || '').trim() || 'Bit';
  const safeSlug = buildSafeSlug(displayName);
  const petType = SPRITES[petConfig?.petType] ? petConfig.petType : 'bitbot';
  const vibe = petConfig?.vibe || 'bestie';
  const ext = selectedPlatform === 'macos' ? 'dmg' : 'exe';
  const bundleFilename = `PIXO-${safeSlug}-${petType}-${vibe}.${ext}`;
  const osLabel = selectedPlatform === 'macos' ? 'macOS .dmg' : 'Windows .exe';

  const pushPupil = (x, y) => setPupil((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scroller = rootRef.current;
    if (!scroller) return;

    const ctx = gsap.context(() => {
      const creature = creatureRef.current;
      if (!creature) return;

      gsap.from('.pill, .hero__title .line, .hero__sub', {
        y: 22,
        opacity: 0,
        duration: 0.65,
        stagger: 0.08,
        ease: 'power3.out',
      });

      gsap.from('.stage-wrap', {
        scrollTrigger: { trigger: '.stage-wrap', scroller, start: 'top 90%' },
        y: 34,
        opacity: 0,
        duration: 0.75,
        ease: 'power3.out',
      });

      gsap.utils.toArray('.specs__cell').forEach((cell, i) => {
        gsap.from(cell, {
          scrollTrigger: { trigger: '.specs', scroller, start: 'top 88%' },
          y: 18,
          opacity: 0,
          duration: 0.5,
          delay: i * 0.07,
          ease: 'power2.out',
        });
      });

      if (reduced) return;

      const spotXTo = gsap.quickTo(scroller, '--spot-x', { duration: 0.55, ease: 'power2.out' });
      const spotYTo = gsap.quickTo(scroller, '--spot-y', { duration: 0.55, ease: 'power2.out' });
      const pxTo = gsap.quickTo(pupilRef.current, 'x', { duration: 0.45, ease: 'power2.out' });
      const pyTo = gsap.quickTo(pupilRef.current, 'y', { duration: 0.45, ease: 'power2.out' });

      const onMove = (e) => {
        spotXTo(`${e.clientX}px`);
        spotYTo(`${e.clientY}px`);

        const r = creature.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = e.clientX - cx;
        const dy = e.clientY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const reach = Math.min(dist / 260, 1);
        const clampedX = Math.max(-2, Math.min(2, (dx / dist) * reach * 2));
        const clampedY = Math.max(-2, Math.min(2, (dy / dist) * reach * 2));
        pxTo(clampedX);
        pyTo(clampedY);
        pushPupil(Math.round(clampedX), Math.round(clampedY));
      };

      window.addEventListener('mousemove', onMove);

      const sway = gsap.to(creature, {
        y: -4,
        duration: 2.2,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
      });

      const blink = () => {
        const eyes = scroller.querySelectorAll('.creature-eye');
        if (eyes.length === 0) return;
        gsap.to(eyes, {
          scaleY: 0.1,
          transformOrigin: 'center center',
          duration: 0.08,
          yoyo: true,
          repeat: 1,
          onComplete: () => gsap.set(eyes, { scaleY: 1 }),
        });
      };
      const blinkTimer = window.setInterval(blink, 4000);

      return () => {
        window.removeEventListener('mousemove', onMove);
        window.clearInterval(blinkTimer);
        sway.kill();
      };
    }, rootRef);

    return () => ctx.revert();
  }, []);

  const scrollToCustomize = () => {
    try {
      window.history.replaceState(null, '', '#customize');
    } catch {
      // ignore
    }
    const target = document.getElementById('customize') || rootRef.current?.querySelector('#customize');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scrollToPricing = () => {
    try {
      window.history.replaceState(null, '', '#pricing');
    } catch {
      // ignore
    }
    const target = document.getElementById('pricing') || rootRef.current?.querySelector('#pricing');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleCustomizerToPricing = () => {
    onUpdateConfig({
      petType,
      petName: displayName,
      vibe,
    });
    scrollToPricing();
  };

  useEffect(() => {
    const handleHashScroll = () => {
      const hash = window.location.hash;
      if (hash === '#pricing' || hash === '#customize') {
        window.setTimeout(() => {
          const id = hash.slice(1);
          const target = document.getElementById(id) || rootRef.current?.querySelector(hash);
          target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
    };
    handleHashScroll();
    window.addEventListener('hashchange', handleHashScroll);
    return () => window.removeEventListener('hashchange', handleHashScroll);
  }, []);

  const handleCreatureClick = () => {
    setSqueaks((n) => n + 1);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.to(creatureRef.current, {
      scaleY: 0.82,
      scaleX: 1.12,
      duration: 0.12,
      ease: 'power2.out',
      onComplete: () => {
        gsap.to(creatureRef.current, {
          scaleY: 1.06,
          scaleX: 0.96,
          duration: 0.16,
          ease: 'power2.out',
          onComplete: () => {
            gsap.to(creatureRef.current, {
              scaleY: 1,
              scaleX: 1,
              duration: 0.3,
              ease: 'elastic.out(1, 0.4)',
            });
          },
        });
      },
    });
  };

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const showToastMessage = (msg) => {
    setDownloadToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setDownloadToast(''), 4500);
  };

  // The release asset names are fixed (set by the CI workflow); the download
  // attribute is set to the same name so the browser keeps the real filename.
  // The installer binary inside is NOT renamed client-side — what you see in
  // GitHub Releases is what gets installed.
  const releaseAssetFilename = (() => {
    const isMac = selectedPlatform === 'macos';
    return isMac ? 'Pixo_0.1.0_aarch64.dmg' : 'Pixo_0.1.0_x64-setup.exe';
  })();

  const downloadFilename = releaseAssetFilename;

  // SHA-256 checksums are published alongside the release assets.
  // The checksum file is named <asset>.sha256 and lives at the same release URL.
  const checksumUrl = `${RELEASE_BASE_URL}${releaseAssetFilename}.sha256`;

  const triggerInstallerDownload = async () => {
    const downloadUrl = `${RELEASE_BASE_URL}${releaseAssetFilename}`;

    // Try to fetch the SHA-256 checksum so the user can verify the download.
    let checksum = '';
    try {
      const resp = await fetch(checksumUrl);
      if (resp.ok) {
        checksum = (await resp.text()).trim();
      }
    } catch {
      // checksum unavailable — download still proceeds
    }

    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = downloadFilename;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();

    const isMac = selectedPlatform === 'macos';
    showToastMessage(
      isMac
        ? `Downloading ${downloadFilename} — 1-click install (open .dmg & drag to Applications).`
        : `Downloading ${downloadFilename} — 1-click install (if Windows SmartScreen shows, click "More info" → "Run anyway").`
    );

    // Surface the checksum in the download modal for verification.
    setDownloadModal({
      filename: downloadFilename,
      petType,
      petName: displayName,
      vibe,
      checksum,
      checksumUrl,
    });
  };

  const handleFreeDownload = () => {
    triggerInstallerDownload();
    setDownloadModal({
      filename: bundleFilename,
      petType,
      petName: displayName,
      vibe,
    });
  };

  return (
    <div className="landing-root" ref={rootRef}>
      <div className="dotgrid" />
      <div className="spotlight" />

      <div className="page">
        <header className="topbar">
          <div className="brand">
            <img className="brand__logo" src="/PIXO.svg" alt="PIXO" width={24} height={24} />
            <span className="brand__led" />
            PIXO
          </div>
          <div className="topbar__meta">
            <nav className="topbar__nav" aria-label="Primary links">
              <a
                href="#pricing"
                className="topbar__link"
                onClick={(e) => {
                  e.preventDefault();
                  try {
                    window.history.replaceState(null, '', '#pricing');
                  } catch {
                    // ignore
                  }
                  scrollToPricing();
                }}
              >
                Pricing
              </a>
              <button
                type="button"
                className="topbar__link"
                onClick={() => setSafetyDocsOpen(true)}
              >
                Safety &amp; Docs
              </button>
              <button
                type="button"
                className="topbar__preview-btn"
                onClick={onOpenOverlay}
              >
                Test Live Pet Overlay
              </button>
            </nav>
            <span>HW-01 · DESKTOP COMPANION</span>
            <span className="topbar__stock">
              UNITS TODAY <strong>{String(1024 + squeaks * 3).padStart(4, '0')}</strong>
            </span>
          </div>
        </header>

        <main>
          <section className="hero">
            <div className="hero__brand">
              <img className="hero__logo" src="/PIXO.svg" alt="PIXO" width={72} height={72} />
              <span className="hero__brand-name">PIXO</span>
            </div>
            <div className="pill">
              <span className="pill__dot" />
              <b>v1.0</b> • 6.2 MB NATIVE BINARY • ZERO CLOUD BLOAT
            </div>

            <h1 className="hero__title">
              <span className="line">A TINY CREATURE</span>
              <span className="line line--acid">THAT RUNS YOUR DESKTOP.</span>
            </h1>

            <p className="hero__sub">
              It lives on your taskbar. It organizes messy folders, runs focus timers, summarizes your clipboard, and matches your vibe. Under 10 megabytes. No account. Just your own small friend.
            </p>

            <div className="stage-wrap">
              <div className="creature-clip">
                <div
                  ref={creatureRef}
                  className="creature"
                  onClick={handleCreatureClick}
                  role="button"
                  tabIndex={0}
                  aria-label={`Boop ${displayName}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleCreatureClick();
                  }}
                >
                  <HeroCreature petType={petType} pupilX={pupil.x} pupilY={pupil.y} />
                </div>
              </div>

              <div className="stage">
                <div className="stage__header">
                  <span>{displayName.toUpperCase()}.MINI-DESKTOP — {petType.toUpperCase()} · {vibe.toUpperCase()}</span>
                  <div className="stage__header-badges">
                    <span className="badge">CPU 2%</span>
                    <span className="badge">RAM 41 MB</span>
                    <span className="badge badge--live">● LIVE</span>
                  </div>
                </div>

                <div className="minidesk">
                  <div className="minidesk__row">
                    <div className="chip">
                      <div className="chip__label">Mood</div>
                      <div className="chip__value">
                        <span className="tick">▲</span> {squeaks > 0 ? 'DELIGHTED' : 'CURIOUS'}
                      </div>
                    </div>
                    <div className="chip">
                      <div className="chip__label">Squeaks</div>
                      <div className="chip__value">
                        <span className="tick">■</span> {String(squeaks).padStart(3, '0')}
                      </div>
                    </div>
                    <div className="slider">
                      <span className="chip__label">RAM</span>
                      <div className="slider__track">
                        <div className="slider__fill" style={{ width: `${mem}%` }} />
                        <div className="slider__thumb" style={{ left: `${mem}%` }} />
                        <input
                          type="range"
                          min="0"
                          max="100"
                          value={mem}
                          onChange={(e) => setMem(Number(e.target.value))}
                          aria-label="Memory allocation"
                        />
                      </div>
                      <span className="slider__readout">{mem} MB</span>
                    </div>
                  </div>

                  <div className="toggle-row">
                    <button type="button" className="toggle" onClick={() => setSleepMode((v) => !v)}>
                      <div>
                        <div className="chip__label">Night Watch</div>
                        <div className="chip__value">Mutes notifications 22:00–07:00</div>
                      </div>
                      <span className={`toggle__state ${sleepMode ? '' : 'toggle__state--off'}`}>
                        {sleepMode ? 'ON' : 'OFF'}
                      </span>
                    </button>
                    <button type="button" className="toggle" onClick={() => setSqueaks((n) => n + 1)}>
                      <div>
                        <div className="chip__label">Treats</div>
                        <div className="chip__value">Feed {displayName} a byte</div>
                      </div>
                      <span className="toggle__state">FEED</span>
                    </button>
                  </div>
                </div>

                <div className="stage__footer">
                  <button type="button" className="cta" onClick={scrollToCustomize}>
                    Download {displayName}.{ext}
                    <span className="cta__os">{osLabel}</span>
                  </button>
                  <span className="stage__hint">
                    Click to personalize {displayName}&apos;s shell, name &amp; vibe first.
                  </span>
                </div>
              </div>
            </div>

            <div className="trust-strip" role="region" aria-label="Privacy and local safety guarantees">
              <div className="trust-strip__item">
                <strong>ZERO BACKGROUND SNOOPING</strong>
                <span>Reads your screen ONLY on explicit click.</span>
              </div>
              <div className="trust-strip__item">
                <strong>LOCAL-FIRST RUST CORE</strong>
                <span>File search, Panic Clean, compression &amp; notes never leave your PC.</span>
              </div>
              <div className="trust-strip__item">
                <strong>99% CLICK-THROUGH GLASS</strong>
                <span>Powered by Rust <code>set_ignore_cursor_events</code>; zero window borders.</span>
              </div>
              <div className="trust-strip__item">
                <strong>NO SCREENSHOTS UPLOADED</strong>
                <span>Plain-text accessibility grab only; never raw screen images.</span>
              </div>
            </div>
          </section>

          <AdoptConsole
            petConfig={petConfig}
            onUpdateConfig={onUpdateConfig}
            scrollerRef={rootRef}
            ext={ext}
            onDownloadClick={handleCustomizerToPricing}
          />

          <Showcase
            petConfig={petConfig}
            scrollerRef={rootRef}
          />

          <PricingSection
            displayName={displayName}
            ext={ext}
            selectedPlatform={selectedPlatform}
            onSelectPlatform={setSelectedPlatform}
            onDownloadFree={handleFreeDownload}
            onOpenProCheckout={() => {
              setStudentSession(null);
              setProCheckoutOpen(true);
            }}
            onOpenStudentCheckout={(verified) => {
              setStudentSession(verified);
              setProCheckoutOpen(true);
            }}
            onOpenSafetyDocs={() => setSafetyDocsOpen(true)}
          />

          <div className="marquee" aria-hidden="true">
            <div className="marquee__track">
              {[0, 1].map((copy) => (
                <div key={copy} style={{ display: 'flex', gap: 48 }}>
                  <span>6.2 MB NATIVE BINARY</span>
                  <span>ZERO CLOUD BLOAT</span>
                  <span><b>▲</b> OPENS IN 0.4 SECONDS</span>
                  <span>RUNS ON A POTATO</span>
                  <span><b>●</b> ALWAYS LOCAL</span>
                  <span>ONE FRIENDLY CREATURE</span>
                </div>
              ))}
            </div>
          </div>

          <section className="specs">
            <div className="specs__cell">
                  <div className="specs__num">&lt; 10<em>MB</em></div>
                  <div className="specs__label">Total download size</div>
                </div>
            <div className="specs__cell">
              <div className="specs__num">0.4<em>s</em></div>
              <div className="specs__label">Cold start to first squeak</div>
            </div>
            <div className="specs__cell">
              <div className="specs__num">0<em>B</em></div>
              <div className="specs__label">Data sent to any cloud</div>
            </div>
            <div className="specs__cell">
              <div className="specs__num">∞</div>
              <div className="specs__label">Blinks per session</div>
            </div>
          </section>
        </main>
      </div>

      <footer className="footer">
        <span className="footer__creature-note">
          <i /> {displayName.toUpperCase()} — small friend division
        </span>
        <div className="footer__links">
          <button
            type="button"
            className="footer__text-btn"
            onClick={() => setSafetyDocsOpen(true)}
          >
            Safety &amp; Architecture Docs
          </button>
        </div>
        <span>v1.0 · windows + macos · local-first</span>
      </footer>

      {downloadToast && (
        <div className="dl-toast" role="status" aria-live="polite">
          <span className="dl-toast__dot" />
          <span>{downloadToast}</span>
        </div>
      )}

      {/* Download confirmation modal carrying { petType, petName, vibe } */}
      {downloadModal && (
        <div
          className="dl-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Free installer download confirmation"
          onClick={() => setDownloadModal(null)}
        >
          <div className="dl-modal" onClick={(e) => e.stopPropagation()}>
            <span className="dl-modal__eyebrow">FREE TIER · 1-CLICK INSTALL</span>
            <h3 className="dl-modal__title">{downloadModal.petName} is ready to install.</h3>
            <p className="dl-modal__desc">
              Run the downloaded installer or rename the compiled Tauri binary from <code>src-tauri/</code> to the filename below. It boots straight to your desktop with zero setup screens.
            </p>
            <div className="dl-modal__code">
              {downloadModal.filename}
              <br />
              {`{ "petType": "${downloadModal.petType}", "petName": "${downloadModal.petName}", "vibe": "${downloadModal.vibe}" }`}
            </div>
            {downloadModal.checksum && (
              <div className="dl-modal__checksum">
                <span className="dl-modal__checksum-label">SHA-256</span>
                <code className="dl-modal__checksum-code">{downloadModal.checksum}</code>
                <a
                  href={downloadModal.checksumUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dl-modal__checksum-link"
                >
                  Verify on GitHub
                </a>
              </div>
            )}
            <ol className="dl-modal__steps">
              <li>Double-click <code>{downloadModal.filename}</code> (all 12+ offline Rust tools + 25k daily fuel included).</li>
              <li>Press <code>Alt+Space</code> anytime to open the Command Pill.</li>
              <li>Nothing leaves your PC unless you ask an AI question.</li>
            </ol>
            <div className="dl-modal__actions">
              <button
                type="button"
                className="dl-modal__btn dl-modal__btn--primary"
                onClick={triggerInstallerDownload}
              >
                Download Bundle Again
              </button>
              <button
                type="button"
                className="dl-modal__btn"
                onClick={() => setDownloadModal(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <ProCheckoutModal
        open={proCheckoutOpen}
        onClose={() => setProCheckoutOpen(false)}
        petSummary={{
          petName: displayName,
          petType,
          vibe,
          filename: bundleFilename,
          ext,
        }}
        studentSession={studentSession}
        onDownloadInstaller={triggerInstallerDownload}
      />
      <SafetyDocsModal
        open={safetyDocsOpen}
        onClose={() => setSafetyDocsOpen(false)}
      />
    </div>
  );
}
