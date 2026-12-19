import { useEffect, useRef, useState } from 'react';
import { PixelSprite, SPRITES } from './pixelSprites';

export default function LivePreview({ petConfig, onUpdateConfig, onBack }) {
  const name = (petConfig?.petName || 'Bit').trim() || 'Bit';
  const spriteId = SPRITES[petConfig?.petType] ? petConfig.petType : 'bitbot';
  const rootRef = useRef(null);
  const petRef = useRef(null);
  const [pos, setPos] = useState({ x: 180, y: 180 });

  useEffect(() => {
    const el = rootRef.current;
    const pet = petRef.current;
    if (!el || !pet) return;

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let baseX = 0;
    let baseY = 0;

    const down = (e) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseX = pos.x;
      baseY = pos.y;
      e.preventDefault();
    };
    const move = (e) => {
      if (!dragging) return;
      setPos({
        x: Math.max(0, Math.min(el.offsetWidth - 120, baseX + e.clientX - startX)),
        y: Math.max(0, Math.min(el.offsetHeight - 140, baseY + e.clientY - startY)),
      });
    };
    const up = () => { dragging = false; };

    pet.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      pet.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [pos]);

  const cycleSprite = () => {
    const ids = Object.keys(SPRITES);
    const next = ids[(ids.indexOf(spriteId) + 1) % ids.length];
    onUpdateConfig?.({ petType: next });
  };

  return (
    <div className="liveprev" ref={rootRef}>
      <div className="liveprev__wallpaper" />
      <div className="liveprev__menubar">
        <span>◉ {name.toUpperCase()}-OS</span>
        <span>Clean · Lock-In · TL;DR · Stash</span>
        <span className="liveprev__clock">
          {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>

      <div
        ref={petRef}
        className="liveprev__pet"
        style={{ left: pos.x, top: pos.y }}
        onDoubleClick={cycleSprite}
        title="drag me · double-click to swap sprite"
      >
        <div className="liveprev__pet-inner">
          <PixelSprite rows={SPRITES[spriteId].rows} className="liveprev__pet-sprite" />
        </div>
        <div className="adopt__nametag">{name}</div>
      </div>

      <div className="liveprev__dock">
        {['▤', '▣', '⌘', '♪', '⚙'].map((g, i) => (
          <span key={i} className="liveprev__dock-icon">{g}</span>
        ))}
      </div>

      <button type="button" className="liveprev__back" onClick={onBack}>← BACK TO LANDING PAGE</button>
      <span className="liveprev__hint">drag the creature · double-click to swap species</span>
    </div>
  );
}
