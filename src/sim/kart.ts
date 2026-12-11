// Arcade kart physics. Forward is (cos h, sin h) in x,z; steering +1 turns right (h grows).
// The same code drives the player's own kart in the page and the CPU karts on the server.

import { charById } from './characters';
import { approach, clamp, wrapAngle } from './math';
import { SHOULDER, type Track } from './track';
import type { ArenaDef, SurfaceKind } from './tracks';

export type SpeedClass = 'mild' | 'crispy' | 'extra';
export const SPEED_CLASSES: SpeedClass[] = ['mild', 'crispy', 'extra'];
export const SPEED_CLASS_MUL: Record<SpeedClass, number> = { mild: 0.88, crispy: 1.0, extra: 1.16 };

export interface Input {
  throttle: number; // -1 brake/reverse .. 1 gas
  steer: number; // -1 left .. 1 right
  drift: boolean; // held
  boostTap?: boolean; // edge-triggered CTR drift-boost chain tap
}

export const NO_INPUT: Input = { throttle: 0, steer: 0, drift: false };

/** Drift charge needed for each spark tier, and how long each tier's boost lasts. */
export const DRIFT_TIERS = [0, 0.75, 1.6, 2.6];
export const DRIFT_BOOST = [0, 0.6, 1.3, 2.1];
export const GRAVITY = 30;
/** Seconds tucked in behind another kart before the slipstream boost fires. */
export const DRAFT_TIME = 1.4;

/**
 * How each road surface changes the driving. `grip` is how fast the direction of travel swings
 * round to where the nose points (1/s); Infinity means the kart goes where it points.
 */
export interface SurfacePhysics {
  grip: number;
  maxSlip: number; // most the nose can lead the direction of travel (radians)
  accel: number; // multipliers on gas, brakes, coasting and spin-out drag
  brake: number;
  coast: number;
  spinDrag: number;
  scrub: number; // speed lost per second at full sideways slide (m/s^2)
  driftCharge: number; // multiplier on drift charge
}

export const FIRE_MUL = [1, 1.3, 1.38, 1.48] as const;

export const SURFACES: Record<SurfaceKind, SurfacePhysics> = {
  road: { grip: Infinity, maxSlip: 0, accel: 1, brake: 1, coast: 1, spinDrag: 1, scrub: 0, driftCharge: 1 },
  ice: { grip: 2.2, maxSlip: 0.75, accel: 0.7, brake: 0.45, coast: 0.4, spinDrag: 0.5, scrub: 4, driftCharge: 1.25 },
  belt: { grip: Infinity, maxSlip: 0, accel: 1.05, brake: 1, coast: 0.9, spinDrag: 1, scrub: 0, driftCharge: 1.15 },
  griddle: { grip: 5.5, maxSlip: 0.35, accel: 1.12, brake: 0.85, coast: 0.8, spinDrag: 0.85, scrub: 1.5, driftCharge: 1.35 },
};

