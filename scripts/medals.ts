// Measures time-trial medal targets from CPU laps. Usage: node medals.mjs [trackId...]
// Each CPU drives 3 laps alone on the track (no rivals, so no hits and no slipstream), at every
// difficulty and with every racer. Prints the 3-lap time per level and the suggested medal times.
import { CHARACTERS } from '../src/sim/characters';
import { Race } from '../src/sim/race';
import { CPU_LEVELS } from '../src/sim/bot';
import { TRACKS } from '../src/sim/tracks';

const LAPS = 3;
const RUNS = 3; // repeats per racer and level: CPUs use Math.random()
const ids = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

for (const id of ids.length ? ids : TRACKS.map((t) => t.id)) {
  const byLevel: Record<string, number[]> = {};
  for (const level of CPU_LEVELS) {
    const times: number[] = [];
    for (const c of CHARACTERS) {
      for (let r = 0; r < RUNS; r++) {
        const race = new Race(id, LAPS, [{ id: 'cpu', name: c.name, char: c.id, bot: true }], r + 1, () => {}, level);
        let n = 0;
        while (race.phase !== 'done' && n++ < 60 * 400) race.tick();
        const t = race.results[0]?.time;
        if (t) times.push(t);
      }
    }
    byLevel[level] = times;
  }
  const f = (a: number[]) => `min ${Math.min(...a).toFixed(1)} med ${median(a).toFixed(1)} max ${Math.max(...a).toFixed(1)} (n=${a.length})`;
  console.log(id);
  for (const level of CPU_LEVELS) console.log(' ', level.padEnd(7), f(byLevel[level]));
}
