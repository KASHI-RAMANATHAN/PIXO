// Autonomous finite state machine + 2D physics for PocketPal / DeskBuddy.
// Pure JavaScript module designed to be stepped inside a requestAnimationFrame loop.

export const PET_STATES = {
  IDLE: 'idle',
  WANDERING: 'wandering',
  SLEEPING: 'sleeping',
  CURIOUS: 'curious_cursor_follow',
  HAPPY_JUMP: 'happy_jump',
  HUNGRY_GRUMPY: 'hungry_grumpy',
  ZOOMIES: 'zoomies',
  CHASING_BALL: 'chasing_ball',
  STUDYING: 'studying',
  DRAGGING: 'dragging',
  FALLING: 'falling',
};

const GRAVITY = 1250; // px/s^2
const FLOOR_BOUNCE = 0.42;
const WALL_BOUNCE = 0.55;
const AIR_DRAG = 0.99;

export function createPetEngineState(bounds = { width: 640, height: 410 }) {
  return {
    state: PET_STATES.WANDERING,
    stateTimer: 2.2,
    x: bounds.width * 0.14, // walks in on login!
    y: bounds.height - 24,
    vx: 85,
    vy: 0,
    facing: 1,
    targetX: bounds.width * 0.5,
    scaleX: 1,
    scaleY: 1,
    walkPhase: 0,
    boundsWidth: bounds.width,
    boundsHeight: bounds.height,
    floorY: bounds.height - 26,
    minX: 74,
    maxX: Math.max(140, bounds.width - 74),
    pointerX: null,
    pointerY: null,
    pointerActive: false,
    ball: null, // { x, y, vx, vy, active, rot, bounces }
  };
}

export function resizeEngineBounds(sim, width, height) {
  const prevFloor = sim.floorY;
  sim.boundsWidth = Math.max(240, width);
  sim.boundsHeight = Math.max(220, height);
  sim.floorY = sim.boundsHeight - 26;
  sim.minX = 68;
  sim.maxX = Math.max(sim.minX + 40, sim.boundsWidth - 68);
  sim.x = Math.max(sim.minX, Math.min(sim.maxX, sim.x));
  if (Math.abs(sim.y - prevFloor) < 6 || sim.y > sim.floorY) {
    sim.y = sim.floorY;
  }
}

export function transitionState(sim, nextState, duration = 3.0) {
  sim.state = nextState;
  sim.stateTimer = duration;
  if (nextState === PET_STATES.HAPPY_JUMP && sim.y >= sim.floorY - 2) {
    sim.vy = -420;
    sim.scaleX = 0.88;
    sim.scaleY = 1.16;
  } else if (nextState === PET_STATES.ZOOMIES) {
    sim.facing = Math.random() > 0.5 ? 1 : -1;
    sim.vx = sim.facing * 240;
  } else if (nextState === PET_STATES.WANDERING) {
    sim.targetX = sim.minX + Math.random() * (sim.maxX - sim.minX);
  }
}

export function tossBall(sim) {
  const startX = sim.boundsWidth * (Math.random() > 0.5 ? 0.2 : 0.8);
  const startY = sim.boundsHeight * 0.26;
  const dir = startX < sim.boundsWidth / 2 ? 1 : -1;
  sim.ball = {
    x: startX,
    y: startY,
    vx: dir * (240 + Math.random() * 140),
    vy: -220 - Math.random() * 110,
    rot: 0,
    active: true,
    bounces: 0,
    life: 11,
  };
  if (sim.state !== PET_STATES.SLEEPING && sim.state !== PET_STATES.STUDYING) {
    transitionState(sim, PET_STATES.CHASING_BALL, 11);
  }
}

