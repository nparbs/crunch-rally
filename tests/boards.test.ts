import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Race } from '../src/sim/race';
import { GhostRecorder } from '../src/game/ghost';
import { dailyFor } from '../src/game/daily';
import type { SpeedClass } from '../src/sim/kart';
import { Boards, sanitizeName } from '../server/boards';
import { Bucket, MAX_BODY, makeApi } from '../server/api';

function drive(track: string, char: string, speed: SpeedClass, mirror: boolean, seed: number, level: 'easy' | 'hard' = 'hard') {
  const race = new Race(track, 3, [{ id: 'c', name: 'c', char, bot: true }], seed, () => {}, level, { mode: 'trial', speed, mirror });
  const rec = new GhostRecorder(track, char);
  let n = 0;
  while (race.phase !== 'done' && n++ < 60 * 400) {
    race.tick();
    if (race.time >= 0) rec.sample(race.time, race.racers[0].kart);
  }
  const time = race.results[0].time!;
  return { time, ghost: rec.finish(time) };
}
const pid = (n: number) => n.toString(16).padStart(16, '0');
const NOW = Date.UTC(2026, 11, 13, 12);

describe('boards', () => {
  const a = drive('picnic', 'hal', 'crispy', false, 1);
  const b = drive('picnic', 'kernel', 'crispy', false, 2, 'easy');

  it('starts with no file, makes the folder, and ranks times', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'crunch-')), 'nested', 'data');
    const db = new Boards(path.join(dir, 'crunch.db'), () => NOW);
    expect(db.view('t:picnic')!.total).toBe(0);
    expect(db.submit({ b: 't:picnic', pid: pid(1), name: 'Slow  <b>Poke</b>', time: b.time, ghost: b.ghost })).toMatchObject({ ok: true, rank: 1, improved: true });
    expect(db.submit({ b: 't:picnic', pid: pid(2), name: 'Fast', time: a.time, ghost: a.ghost })).toMatchObject({ ok: true, rank: 1 });
    const v = db.view('t:picnic', pid(1))!;
    expect(v.top.map((r) => r.name)).toEqual(['Fast', 'Slow bPokeb']);
    expect(v.top[1].you).toBe(true);
    expect(v.me?.rank).toBe(2);
    expect(db.ghost('t:picnic', 1)).toContain('"v":1');
    expect(db.ghost('t:picnic', 3)).toBeNull();
    db.backupTo(path.join(dir, 'backups', 'x.db'));
    expect(new Boards(path.join(dir, 'backups', 'x.db'), () => NOW).view('t:picnic')!.total).toBe(2);
    db.close();
    // Reopening the existing file keeps the data.
    expect(new Boards(path.join(dir, 'crunch.db'), () => NOW).view('t:picnic')!.total).toBe(2);
  });

  it('keeps only the personal best, and rejects copies, wrong racers and junk', () => {
    const db = new Boards(':memory:', () => NOW);
    db.submit({ b: 't:picnic', pid: pid(1), name: 'Me', time: a.time, ghost: a.ghost });
    const slower = db.submit({ b: 't:picnic', pid: pid(1), name: 'Me2', time: b.time, ghost: b.ghost });
    expect(slower).toMatchObject({ ok: true, improved: false, rank: 1 });
    expect((slower as { time: number }).time).toBeCloseTo(a.time, 2);
    expect(db.view('t:picnic')!.top[0].name).toBe('Me2');
    expect(db.submit({ b: 't:picnic', pid: pid(9), name: 'Thief', time: a.time, ghost: a.ghost })).toMatchObject({ ok: false });
    expect(db.submit({ b: 't:nope', pid: pid(1), time: a.time, ghost: a.ghost })).toMatchObject({ ok: false });
    expect(db.submit({ b: 't:picnic', pid: 'x', time: a.time, ghost: a.ghost })).toMatchObject({ ok: false });
    expect(db.submit({ b: 't:picnic', pid: pid(3), time: a.time - 5, ghost: a.ghost })).toMatchObject({ ok: false });
    expect(db.submit({ b: 't:nacho', pid: pid(3), time: a.time, ghost: a.ghost })).toMatchObject({ ok: false });
    expect(db.submit({ b: 't:picnic', pid: pid(3), time: 'fast', ghost: null })).toMatchObject({ ok: false });
  });

  it('runs the daily with its own conditions, only while it is open', () => {
    const d = dailyFor('2026-12-13');
    const run = drive(d.track, d.char, d.speed, d.mirror, 4);
    const db = new Boards(':memory:', () => NOW);
    expect(db.submit({ b: 'd:2026-12-13', pid: pid(1), name: 'Dee', time: run.time, ghost: run.ghost })).toMatchObject({ ok: true, rank: 1 });
    // The same run on a track board fails (wrong conditions), as does another day.
    expect(db.submit({ b: 't:' + d.track, pid: pid(2), name: 'x', time: run.time, ghost: run.ghost })).toMatchObject({ ok: d.speed === 'crispy' && !d.mirror });
    expect(db.submit({ b: 'd:2026-12-01', pid: pid(1), time: run.time, ghost: run.ghost })).toMatchObject({ ok: false });
    const late = new Boards(':memory:', () => NOW + 3 * 86_400_000);
    expect(late.submit({ b: 'd:2026-12-13', pid: pid(1), time: run.time, ghost: run.ghost })).toMatchObject({ ok: false, error: 'That daily is closed.' });
  });

  it('keeps ghosts only for the top 20, and prunes old dailies', () => {
    const db = new Boards(':memory:', () => NOW);
    for (let i = 0; i < 22; i++) {
      const r = drive('picnic', 'hal', 'crispy', false, 10 + i, 'easy');
      expect(db.submit({ b: 't:picnic', pid: pid(100 + i), name: 'P' + i, time: r.time, ghost: r.ghost })).toMatchObject({ ok: true });
    }
    const v = db.view('t:picnic')!;
    expect(v.total).toBe(22);
    expect(v.top).toHaveLength(20);
    expect(v.top.every((r) => r.ghost)).toBe(true);
    const old = new Boards(':memory:', () => NOW);
    expect(old.view('d:2026-10-01')!.total).toBe(0);
  }, 60_000);

  it('cleans names', () => {
    expect(sanitizeName('  <script>alert(1)</script>  ')).toBe('scriptalert1sc');
    expect(sanitizeName('')).toBe('Racer');
    expect(sanitizeName('ＦＵＬＬ　ＷＩＤＴＨ')).toBe('FULL WIDTH');
    expect(sanitizeName('a‮b\u0000c')).toBe('abc');
    expect(sanitizeName({})).toBe('Racer');
  });
});