export interface Kart {
  id: string;
  char: string;
  x: number;
  y: number;
  z: number;
  h: number;
  speed: number;
  vy: number;
  air: boolean;
  si: number; // last track sample (search hint)
  steerVis: number; // smoothed steer for the wheels
  driftHeld: boolean;
  drift: number; // -1, 0, 1
  driftT: number; // charge
  tier: number; // 0..3 sparks showing
  boostT: number;
  boostMul: number;
  spinT: number;
  invulnT: number;
  shieldT: number;
  slowT: number;
  slickT: number;
  blindT: number;
  sugarT: number; // Sugar Rush: rams spin people out
  fireT: number; // Ghost Pepper: dropping flames
  grapT: number; // Gummy Grapple pull
  grapX: number;
  grapZ: number;
  rampAir: boolean; // airborne off a ramp, tricks allowed
  trick: boolean;
  fallT: number; // > 0 while falling into something and being fished out
  safeS: number; // last distance along the lap on solid road
  wrongT: number;
  draftT: number; // time spent in someone's slipstream
  // Race progress
  lap: number;
  mask: number; // sectors visited this lap (4 bits)
  s: number;
  lat: number;
  finished: boolean;
  finishTime: number;
  t: number; // own clock, for wobble
  mul: number; // top-speed multiplier (CPU skill and catch-up)
  speedMul: number; // speed class multiplier (mild / crispy / extra)
  fireLevel: 0 | 1 | 2 | 3; // 0 none, 1 Flame, 2 Super Flame, 3 Hyper Flame (blue fire)
  driftChain: number; // 0..3 CTR chain boosts fired in the current drift
  sprinkles: number; // 0..10 Crunch Sprinkles held
  trickT: number; // midair trick flip animation timer
  toppings: number; // remaining toppings in Topping Battle mode
  kos: number; // knockouts in Topping Battle mode
  // Not in snapshots: only meaningful for karts stepped here (your own, and CPUs on the server).
  slip: number; // how far the nose leads the direction of travel (radians); 0 off ice
  surface: SurfaceKind; // what the kart was driving on last step
}

export type KartEvent =
  | { k: 'mt'; tier: number } // drift boost fired
  | { k: 'chain'; tier: number; chain: number; perfect: boolean; fire: number } // CTR chain boost
  | { k: 'tier'; tier: number } // sparks changed color
  | { k: 'hop' }
  | { k: 'land' }
  | { k: 'trick' }
  | { k: 'wall'; power: number }
  | { k: 'fall' }
  | { k: 'respawn' }
  | { k: 'pad' }
  | { k: 'superpad' }
  | { k: 'draft' } // slipstream boost fired
  | { k: 'ramp' }
  | { k: 'stall' }
  | { k: 'lap'; lap: number };

export function newKart(id: string, char: string): Kart {
  return {
    id, char, x: 0, y: 0, z: 0, h: 0, speed: 0, vy: 0, air: false, si: -1, steerVis: 0,
    driftHeld: false, drift: 0, driftT: 0, tier: 0, boostT: 0, boostMul: 1.3,
    spinT: 0, invulnT: 0, shieldT: 0, slowT: 0, slickT: 0, blindT: 0, sugarT: 0, fireT: 0,
    grapT: 0, grapX: 0, grapZ: 0, rampAir: false, trick: false, fallT: 0, safeS: 0, wrongT: 0, draftT: 0,
    lap: 0, mask: 15, s: 0, lat: 0, finished: false, finishTime: 0, t: 0, mul: 1,
    speedMul: 1, fireLevel: 0, driftChain: 0, sprinkles: 0, trickT: 0, toppings: 0, kos: 0,
    slip: 0, surface: 'road',
  };
}

export interface Stats {
  max: number;
  accel: number;
  turn: number;
  weight: number;
}

export function statsFor(char: string): Stats {
  const c = charById(char);
  return {
    max: 26 + (c.speed - 3) * 0.32,
    accel: 15 + (c.accel - 3) * 3.5,
    turn: 1.95 + (c.handling - 3) * 0.2,
    weight: 1 + (c.weight - 3) * 0.2,
  };
}

/** Place a kart on the grid: slot 0 is pole position. */
export function placeOnGrid(k: Kart, track: Track, slot: number): void {
  const row = Math.floor(slot / 2), col = slot % 2;
  const s = track.length - 6 - row * 5.5;
  const half = track.w[track.indexAt(s)] / 2;
  const lat = (col === 0 ? -1 : 1) * Math.min(3.2, half * 0.4) + (row % 2 ? 0.8 : -0.8);
  const p = track.pointAt(s, lat);
  Object.assign(k, { x: p.x, y: p.y, z: p.z, h: p.h, speed: 0, vy: 0, air: false, lap: 0, mask: 15, finished: false });
  k.si = track.locate(k.x, k.z, -1, k.y).i;
  k.s = s;
  k.safeS = s;
}

