// CPU drivers: follow the road with a lane preference, drift through bends, use items when it
// makes sense. Same physics as players; skill only sets top speed, lines and timing.

import { charById } from './characters';
import type { Input } from './kart';
import { clamp, wrapAngle } from './math';
import type { Race, Racer } from './race';

export interface Brain {
  skill: number; // top-speed multiplier
  lane: number; // preferred sideways offset, -1..1 of the usable half width
  laneT: number;
  driftTarget: number; // spark tier it tries to reach
  holdT: number; // countdown throttle hold, for rocket starts
  startAt: number; // seconds before GO it presses the gas
  itemWait: number;
  abilityWait: number;
  sloppy: number; // steering noise
  chainCap: boolean; // hard CPUs occasionally do CTR chain taps
}

export type CpuLevel = 'easy' | 'normal' | 'hard';
export const CPU_LEVELS: CpuLevel[] = ['easy', 'normal', 'hard'];

export function newBrain(rand: () => number, level: CpuLevel = 'normal'): Brain {
  const easy = level === 'easy', hard = level === 'hard';
  return {
    skill: easy ? 0.86 + rand() * 0.05 : hard ? 0.98 + rand() * 0.04 : 0.93 + rand() * 0.06,
    lane: rand() * 1.4 - 0.7,
    laneT: 2 + rand() * 4,
    driftTarget: easy ? 1 : hard ? 2 : rand() < 0.5 ? 2 : 1,
    holdT: 0,
    // Some get a rocket start, some don't. Hard CPUs get it more often.
    startAt: hard ? 0.3 + rand() * 0.9 : easy ? 0.8 + rand() * 1.6 : 0.3 + rand() * 1.3,
    itemWait: (easy ? 1.5 : 0.6) + rand() * 2,
    abilityWait: (easy ? 1.5 : 0.5) + rand() * 3,
    sloppy: easy ? 0.12 + rand() * 0.12 : hard ? 0.03 + rand() * 0.05 : 0.05 + rand() * 0.12,
    chainCap: hard || (!easy && rand() < 0.35),
  };
}

export function botThink(r: Racer, race: Race): { input: Input; useItem: boolean; useAbility: boolean } {
  const b = r.brain!;
  const k = r.kart;
  const tr = race.track;
  const dt = 1 / 60;

  b.laneT -= dt;
  if (b.laneT <= 0) {
    b.laneT = 2 + Math.random() * 4;
    b.lane = clamp(b.lane + (Math.random() - 0.5) * 0.8, -0.8, 0.8);
  }

  const loc = tr.locate(k.x, k.z, k.si, k.y);
  const look = 7 + Math.max(0, k.speed) * 0.5;
  // Cut the inside of bends a little.
  const bend = tr.turnAhead(loc.i, 30);
  const half = tr.w[loc.i] / 2 - 2;
  const lane = clamp(b.lane * half + clamp(bend * 5, -half * 0.6, half * 0.6), -half, half);
  const p = tr.pointAt(loc.s + look, lane);
  const want = Math.atan2(p.z - k.z, p.x - k.x);
  // On ice the kart travels where it was pointing a moment ago, so aim the slide, not just the nose.
  const err = wrapAngle(want - (k.h - k.slip * 0.6));
  let steer = clamp(err * 2.6 + Math.sin(k.t * 1.7 + b.lane * 9) * b.sloppy, -1, 1);
  let throttle = Math.abs(err) > 1.3 ? 0.3 : 1;
  if (k.speed < 2 && Math.abs(err) > 2.2) {
    throttle = -1; // stuck facing a wall: back up
    steer = -steer;
  }

  // Drift through bends that are sharp enough to be worth it.
  let drift = false;
  let boostTap = false;
  const sharp = Math.abs(tr.turnAhead(loc.i, 22));
  if (k.drift !== 0) {
    const overshoot = err * k.drift < -0.35;
    const easing = Math.abs(tr.turnAhead(loc.i, 10)) < 0.12 && k.tier >= 1;
    drift = !(overshoot || (k.tier >= b.driftTarget && easing) || (k.tier >= 3 && easing));
    if (drift && b.chainCap && k.tier >= 2 && k.driftChain < 2 && sharp > 0.45) boostTap = true;
  } else if (sharp > 0.55 && k.speed > 15 && Math.abs(err) > 0.12 && Math.abs(err) < 0.9) {
    drift = true;
  }

  // Items.
  let useItem = false;
  if (r.item && r.rolling <= 0) {
    b.itemWait -= dt;
    if (b.itemWait <= 0) {
      useItem = wantsItem(r, race, Math.abs(bend) < 0.3);
      if (useItem || b.itemWait < -8) {
        useItem = true;
        b.itemWait = 0.6 + Math.random() * 2;
      }
    }
  }

  // Ability.
  let useAbility = false;
  if (r.meter >= 1) {
    b.abilityWait -= dt;
    if (b.abilityWait <= 0) {
      useAbility = wantsAbility(r, race) || b.abilityWait < -10;
      if (useAbility) b.abilityWait = 0.5 + Math.random() * 3;
    }
  }

  // Keep the grapple aimed at whoever it grabbed.
  const g = race.grappleTarget(k);
  if (g) {
    k.grapX = g.x;
    k.grapZ = g.z;
  }

  return { input: { throttle, steer, drift, boostTap }, useItem, useAbility };
}

