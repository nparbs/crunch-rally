import { describe, expect, it } from 'vitest';
import { newAutoDrift, stepAutoDrift } from '../src/game/input';
import { sanitizePrefs, DEFAULT_PREFS } from '../src/game/prefs';
import { newKart, padsFor, placeOnGrid, stepKart, type KartEvent } from '../src/sim/kart';
import { getTrack } from '../src/sim/track';
import { TRACKS } from '../src/sim/tracks';

describe('prefs validation', () => {
  it('falls back to defaults for junk and clamps ranges', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs('x')).toEqual(DEFAULT_PREFS);
    const p = sanitizePrefs({ master: 5, music: -1, sfx: 'loud', shake: 'no', tiltSens: 9, steerSide: 'middle', tilt: true, autoDrift: true });
    expect(p.master).toBe(1);
    expect(p.music).toBe(0);
    expect(p.sfx).toBe(DEFAULT_PREFS.sfx);
    expect(p.shake).toBe(true);
    expect(p.tiltSens).toBe(2);
    expect(p.steerSide).toBe('left');
    expect(p.tilt && p.autoDrift).toBe(true);
    expect(sanitizePrefs({ master: NaN }).master).toBe(DEFAULT_PREFS.master);
  });
});

describe('auto-drift', () => {
  it('needs gas, hard steering and 0.2 s; releases on ease, flip or gas off', () => {
    const s = newAutoDrift();
    const dt = 1 / 60;
    expect(stepAutoDrift(s, 1, false, dt)).toBe(false);
    let n = 0;
    while (!stepAutoDrift(s, 1, true, dt)) n++;
    expect(n * dt).toBeGreaterThan(0.15);
    expect(n * dt).toBeLessThan(0.25);
    expect(stepAutoDrift(s, 0.5, true, dt)).toBe(true); // hysteresis
    expect(stepAutoDrift(s, 0.2, true, dt)).toBe(false); // eased off
    for (let i = 0; i < 20; i++) stepAutoDrift(s, 1, true, dt);
    expect(stepAutoDrift(s, -0.6, true, dt)).toBe(false); // flipped
    for (let i = 0; i < 20; i++) stepAutoDrift(s, 1, true, dt);
    expect(stepAutoDrift(s, 1, false, dt)).toBe(false); // gas released
    const t = newAutoDrift();
    for (let i = 0; i < 30; i++) expect(stepAutoDrift(t, 0.7, true, dt)).toBe(false); // not hard enough
  });

  it('drives a real kart into a drift, charges a tier and fires the boost', () => {
    const t = getTrack(TRACKS.find((d) => d.id === 'picnic') ?? TRACKS[0]);
    const k = newKart('a', 'dill');
    placeOnGrid(k, t, 0);
    const pads = padsFor(t);
    const dt = 1 / 60;
    for (let i = 0; i < 180; i++) stepKart(k, { throttle: 1, steer: 0, drift: false }, t, dt, pads);
    expect(k.speed).toBeGreaterThan(10);
    const s = newAutoDrift();
    const events: KartEvent[] = [];
    let drifted = false, maxTier = 0;
    for (let i = 0; i < 240; i++) {
      const drift = stepAutoDrift(s, 1, true, dt);
      events.push(...stepKart(k, { throttle: 1, steer: 1, drift }, t, dt, pads));
      if (k.drift !== 0) drifted = true;
      maxTier = Math.max(maxTier, k.tier);
      if (k.fallT > 0) break;
    }
    expect(drifted).toBe(true);
    expect(maxTier).toBeGreaterThanOrEqual(1);
    const ev = stepKart(k, { throttle: 1, steer: 0, drift: stepAutoDrift(s, 0, true, dt) }, t, dt, pads);
    expect(ev.some((e) => e.k === 'mt')).toBe(true);
  });
});
