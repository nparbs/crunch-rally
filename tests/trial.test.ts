import { describe, expect, it } from 'vitest';
import { CHARACTERS } from '../src/sim/characters';
import { Race } from '../src/sim/race';
import { TRACKS } from '../src/sim/tracks';
import { GHOST_HZ, GhostRecorder, ghostAt, parseGhost } from '../src/game/ghost';
import { Hints } from '../src/game/hints';
import { MEDAL_TIMES, medalFor, nextMedal } from '../src/game/medals';
import { Records, type KV } from '../src/game/records';

function memKV(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v) };
}

/** A fake run: drives along a line at 10 m/s, reporting every `step` seconds of race time. */
function record(seconds: number, step: number): GhostRecorder {
  const rec = new GhostRecorder('picnic', 'hal');
  for (let t = -1; t <= seconds + 1e-9; t += step) rec.sample(t, { x: 10 * Math.max(0, t), y: 1, z: -5, h: 0.5 });
  return rec;
}

describe('ghost recorder and playback', () => {
  it('records 20 frames a second whatever the frame rate', () => {
    for (const step of [1 / 60, 1 / 20, 0.13]) {
      const g = record(10, step).finish(10);
      expect(g.f.length / 4).toBe(10 * GHOST_HZ + 1);
    }
  });

  it('plays back the recorded positions, interpolated between frames', () => {
    const g = record(10, 1 / 60).finish(10);
    for (const t of [0, 0.03, 2.5, 7.77, 10]) {
      const p = ghostAt(g, t)!;
      expect(p.x).toBeCloseTo(10 * t, 1);
      expect(p.y).toBeCloseTo(1, 5);
      expect(p.h).toBeCloseTo(0.5, 2);
    }
  });

  it('blends across a slow frame instead of leaving a gap', () => {
    const rec = new GhostRecorder('picnic', 'hal');
    rec.sample(0, { x: 0, y: 0, z: 0, h: 0 });
    rec.sample(1, { x: 100, y: 0, z: 0, h: 0 }); // one frame took a whole second
    const g = rec.finish(1);
    expect(ghostAt(g, 0.5)!.x).toBeCloseTo(50, 1);
  });

  it('turns the short way round when the heading wraps', () => {
    const rec = new GhostRecorder('picnic', 'hal');
    rec.sample(0, { x: 0, y: 0, z: 0, h: 3.1 });
    rec.sample(0.05, { x: 0, y: 0, z: 0, h: -3.1 });
    const p = ghostAt(rec.finish(0.05), 0.025)!;
    expect(Math.abs(Math.cos(p.h) + 1)).toBeLessThan(0.01); // pointing near +-pi, not near 0
  });

  it('waits on the grid during the countdown and disappears after the finish', () => {
    const g = record(5, 1 / 30).finish(5);
    expect(ghostAt(g, -2)).toEqual(ghostAt(g, 0));
    expect(ghostAt(g, 5.2)).not.toBeNull();
    expect(ghostAt(g, 7)).toBeNull();
  });

  it('survives a round trip through JSON, and rejects damaged data', () => {
    const g = record(3, 1 / 60).finish(3);
    expect(parseGhost(JSON.stringify(g))).toEqual(g);
    expect(parseGhost(null)).toBeNull();
    expect(parseGhost('{nope')).toBeNull();
    expect(parseGhost(JSON.stringify({ ...g, f: [1, 2, 3] }))).toBeNull();
    expect(parseGhost(JSON.stringify({ ...g, f: [...g.f.slice(0, 7), 'x'] }))).toBeNull();
    expect(parseGhost(JSON.stringify({ ...g, v: 2 }))).toBeNull();
  });

  it('stays small enough for localStorage on a three-lap run', () => {
    const g = record(110, 1 / 60).finish(110);
    expect(JSON.stringify(g).length).toBeLessThan(100_000);
  });
});

describe('medals', () => {
  it('has ordered times for every track', () => {
    for (const t of TRACKS) {
      const m = MEDAL_TIMES[t.id];
      expect(m, t.id).toBeTruthy();
      expect(m.gold).toBeLessThan(m.silver);
      expect(m.silver).toBeLessThan(m.bronze);
    }
  });

  it('gives the best medal a time earns', () => {
    const m = MEDAL_TIMES.picnic;
    expect(medalFor('picnic', m.gold - 1)).toBe('gold');
    expect(medalFor('picnic', m.gold)).toBe('gold');
    expect(medalFor('picnic', m.gold + 0.01)).toBe('silver');
    expect(medalFor('picnic', m.silver + 0.01)).toBe('bronze');
    expect(medalFor('picnic', m.bronze + 0.01)).toBeNull();
    expect(medalFor('picnic', 0)).toBeNull();
    expect(medalFor('nowhere', 50)).toBeNull();
  });

  it('names the next target', () => {
    const m = MEDAL_TIMES.nacho;
    expect(nextMedal('nacho', null)).toEqual({ medal: 'bronze', time: m.bronze });
    expect(nextMedal('nacho', m.bronze - 1)).toEqual({ medal: 'silver', time: m.silver });
    expect(nextMedal('nacho', m.silver - 1)).toEqual({ medal: 'gold', time: m.gold });
    expect(nextMedal('nacho', m.gold)).toBeNull();
  });

  it('stays in step with the CPUs: a Normal CPU alone on each track earns a medal', () => {
    for (const t of TRACKS) {
      const race = new Race(t.id, 3, [{ id: 'cpu', name: 'cpu', char: CHARACTERS[0].id, bot: true }], 7, () => {}, 'normal');
      let n = 0;
      while (race.phase !== 'done' && n++ < 60 * 300) race.tick();
      const time = race.results[0].time!;
      expect(medalFor(t.id, time), `${t.id} ${time}`).not.toBeNull();
    }
  });
});

