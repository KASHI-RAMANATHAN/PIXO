import { useState } from 'react';
import { CloudRain, Flame, Volume2, VolumeX, Waves } from 'lucide-react';
import { soundSynth } from '../engine/soundSynth';

const CHANNELS = [
  { key: 'rain', label: 'Lo-Fi Rain', Icon: CloudRain, defaultVol: 0.38 },
  { key: 'brown', label: 'Brown Noise', Icon: Waves, defaultVol: 0.32 },
  { key: 'fire', label: 'Fireplace Crackle', Icon: Flame, defaultVol: 0.35 },
];

export function AmbientSoundbar({ onRainChange }) {
  const [active, setActive] = useState({ rain: false, brown: false, fire: false });
  const [volumes, setVolumes] = useState({ rain: 0.38, brown: 0.32, fire: 0.35 });
  const [muted, setMuted] = useState(false);

  function toggleChannel(key) {
    const isNowOn = soundSynth.toggleAmbient(key);
    setActive((prev) => ({ ...prev, [key]: isNowOn }));
    if (key === 'rain') onRainChange?.(isNowOn);
  }

  function handleVolume(key, val) {
    const num = Number(val);
    setVolumes((prev) => ({ ...prev, [key]: num }));
    soundSynth.setAmbientVolume(key, num);
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    soundSynth.setMuted(next);
  }

  return (
    <section className="card panel">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">Ambient Soundboard</h3>
          <p className="panel-sub">Zero-asset Web Audio API synthesis</p>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          title={muted ? 'Unmute all sounds' : 'Mute all sounds'}
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      </div>

      <div className="sound-list">
        {CHANNELS.map(({ key, label, Icon }) => {
          const isOn = active[key];
          return (
            <div key={key} className={`sound-row ${isOn ? 'is-on' : ''}`}>
              <div className="sound-row-top">
                <span className="sound-name">
                  <Icon size={15} />
                  {label}
                </span>
                <button
                  type="button"
                  className={`btn btn-sm ${isOn ? 'btn-primary' : ''}`}
                  onClick={() => toggleChannel(key)}
                >
                  {isOn ? 'On' : 'Play'}
                </button>
              </div>
              {isOn && (
                <input
                  type="range"
                  className="range-slider"
                  min={0.02}
                  max={0.85}
                  step={0.02}
                  value={volumes[key]}
                  onChange={(e) => handleVolume(key, e.target.value)}
                  aria-label={`${label} volume`}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
