import { describe, expect, it } from 'vitest';
import type { RoomSettings, ServerMsg } from '../src/net/protocol';
import { AWAY_GRACE, Room } from '../src/net/room';
import { getTrack } from '../src/sim/track';
import { TRACKS, trackById } from '../src/sim/tracks';

function peer(id: string) {
  const got: ServerMsg[] = [];
  return { p: { id, send: (m: ServerMsg) => got.push(m) }, got, last: <T extends ServerMsg['t']>(t: T) => [...got].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined };
}

describe('room', () => {
  it('first player hosts; only the host changes settings and starts', () => {
    const room = new Room('ABCD');
    const a = peer('a'), b = peer('b');
    room.add(a.p, 'Ann', 'hal');
    room.add(b.p, 'Bo<b>', 'nope');
    const info = b.last('room')!;
    expect(info.host).toBe('a');
    expect(info.players.map((p) => p.name)).toEqual(['Ann', 'Bob']);
    expect(info.players[1].char).toBe('hal'); // unknown character falls back
    room.handle('b', { t: 'settings', settings: { track: 'nacho', laps: 9, fill: false, cpu: 'hard' } });
    expect(room.settings.track).toBe('picnic');
    // An older page sends no CPU level: keep the current one.
    room.handle('a', { t: 'settings', settings: { track: 'nacho', laps: 9, fill: true } as RoomSettings });
    expect(room.settings).toEqual({ track: 'nacho', laps: 5, fill: true, cpu: 'normal', cup: false });
    room.handle('a', { t: 'settings', settings: { ...room.settings, cpu: 'hard' } });
    expect(room.settings.cpu).toBe('hard');
    room.handle('a', { t: 'settings', settings: { ...room.settings, cpu: 'nightmare' as never } });
    expect(room.settings.cpu).toBe('hard');
    room.handle('b', { t: 'start' });
    expect(room.race).toBeNull();
    room.handle('a', { t: 'start' });
    expect(room.race).not.toBeNull();
    const race = b.last('race')!;
    expect(race.entrants.length).toBe(8);
    expect(race.entrants.filter((e) => !e.bot).map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('a whole race with two reporting players reaches results, and the host passes on', () => {
    const room = new Room('WXYZ');
    const a = peer('a'), b = peer('b');
    room.add(a.p, 'Ann', 'glaze');
    room.add(b.p, 'Bob', 'fizz');
    room.handle('a', { t: 'settings', settings: { track: 'picnic', laps: 1, fill: true, cpu: 'easy' } });
    room.handle('a', { t: 'start' });
    const race = room.race!;
    const tr = getTrack(trackById('picnic'));
    // Player "a" drives the centerline at 24 m/s; "b" leaves mid-race and a CPU takes over.
    const ka = race.racer('a')!.kart;
    let s = ka.s;
    let ticks = 0;
    while (room.race && ticks < 60 * 200) {
      room.tick();
      ticks++;
      if (race.time > 0) {
        s += 24 / 60;
        const p = tr.pointAt(s, 0);
        if (ticks % 3 === 0) room.handle('a', { t: 'st', s: { x: p.x, y: p.y, z: p.z, h: p.h, sp: 24, dr: 0, tr: 0, air: false, boost: false, fall: false } });
      }
      if (ticks === 60 * 10) room.remove('b');
    }
    expect(room.race).toBeNull();
    const done = a.got.find((m) => m.t === 'ev' && m.e.k === 'done');
    expect(done).toBeTruthy();
    const results = (done as { e: { results: { id: string; time: number | null }[] } }).e.results;
    expect(results.find((r) => r.id === 'a')!.time).toBeGreaterThan(25);
    expect(a.got.some((m) => m.t === 'snap')).toBe(true);
    expect(a.last('room')!.phase).toBe('lobby');
    room.remove('a');
    expect(room.size).toBe(0);
  });

  it('holds a seat after a dropped connection and gives the kart back on rejoin', () => {
    const room = new Room('BACK');
    const a = peer('a'), b = peer('b');
    const keyA = room.add(a.p, 'Ann', 'hal');
    room.add(b.p, 'Bob', 'fizz');
    expect(keyA).toMatch(/^[0-9a-f]{24}$/);
    expect(a.last('room')!.key).toBe(keyA);
    room.handle('a', { t: 'start' });
    const race = room.race!;
    for (let i = 0; i < 60 * 5; i++) room.tick();
    // Ann's connection drops: Bob becomes host, a CPU drives Ann's kart, and her seat is kept.
    room.detach('a', a.p);
    expect(room.size).toBe(2);
    expect(room.host).toBe('b');
    expect(race.racer('a')!.bot).toBe(true);
    expect(b.last('room')!.players.find((p) => p.id === 'a')!.away).toBe(true);
    for (let i = 0; i < 60 * 3; i++) room.tick();
    // A stale close from the old socket after she is back must not unseat her.
    const a2 = peer('a');
    expect(room.rejoin(a2.p, 'wrong')).toBe(false);
    expect(room.rejoin(a2.p, keyA)).toBe(true);
    room.detach('a', a.p);
    expect(race.racer('a')!.bot).toBe(false);
    const again = a2.last('race')!;
    expect(again.resume!.time).toBeGreaterThan(4);
    expect(again.resume!.kart.id).toBe('a');
    expect(again.entrants.length).toBe(8);
    expect(b.last('room')!.players.find((p) => p.id === 'a')!.away).toBeUndefined();
    // Gone for longer than the grace: the seat is freed.
    room.detach('a', a2.p);
    for (let i = 0; i < 60 * (AWAY_GRACE + 1); i++) room.tick();
    expect(room.size).toBe(1);
  });

  it('draws the track from the host pick and the votes', () => {
    const room = new Room('VOTE');
    const a = peer('a'), b = peer('b'), c = peer('c');
    room.add(a.p, 'Ann', 'hal');
    room.add(b.p, 'Bob', 'fizz');
    room.add(c.p, 'Cy', 'dill');
    room.handle('b', { t: 'vote', track: 'nacho' });
    room.handle('c', { t: 'vote', track: 'nope' });
    expect(a.last('room')!.players.map((p) => p.vote)).toEqual([undefined, 'nacho', undefined]);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      room.handle('b', { t: 'vote', track: 'nacho' });
      room.handle('a', { t: 'settings', settings: { ...room.settings, track: 'picnic' } });
      room.handle('a', { t: 'start' });
      seen.add(room.race!.track.def.id);
      room.race = null;
    }
    expect([...seen].sort()).toEqual(['nacho', 'picnic']);
  });

  it('a Snack Cup visits every track once and adds up points', () => {
    const room = new Room('CUPS');
    const a = peer('a');
    room.add(a.p, 'Ann', 'hal');
    room.handle('a', { t: 'settings', settings: { track: 'nacho', laps: 1, fill: true, cpu: 'easy', cup: true } });
    const visited: string[] = [];
    for (let round = 0; round < TRACKS.length; round++) {
      room.handle('a', { t: 'start' });
      const race = room.race!;
      visited.push(race.track.def.id);
      // Ann drives the centerline at 24 m/s so the race can finish.
      const tr = race.track;
      let s = race.racer('a')!.kart.s;
      let ticks = 0;
      while (room.race && ticks++ < 60 * 300) {
        room.tick();
        if (race.time > 0 && ticks % 3 === 0) {
          s += (24 / 60) * 3;
          const p = tr.pointAt(s, 0);
          room.handle('a', { t: 'st', s: { x: p.x, y: p.y, z: p.z, h: p.h, sp: 24, dr: 0, tr: 0, air: false, boost: false, fall: false } });
        }
      }
      expect(room.race).toBeNull();
      expect(room.cup!.round).toBe(round + 1);
    }
    expect(visited[0]).toBe('nacho');
    expect([...visited].sort()).toEqual(TRACKS.map((t) => t.id).sort());
    const table = a.last('room')!.cup!.table;
    expect(table.length).toBe(8);
    expect(table[0].pts).toBeGreaterThanOrEqual(table[7].pts);
    // The points given out add up: 58 a race.
    expect(table.reduce((n, r) => n + r.pts, 0)).toBe(TRACKS.length * 58);
    // Starting again begins a fresh cup.
    room.handle('a', { t: 'start' });
    expect(room.cup!.round).toBe(0);
    expect(room.cup!.table.length).toBe(0);
  });

  it('ignores teleporting reports', () => {
    const room = new Room('TELE');
    const a = peer('a');
    room.add(a.p, 'Ann', 'hal');
    room.handle('a', { t: 'start' });
    const k = room.race!.racer('a')!.kart;
    const x = k.x;
    room.handle('a', { t: 'st', s: { x: x + 500, y: 0, z: k.z + 500, h: 0, sp: 10, dr: 0, tr: 0, air: false, boost: false, fall: false } });
    expect(k.x).toBe(x);
  });
});
