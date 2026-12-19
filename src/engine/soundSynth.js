// Zero-asset procedural Web Audio API sound synthesizer & ambient noise generator.

class SoundSynth {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ambient = {
      rain: { active: false, volume: 0.36, nodes: null },
      brown: { active: false, volume: 0.32, nodes: null },
      drone: { active: false, volume: 0.22, nodes: null },
      fire: { active: false, volume: 0.32, nodes: null },
    };
  }

  ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      Object.keys(this.ambient).forEach((key) => {
        const entry = this.ambient[key];
        if (entry.nodes?.gain) {
          entry.nodes.gain.gain.setTargetAtTime(0, this.ctx?.currentTime || 0, 0.08);
        }
      });
    } else {
      Object.keys(this.ambient).forEach((key) => {
        const entry = this.ambient[key];
        if (entry.active && entry.nodes?.gain && this.ctx) {
          entry.nodes.gain.gain.setTargetAtTime(entry.volume, this.ctx.currentTime, 0.12);
        }
      });
    }
  }

  playTone(freqStart, freqEnd, duration, type = 'sine', volume = 0.09, delay = 0) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playClick() {
    this.playTone(540, 380, 0.055, 'triangle', 0.05);
  }

  playBoopChirp() {
    this.playTone(460, 790, 0.11, 'sine', 0.08);
    this.playTone(690, 980, 0.09, 'triangle', 0.05, 0.075);
  }

  playPetPurr() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, now);
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(22, now);
    lfoGain.gain.setValueAtTime(14, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.45);
    lfo.stop(now + 0.45);
  }

  playJump() {
    this.playTone(280, 560, 0.14, 'sine', 0.065);
  }

  playBounce(intensity = 0.5) {
    const vol = Math.min(0.09, 0.025 + intensity * 0.06);
    this.playTone(170, 92, 0.09, 'triangle', vol);
  }

  playToyThrow() {
    this.playTone(320, 620, 0.09, 'triangle', 0.06);
  }

  playCoin() {
    this.playTone(880, 880, 0.07, 'sine', 0.07);
    this.playTone(1318, 1318, 0.14, 'sine', 0.075, 0.065);
  }

  playEat() {
    this.playTone(420, 320, 0.065, 'square', 0.032, 0);
    this.playTone(460, 340, 0.065, 'square', 0.032, 0.1);
    this.playTone(540, 720, 0.1, 'sine', 0.055, 0.2);
  }

  playSleepChime() {
    this.playTone(523, 523, 0.25, 'sine', 0.055, 0);
    this.playTone(392, 392, 0.35, 'sine', 0.05, 0.16);
  }

  playFocusComplete() {
    this.playTone(523.25, 523.25, 0.16, 'sine', 0.08, 0);
    this.playTone(659.25, 659.25, 0.16, 'sine', 0.08, 0.12);
    this.playTone(783.99, 783.99, 0.18, 'sine', 0.08, 0.24);
    this.playTone(1046.5, 1046.5, 0.34, 'triangle', 0.085, 0.36);
  }

  playAlert() {
    this.playTone(640, 880, 0.08, 'triangle', 0.06, 0);
    this.playTone(880, 1080, 0.1, 'sine', 0.05, 0.09);
  }

  playSuccess() {
    this.playTone(587.33, 587.33, 0.1, 'sine', 0.065, 0);
    this.playTone(880, 880, 0.2, 'triangle', 0.075, 0.08);
  }

  createNoiseBuffer(mode) {
    const ctx = this.ensureContext();
    const len = ctx.sampleRate * 2.5;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (mode === 'brown') {
      let lastOut = 0;
      for (let i = 0; i < len; i += 1) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.025 * white) / 1.025;
        lastOut = data[i];
        data[i] *= 3.2;
      }
    } else if (mode === 'fire') {
      let lastOut = 0;
      for (let i = 0; i < len; i += 1) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.04 * white) / 1.04;
        let sample = lastOut * 2.2;
        if (Math.random() > 0.9986) {
          sample += (Math.random() * 2 - 1) * 0.9;
        }
        data[i] = Math.max(-1, Math.min(1, sample));
      }
    } else {
      // Soft pink-ish rain texture
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i += 1) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.08) * 1.1;
      }
    }
    return buffer;
  }

  toggleAmbient(key) {
    const entry = this.ambient[key];
    if (!entry) return false;
    const ctx = this.ensureContext();
    if (!ctx) return false;

    if (entry.active) {
      entry.active = false;
      if (entry.nodes) {
        try {
          entry.nodes.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.09);
          const ref = entry.nodes;
          window.setTimeout(() => {
            try {
              if (ref.source) {
                ref.source.stop();
                ref.source.disconnect();
              }
              if (Array.isArray(ref.oscs)) {
                ref.oscs.forEach((o) => {
                  try {
                    o.stop();
                    o.disconnect();
                  } catch {
                    // ignore
                  }
                });
              }
            } catch {
              // ignore already stopped
            }
          }, 260);
        } catch {
          // ignore
        }
        entry.nodes = null;
      }
      return false;
    }

    // Warm procedural Lo-Fi Drone chord (A2 + E3 + C#4 soft low-pass pad)
    if (key === 'drone') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.Q.value = 0.8;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      if (!this.muted) {
        gain.gain.linearRampToValueAtTime(entry.volume * 0.28, ctx.currentTime + 0.6);
      }

      const freqs = [110, 164.81, 220, 277.18];
      const oscs = freqs.map((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
        osc.frequency.value = f;
        osc.detune.value = (idx - 1.5) * 4;
        const oscGain = ctx.createGain();
        oscGain.gain.value = idx === 0 ? 0.5 : 0.25;
        osc.connect(oscGain);
        oscGain.connect(filter);
        osc.start();
        return osc;
      });

      filter.connect(gain);
      gain.connect(ctx.destination);
      entry.active = true;
      entry.nodes = { oscs, filter, gain };
      return true;
    }

    const buffer = this.createNoiseBuffer(key);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    if (key === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1150;
      filter.Q.value = 0.55;
    } else if (key === 'brown') {
      filter.type = 'lowpass';
      filter.frequency.value = 340;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 780;
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    if (!this.muted) {
      gain.gain.linearRampToValueAtTime(entry.volume, ctx.currentTime + 0.25);
    }

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();

    entry.active = true;
    entry.nodes = { source, filter, gain };
    return true;
  }

  setAmbientVolume(key, volume) {
    const entry = this.ambient[key];
    if (!entry) return;
    const clamped = Math.max(0, Math.min(1, Number(volume) || 0));
    entry.volume = clamped;
    if (entry.active && entry.nodes?.gain && this.ctx && !this.muted) {
      const scaled = key === 'drone' ? clamped * 0.28 : clamped;
      entry.nodes.gain.gain.setTargetAtTime(scaled, this.ctx.currentTime, 0.06);
    }
  }

  stopAllAmbient() {
    Object.keys(this.ambient).forEach((key) => {
      if (this.ambient[key].active) {
        this.toggleAmbient(key);
      }
    });
  }
}

export const soundSynth = new SoundSynth();
