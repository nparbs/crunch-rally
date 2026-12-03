import { describe, expect, it } from 'vitest';
import { CHARACTERS } from '../src/sim/characters';
import {
  FIRE_MUL, SPEED_CLASS_MUL, grantBoost, newKart, padsFor, placeOnGrid, stepKart,
  type Input,
} from '../src/sim/kart';
import { BATTLE_DURATION, Race, type RaceEvent } from '../src/sim/race';
import { getTrack } from '../src/sim/track';
import { ARENAS, trackById, type TrackDef } from '../src/sim/tracks';

const DT = 1 / 60;

describe('expanded roster and new abilities', () => {
  it('has 12 snack mascots including mallow, twist, spud, and nori', () => {
    expect(CHARACTERS.length).toBe(12);
    for (const id of ['mallow', 'twist', 'spud', 'nori']) {
      expect(CHARACTERS.some((c) => c.id === id)).toBe(true);
    }
  });

  it('fires campfire, pretzelKnot, bagPop, and sushiRoll abilities cleanly', () => {
    const events: RaceEvent[] = [];
    const entrants = [
      { id: 'm', name: 'Mallow', char: 'mallow', bot: false },
      { id: 't', name: 'Twist', char: 'twist', bot: false },
      { id: 's', name: 'Spud', char: 'spud', bot: false },
      { id: 'n', name: 'Nori', char: 'nori', bot: false },
    ];
    const race = new Race('picnic', 3, entrants, 1, (e) => events.push(e));
    while (race.phase !== 'racing') race.tick();

    for (const id of ['m', 't', 's', 'n']) {
      race.racer(id)!.meter = 1;
      race.useAbility(id);
      expect(race.racer(id)!.meter).toBe(0);
    }
    // Twist spawns a pretzel boomerang, Spud spawns 5 chip projectiles.
    expect(race.objs.some((o) => o.kind === 'pretzel')).toBe(true);
    expect(race.objs.filter((o) => o.kind === 'chip').length).toBe(5);
    // Nori gets shield + sugar rush buff.
    expect(race.racer('n')!.kart.shieldT).toBeGreaterThan(2);
    expect(race.racer('n')!.kart.sugarT).toBeGreaterThan(1);
    // Mallow drops goo blobs over subsequent ticks.
    for (let i = 0; i < 40; i++) race.tick();
    expect(race.objs.some((o) => o.kind === 'goo')).toBe(true);
  });
});

describe('CTR boost reserve, chain boosts, and blue hyper flame', () => {
  it('chains up to 3 boosts inside one drift via boostTap without ending the drift', () => {
    const t = getTrack(trackById('picnic'));
    const k = newKart('a', 'dill');
    placeOnGrid(k, t, 0);
    const pads = padsFor(t);
    for (let i = 0; i < 120; i++) stepKart(k, { throttle: 1, steer: 0, drift: false }, t, DT, pads);
    for (let i = 0; i < 20; i++) stepKart(k, { throttle: 1, steer: 1, drift: true }, t, DT, pads);
    expect(k.drift).toBe(1);

    // Charge to tier 2 and tap boostTap -> fires chain 1 while staying in drift!
    k.driftT = 1.7;
    stepKart(k, { throttle: 1, steer: 1, drift: true }, t, DT, pads);
    expect(k.tier).toBe(2);
    const ev = stepKart(k, { throttle: 1, steer: 1, drift: true, boostTap: true }, t, DT, pads);
    expect(ev.some((e) => e.k === 'chain' && e.chain === 1 && e.perfect)).toBe(true);
    expect(k.drift).toBe(1);
    expect(k.driftChain).toBe(1);
    expect(k.boostT).toBeGreaterThan(1.0);

    // Chaining 2 more times reaches Super Flame (fireLevel 2) and caps driftChain at 3.
    k.driftT = 1.7;
    stepKart(k, { throttle: 1, steer: 1, drift: true }, t, DT, pads);
    stepKart(k, { throttle: 1, steer: 1, drift: true, boostTap: true }, t, DT, pads);
    k.driftT = 1.7;
    stepKart(k, { throttle: 1, steer: 1, drift: true }, t, DT, pads);
    stepKart(k, { throttle: 1, steer: 1, drift: true, boostTap: true }, t, DT, pads);
    expect(k.driftChain).toBe(3);
    expect(k.fireLevel).toBe(2);
  });

  it('superboost pads grant Hyper Flame (blue fire) and reserve stacks on drift boosts', () => {
    const k = newKart('a', 'hal');
    grantBoost(k, 1.5, 3, true);
    expect(k.fireLevel).toBe(3);
    expect(k.boostMul).toBe(FIRE_MUL[3]);
    const before = k.boostT;
    grantBoost(k, 1.0, 1, true);
    expect(k.boostT).toBeGreaterThan(before);
    expect(k.fireLevel).toBe(3);
  });
});

