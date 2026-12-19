// 60fps 2D physics & desktop pet state machine.
// Lands cleanly on the bottom taskbar/dock edge with gravity, drag, throw, and vibe-mirroring states.

export const DESKTOP_STATES = {
  IDLE: 'idle',
  WALK: 'walk',
  SLEEP: 'sleep',
  CODING: 'coding',
  LISTENING: 'listening',
  DESIGN: 'design',
  EATING: 'eating',
  BOSS_FIGHT: 'boss_fight',
  DRAGGED: 'dragged',
};

const GRAVITY = 1480; // px/s^2
const FLOOR_RESTITUTION = 0.38;
const WALL_RESTITUTION = 0.52;
const AIR_DAMPING = 0.992;

export function isLateNightHour(date = new Date()) {
  const h = date.getHours();
  return h >= 0 && h < 4;
}

export function createDesktopSim(width, height, taskbarHeight = 52) {
  const floorY = Math.max(180, height - taskbarHeight);
  return {
    width,
    height,
    taskbarHeight,
    floorY,
    minX: 64,
    maxX: Math.max(140, width - 64),
    // Start slightly above center so the pet visibly drops onto the taskbar on launch!
    x: Math.max(120, Math.min(width - 120, width * 0.62)),
    y: Math.max(60, floorY - 260),
    vx: 0,
    vy: 0,
    facing: -1,
    scaleX: 1,
    scaleY: 1,
    walkPhase: 0,
    state: DESKTOP_STATES.IDLE,
    stateTimer: 2.2,
    eatTimer: 0,
    targetX: width * 0.4,
    isGrounded: false,
    manualSleep: false,
    appCategory: 'neutral', // 'neutral' | 'coding' | 'listening' | 'design'
  };
}

export function updateSimBounds(sim, width, height, taskbarHeight = 52) {
  const wasGrounded = sim.isGrounded || Math.abs(sim.y - sim.floorY) < 6;
  sim.width = Math.max(320, width);
  sim.height = Math.max(260, height);
  sim.taskbarHeight = taskbarHeight;
  sim.floorY = sim.height - taskbarHeight;
  sim.minX = 64;
  sim.maxX = Math.max(sim.minX + 60, sim.width - 64);
  sim.x = Math.max(sim.minX, Math.min(sim.maxX, sim.x));
  if (wasGrounded || sim.y > sim.floorY) {
    sim.y = sim.floorY;
    sim.vy = 0;
    sim.isGrounded = true;
  }
}

export function triggerEat(sim, duration = 1.65) {
  sim.eatTimer = duration;
  sim.state = DESKTOP_STATES.EATING;
  sim.vy = Math.min(sim.vy, -190);
  sim.isGrounded = false;
  sim.scaleX = 1.12;
  sim.scaleY = 0.88;
}

