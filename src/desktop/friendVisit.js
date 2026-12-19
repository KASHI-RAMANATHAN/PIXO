// WebSocket client module for Screen-Edge "Friend Visit" using 6-character room codes.
// Incoming payloads are strictly validated before rendering.

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ALLOWED_SPECIES = new Set(['blob_cat', 'cyber_fox', 'pixel_spirit']);

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function sanitizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

function isSafeWsUrl(raw) {
  try {
    const parsed = new URL(String(raw || '').trim());
    return parsed.protocol === 'wss:' || parsed.protocol === 'ws:';
  } catch {
    return false;
  }
}

export function sanitizeVisitPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || 'Buddy').trim().slice(0, 20) || 'Buddy';
  const note = String(raw.note || 'Dropped by to say hi!').trim().slice(0, 80);
  const species = ALLOWED_SPECIES.has(raw.species) ? raw.species : 'blob_cat';
  const furColor = /^[a-z_]{1,20}$/.test(String(raw.furColor || '')) ? String(raw.furColor) : 'lavender';
  return {
    id: `visit_${Date.now()}`,
    name,
    note,
    species,
    furColor,
    durationMs: 20000,
  };
}

export class FriendVisitClient {
  constructor({ onVisit, onStatus }) {
    this.ws = null;
    this.roomCode = '';
    this.onVisit = onVisit;
    this.onStatus = onStatus;
  }

  connect(relayUrl, roomCode) {
    this.disconnect();
    const cleanCode = sanitizeRoomCode(roomCode);
    if (cleanCode.length !== 6) {
      this.onStatus?.('error', 'Room code must be 6 characters.');
      return false;
    }
    if (!isSafeWsUrl(relayUrl)) {
      this.onStatus?.('error', 'Relay URL must start with ws:// or wss://');
      return false;
    }

    this.roomCode = cleanCode;
    this.onStatus?.('connecting', `Joining room ${cleanCode}...`);

    try {
      const url = new URL(relayUrl);
      url.searchParams.set('room', cleanCode);
      const ws = new WebSocket(url.toString());
      this.ws = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join', room: cleanCode }));
        this.onStatus?.('connected', `Paired to room ${cleanCode}`);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data || '{}'));
          if (data?.type === 'friend_visit') {
            const safe = sanitizeVisitPayload(data);
            if (safe) this.onVisit?.(safe);
          }
        } catch {
          // Ignore malformed relay frames
        }
      };

      ws.onerror = () => {
        this.onStatus?.('error', 'Could not reach WebSocket relay.');
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.onStatus?.('idle', 'Disconnected');
        }
      };
      return true;
    } catch {
      this.onStatus?.('error', 'Invalid WebSocket relay URL.');
      return false;
    }
  }

  sendVisit({ name, note, species, furColor }) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    const payload = sanitizeVisitPayload({ name, note, species, furColor });
    this.ws.send(JSON.stringify({ type: 'friend_visit', room: this.roomCode, ...payload }));
    return true;
  }

  disconnect() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.onStatus?.('idle', 'Offline');
  }
}

export function createDemoFriendVisit(note = 'Hydrate & ship it!') {
  const pals = [
    { name: 'Yuzu', species: 'cyber_fox', furColor: 'peach' },
    { name: 'Taro', species: 'pixel_spirit', furColor: 'lavender' },
    { name: 'Matcha', species: 'blob_cat', furColor: 'mint' },
  ];
  const pick = pals[Math.floor(Math.random() * pals.length)];
  return sanitizeVisitPayload({ ...pick, note });
}