/** Place a kart in a Battle Arena spawn slot. */
export function placeInArena(k: Kart, arena: ArenaDef, slot: number): void {
  const sp = arena.spawns[slot % arena.spawns.length];
  Object.assign(k, {
    x: sp[0], y: 0, z: sp[1], h: sp[2], speed: 0, vy: 0, air: false,
    lap: 1, mask: 15, finished: false, toppings: 3, kos: 0,
  });
}

const TIMERS = ['boostT', 'spinT', 'invulnT', 'shieldT', 'slowT', 'slickT', 'blindT', 'sugarT', 'fireT', 'trickT'] as const;

/** Count down effect timers. The server does only this for players' karts, whose movement comes from their page. */
export function tickTimers(k: Kart, dt: number): void {
  k.t += dt;
  for (const key of TIMERS) if (k[key] > 0) k[key] = Math.max(0, k[key] - dt);
  if (k.boostT <= 0) k.fireLevel = 0;
}

/** Grant or stack CTR-style boost reserve + fire tier. */
export function grantBoost(k: Kart, dur: number, level: 1 | 2 | 3, stack = true): void {
  if (stack && k.boostT > 0) {
    k.boostT = Math.min(6.0, k.boostT + dur * 0.72);
    k.fireLevel = Math.max(k.fireLevel, level) as 0 | 1 | 2 | 3;
  } else {
    k.boostT = Math.max(k.boostT, dur);
    k.fireLevel = Math.max(k.fireLevel, level) as 0 | 1 | 2 | 3;
  }
  k.boostMul = Math.max(k.boostMul, FIRE_MUL[k.fireLevel]);
  if (k.boostT <= dur + 0.01 && k.fireLevel === level) k.boostMul = FIRE_MUL[k.fireLevel];
}

