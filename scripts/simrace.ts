// Full CPU races, printed. Usage: node simrace.mjs [trackId...] [--cpu=easy|normal|hard] (default: every track, normal)
import { CHARACTERS } from '../src/sim/characters';
import { Race, type RaceEvent } from '../src/sim/race';
import { TRACKS } from '../src/sim/tracks';
const ids = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const LAPS = 3;
const cpu = (process.argv.find((a) => a.startsWith('--cpu='))?.slice(6) ?? 'normal') as 'easy' | 'normal' | 'hard';
for (const id of ids.length ? ids : TRACKS.map((t) => t.id)) {
  const ev: RaceEvent[] = [];
  const race = new Race(id, LAPS, CHARACTERS.map((c) => ({ id: c.id, name: c.name, char: c.id, bot: true })), 3, (e) => ev.push(e), cpu);
  let n = 0;
  // Falls aren't race events, so watch each kart's fall timer. Also note where on the lap they fell.
  const falling = new Map<string, boolean>();
  const fallAt: number[] = [];
  let iceSteps = 0, iceSpeed = 0, roadSteps = 0, roadSpeed = 0;
  while (race.phase !== 'done' && n++ < 60 * 400) {
    race.tick();
    for (const r of race.racers) {
      const f = r.kart.fallT > 0;
      if (f && !falling.get(r.id)) fallAt.push(r.kart.safeS / race.track.length);
      falling.set(r.id, f);
      if (race.phase !== 'racing' || r.kart.finished) continue;
      if (r.kart.surface === 'ice') (iceSteps++, (iceSpeed += r.kart.speed));
      else (roadSteps++, (roadSpeed += r.kart.speed));
    }
  }
  const count = (k: string) => ev.filter((e) => e.k === k).length;
  console.log(id, 'len', race.track.length.toFixed(0), 'secs', (n / 60).toFixed(1));
  console.log(' results', race.results.map((r) => `${r.place}.${r.char} ${r.time?.toFixed(1)}`).join(' | '));
  const times = race.results.filter((r) => r.time).map((r) => r.time! / LAPS);
  console.log(' finished', times.length, 'avg lap', (times.reduce((a, b) => a + b, 0) / (times.length || 1)).toFixed(1), 'best lap avg', Math.min(...times).toFixed(1));
  console.log(' items', count('item'), 'hits', count('hit'), 'blocked', count('blocked'), 'abilities', count('ability'), 'go', count('go'));
  const hitKinds: Record<string, number> = {};
  for (const e of ev) if (e.k === 'hit') hitKinds[e.kind] = (hitKinds[e.kind] ?? 0) + 1;
  console.log(' hit kinds', JSON.stringify(hitKinds));
  console.log(' falls', fallAt.length, fallAt.map((f) => f.toFixed(2)).sort().join(' '));
  console.log(' avg speed road', (roadSpeed / (roadSteps || 1)).toFixed(1), iceSteps ? 'ice ' + (iceSpeed / iceSteps).toFixed(1) : '');
}
