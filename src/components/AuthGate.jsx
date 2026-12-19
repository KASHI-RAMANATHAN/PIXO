import { useState } from 'react';
import { FUR_COLORS, SPECIES_CATALOG } from '../lib/catalog';
import { PET_STATES } from '../engine/petStateMachine';
import { soundSynth } from '../engine/soundSynth';
import { PetSprite } from './PetSprite';

export function AuthGate({ onGuestStart, onEmailStart }) {
  const [name, setName] = useState('Mochi');
  const [species, setSpecies] = useState('blob_cat');
  const [furColor, setFurColor] = useState('cream');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');

  const starterFurs = FUR_COLORS.filter((f) => f.cost === 0);

  function handleGuest() {
    soundSynth.playBoopChirp();
    onGuestStart({ name: name.trim() || 'Mochi', species, furColor });
  }

  function handleEmailSubmit(e) {
    e.preventDefault();
    const clean = email.trim();
    if (!clean || !clean.includes('@')) {
      setError('Enter a valid email or click Guest Demo to jump straight in.');
      return;
    }
    setError('');
    soundSynth.playBoopChirp();
    onEmailStart(clean, { name: name.trim() || 'Mochi', species, furColor });
  }

  return (
    <main className="auth-screen">
      <div className="auth-grid">
        <section className="auth-showcase">
          <div>
            <div className="brand-mark" style={{ marginBottom: '1.1rem' }}>
              <span className="brand-dot" />
              PocketPal
            </div>
            <h1 className="auth-hero-title">A cozy desk pet that keeps your tab worth keeping open.</h1>
            <p className="muted-text" style={{ marginTop: '0.8rem', fontSize: '0.96rem' }}>
              Autonomous physics, click-to-pet purrs, focus study headphones, procedural rain audio, cosmetic customization, and shareable story cards — 100% zero-cost browser-native.
            </p>
          </div>

          <div className="auth-preview-stage">
            <PetSprite
              species={species}
              furColor={furColor}
              state={PET_STATES.HAPPY_JUMP}
              equippedHat="hat_sprout"
              size={140}
            />
          </div>
        </section>

        <section className="card auth-form-card">
          <div>
            <h2 style={{ fontSize: '1.35rem', fontWeight: 800 }}>Adopt & wake your buddy</h2>
            <p className="muted-text" style={{ marginTop: '0.25rem' }}>
              Stored locally in your browser (structured for instant Supabase Auth swap-in).
            </p>
          </div>

          <div>
            <span className="field-label">Choose species</span>
            <div className="species-picker">
              {SPECIES_CATALOG.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  className={`species-option ${species === sp.id ? 'is-active' : ''}`}
                  onClick={() => {
                    soundSynth.playClick();
                    setSpecies(sp.id);
                  }}
                >
                  <div>{sp.name}</div>
                  <div className="small-meta">{sp.vibe}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="field-label">Starter fur color</span>
            <div className="swatch-row">
              {starterFurs.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`swatch-btn ${furColor === f.id ? 'is-active' : ''}`}
                  style={{ background: f.hex }}
                  onClick={() => setFurColor(f.id)}
                  aria-label={f.name}
                  title={f.name}
                />
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="pal-name" className="field-label">
              Companion name
            </label>
            <input
              id="pal-name"
              type="text"
              maxLength={20}
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Mochi, Sprout, Pixel..."
            />
          </div>

          <button type="button" className="btn btn-primary" onClick={handleGuest}>
            Wake Up in Guest Demo Mode
          </button>

          <hr className="divider" />

          <form onSubmit={handleEmailSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <label htmlFor="pal-email" className="field-label" style={{ marginBottom: 0 }}>
              Or continue with Email (local demo save)
            </label>
            <input
              id="pal-email"
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
            {error && <p className="error-text">{error}</p>}
            <button type="submit" className="btn">
              Continue with Email
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