/** Shared acceleration, turning, hop, drift, CTR chain-tap, and slip integration. */
function stepMotion(k: Kart, inp: Input, dt: number, offroad: boolean, surf: SurfacePhysics, ev: KartEvent[]): void {
  const st = statsFor(k.char);
  const spinning = k.spinT > 0;
  let throttle = spinning ? 0 : inp.throttle;
  let steer = spinning ? 0 : clamp(inp.steer, -1, 1);
  if (k.finished) throttle = Math.min(throttle, 0.5);
  if (k.slickT > 0) steer = clamp(steer + Math.sin(k.t * 7) * 0.7, -1, 1);

  const sprinkleBonus = 1 + Math.min(10, k.sprinkles) * 0.008;
  let max = st.max * k.mul * k.speedMul * sprinkleBonus;
  if (k.slowT > 0) max *= 0.68;
  if (k.fireT > 0) max *= 1.12;
  if (offroad && k.boostT <= 0) max *= 0.55;
  if (k.boostT > 0) max = st.max * k.mul * k.speedMul * sprinkleBonus * k.boostMul;

  if (k.grapT > 0) {
    k.grapT -= dt;
    const want = Math.atan2(k.grapZ - k.z, k.grapX - k.x);
    k.h += clamp(wrapAngle(want - k.h), -6 * dt, 6 * dt);
    k.speed = approach(k.speed, st.max * k.speedMul * 1.6, 60 * dt);
    if (k.grapT <= 0 || Math.hypot(k.grapX - k.x, k.grapZ - k.z) < 4) {
      k.grapT = 0;
      grantBoost(k, 1.2, 2);
    }
  } else if (k.boostT > 0) {
    k.speed = approach(k.speed, max, 45 * dt);
    if (throttle < -0.5) {
      k.boostT = 0;
      k.fireLevel = 0;
    }
  } else if (k.speed > max) {
    k.speed = approach(k.speed, max, (offroad ? 30 : 14) * dt);
  } else if (throttle > 0) {
    const f = Math.max(0.15, 1 - (k.speed / max) ** 2);
    k.speed = Math.min(max, k.speed + st.accel * surf.accel * throttle * f * dt * 1.25);
  } else if (throttle < 0) {
    if (k.speed > 0) k.speed = Math.max(0, k.speed + throttle * 32 * surf.brake * dt);
    else k.speed = Math.max(-9, k.speed + throttle * 12 * dt);
  } else {
    k.speed = approach(k.speed, 0, 7 * surf.coast * dt);
  }
  if (spinning) k.speed = approach(k.speed, 0, 22 * surf.spinDrag * dt);

  // Hop, tricks, and dual-mode drifting (MK release + CTR chain tap).
  const pressed = inp.drift && !k.driftHeld;
  k.driftHeld = inp.drift;
  if (pressed && k.rampAir && !k.trick && k.air) {
    k.trick = true;
    k.trickT = 0.55;
    ev.push({ k: 'trick' });
  } else if (pressed && !k.air && !spinning) {
    k.vy = 4.2;
    k.air = true;
    ev.push({ k: 'hop' });
  }
  if (k.drift === 0 && inp.drift && !spinning && !k.air && Math.abs(steer) > 0.3 && k.speed > 10) {
    k.drift = Math.sign(steer);
    k.driftT = 0;
    k.tier = 0;
    k.driftChain = 0;
  }
  if (k.drift !== 0) {
    const end = !inp.drift || k.speed < 7 || spinning || k.grapT > 0;
    if (end) {
      if (k.tier > 0 && !spinning) {
        grantBoost(k, DRIFT_BOOST[k.tier], k.tier >= 3 ? 2 : 1, true);
        ev.push({ k: 'mt', tier: k.tier });
      }
      k.drift = 0;
      k.driftT = 0;
      k.tier = 0;
      k.driftChain = 0;
    } else if (inp.boostTap && k.tier >= 1 && k.driftChain < 3) {
      const perfect = k.tier >= 2;
      k.driftChain++;
      grantBoost(k, perfect ? 1.35 : 0.8, k.driftChain >= 3 && perfect ? 2 : 1, true);
      ev.push({ k: 'chain', tier: perfect ? 2 : 1, chain: k.driftChain, perfect, fire: k.fireLevel });
      k.driftT = 0;
      k.tier = 0;
    } else {
      const into = Math.max(0, steer * k.drift);
      if (!offroad) k.driftT += dt * (0.65 + 0.7 * into) * surf.driftCharge;
      let tier = 0;
      for (let i = 1; i < DRIFT_TIERS.length; i++) if (k.driftT >= DRIFT_TIERS[i]) tier = i;
      if (tier !== k.tier) {
        k.tier = tier;
        ev.push({ k: 'tier', tier });
      }
    }
  }

  // Turning.
  const spd = Math.abs(k.speed);
  let turn: number;
  if (k.drift !== 0) {
    const factor = 0.95 + 0.55 * steer * k.drift;
    turn = k.drift * st.turn * 0.95 * factor;
  } else {
    const sf = clamp(spd / 9, 0, 1) * (1 - 0.18 * clamp((spd - 20) / 10, 0, 1));
    turn = steer * st.turn * sf;
  }
  if (k.slickT > 0) turn *= 0.6;
  if (k.air && !k.rampAir) turn *= 0.8;
  const dh = k.grapT <= 0 ? turn * dt * (k.speed >= 0 ? 1 : -1) : 0;
  k.h = wrapAngle(k.h + dh);
  k.steerVis += (steer - k.steerVis) * Math.min(1, dt * 10);

  // Slippery surfaces: nose leads direction of travel.
  if (surf.grip < Infinity && k.grapT <= 0) {
    k.slip = clamp(k.slip + dh, -surf.maxSlip, surf.maxSlip);
    if (!k.air) {
      k.slip -= k.slip * Math.min(1, surf.grip * dt);
      if (k.boostT <= 0 && k.speed > 0) k.speed = Math.max(0, k.speed - Math.abs(Math.sin(k.slip)) * surf.scrub * dt);
    }
  } else if (k.slip !== 0) {
    k.slip -= k.slip * Math.min(1, 10 * dt);
    if (Math.abs(k.slip) < 0.002) k.slip = 0;
  }

  const fx = Math.cos(k.h), fz = Math.sin(k.h);
  if (k.slip !== 0) {
    k.x += Math.cos(k.h - k.slip) * k.speed * dt;
    k.z += Math.sin(k.h - k.slip) * k.speed * dt;
  } else {
    k.x += fx * k.speed * dt;
    k.z += fz * k.speed * dt;
  }
  if (k.drift !== 0) {
    const slide = -k.drift * 2.4 * dt;
    k.x += -fz * slide;
    k.z += fx * slide;
  }
}