describe('belt and griddle surfaces, mirror mode, and speed classes', () => {
  it('conveyor belt pushes karts forward and griddle charges drift faster', () => {
    const base = trackById('picnic');
    const beltDef: TrackDef = { ...base, id: 'belt-test', zones: [{ from: 0, to: 1, kind: 'belt', power: 12 }] };
    const griddleDef: TrackDef = { ...base, id: 'griddle-test', zones: [{ from: 0, to: 1, kind: 'griddle', power: 1 }] };
    const roadT = getTrack(base);
    const beltT = getTrack(beltDef);
    const griddleT = getTrack(griddleDef);

    const kRoad = newKart('r', 'dill');
    const kBelt = newKart('b', 'dill');
    placeOnGrid(kRoad, roadT, 0);
    placeOnGrid(kBelt, beltT, 0);
    kRoad.speed = kBelt.speed = 20;
    const startX = kRoad.x;
    for (let i = 0; i < 60; i++) {
      stepKart(kRoad, { throttle: 1, steer: 0, drift: false }, roadT, DT, []);
      stepKart(kBelt, { throttle: 1, steer: 0, drift: false }, beltT, DT, []);
    }
    expect(kBelt.x - startX).toBeGreaterThan(kRoad.x - startX + 8);

    const kGriddle = newKart('g', 'dill');
    const kRoad2 = newKart('r2', 'dill');
    placeOnGrid(kGriddle, griddleT, 0);
    placeOnGrid(kRoad2, roadT, 0);
    kGriddle.speed = kRoad2.speed = 22;
    const inp: Input = { throttle: 1, steer: 1, drift: true };
    for (let i = 0; i < 40; i++) {
      stepKart(kRoad2, inp, roadT, DT, []);
      stepKart(kGriddle, inp, griddleT, DT, []);
    }
    expect(kGriddle.driftT).toBeGreaterThan(kRoad2.driftT * 1.2);
  });

  it('mirror mode flips Z coordinates and 8-CPU mirrored races complete cleanly', () => {
    const def = trackById('sushi');
    const norm = getTrack(def, false);
    const mir = getTrack(def, true);
    expect(mir.mirrored).toBe(true);
    expect(mir.z[10]).toBeCloseTo(-norm.z[10], 4);

    const entrants = CHARACTERS.slice(0, 8).map((c, i) => ({ id: 'b' + i, name: c.name, char: c.id, bot: true }));
    const race = new Race('sushi', 1, entrants, 9, () => {}, 'normal', { mirror: true, speed: 'extra' });
    let steps = 0;
    while (race.phase !== 'done' && steps++ < 60 * 120) race.tick();
    expect(race.phase).toBe('done');
    expect(race.results.filter((r) => r.time !== null).length).toBe(8);
  });

  it('speed classes scale top speed monotonically', () => {
    expect(SPEED_CLASS_MUL.mild).toBeLessThan(SPEED_CLASS_MUL.crispy);
    expect(SPEED_CLASS_MUL.crispy).toBeLessThan(SPEED_CLASS_MUL.extra);
  });
});

describe('Crunch Sprinkles and Extra Crispy items', () => {
  it('10 sprinkles upgrade items to Extra Crispy and hits spill up to 3 sprinkles', () => {
    const entrants = [
      { id: 'a', name: 'A', char: 'hal', bot: false },
      { id: 'b', name: 'B', char: 'dill', bot: false },
    ];
    const race = new Race('picnic', 3, entrants, 5, () => {});
    while (race.phase !== 'racing') race.tick();
    const a = race.racer('a')!;
    a.kart.sprinkles = 10;
    a.item = 'espresso';
    a.count = 1;
    race.useItem('a');
    expect(a.kart.fireLevel).toBe(3);

    a.item = 'butter';
    a.count = 1;
    race.useItem('a');
    expect(race.objs.some((o) => o.kind === 'butter' && o.r > 1.8)).toBe(true);

    race.hit(a, 'spin', 'b');
    expect(a.kart.sprinkles).toBe(7);
  });
});

describe('Topping Battle mode', () => {
  it('spawns 8 racers in Lunchbox Arena with 3 toppings and finishes cleanly', () => {
    const entrants = CHARACTERS.slice(0, 8).map((c, i) => ({ id: 'b' + i, name: c.name, char: c.id, bot: true }));
    const events: RaceEvent[] = [];
    const race = new Race(ARENAS[0].id, 3, entrants, 11, (e) => events.push(e), 'normal', { mode: 'battle' });
    expect(race.arena?.id).toBe('lunchbox');
    for (const r of race.racers) expect(r.kart.toppings).toBe(3);

    // Simulate up to battle duration.
    let steps = 0;
    while (race.phase !== 'done' && steps++ < 60 * (BATTLE_DURATION + 6)) race.tick();
    expect(race.phase).toBe('done');
    expect(race.results.length).toBe(8);
    expect(events.some((e) => e.k === 'ko')).toBe(true);
  });
});
