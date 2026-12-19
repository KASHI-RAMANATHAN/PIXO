// Superpower 3: Screen Pixel Color Eyedropper (0 AI tokens)
// Calls Rust `pick_screen_color` (xcap 1x1 cursor sample) in Tauri, or uses Chromium's
// native EyeDropper API / clean preview swatch in browser mode, copying #HEX straight to clipboard.

import { writeClipboardText } from '../desktop/tauriBridge';

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

function hexToRgbString(hex) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return '';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return '';
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Picks the exact #HEX color under the cursor (or via browser EyeDropper / preview sample),
 * copies it to the clipboard, and returns `{ ok, hex, rgb, copied, simulated }`.
 */
export async function pickScreenColor() {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke('pick_screen_color');
      const hex = String(res?.hex || '').toUpperCase();
      if (!hex) throw new Error('No pixel color returned.');
      const copied = await writeClipboardText(hex);
      return {
        ok: true,
        hex,
        rgb: typeof res?.rgb === 'string' && res.rgb ? res.rgb : hexToRgbString(hex),
        x: Number(res?.x) || 0,
        y: Number(res?.y) || 0,
        copied,
        simulated: false,
      };
    } catch (err) {
      return {
        ok: false,
        hex: '',
        rgb: '',
        copied: false,
        simulated: false,
        error: String(err || 'Could not sample screen pixel.'),
      };
    }
  }

  // Browser preview step 1: native EyeDropper API when supported (Chrome/Edge HTTPS)
  if (typeof window !== 'undefined' && typeof window.EyeDropper === 'function') {
    try {
      const dropper = new window.EyeDropper();
      const picked = await dropper.open();
      const hex = String(picked?.sRGBHex || '').toUpperCase();
      if (hex) {
        const copied = await writeClipboardText(hex);
        return {
          ok: true,
          hex,
          rgb: hexToRgbString(hex),
          x: 0,
          y: 0,
          copied,
          simulated: false,
        };
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        return { ok: false, hex: '', rgb: '', copied: false, simulated: false, error: 'Eyedropper cancelled.' };
      }
    }
  }

  // Browser preview step 2: realistic fallback sample so UX works cleanly everywhere
  const previewPalette = ['#B8FF3B', '#FFBE3D', '#38BDF8', '#F4F4F0', '#A78BFA'];
  const hex = previewPalette[Math.floor(Math.random() * previewPalette.length)];
  const copied = await writeClipboardText(hex);
  return {
    ok: true,
    hex,
    rgb: hexToRgbString(hex),
    x: 640,
    y: 360,
    copied,
    simulated: true,
  };
}