describe('rate limits and the http api', () => {
  it('token bucket refills over time', () => {
    let t = 0;
    const b = new Bucket(2, 1, () => t);
    expect([b.take('a'), b.take('a'), b.take('a'), b.take('b')]).toEqual([true, true, false, true]);
    t = 1000;
    expect(b.take('a')).toBe(true);
    expect(b.take('a')).toBe(false);
  });

  it('serves boards, refuses oversized, non-JSON and cross-origin writes, and rate limits', async () => {
    const boards = new Boards(':memory:', () => NOW);
    const api = makeApi({ boards, allowedOrigins: ['https://ok.example'], clientIp: () => '1.2.3.4', writeBurst: 5 });
    const srv = http.createServer((q, r) => (api(q, r) ? undefined : r.writeHead(404).end()));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    const call = (method: string, p: string, body?: string, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; text: string }>((resolve) => {
        const q = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (r) => {
          let t = '';
          r.on('data', (c) => (t += c));
          r.on('end', () => resolve({ status: r.statusCode ?? 0, text: t }));
        });
        q.on('error', () => resolve({ status: 0, text: '' }));
        q.end(body);
      });
    const json = { 'content-type': 'application/json', origin: 'https://ok.example' };
    expect((await call('GET', '/api/board?b=t:picnic')).status).toBe(200);
    expect((await call('GET', '/api/board?b=zzz')).status).toBe(404);
    expect((await call('GET', '/api/ghost?b=t:picnic&rank=1')).status).toBe(404);
    expect((await call('POST', '/api/run', '{}', { ...json, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('POST', '/api/run', '{}', { 'content-type': 'text/plain', origin: 'https://ok.example' })).status).toBe(415);
    expect((await call('POST', '/api/run', 'x'.repeat(MAX_BODY + 10), json)).status).toBeOneOf([413, 0]);
    expect((await call('POST', '/api/run', '{nope', json)).status).toBe(400);
    expect((await call('POST', '/api/run', '{}', json)).status).toBe(422);
    // Writes are limited to 5 in a burst; 4 were accepted into the bucket above (the 413 counts too).
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await call('POST', '/api/run', '{}', json)).status);
    expect(codes).toContain(429);
    srv.close();
  });
});
