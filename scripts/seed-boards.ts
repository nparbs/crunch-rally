// Dev only: posts CPU runs to a local server so the leaderboards have something in them.
// Usage: npx esbuild scripts/seed-boards.ts --bundle --platform=node --format=esm --outfile=$TEMP/seed.mjs && node $TEMP/seed.mjs http://localhost:8913 [count]
import { Race } from '../src/sim/race';
import { CHARACTERS } from '../src/sim/characters';
import { TRACKS } from '../src/sim/tracks';
import { GhostRecorder } from '../src/game/ghost';
import { boardConditions, dailyBoard, dailyKey, trackBoard } from '../src/game/daily';
import type { CpuLevel } from '../src/sim/bot';

const base = process.argv[2] ?? 'http://localhost:8913';
const count = Number(process.argv[3] ?? 6);
const NAMES = ['Crumb', 'Pip', 'Waffle', 'Zest', 'Nacho Mama', 'Tater', 'Biscotti', 'Sprout', 'Jelly', 'Mochi'];
const levels: CpuLevel[] = ['hard', 'normal', 'easy'];

for (const board of [dailyBoard(dailyKey()), ...TRACKS.map((t) => trackBoard(t.id))]) {
  const c = boardConditions(board)!;
  for (let i = 0; i < count; i++) {
    const char = c.char ?? CHARACTERS[(i * 5 + board.length) % CHARACTERS.length].id;
    const race = new Race(c.track, c.laps, [{ id: 'c', name: 'c', char, bot: true }], 100 + i, () => {}, levels[i % 3], { mode: 'trial', speed: c.speed, mirror: c.mirror });
    const rec = new GhostRecorder(c.track, char);
    let n = 0;
    while (race.phase !== 'done' && n++ < 60 * 400) {
      race.tick();
      if (race.time >= 0) rec.sample(race.time, race.racers[0].kart);
    }
    const time = race.results[0].time!;
    const pid = (i * 7919 + board.length * 31 + 1).toString(16).padStart(16, 'a');
    const r = await fetch(base + '/api/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ b: board, pid, name: NAMES[i % NAMES.length], time, ghost: rec.finish(time) }),
    });
    console.log(board, NAMES[i % NAMES.length], time.toFixed(2), r.status, (await r.text()).slice(0, 80));
  }
}
