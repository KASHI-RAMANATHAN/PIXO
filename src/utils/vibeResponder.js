// Personality-driven speech bubble formatter routed through the active vibe setting:
// - bestie : warm, lowercase, supportive
// - hype   : energetic, playful, all-caps punch
// - silent : ultra-minimal 2-4 word confirmations

function safeCount(n) {
  const num = Number(n);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
}

function formatBestie(event, data) {
  switch (event) {
    case 'greeting': {
      const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent);
      return `hey bestie, ${data.petName || 'bit'} is up. click me or hit ${isMac ? 'cmd+shift+p' : 'ctrl+shift+p'}`;
    }
    case 'panic_clean_done': {
      const n = safeCount(data.count);
      if (n === 0) return 'your downloads & desktop are already spotless tbh.';
      return `swept ${n} messy file${n === 1 ? '' : 's'} into folders. drink some water btw`;
    }
    case 'panic_clean_preview':
      return 'preview mode: in the desktop app i sweep downloads & desktop into dated folders with undo.';
    case 'panic_clean_undo': {
      const n = safeCount(data.count);
      return n > 0
        ? `put all ${n} file${n === 1 ? '' : 's'} right back where they were.`
        : 'undid the last sweep, all back to normal.';
    }
    case 'locked_in_start':
      return `locked in for ${safeCount(data.minutes) || 25}m. brown noise is on, we got this.`;
    case 'locked_in_stop':
      return 'focus pause saved. stretch your shoulders for a sec.';
    case 'locked_in_complete':
      return `you actually finished the whole ${safeCount(data.minutes) || 25}m streak. proud of you fr.`;
    case 'tldr_empty':
      return 'copy some text first and i’ll turn it into 3 easy bullets.';
    case 'tldr_done':
      return 'read that wall of text so you didn’t have to.';
    case 'vibe_sync_on':
      return data.track
        ? `vibing with "${data.track}" + soft ${data.audioLabel || 'rain'} layer.`
        : `soft ${data.audioLabel || 'rain'} is playing now. cozy mode engaged.`;
    case 'vibe_sync_off':
      return 'turned off the background audio. nice and quiet.';
    case 'stash_added':
      return `tucked that [${data.tag || 'Note'}] safely in my pocket.`;
    case 'copied':
      return 'copied to your clipboard, ready to paste.';
    case 'dev_action_done':
      return `${data.label || 'done'} — clipboard is freshly cleaned.`;
    case 'error':
      return String(data.message || 'something glitched a little. try again in a sec?').toLowerCase();
    case 'pet_switched':
      return `hey, i’m ${data.petName || 'your buddy'}. settling right onto your dock.`;
    default:
      return String(data.message || 'all set!').toLowerCase();
  }
}

function formatHype(event, data) {
  switch (event) {
    case 'greeting':
      return `${(data.petName || 'BIT').toUpperCase()} HAS ENTERED THE DESKTOP. LET’S COOK.`;
    case 'panic_clean_done': {
      const n = safeCount(data.count);
      if (n === 0) return 'DESKTOP ALREADY FLAWLESS. ZERO CLUTTER DETECTED.';
      return `${n} FILE${n === 1 ? '' : 'S'} OBLITERATED. DESKTOP IS IMMACULATE.`;
    }
    case 'panic_clean_preview':
      return 'PREVIEW MODE: DESKTOP APP AUTO-SWEEPS & LETS YOU UNDO IN ONE CLICK!';
    case 'panic_clean_undo': {
      const n = safeCount(data.count);
      return n > 0
        ? `BOOM! ${n} FILE${n === 1 ? '' : 'S'} TELEPORTED RIGHT BACK.`
        : 'CLEANUP REVERSED. TIME TRAVEL COMPLETE.';
    }
    case 'locked_in_start':
      return `LOCKED IN MODE ACTIVATED (${safeCount(data.minutes) || 25}M). NO DISTRACTIONS ALLOWED.`;
    case 'locked_in_stop':
      return 'TIMER PAUSED. RECHARGE & JUMP BACK IN.';
    case 'locked_in_complete':
      return `${safeCount(data.minutes) || 25}-MINUTE STREAK CRUSHED. LEGENDARY FOCUS.`;
    case 'tldr_empty':
      return 'CLIPBOARD EMPTY! COPY SOMETHING & I’LL SPEED-READ IT.';
    case 'tldr_done':
      return 'WALL OF TEXT DESTROYED. 3 BULLETS DELIVERED.';
    case 'vibe_sync_on':
      return data.track
        ? `NOW SYNCED WITH "${data.track.toUpperCase()}" + ${(data.audioLabel || 'RAIN').toUpperCase()}!`
        : `${(data.audioLabel || 'RAIN').toUpperCase()} SOUNDTRACK ENGAGED!`;
    case 'vibe_sync_off':
      return 'BACKGROUND AUDIO MUTED. SILENCE MODE.';
    case 'stash_added':
      return `[${(data.tag || 'NOTE').toUpperCase()}] CHOMPED & STASHED!`;
    case 'copied':
      return 'COPIED! READY TO PASTE.';
    case 'dev_action_done':
      return `${(data.label || 'TASK').toUpperCase()} CRUSHED!`;
    case 'error':
      return String(data.message || 'WHOOPS, HIT A SNAG. TRY AGAIN!').toUpperCase();
    case 'pet_switched':
      return `${(data.petName || 'SQUAD').toUpperCase()} IS READY FOR ACTION!`;
    default:
      return String(data.message || 'DONE!').toUpperCase();
  }
}

function formatSilent(event, data) {
  switch (event) {
    case 'greeting':
      return `${data.petName || 'Bit'} ready.`;
    case 'panic_clean_done': {
      const n = safeCount(data.count);
      return n === 0 ? 'Already clean.' : `${n} file${n === 1 ? '' : 's'} organized.`;
    }
    case 'panic_clean_preview':
      return 'Simulated clean.';
    case 'panic_clean_undo':
      return 'Cleanup undone.';
    case 'locked_in_start':
      return `Focus ${safeCount(data.minutes) || 25}m started.`;
    case 'locked_in_stop':
      return 'Focus paused.';
    case 'locked_in_complete':
      return 'Focus complete.';
    case 'tldr_empty':
      return 'Clipboard empty.';
    case 'tldr_done':
      return 'Summary ready.';
    case 'vibe_sync_on':
      return 'Audio on.';
    case 'vibe_sync_off':
      return 'Audio off.';
    case 'stash_added':
      return `Stashed [${data.tag || 'Note'}].`;
    case 'copied':
      return 'Copied.';
    case 'dev_action_done':
      return `${data.label || 'Done'}.`;
    case 'error':
      return 'Action failed.';
    case 'pet_switched':
      return `${data.petName || 'Pet'} active.`;
    default:
      return 'Done.';
  }
}

export function formatVibeMessage(vibe, event, data = {}) {
  switch (vibe) {
    case 'hype':
      return formatHype(event, data);
    case 'silent':
      return formatSilent(event, data);
    case 'bestie':
    default:
      return formatBestie(event, data);
  }
}

export function formatVibeHeadline(vibe, fallbackTitle, shortTitle) {
  if (vibe === 'silent') return shortTitle || fallbackTitle;
  if (vibe === 'hype') return String(fallbackTitle || 'DONE').toUpperCase();
  return String(fallbackTitle || 'done').toLowerCase();
}