describe('best times', () => {
  const ghost = (time: number) => record(time, 1 / 30).finish(time);

  it('saves a first run as the best, with its ghost', () => {
    const kv = memKV();
    const r = new Records(kv);
    expect(r.get('picnic')).toBeNull();
    const s = r.submit('picnic', 90, [30, 29.5, 30.5], ghost(90));
    expect(s).toMatchObject({ newBest: true, newBestLap: true, previous: null, medal: 'bronze', medalUp: true });
    expect(r.get('picnic')).toEqual({ best: 90, bestLap: 29.5 });
    expect(r.ghost('picnic')!.time).toBe(90);
    expect(r.medal('picnic')).toBe('bronze');
  });

  it('keeps the old best and ghost after a slower run, but still takes a better lap', () => {
    const r = new Records(memKV());
    r.submit('picnic', 90, [30, 30, 30], ghost(90));
    const s = r.submit('picnic', 95, [33, 29, 33], ghost(95));
    expect(s).toMatchObject({ newBest: false, newBestLap: true, previous: 90, medalUp: false });
    expect(r.get('picnic')).toEqual({ best: 90, bestLap: 29 });
    expect(r.ghost('picnic')!.time).toBe(90);
  });

  it('replaces the ghost on a faster run and reports the medal step up', () => {
    const r = new Records(memKV());
    const m = MEDAL_TIMES.picnic;
    r.submit('picnic', m.bronze - 1, [30, 30, 30], ghost(m.bronze - 1));
    const s = r.submit('picnic', m.silver - 1, [27, 26.5, 26.5], ghost(m.silver - 1));
    expect(s).toMatchObject({ newBest: true, medal: 'silver', medalUp: true });
    expect(r.ghost('picnic')!.time).toBe(m.silver - 1);
    expect(r.submit('picnic', m.silver - 1.5, [26, 26, 27.5], ghost(m.silver - 1.5)).medalUp).toBe(false); // still silver
  });

  it('keeps tracks apart, ignores nonsense and survives damaged storage', () => {
    const kv = memKV();
    const r = new Records(kv);
    r.submit('picnic', 90, [30], ghost(90));
    expect(r.get('nacho')).toBeNull();
    expect(r.submit('nacho', NaN, [NaN], null).newBest).toBe(false);
    expect(r.submit('nacho', -3, [], null).newBest).toBe(false);
    expect(r.get('nacho')).toBeNull();
    kv.data.set('tt.picnic', '{broken');
    kv.data.set('ghost.picnic', 'garbage');
    expect(r.get('picnic')).toBeNull();
    expect(r.ghost('picnic')).toBeNull();
  });

  it('does not use a ghost saved under another track', () => {
    const kv = memKV();
    const r = new Records(kv);
    r.submit('picnic', 90, [30], ghost(90));
    kv.data.set('ghost.nacho', kv.data.get('ghost.picnic')!);
    expect(r.ghost('nacho')).toBeNull();
  });
});

describe('first-race hints', () => {
  it('shows each hint once and remembers across visits', () => {
    const kv = memKV();
    const h = new Hints(kv);
    expect(h.take('start')).toBe(true);
    expect(h.take('start')).toBe(false);
    expect(h.take('drift')).toBe(true);
    const later = new Hints(kv);
    expect(later.has('start')).toBe(true);
    expect(later.take('drift')).toBe(false);
    expect(later.take('boost')).toBe(true);
  });

  it('copes with damaged storage and words touch and keys differently', () => {
    const kv = memKV();
    kv.data.set('hints', '{"oops"');
    const h = new Hints(kv);
    expect(h.take('item')).toBe(true);
    expect(h.text('drift', true)).toContain('DRIFT');
    expect(h.text('drift', false)).toContain('SPACE');
  });
});

describe('time trial room', () => {
  it('a solo room with CPUs off starts a race with just the player and no protocol change', async () => {
    const { Room } = await import('../src/net/room');
    const { PROTOCOL_VERSION } = await import('../src/net/protocol');
    expect(PROTOCOL_VERSION).toBe(3);
    const got: { t: string; entrants?: unknown[] }[] = [];
    const room = new Room('SOLO');
    room.add({ id: 'me', send: (m) => got.push(m as never) }, 'Me', 'hal');
    room.handle('me', { t: 'settings', settings: { track: 'nacho', laps: 3, fill: false, cpu: 'normal', cup: false } });
    room.handle('me', { t: 'start' });
    const race = got.find((m) => m.t === 'race')!;
    expect(race.entrants).toHaveLength(1);
    expect(room.race!.racers).toHaveLength(1);
    for (let i = 0; i < 300; i++) room.tick();
    expect(room.race!.phase).toBe('racing');
  });
});
