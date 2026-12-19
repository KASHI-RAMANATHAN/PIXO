import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { getFurHex, makeReferralCode } from '../lib/catalog';
import { soundSynth } from '../engine/soundSynth';

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawPetOnCanvas(ctx, pet, cx, cy, scale) {
  const fill = getFurHex(pet.furColor);
  const stroke = '#1A1917';
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Soft aura
  if (pet.equippedAura === 'aura_halo') {
    ctx.strokeStyle = '#4ADE80';
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 14]);
    ctx.beginPath();
    ctx.arc(0, 0, 102, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Ground shadow
  ctx.fillStyle = 'rgba(26, 25, 23, 0.12)';
  ctx.beginPath();
  ctx.ellipse(0, 82, 68, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ears
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 5;
  if (pet.species === 'cyber_fox') {
    ctx.beginPath();
    ctx.moveTo(-58, -32);
    ctx.lineTo(-76, -98);
    ctx.lineTo(-18, -56);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(58, -32);
    ctx.lineTo(76, -98);
    ctx.lineTo(18, -56);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (pet.species === 'blob_cat') {
    ctx.beginPath();
    ctx.moveTo(-60, -24);
    ctx.quadraticCurveTo(-68, -82, -24, -52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(60, -24);
    ctx.quadraticCurveTo(68, -82, 24, -52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Body
  ctx.fillStyle = fill;
  drawRoundedRect(ctx, -74, -58, 148, 134, pet.species === 'pixel_spirit' ? 42 : 66);
  ctx.fill();
  ctx.stroke();

  // Belly patch
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.beginPath();
  ctx.ellipse(0, 40, 46, 28, 0, 0, Math.PI * 2);
  ctx.fill();

  // Cheeks
  ctx.fillStyle = 'rgba(244,166,166,0.75)';
  ctx.beginPath();
  ctx.ellipse(-46, 10, 14, 9, 0, 0, Math.PI * 2);
  ctx.ellipse(46, 10, 14, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Happy eyes
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-28, -4, 12, Math.PI, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(28, -4, 12, Math.PI, 0);
  ctx.stroke();

  // Smile
  ctx.beginPath();
  ctx.arc(0, 12, 12, 0.2, Math.PI - 0.2);
  ctx.stroke();

  // Hat
  if (pet.equippedHat === 'hat_beret') {
    ctx.fillStyle = '#2D6A4F';
    ctx.beginPath();
    ctx.ellipse(0, -64, 58, 20, -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (pet.equippedHat === 'hat_crown') {
    ctx.fillStyle = '#FBBF24';
    ctx.beginPath();
    ctx.moveTo(-42, -56);
    ctx.lineTo(-36, -98);
    ctx.lineTo(-14, -74);
    ctx.lineTo(0, -104);
    ctx.lineTo(14, -74);
    ctx.lineTo(36, -98);
    ctx.lineTo(42, -56);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (pet.equippedHat === 'hat_sprout') {
    ctx.strokeStyle = '#2D6A4F';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, -58);
    ctx.quadraticCurveTo(-4, -84, -14, -92);
    ctx.stroke();
    ctx.fillStyle = '#4ADE80';
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(-18, -86, 20, 11, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(16, -82, 18, 10, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Headphones
  if (pet.equippedGlasses === 'gear_headphones') {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, -10, 82, Math.PI * 1.05, -0.05);
    ctx.stroke();
    ctx.fillStyle = '#2D6A4F';
    ctx.lineWidth = 5;
    drawRoundedRect(ctx, -90, -28, 22, 46, 10);
    ctx.fill();
    ctx.stroke();
    drawRoundedRect(ctx, 68, -28, 22, 46, 10);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

export function ShareCardModal({ pet, theme, onClose }) {
  const canvasRef = useRef(null);
  const [format, setFormat] = useState('story'); // 'story' (9:16) | 'square' (1:1)
  const [copied, setCopied] = useState(false);

  const referralCode = makeReferralCode(pet.name);
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://pocketpal.app';
  const inviteLink = `${baseUrl}/?ref=${referralCode}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const isStory = format === 'story';
    const w = isStory ? 720 : 800;
    const h = isStory ? 1280 : 800;
    canvas.width = w;
    canvas.height = h;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isDark = theme === 'midnight';
    const bg = isDark ? '#09090B' : '#F7F4EF';
    const cardBg = isDark ? '#121216' : '#FFFDF9';
    const ink = isDark ? '#F4F4F5' : '#1A1917';
    const muted = isDark ? '#B4B4BE' : '#5B574F';
    const accent = isDark ? '#4ADE80' : '#2D6A4F';
    const border = isDark ? '#323242' : '#1A1917';

    // Outer background
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle accent top strip
    ctx.fillStyle = isDark ? '#16241B' : '#E1EFE6';
    ctx.fillRect(0, 0, w, isStory ? 260 : 120);

    // Brand header
    ctx.fillStyle = accent;
    ctx.font = '700 28px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('POCKETPAL · DESKBUDDY', w / 2, isStory ? 110 : 72);

    // Polaroid card frame
    const padX = isStory ? 72 : 90;
    const frameTop = isStory ? 190 : 120;
    const frameW = w - padX * 2;
    const frameH = isStory ? 820 : 540;

    ctx.fillStyle = cardBg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 4;
    drawRoundedRect(ctx, padX, frameTop, frameW, frameH, 32);
    ctx.fill();
    ctx.stroke();

    // Pet art zone
    ctx.fillStyle = isDark ? '#1B1B24' : '#EFE8DC';
    drawRoundedRect(ctx, padX + 36, frameTop + 36, frameW - 72, isStory ? 480 : 310, 22);
    ctx.fill();

    drawPetOnCanvas(ctx, pet, w / 2, frameTop + (isStory ? 305 : 210), isStory ? 1.55 : 1.15);

    // Pet name & stats inside polaroid
    ctx.fillStyle = ink;
    ctx.font = `800 ${isStory ? 60 : 44}px system-ui, sans-serif`;
    ctx.fillText(pet.name, w / 2, frameTop + (isStory ? 610 : 412));

    ctx.fillStyle = muted;
    ctx.font = `600 ${isStory ? 28 : 22}px ui-monospace, monospace`;
    ctx.fillText(
      `LV.${pet.level}  ·  ${pet.streakDays}-DAY STREAK  ·  ${Math.round(pet.vibe)}% VIBE`,
      w / 2,
      frameTop + (isStory ? 668 : 458)
    );

    ctx.fillStyle = accent;
    ctx.font = `700 ${isStory ? 26 : 20}px system-ui, sans-serif`;
    ctx.fillText(
      pet.vibe >= 75 ? 'Feeling cozy & locked in' : pet.hunger < 35 ? 'Needs snacks immediately' : 'Vibing on the desk',
      w / 2,
      frameTop + (isStory ? 730 : 500)
    );

    // Bottom Viral Invite Footer
    ctx.fillStyle = ink;
    ctx.font = `700 ${isStory ? 34 : 26}px system-ui, sans-serif`;
    ctx.fillText('Adopt a twin pet with me', w / 2, isStory ? 1110 : 722);

    ctx.fillStyle = muted;
    ctx.font = `600 ${isStory ? 22 : 18}px ui-monospace, monospace`;
    ctx.fillText(inviteLink.replace(/^https?:\/\//, ''), w / 2, isStory ? 1160 : 758);
  }, [pet, theme, format, inviteLink]);

  function handleDownload() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    soundSynth.playCoin();
    const link = document.createElement('a');
    link.download = `pocketpal-${pet.name.toLowerCase().replace(/[^a-z0-9]/g, '')}-${format}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(`Adopt a twin pet with me on PocketPal: ${inviteLink}`);
      soundSynth.playBoopChirp();
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Share Pet Card">
      <div className="modal-sheet modal-sheet-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Shareable Pet Card</h2>
            <p className="muted-text">Ready for IG Stories, TikTok, or X</p>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close share card">
            <X size={16} />
          </button>
        </div>

        <div className="tab-bar">
          <button
            type="button"
            className={`tab-btn ${format === 'story' ? 'is-active' : ''}`}
            onClick={() => setFormat('story')}
          >
            Story 9:16
          </button>
          <button
            type="button"
            className={`tab-btn ${format === 'square' ? 'is-active' : ''}`}
            onClick={() => setFormat('square')}
          >
            Polaroid 1:1
          </button>
        </div>

        <div className="share-preview-wrap">
          <canvas ref={canvasRef} className="share-canvas-preview" />
        </div>

        <div className="referral-row">
          <input type="text" readOnly value={inviteLink} className="input mono" aria-label="Referral link" />
          <button type="button" className="btn" onClick={handleCopyLink}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        <button type="button" className="btn btn-primary" onClick={handleDownload}>
          <Download size={15} />
          Download PNG Card
        </button>
      </div>
    </div>
  );
}