function applyPadKind(k: Kart, kind: 'boost' | 'superboost' | 'ramp', ev: KartEvent[]): void {
  if (kind === 'boost' && (k.boostT < 0.9 || k.fireLevel < 1)) {
    grantBoost(k, 1.1, Math.max(1, k.fireLevel) as 1 | 2 | 3, k.boostT > 0);
    ev.push({ k: 'pad' });
  } else if (kind === 'superboost') {
    grantBoost(k, 1.9, 3, true);
    ev.push({ k: 'superpad' });
  } else if (kind === 'ramp' && !k.air && k.speed > 8) {
    k.vy = 8.5;
    k.air = true;
    k.rampAir = true;
    k.trick = false;
    grantBoost(k, 0.55, Math.max(1, k.fireLevel) as 1 | 2 | 3, k.boostT > 0);
    ev.push({ k: 'ramp' });
  }
}

/** One physics step on a racing track. Returns what happened, for sounds and effects. */
export function stepKart(k: Kart, inp: Input, track: Track, dt: number, pads: PadRuntime[]): KartEvent[] {
  const ev: KartEvent[] = [];
  tickTimers(k, dt);

  if (k.fallT > 0) {
    k.fallT -= dt;
    k.y -= 6 * dt;
    k.speed = 0;
    k.boostT = 0;
    k.fireLevel = 0;
    if (k.fallT <= 0) {
      respawn(k, track);
      ev.push({ k: 'respawn' });
    }
    return ev;
  }

  const loc = track.locate(k.x, k.z, k.si, k.y);
  k.si = loc.i;
  const offroad = Math.abs(loc.lat) > loc.half + 0.6 && !k.air;
  k.surface = loc.surface;
  const surf = SURFACES[loc.surface];

  stepMotion(k, inp, dt, offroad, surf, ev);

  // Conveyor belt pushes karts along the track forward vector.
  if (loc.surface === 'belt' && !k.air) {
    const push = (loc.zone?.power ?? 9) * dt;
    k.x += track.tx[loc.i] * push;
    k.z += track.tz[loc.i] * push;
  }

  // Road edges.
  const loc2 = track.locate(k.x, k.z, k.si, k.y);
  k.si = loc2.i;
  const edgeLimit = loc2.half + SHOULDER[loc2.edge];
  if (Math.abs(loc2.lat) > edgeLimit) {
    if (loc2.edge === 'kill' && !k.air) {
      k.fallT = 1.5;
      k.drift = 0;
      k.tier = 0;
      k.boostT = 0;
      k.fireLevel = 0;
      ev.push({ k: 'fall' });
      return ev;
    }
    if (loc2.edge !== 'kill') {
      const sign = Math.sign(loc2.lat);
      const over = Math.abs(loc2.lat) - edgeLimit;
      const nx = -track.tz[loc2.i], nz = track.tx[loc2.i];
      k.x -= nx * sign * (over + 0.08);
      k.z -= nz * sign * (over + 0.08);
      const into = Math.abs(Math.sin(wrapAngle(k.h - track.heading(loc2.i))));
      const power = into * Math.abs(k.speed);
      k.speed *= 1 - 0.48 * into;
      k.slip *= 0.45;
      if (power > 11) {
        k.boostT = 0;
        k.fireLevel = 0;
      }
      const along = Math.cos(wrapAngle(k.h - track.heading(loc2.i))) >= 0 ? track.heading(loc2.i) : track.heading(loc2.i) + Math.PI;
      k.h = wrapAngle(k.h + wrapAngle(along - k.h) * (0.25 + 0.35 * into));
      if (power > 4) ev.push({ k: 'wall', power });
    }
  }

  // Height: follow the road, or fly.
  if (k.air) {
    k.vy -= GRAVITY * dt;
    k.y += k.vy * dt;
    if (k.y <= loc2.y) {
      k.y = loc2.y;
      k.air = false;
      k.vy = 0;
      if (k.rampAir) {
        if (k.trick) grantBoost(k, 1.0, Math.max(1, k.fireLevel) as 1 | 2 | 3, true);
        k.rampAir = false;
        k.trick = false;
        ev.push({ k: 'land' });
      }
      if (Math.abs(loc2.lat) > edgeLimit && loc2.edge === 'kill') {
        k.fallT = 1.5;
        ev.push({ k: 'fall' });
        return ev;
      }
    }
  } else {
    k.y = loc2.y;
  }

  // Boost pads, super turbo pads, and ramps.
  for (const p of pads) {
    let ds = loc2.s - p.s;
    if (ds < 0) ds += track.length;
    if (ds > 3.5 || Math.abs(loc2.lat - p.lat) > p.w / 2) continue;
    applyPadKind(k, p.kind, ev);
  }

  if (!k.air && Math.abs(loc2.lat) <= loc2.half) k.safeS = loc2.s;
  const dir = Math.cos(wrapAngle(k.h - track.heading(loc2.i)));
  k.wrongT = dir < -0.3 && k.speed > 3 ? k.wrongT + dt : 0;
  const lapEv = updateProgress(k, loc2.s, loc2.lat, track);
  if (lapEv) ev.push(lapEv);
  return ev;
}