export function stepDesktopSim(sim, rawDt, options = {}) {
  const dt = Math.min(0.045, Math.max(0.001, rawDt));
  const {
    paused = false,
    bossActive = false,
    lateNight = false,
    onBounce,
    onStateChange,
  } = options;

  if (paused) return sim;

  const prev = sim.state;

  // Smooth squash & stretch recovery
  sim.scaleX += (1 - sim.scaleX) * Math.min(1, dt * 12);
  sim.scaleY += (1 - sim.scaleY) * Math.min(1, dt * 12);

  if (sim.state === DESKTOP_STATES.DRAGGED) {
    sim.isGrounded = false;
    return sim;
  }

  // Gravity & throw bounce physics
  if (!sim.isGrounded || sim.y < sim.floorY || sim.vy < -2) {
    sim.vy += GRAVITY * dt;
    sim.x += sim.vx * dt;
    sim.y += sim.vy * dt;
    sim.vx *= AIR_DAMPING;

    if (sim.x <= sim.minX) {
      sim.x = sim.minX;
      sim.vx = Math.abs(sim.vx) * WALL_RESTITUTION;
      sim.facing = 1;
    } else if (sim.x >= sim.maxX) {
      sim.x = sim.maxX;
      sim.vx = -Math.abs(sim.vx) * WALL_RESTITUTION;
      sim.facing = -1;
    }

    if (sim.y >= sim.floorY) {
      sim.y = sim.floorY;
      if (Math.abs(sim.vy) > 120) {
        const impact = Math.min(1, Math.abs(sim.vy) / 680);
        sim.scaleX = 1 + 0.25 * impact;
        sim.scaleY = 1 - 0.22 * impact;
        sim.vy = -sim.vy * FLOOR_RESTITUTION;
        sim.vx *= 0.72;
        onBounce?.(impact);
      } else {
        sim.vy = 0;
        sim.vx *= 0.65;
        sim.isGrounded = true;
      }
    }
  } else {
    sim.vx *= Math.pow(0.08, dt);
  }

  // Determine active priority state
  if (sim.eatTimer > 0) {
    sim.eatTimer -= dt;
    sim.state = DESKTOP_STATES.EATING;
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  if (bossActive) {
    sim.state = DESKTOP_STATES.BOSS_FIGHT;
    // Stay centered-ish near the boss
    const arenaX = Math.max(sim.minX + 60, Math.min(sim.maxX - 90, sim.width * 0.44));
    const dx = arenaX - sim.x;
    if (sim.isGrounded && Math.abs(dx) > 18) {
      sim.facing = dx > 0 ? 1 : -1;
      sim.x += Math.sign(dx) * Math.min(Math.abs(dx), 95 * dt);
      sim.walkPhase += dt * 8;
    } else {
      sim.facing = 1;
    }
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  if (sim.manualSleep || lateNight) {
    sim.state = DESKTOP_STATES.SLEEP;
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  // Active-App Vibe Mirroring takes over gently on the taskbar
  if (sim.appCategory === 'coding') {
    sim.state = DESKTOP_STATES.CODING;
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }
  if (sim.appCategory === 'design') {
    sim.state = DESKTOP_STATES.DESIGN;
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }
  if (sim.appCategory === 'listening') {
    sim.state = DESKTOP_STATES.LISTENING;
    if (prev !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  // Autonomous idle <-> walk strolling along the taskbar/dock
  sim.stateTimer -= dt;
  if (sim.isGrounded) {
    if (sim.state === DESKTOP_STATES.WALK) {
      const dx = sim.targetX - sim.x;
      if (Math.abs(dx) > 8) {
        sim.facing = dx > 0 ? 1 : -1;
        sim.x += Math.sign(dx) * Math.min(Math.abs(dx), 74 * dt);
        sim.walkPhase += dt * 8.5;
      } else {
        sim.state = DESKTOP_STATES.IDLE;
        sim.stateTimer = 2.6 + Math.random() * 2.8;
      }
      if (sim.stateTimer <= 0) {
        sim.state = DESKTOP_STATES.IDLE;
        sim.stateTimer = 2.4 + Math.random() * 2.6;
      }
    } else {
      sim.state = DESKTOP_STATES.IDLE;
      if (sim.stateTimer <= 0) {
        sim.targetX = sim.minX + Math.random() * (sim.maxX - sim.minX);
        sim.state = DESKTOP_STATES.WALK;
        sim.stateTimer = 4.2 + Math.random() * 2.5;
      }
    }
  }

  sim.x = Math.max(sim.minX, Math.min(sim.maxX, sim.x));
  if (prev !== sim.state) onStateChange?.(sim.state);
  return sim;
}

export function getDesktopStateCaption(state) {
  switch (state) {
    case DESKTOP_STATES.CODING: return 'coding mode';
    case DESKTOP_STATES.LISTENING: return 'jamming';
    case DESKTOP_STATES.DESIGN: return 'designing';
    case DESKTOP_STATES.SLEEP: return 'sleeping';
    case DESKTOP_STATES.EATING: return 'nom nom!';
    case DESKTOP_STATES.BOSS_FIGHT: return 'focus boss';
    case DESKTOP_STATES.DRAGGED: return 'whoa!';
    case DESKTOP_STATES.WALK: return 'patrolling';
    default: return 'chilling';
  }
}
