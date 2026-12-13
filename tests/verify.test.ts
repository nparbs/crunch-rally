import { describe, expect, it } from 'vitest';
import { Race } from '../src/sim/race';
import { TRACKS } from '../src/sim/tracks';
import { CHARACTERS } from '../src/sim/characters';
import type { SpeedClass } from '../src/sim/kart';
import { GhostRecorder, type Ghost } from '../src/game/ghost';
import { verifyRun, runFloor, type RunClaim } from '../src/game/verify';
import { boardConditions, dailyFor, dailyKey, dailyOpen, isDailyKey } from '../src/game/daily';

/** A CPU drives 3 laps alone and is recorded the way the page records a player. */
function drive(track: string, char: string, speed: SpeedClass, mirror: boolean, seed: number, level: 'easy' | 'normal' | 'hard' = 'hard'): RunClaim {
  const race = new Race(track, 3, [{ id: 'c', name: 'c', char, bot: true }], seed, () => {}, level, { mode: 'trial', speed, mirror });
  const rec = new GhostRecorder(track, char);
  let n = 0;
  while (race.phase !== 'done' && n++ < 60 * 400) {
    race.tick();
    if (race.phase === 'racing' || race.time >= 0) rec.sample(race.time, race.racers[0].kart);
  }
  const time = race.results[0].time!;
  return { track, laps: 3, char, speed, mirror, time, ghost: rec.finish(time) };
}

describe('run plausibility', () => {
  it('accepts real CPU runs on every track, mirrored and not, at every speed class', () => {
    const speeds: SpeedClass[] = ['mild', 'crispy', 'extra'];
    TRACKS.forEach((t, i) => {
      for (const mirror of [false, true]) {
        const speed = speeds[(i + (mirror ? 1 : 0)) % 3];
        const c = drive(t.id, CHARACTERS[(i * 3) % CHARACTERS.length].id, speed, mirror, i + 1);
        expect(verifyRun(c), `${t.id} mirror=${mirror} ${speed} ${c.time}`).toBeNull();
      }
    });
  }, 120_000);

  it('accepts the fastest racers on the fastest class', () => {
    const fast = [...CHARACTERS].sort((a, b) => b.speed - a.speed).slice(0, 3);
    for (const c of fast) for (const t of TRACKS) expect(verifyRun(drive(t.id, c.id, 'extra', false, 7)), `${c.id} ${t.id}`).toBeNull();
  }, 120_000);

  const base = drive('picnic', 'hal', 'crispy', false, 3);

  it('rejects a faster claimed time than the ghost shows', () => {
    const c = { ...base, time: base.time - 10, ghost: { ...base.ghost, time: base.time - 10 } };
    expect(verifyRun(c)).not.toBeNull();
  });
  it('rejects a time below the floor even with a matching ghost', () => {
    const t = runFloor('picnic', 3, 'hal', 'crispy') - 1;
    expect(verifyRun({ ...base, time: t, ghost: { ...base.ghost, time: t } })).toBe('faster than the floor');
  });
  it('rejects a ghost from another track, racer or mirror setting', () => {
    expect(verifyRun({ ...base, track: 'nacho' })).not.toBeNull();
    expect(verifyRun({ ...base, char: 'brock' })).not.toBeNull();
    expect(verifyRun({ ...base, mirror: true })).not.toBeNull();
  });
  it('rejects a teleporting ghost', () => {
    const f = base.ghost.f.slice();
    // Skip ahead by dropping a stretch of frames: the ghost then jumps along the road.
    const cut = f.slice(0, 400 * 4).concat(f.slice(900 * 4));
    const g: Ghost = { ...base.ghost, f: cut };
    expect(verifyRun({ ...base, ghost: g })).not.toBeNull();
  });
  it('rejects a ghost squeezed into less time (too fast)', () => {
    const k = 0.7;
    const frames = Math.ceil(base.time * k * 20) + 1;
    const f: number[] = [];
    for (let i = 0; i < frames; i++) {
      const j = Math.min(base.ghost.f.length / 4 - 1, Math.round(i / k));
      f.push(...base.ghost.f.slice(j * 4, j * 4 + 4));
    }
    const time = base.time * k;
    expect(verifyRun({ ...base, time, ghost: { ...base.ghost, time, f } })).not.toBeNull();
  });
  it('rejects a ghost that sits off the road, and one that never finishes', () => {
    const f = base.ghost.f.map((v, i) => (i % 4 === 0 ? v + 200 : v));
    expect(verifyRun({ ...base, ghost: { ...base.ghost, f } })).not.toBeNull();
    const half = base.ghost.f.slice(0, Math.floor(base.ghost.f.length / 2 / 4) * 4);
    expect(verifyRun({ ...base, ghost: { ...base.ghost, f: half } })).not.toBeNull();
  });
  it('rejects junk', () => {
    expect(verifyRun({ ...base, time: NaN })).not.toBeNull();
    expect(verifyRun({ ...base, ghost: { ...base.ghost, f: [1, 2, 3] } })).not.toBeNull();
    expect(verifyRun({ ...base, ghost: { ...base.ghost, f: base.ghost.f.map(() => NaN) } })).not.toBeNull();
  });
});

describe('daily challenge', () => {
  it('is the same for a date everywhere and valid', () => {
    const a = dailyFor('2026-12-13'), b = dailyFor('2026-12-13');
    expect(a).toEqual(b);
    expect(TRACKS.some((t) => t.id === a.track)).toBe(true);
    expect(CHARACTERS.some((c) => c.id === a.char)).toBe(true);
  });
  it('never repeats the track on consecutive days and varies over a month', () => {
    const tracks = new Set<string>();
    let prev = '';
    for (let d = 0; d < 60; d++) {
      const key = dailyKey(Date.UTC(2026, 11, 1) + d * 86_400_000);
      const t = dailyFor(key).track;
      expect(t).not.toBe(prev);
      prev = t;
      tracks.add(t);
    }
    expect(tracks.size).toBe(TRACKS.length);
  });
  it('validates board ids and the open window', () => {
    expect(isDailyKey('2026-12-13')).toBe(true);
    expect(isDailyKey('2026-13-45')).toBe(false);
    expect(boardConditions('t:picnic')?.char).toBeNull();
    expect(boardConditions('t:nope')).toBeNull();
    expect(boardConditions('x')).toBeNull();
    expect(boardConditions('d:2026-12-13')?.char).toBe(dailyFor('2026-12-13').char);
    const now = Date.UTC(2026, 11, 13, 12);
    expect(dailyOpen('2026-12-13', now)).toBe(true);
    expect(dailyOpen('2026-12-12', now)).toBe(true);
    expect(dailyOpen('2026-12-11', now)).toBe(false);
    expect(dailyOpen('2026-12-14', now)).toBe(false);
  });
});