/** One physics step inside a Topping Battle arena. */
export function stepArenaKart(k: Kart, inp: Input, arena: ArenaDef, dt: number): KartEvent[] {
  const ev: KartEvent[] = [];
  tickTimers(k, dt);
  k.surface = 'road';
  stepMotion(k, inp, dt, false, SURFACES.road, ev);

  // Circular arena outer bumper wall.
  const lim = arena.radius - 1.2;
  const dist = Math.hypot(k.x, k.z);
  if (dist > lim) {
    const nx = k.x / dist, nz = k.z / dist;
    k.x = nx * lim;
    k.z = nz * lim;
    const fx = Math.cos(k.h), fz = Math.sin(k.h);
    const vn = fx * nx + fz * nz;
    if (vn > 0) {
      const power = vn * Math.abs(k.speed);
      k.speed *= 1 - 0.5 * vn;
      // Gently deflect along the wall tangent.
      const tx = -nz, tz = nx;
      const sign = fx * tx + fz * tz >= 0 ? 1 : -1;
      const tang = Math.atan2(tz * sign, tx * sign);
      k.h = wrapAngle(k.h + wrapAngle(tang - k.h) * 0.4);
      if (power > 4) ev.push({ k: 'wall', power });
    }
  }

  // Obstacle pillars.
  for (const pil of arena.pillars) {
    const dx = k.x - pil.x, dz = k.z - pil.z;
    const d = Math.hypot(dx, dz);
    const minD = pil.r + 1.1;
    if (d < minD) {
      const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0;
      k.x = pil.x + nx * minD;
      k.z = pil.z + nz * minD;
      k.speed *= 0.72;
      ev.push({ k: 'wall', power: 7 });
    }
  }

  // Height & arena ramps/pads.
  if (k.air) {
    k.vy -= GRAVITY * dt;
    k.y += k.vy * dt;
    if (k.y <= 0) {
      k.y = 0;
      k.air = false;
      k.vy = 0;
      if (k.rampAir) {
        if (k.trick) grantBoost(k, 1.0, Math.max(1, k.fireLevel) as 1 | 2 | 3, true);
        k.rampAir = false;
        k.trick = false;
        ev.push({ k: 'land' });
      }
    }
  } else {
    k.y = 0;
  }

  for (const p of arena.pads) {
    if (Math.hypot(k.x - p.x, k.z - p.z) < p.w * 0.65) applyPadKind(k, p.kind, ev);
  }
  return ev;
}

