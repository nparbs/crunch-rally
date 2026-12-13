// Plausibility checks for a submitted time-trial run. The page simulates its own kart, so the
// server cannot replay the run; instead it checks that the submitted ghost (the kart's position 20
// times a second) is something the physics could have produced:
//   - the claimed time is above a floor (physics top speed, and a share of the gold medal time),
//   - the ghost starts on the grid, stays on or next to the road, and never moves faster than a
//     kart can (with a sustained-speed check that boosts alone cannot beat),
//   - it makes real progress along the track and crosses the finish line at the claimed time,
//   - the few jumps it may contain (falling in salsa and respawning) never gain ground.
// It is an envelope, not proof: a determined cheater can draw a ghost that fits, but cannot post a
// time that is just a number, a teleport, or a wrong-track or wrong-racer run.

import { newKart, placeOnGrid, statsFor, SPEED_CLASS_MUL, type SpeedClass } from '../sim/kart';
import { SHOULDER, getTrack } from '../sim/track';
import { trackById } from '../sim/tracks';
import { GHOST_HZ, type Ghost } from './ghost';
import { MEDAL_TIMES } from './medals';

export interface RunClaim {
  track: string;
  laps: number;
  char: string;
  speed: SpeedClass;
  mirror: boolean;
  time: number;
  ghost: Ghost;
}

export const MAX_TIME = 300;
export const MIN_TIME = 20;
/** Fastest speed anything reaches, relative to the racer's top speed. Measured on CPU laps: up to about 2.0 (fire boost 1.48 plus conveyor belts), so this leaves headroom. */
const PEAK = 2.4;
/** Average speed over any 20 s, relative to top speed. Measured on CPU laps: up to about 1.55 (Sushi Bar's belts); boosts last a couple of seconds, so a long average cannot sit near the peak. */
const SUSTAINED = 1.75;
const WINDOW = 20 * GHOST_HZ;
const MAX_JUMPS = 12;
const MAX_JUMP = 80;
/** A run may not be faster than this share of the gold medal time (CPUs set gold; a person can be a bit better). */
const GOLD_SHARE = 0.8;

export function runFloor(track: string, laps: number, char: string, speed: SpeedClass): number {
  const t = getTrack(trackById(track));
  const top = statsFor(char).max * (SPEED_CLASS_MUL[speed] ?? 1);
  const physics = (t.length * laps) / (top * PEAK);
  const gold = MEDAL_TIMES[track]?.gold ?? 0;
  return Math.max(MIN_TIME, physics, (gold * GOLD_SHARE) / (SPEED_CLASS_MUL[speed] ?? 1));
}

/** Null if the run is plausible, otherwise a short reason. */
export function verifyRun(c: RunClaim): string | null {
  const g = c.ghost;
  if (!(c.time >= MIN_TIME) || c.time > MAX_TIME || !Number.isFinite(c.time)) return 'time out of range';
  if (c.time < runFloor(c.track, c.laps, c.char, c.speed)) return 'faster than the floor';
  if (!g || g.v !== 1 || g.track !== c.track || g.char !== c.char) return 'ghost does not match the run';
  if (!Array.isArray(g.f) || g.f.length % 4 !== 0) return 'bad ghost';
  if (Math.abs(g.time - c.time) > 0.01) return 'ghost time differs';
  const n = g.f.length / 4;
  const want = Math.ceil(c.time * GHOST_HZ) + 1;
  if (Math.abs(n - want) > 1) return 'ghost length does not match the time';
  for (let i = 0; i < g.f.length; i++) if (typeof g.f[i] !== 'number' || !Number.isFinite(g.f[i]) || Math.abs(g.f[i]) > 5000) return 'bad ghost numbers';

  const track = getTrack(trackById(c.track), c.mirror);
  const L = track.length;
  const top = statsFor(c.char).max * (SPEED_CLASS_MUL[c.speed] ?? 1);
  const dt = 1 / GHOST_HZ;
  const stepMax = top * PEAK * dt * 1.1 + 0.4;

  // Start on pole.
  const k = newKart('v', c.char);
  placeOnGrid(k, track, 0);
  if (Math.hypot(g.f[0] - k.x, g.f[2] - k.z) > 4) return 'does not start on the grid';

  let hint = -1;
  let prevS = 0;
  let cum = 0; // distance raced since the start line (negative before it)
  let jumps = 0;
  let jumpGain = 0;
  let finishedAt = -1;
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = g.f[i * 4], y = g.f[i * 4 + 1], z = g.f[i * 4 + 2];
    const loc = track.locate(x, z, hint, y);
    hint = loc.i;
    // Past a drop-off the kart falls before it respawns, so frames below the road level are not held to the road's width.
    const reach = loc.half + SHOULDER[loc.edge] + (loc.edge === 'kill' ? 8 : 3);
    if (Math.abs(loc.lat) > reach && y > loc.y - 0.5) return 'off the track';
    if (i === 0) {
      prevS = loc.s > L / 2 ? loc.s - L : loc.s;
      cum = prevS;
      continue;
    }
    const px = g.f[i * 4 - 4], pz = g.f[i * 4 - 2];
    const d = Math.hypot(x - px, z - pz);
    let ds = loc.s - (((prevS % L) + L) % L);
    if (ds > L / 2) ds -= L;
    else if (ds < -L / 2) ds += L;
    prevS += ds;
    if (d > stepMax) {
      // Only a respawn after a fall may jump, and it always sets you back.
      // (Where a respawn lands can read a few metres ahead of where the fall started on a bend, so small gains are tolerated.)
      jumpGain += Math.max(0, ds);
      if (++jumps > MAX_JUMPS || d > MAX_JUMP || ds > 20 || jumpGain > 45) return 'jumps in the ghost';
      dist[i] = 0;
    } else {
      dist[i] = d;
    }
    cum += ds;
    if (finishedAt < 0 && cum >= c.laps * L - 3) finishedAt = i;
    if (i >= WINDOW) {
      let sum = 0;
      for (let j = i - WINDOW + 1; j <= i; j++) sum += dist[j];
      if (sum > top * SUSTAINED * (WINDOW / GHOST_HZ)) return 'too fast for too long';
    }
  }
  if (finishedAt < 0) return 'never finishes';
  if (Math.abs(finishedAt * dt - c.time) > 0.4) return 'finish does not match the time';
  return null;
}
