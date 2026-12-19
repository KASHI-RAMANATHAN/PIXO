// Catalog of PocketPal species, fur colors, cosmetics, room props, wallpapers, and gem packs.

export const SPECIES_CATALOG = [
  { id: 'blob_cat', name: 'Blob-Cat', vibe: 'Round & purry' },
  { id: 'cyber_fox', name: 'Cyber-Fox', vibe: 'Sharp & zoomy' },
  { id: 'pixel_spirit', name: 'Pixel Spirit', vibe: 'Floaty & cozy' },
];

export const FUR_COLORS = [
  { id: 'cream', name: 'Oat Cream', hex: '#F6EADF', cost: 0, currency: 'coins' },
  { id: 'peach', name: 'Soft Peach', hex: '#F4C7B2', cost: 0, currency: 'coins' },
  { id: 'mint', name: 'Matcha Mint', hex: '#B9E2CE', cost: 0, currency: 'coins' },
  { id: 'lavender', name: 'Dream Lavender', hex: '#D2C8F8', cost: 45, currency: 'coins' },
  { id: 'cocoa', name: 'Toasted Cocoa', hex: '#C69D7C', cost: 55, currency: 'coins' },
  { id: 'slate', name: 'Midnight Slate', hex: '#5A6378', cost: 70, currency: 'coins' },
  { id: 'sky', name: 'Cloud Blue', hex: '#B5D9F6', cost: 15, currency: 'gems' },
];

export const SHOP_ITEMS = [
  // Hats
  { id: 'hat_sprout', name: 'Tiny Sprout', category: 'hats', cost: 25, currency: 'coins', desc: 'Classic wholesome head leaf' },
  { id: 'hat_beret', name: 'Studio Beret', category: 'hats', cost: 55, currency: 'coins', desc: 'Cozy café artist vibes' },
  { id: 'hat_bucket', name: 'Cream Bucket Hat', category: 'hats', cost: 65, currency: 'coins', desc: 'Weekend stroll energy' },
  { id: 'hat_wizard', name: 'Starry Wizard Hat', category: 'hats', cost: 120, currency: 'coins', desc: 'Boosts study spellcraft' },
  { id: 'hat_crown', name: 'Pocket Crown', category: 'hats', cost: 35, currency: 'gems', desc: 'Tiny royal gold crown' },

  // Glasses & Headphones
  { id: 'gear_glasses', name: 'Round Glasses', category: 'glasses', cost: 40, currency: 'coins', desc: 'Academic focus aesthetic' },
  { id: 'gear_shades', name: 'Retro Shades', category: 'glasses', cost: 75, currency: 'coins', desc: 'Unbothered cool mode' },
  { id: 'gear_headphones', name: 'Lo-Fi Cans', category: 'glasses', cost: 90, currency: 'coins', desc: 'For deep study sessions' },
  { id: 'gear_starvisor', name: 'Cyber Visor', category: 'glasses', cost: 30, currency: 'gems', desc: 'Neon-mint hacker glint' },

  // Aura Trails
  { id: 'aura_sparkles', name: 'Gold Sparkles', category: 'auras', cost: 85, currency: 'coins', desc: 'Drifting cozy star specks' },
  { id: 'aura_hearts', name: 'Blush Hearts', category: 'auras', cost: 95, currency: 'coins', desc: 'Sweet floating heart glow' },
  { id: 'aura_halo', name: 'Mint Orbit Ring', category: 'auras', cost: 40, currency: 'gems', desc: 'Soft orbiting ambient ring' },

  // Desk Plants
  { id: 'plant_monstera', name: 'Monstera Corner', category: 'room', cost: 45, currency: 'coins', desc: 'Leafy desk upgrade' },
  { id: 'plant_bonsai', name: 'Mini Bonsai', category: 'room', cost: 80, currency: 'coins', desc: 'Calm sculptural silhouette' },
  { id: 'plant_cactus', name: 'Blush Cactus', category: 'room', cost: 35, currency: 'coins', desc: 'Zero-maintenance desk buddy' },

  // Wallpapers
  { id: 'wall_grid', name: 'Blueprint Grid', category: 'wallpapers', cost: 40, currency: 'coins', desc: 'Crisp studio drafting paper' },
  { id: 'wall_matcha', name: 'Matcha Studio', category: 'wallpapers', cost: 70, currency: 'coins', desc: 'Soft sage walls & calm light' },
  { id: 'wall_sunset', name: 'Golden Hour', category: 'wallpapers', cost: 90, currency: 'coins', desc: 'Warm peach sunset glow' },
  { id: 'wall_lavender', name: 'Lavender Cloud', category: 'wallpapers', cost: 25, currency: 'gems', desc: 'Soft pastel twilight walls' },
];

export const GEM_PACKS = [
  { id: 'gems_50', gems: 50, price: '$0.99', label: 'Starter Pouch', bonus: 'Great for 1–2 rare drops' },
  { id: 'gems_150', gems: 150, price: '$2.49', label: 'Cozy Bundle', bonus: 'Most popular · +20% value' },
  { id: 'gems_400', gems: 400, price: '$4.99', label: 'Collector Box', bonus: 'Unlock every seasonal aura' },
];

export function xpNeededForLevel(level) {
  return 100 + (level - 1) * 55;
}

export function getTimeOfDay() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return { period: 'day', greeting: 'Good morning' };
  if (hour >= 12 && hour < 17) return { period: 'day', greeting: 'Good afternoon' };
  if (hour >= 17 && hour < 21) return { period: 'evening', greeting: 'Good evening' };
  return { period: 'night', greeting: 'Cozy late night' };
}

export function getFurHex(furId) {
  return FUR_COLORS.find((f) => f.id === furId)?.hex || '#F6EADF';
}

export function makeReferralCode(name) {
  const clean = String(name || 'PAL').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'PAL';
  return `${clean}-${Math.abs(clean.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)) % 900 + 100}`;
}