export function stepPetEngine(sim, dtRaw, context = {}) {
  const dt = Math.min(0.05, Math.max(0.001, dtRaw));
  const {
    vitals = { hunger: 80, energy: 80, vibe: 80 },
    lampOff = false,
    isStudying = false,
    onBounce,
    onBallCatch,
    onStateChange,
  } = context;

  const prevState = sim.state;

  // Recover squash & stretch smoothly back toward 1.0
  sim.scaleX += (1 - sim.scaleX) * Math.min(1, dt * 11);
  sim.scaleY += (1 - sim.scaleY) * Math.min(1, dt * 11);

  // Step toy ball physics if active
  if (sim.ball && sim.ball.active) {
    const b = sim.ball;
    b.life -= dt;
    b.vy += GRAVITY * 0.82 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rot += b.vx * dt * 0.9;

    const ballFloor = sim.floorY - 12;
    if (b.y >= ballFloor) {
      b.y = ballFloor;
      if (Math.abs(b.vy) > 65) {
        b.vy = -b.vy * 0.68;
        b.vx *= 0.88;
        b.bounces += 1;
        onBounce?.(0.35);
      } else {
        b.vy = 0;
        b.vx *= 0.96;
      }
    }
    if (b.x < 22) {
      b.x = 22;
      b.vx = Math.abs(b.vx) * 0.78;
    } else if (b.x > sim.boundsWidth - 22) {
      b.x = sim.boundsWidth - 22;
      b.vx = -Math.abs(b.vx) * 0.78;
    }
    if (b.life <= 0) {
      sim.ball = null;
    }
  }

  // While user drags the pet, hold physics
  if (sim.state === PET_STATES.DRAGGING) {
    return sim;
  }

  // Forced high-priority states (lamp off -> sleep, focus timer -> study)
  if (lampOff && sim.state !== PET_STATES.FALLING) {
    sim.state = PET_STATES.SLEEPING;
    const sleepSpot = sim.boundsWidth * 0.72;
    const dx = sleepSpot - sim.x;
    if (Math.abs(dx) > 6) {
      sim.facing = dx > 0 ? 1 : -1;
      sim.x += Math.sign(dx) * Math.min(Math.abs(dx), 95 * dt);
      sim.walkPhase += dt * 7;
    } else {
      sim.vx = 0;
    }
    if (sim.y < sim.floorY) {
      sim.vy += GRAVITY * dt;
      sim.y = Math.min(sim.floorY, sim.y + sim.vy * dt);
    }
    if (prevState !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  if (isStudying && sim.state !== PET_STATES.FALLING && sim.state !== PET_STATES.DRAGGING) {
    sim.state = PET_STATES.STUDYING;
    const deskSpot = Math.max(sim.minX + 18, Math.min(sim.maxX, 152));
    const dx = deskSpot - sim.x;
    if (Math.abs(dx) > 6) {
      sim.facing = dx > 0 ? 1 : -1;
      sim.x += Math.sign(dx) * Math.min(Math.abs(dx), 105 * dt);
      sim.walkPhase += dt * 7;
    } else {
      sim.vx = 0;
      sim.facing = -1;
    }
    if (sim.y < sim.floorY) {
      sim.vy += GRAVITY * dt;
      sim.y = Math.min(sim.floorY, sim.y + sim.vy * dt);
    }
    if (prevState !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  // Gravity & airborne bounce physics
  if (sim.y < sim.floorY || sim.vy < 0 || sim.state === PET_STATES.FALLING) {
    sim.vy += GRAVITY * dt;
    sim.x += sim.vx * dt;
    sim.y += sim.vy * dt;
    sim.vx *= AIR_DRAG;

    if (sim.x <= sim.minX) {
      sim.x = sim.minX;
      sim.vx = Math.abs(sim.vx) * WALL_BOUNCE;
      sim.facing = 1;
    } else if (sim.x >= sim.maxX) {
      sim.x = sim.maxX;
      sim.vx = -Math.abs(sim.vx) * WALL_BOUNCE;
      sim.facing = -1;
    }

    if (sim.y >= sim.floorY) {
      sim.y = sim.floorY;
      if (Math.abs(sim.vy) > 135) {
        const impact = Math.min(1, Math.abs(sim.vy) / 560);
        sim.scaleX = 1 + 0.24 * impact;
        sim.scaleY = 1 - 0.22 * impact;
        sim.vy = -sim.vy * FLOOR_BOUNCE;
        sim.vx *= 0.72;
        onBounce?.(impact);
      } else {
        sim.vy = 0;
        sim.vx *= 0.6;
        if (sim.state === PET_STATES.FALLING || sim.state === PET_STATES.HAPPY_JUMP) {
          transitionState(sim, PET_STATES.IDLE, 1.4);
        }
      }
    }
    if (prevState !== sim.state) onStateChange?.(sim.state);
    return sim;
  }

  // State machine timer & grounded movement
  sim.stateTimer -= dt;

  // Chase active toy ball immediately if awake
  if (sim.ball && sim.ball.active && sim.state !== PET_STATES.CHASING_BALL) {
    transitionState(sim, PET_STATES.CHASING_BALL, 10);
  }

  switch (sim.state) {
    case PET_STATES.CHASING_BALL: {
      if (!sim.ball || !sim.ball.active) {
        transitionState(sim, PET_STATES.HAPPY_JUMP, 1.1);
        break;
      }
      const dx = sim.ball.x - sim.x;
      const dist = Math.abs(dx);
      sim.facing = dx >= 0 ? 1 : -1;
      sim.x += Math.sign(dx) * Math.min(dist, 225 * dt);
      sim.walkPhase += dt * 15;
      if (dist < 42 && sim.ball.y > sim.floorY - 95) {
        // Boop the ball happily!
        sim.ball.vy = -340 - Math.random() * 140;
        sim.ball.vx = sim.facing * (180 + Math.random() * 120);
        sim.ball.life -= 2.2;
        sim.vy = -210;
        sim.scaleX = 0.9;
        sim.scaleY = 1.12;
        onBallCatch?.();
        if (sim.ball.life <= 0) {
          sim.ball = null;
          transitionState(sim, PET_STATES.HAPPY_JUMP, 1.2);
        }
      }
      break;
    }

    case PET_STATES.ZOOMIES: {
      sim.x += sim.vx * dt;
      sim.walkPhase += dt * 18;
      if (sim.x <= sim.minX) {
        sim.x = sim.minX;
        sim.facing = 1;
        sim.vx = 245;
      } else if (sim.x >= sim.maxX) {
        sim.x = sim.maxX;
        sim.facing = -1;
        sim.vx = -245;
      }
      if (Math.random() < dt * 1.4 && sim.y >= sim.floorY - 1) {
        sim.vy = -230;
        sim.scaleX = 0.9;
        sim.scaleY = 1.12;
      }
      if (sim.stateTimer <= 0) {
        sim.vx = 0;
        transitionState(sim, PET_STATES.IDLE, 2.4);
      }
      break;
    }

    case PET_STATES.CURIOUS: {
      if (sim.pointerActive && sim.pointerX !== null) {
        const dx = sim.pointerX - sim.x;
        if (Math.abs(dx) > 12) {
          sim.facing = dx > 0 ? 1 : -1;
          sim.x += Math.sign(dx) * Math.min(Math.abs(dx) - 8, 92 * dt);
          sim.walkPhase += dt * 7;
        }
      }
      if (sim.stateTimer <= 0 || !sim.pointerActive) {
        transitionState(sim, PET_STATES.IDLE, 2.0);
      }
      break;
    }

    case PET_STATES.WANDERING: {
      const dx = sim.targetX - sim.x;
      if (Math.abs(dx) > 8) {
        sim.facing = dx > 0 ? 1 : -1;
        sim.x += Math.sign(dx) * Math.min(Math.abs(dx), 68 * dt);
        sim.walkPhase += dt * 7.5;
      } else {
        transitionState(sim, PET_STATES.IDLE, 2.2 + Math.random() * 2.5);
      }
      if (sim.stateTimer <= 0) {
        transitionState(sim, PET_STATES.IDLE, 2.0 + Math.random() * 2.0);
      }
      break;
    }

    case PET_STATES.SLEEPING: {
      sim.vx = 0;
      if (sim.stateTimer <= 0 && !lampOff) {
        transitionState(sim, PET_STATES.IDLE, 2.0);
      }
      break;
    }

    case PET_STATES.HUNGRY_GRUMPY: {
      sim.vx = 0;
      if (vitals.hunger >= 32 || sim.stateTimer <= 0) {
        transitionState(sim, PET_STATES.IDLE, 1.8);
      }
      break;
    }

    case PET_STATES.STUDYING: {
      transitionState(sim, PET_STATES.IDLE, 2.0);
      break;
    }

    case PET_STATES.IDLE:
    default: {
      sim.vx = 0;
      // Pick next autonomous behavior when idle timer expires
      if (sim.pointerActive && sim.pointerX !== null && Math.random() < dt * 0.45) {
        transitionState(sim, PET_STATES.CURIOUS, 3.2);
        break;
      }
      if (sim.stateTimer <= 0) {
        if (vitals.hunger < 28) {
          transitionState(sim, PET_STATES.HUNGRY_GRUMPY, 4.5);
        } else if (vitals.energy < 22) {
          transitionState(sim, PET_STATES.SLEEPING, 5.5);
        } else {
          const roll = Math.random();
          if (roll < 0.48) {
            transitionState(sim, PET_STATES.WANDERING, 4.2 + Math.random() * 2.4);
          } else if (roll < 0.65 && vitals.vibe > 45) {
            transitionState(sim, PET_STATES.ZOOMIES, 2.8);
          } else if (roll < 0.78) {
            transitionState(sim, PET_STATES.HAPPY_JUMP, 1.2);
          } else if (roll < 0.88 && vitals.energy < 55) {
            transitionState(sim, PET_STATES.SLEEPING, 4.5);
          } else {
            transitionState(sim, PET_STATES.IDLE, 2.2 + Math.random() * 1.8);
          }
        }
      }
      break;
    }
  }

  sim.x = Math.max(sim.minX, Math.min(sim.maxX, sim.x));
  if (prevState !== sim.state) onStateChange?.(sim.state);
  return sim;
}

export function getStateLabel(state) {
  switch (state) {
    case PET_STATES.WANDERING: return 'strolling around';
    case PET_STATES.SLEEPING: return 'snoozing softly';
    case PET_STATES.CURIOUS: return 'watching your cursor';
    case PET_STATES.HAPPY_JUMP: return 'feeling hyped!';
    case PET_STATES.HUNGRY_GRUMPY: return 'hungry & dramatic';
    case PET_STATES.ZOOMIES: return 'got the zoomies!';
    case PET_STATES.CHASING_BALL: return 'chasing the ball';
    case PET_STATES.STUDYING: return 'focus mode active';
    case PET_STATES.DRAGGING: return 'floating in the air';
    case PET_STATES.FALLING: return 'wheee!';
    default: return 'vibing peacefully';
  }
}