/** CPU steering and tactics in Topping Battle arenas. */
export function botBattleThink(r: Racer, race: Race): { input: Input; useItem: boolean; useAbility: boolean } {
  const b = r.brain!;
  const k = r.kart;
  const arena = race.arena!;
  const dt = 1 / 60;
  if (k.toppings <= 0 || k.finished) {
    return { input: { throttle: 0, steer: 0, drift: false }, useItem: false, useAbility: false };
  }

  let tx = 0, tz = 0;
  let foundTarget = false;

  // Seek nearest active crate when empty-handed.
  if (!r.item && r.rolling <= 0) {
    let bestD = Infinity;
    for (const box of race.boxes) {
      if (box.t > 0) continue;
      const d = Math.hypot(box.x - k.x, box.z - k.z);
      if (d < bestD) {
        bestD = d;
        tx = box.x;
        tz = box.z;
        foundTarget = true;
      }
    }
  }

  // Otherwise hunt nearest active rival.
  if (!foundTarget) {
    let bestD = Infinity;
    for (const o of race.racers) {
      if (o === r || o.kart.toppings <= 0) continue;
      const d = Math.hypot(o.kart.x - k.x, o.kart.z - k.z);
      if (d < bestD) {
        bestD = d;
        tx = o.kart.x;
        tz = o.kart.z;
        foundTarget = true;
      }
    }
  }

  if (!foundTarget) {
    tx = Math.cos(k.t * 0.5) * 25;
    tz = Math.sin(k.t * 0.5) * 25;
  }

  // Obstacle & wall avoidance nudge.
  let want = Math.atan2(tz - k.z, tx - k.x);
  for (const pil of arena.pillars) {
    const dx = pil.x - k.x, dz = pil.z - k.z;
    const d = Math.hypot(dx, dz);
    if (d < pil.r + 7) {
      const away = Math.atan2(-dz, -dx);
      want = want + wrapAngle(away - want) * 0.65;
    }
  }
  const edgeD = Math.hypot(k.x, k.z);
  if (edgeD > arena.radius - 7) {
    const inward = Math.atan2(-k.z, -k.x);
    want = want + wrapAngle(inward - want) * 0.7;
  }

  const err = wrapAngle(want - k.h);
  let steer = clamp(err * 2.4 + Math.sin(k.t * 2.1 + b.lane * 7) * b.sloppy, -1, 1);
  let throttle = Math.abs(err) > 1.5 ? 0.35 : 1;
  if (k.speed < 2 && Math.abs(err) > 2.2) {
    throttle = -1;
    steer = -steer;
  }

  let useItem = false;
  if (r.item && r.rolling <= 0) {
    b.itemWait -= dt;
    if (b.itemWait <= 0) {
      if (r.item === 'jawbreaker') useItem = nearby(r, race, 48, 0.88).length > 0 || b.itemWait < -4;
      else useItem = true;
      if (useItem) b.itemWait = 0.5 + Math.random() * 1.5;
    }
  }

  let useAbility = false;
  if (r.meter >= 1) {
    b.abilityWait -= dt;
    if (b.abilityWait <= 0) {
      useAbility = nearby(r, race, 35, -2).length > 0 || b.abilityWait < -5;
      if (useAbility) b.abilityWait = 0.6 + Math.random() * 2;
    }
  }

  return { input: { throttle, steer, drift: false }, useItem, useAbility };
}

function nearby(r: Racer, race: Race, range: number, cone: number): Racer[] {
  const k = r.kart;
  const fx = Math.cos(k.h), fz = Math.sin(k.h);
  return race.racers.filter((o) => {
    if (o === r) return false;
    const dx = o.kart.x - k.x, dz = o.kart.z - k.z;
    const d = Math.hypot(dx, dz);
    return d < range && (dx * fx + dz * fz) / (d || 1) > cone;
  });
}

function wantsItem(r: Racer, race: Race, straight: boolean): boolean {
  switch (r.item) {
    case 'jawbreaker':
      return nearby(r, race, 45, 0.93).length > 0;
    case 'taffy':
      return r.place > 0;
    case 'butter':
      return nearby(r, race, 25, -2).some((o) => o.place > r.place);
    case 'espresso':
      return straight;
    default:
      return true;
  }
}

function wantsAbility(r: Racer, race: Race): boolean {
  switch (charById(r.char).ability) {
    case 'popBurst':
      return nearby(r, race, 11, -2).length > 0;
    case 'healthKick':
      return nearby(r, race, 30, 0.3).length > 0;
    case 'gummyGrapple':
      return nearby(r, race, 60, 0.6).length > 0;
    case 'bagPop':
    case 'pretzelKnot':
      return nearby(r, race, 42, 0.7).length > 0;
    case 'colaRocket':
      return r.place > 0;
    case 'brineWave':
    case 'ghostPepper':
    case 'campfire':
      return race.racers.some((o) => o.place === r.place + 1);
    default:
      return true;
  }
}