/**
 * Slipstream: stay close behind another kart for DRAFT_TIME seconds to get a short boost.
 * The page runs this for its own kart against everyone it can see; the server runs it for CPUs.
 */
export function slipstream(k: Kart, others: Iterable<Kart>, dt: number): KartEvent | null {
  let behind = false;
  if (!k.air && k.speed > 16 && k.spinT <= 0 && k.fallT <= 0 && k.boostT <= 0) {
    const fx = Math.cos(k.h), fz = Math.sin(k.h);
    for (const o of others) {
      if (o === k || o.fallT > 0 || Math.abs(o.y - k.y) > 2) continue;
      const dx = o.x - k.x, dz = o.z - k.z;
      const ahead = dx * fx + dz * fz;
      const side = Math.abs(dx * -fz + dz * fx);
      if (ahead > 2.5 && ahead < 15 && side < 1.2 + ahead * 0.06) {
        behind = true;
        break;
      }
    }
  }
  if (!behind) {
    k.draftT = Math.max(0, k.draftT - dt * 2);
    return null;
  }
  k.draftT += dt;
  if (k.draftT < DRAFT_TIME) return null;
  k.draftT = 0;
  k.boostT = Math.max(k.boostT, 1.0);
  k.boostMul = 1.25;
  return { k: 'draft' };
}

/** Lap counting with four sectors, so cutting back over the line doesn't count. */
export function updateProgress(k: Kart, s: number, lat: number, track: Track): KartEvent | null {
  const L = track.length;
  const prev = Math.min(3, Math.floor((k.s / L) * 4));
  const sec = Math.min(3, Math.floor((s / L) * 4));
  k.s = s;
  k.lat = lat;
  let out: KartEvent | null = null;
  if (prev === 3 && sec === 0) {
    if (k.mask === 15) {
      k.lap++;
      k.mask = 1;
      out = { k: 'lap', lap: k.lap };
    } else k.mask |= 1;
  } else if (prev === 0 && sec === 3) {
    if (k.mask === 1 || k.mask === 0) {
      k.lap--;
      k.mask = 15;
    }
  } else if (sec === prev + 1) {
    k.mask |= 1 << sec;
  }
  return out;
}

/** Total distance raced, for standings. */
export function progressOf(k: Kart, track: Track): number {
  return (k.lap - 1) * track.length + k.s;
}

export function respawn(k: Kart, track: Track): void {
  const s = k.safeS - 4;
  const p = track.pointAt(s, 0);
  k.x = p.x;
  k.y = p.y;
  k.z = p.z;
  k.h = p.h;
  k.speed = 0;
  k.vy = 0;
  k.air = false;
  k.rampAir = false;
  k.fallT = 0;
  k.slip = 0;
  k.drift = 0;
  k.tier = 0;
  k.invulnT = Math.max(k.invulnT, 1.5);
  k.si = track.indexAt(s);
  const loc = track.locate(k.x, k.z, k.si, k.y);
  k.si = loc.i;
  k.s = loc.s;
}

export type HitKind = 'spin' | 'pop' | 'slow' | 'slick' | 'blind';

/** Apply a hit. 'blocked' means a gum bubble popped instead; 'immune' means nothing happened. */
export function applyHit(k: Kart, kind: HitKind): 'hit' | 'blocked' | 'immune' {
  if (k.invulnT > 0 || k.fallT > 0) return 'immune';
  const hard = kind === 'spin' || kind === 'pop';
  if (hard && k.spinT > 0) return 'immune';
  if (hard && k.shieldT > 0) {
    k.shieldT = 0;
    k.invulnT = 0.5;
    return 'blocked';
  }
  k.drift = 0;
  k.driftT = 0;
  k.tier = 0;
  k.driftChain = 0;
  switch (kind) {
    case 'spin':
      k.spinT = 1.1;
      k.invulnT = 1.7; // a moment to recover after the spin
      k.speed *= 0.35;
      k.boostT = 0;
      k.fireLevel = 0;
      k.grapT = 0;
      break;
    case 'pop':
      k.spinT = 1.4;
      k.invulnT = 2.1;
      k.speed *= 0.2;
      k.vy = 7;
      k.air = true;
      k.boostT = 0;
      k.fireLevel = 0;
      k.grapT = 0;
      break;
    case 'slow':
      k.slowT = Math.max(k.slowT, 2.6);
      break;
    case 'slick':
      k.slickT = Math.max(k.slickT, 1.6);
      break;
    case 'blind':
      k.slowT = Math.max(k.slowT, 1.4);
      k.blindT = Math.max(k.blindT, 2.6);
      break;
  }
  return 'hit';
}

export type BuffKind = 'espresso' | 'gum' | 'sugarRush' | 'ghostPepper' | 'grapple' | 'start' | 'campfire' | 'sushiRoll' | 'espressoCrispy';

export function applyBuff(k: Kart, kind: BuffKind, x = 0, z = 0): void {
  switch (kind) {
    case 'espresso':
      grantBoost(k, 1.5, 2);
      break;
    case 'espressoCrispy':
      grantBoost(k, 1.9, 3, true);
      break;
    case 'start':
      grantBoost(k, 1.25, 1, false);
      break;
    case 'gum':
      k.shieldT = 12;
      break;
    case 'sugarRush':
      grantBoost(k, 3, 2, true);
      k.invulnT = Math.max(k.invulnT, 3);
      k.sugarT = 3;
      k.spinT = 0;
      k.slowT = 0;
      break;
    case 'ghostPepper':
      k.fireT = 3.5;
      break;
    case 'campfire':
      grantBoost(k, 2.2, 1, true);
      k.fireT = Math.max(k.fireT, 2.8);
      break;
    case 'sushiRoll':
      grantBoost(k, 2.2, 2, true);
      k.shieldT = Math.max(k.shieldT, 4);
      k.sugarT = Math.max(k.sugarT, 2.2);
      break;
    case 'grapple':
      k.grapT = 1.1;
      k.grapX = x;
      k.grapZ = z;
      break;
  }
}

export interface PadRuntime {
  s: number;
  lat: number;
  w: number;
  kind: 'boost' | 'superboost' | 'ramp';
}

export function padsFor(track: Track): PadRuntime[] {
  return track.def.pads.map((p) => ({ s: p.at * track.length, lat: p.lat, w: p.w ?? 4, kind: p.kind }));
}

/**
 * Push two karts apart. Heavier karts shove lighter ones. Returns true if they touched.
 * `moveA`/`moveB` say which karts this side is allowed to move (the page only moves its own).
 */
export function bump(a: Kart, b: Kart, moveA = true, moveB = true): boolean {
  if (a.fallT > 0 || b.fallT > 0 || Math.abs(a.y - b.y) > 2) return false;
  const dx = b.x - a.x, dz = b.z - a.z;
  const d = Math.hypot(dx, dz);
  const R = 1.9;
  if (d >= R || d < 1e-6) return false;
  const wa = statsFor(a.char).weight, wb = statsFor(b.char).weight;
  const push = R - d;
  const nx = dx / d, nz = dz / d;
  const fa = moveB ? wb / (wa + wb) : 1;
  const fb = moveA ? wa / (wa + wb) : 1;
  if (moveA) {
    a.x -= nx * push * fa;
    a.z -= nz * push * fa;
  }
  if (moveB) {
    b.x += nx * push * fb;
    b.z += nz * push * fb;
  }
  return true;
}
