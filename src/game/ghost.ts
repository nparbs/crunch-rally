// Time-trial ghosts: the kart's position, sampled 20 times a second and played back. No inputs are
// recorded, so the physics does not have to be deterministic.

import { wrapAngle } from '../sim/math';

export const GHOST_HZ = 20;

export interface Ghost {
  v: 1;
  track: string;
  char: string;
  time: number; // race time the run took, in seconds
  /** x, y, z, heading for each frame; frame i is at race time i / GHOST_HZ. */
  f: number[];
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  h: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export class GhostRecorder {
  private f: number[] = [];
  private last: (Pose & { t: number }) | null = null;

  constructor(readonly track: string, readonly char: string) {}

  get frames(): number {
    return this.f.length / 4;
  }

  /** Call every frame with the race clock. Fills in frames that a slow frame skipped by blending from the last sample. */
  sample(clock: number, k: Pose): void {
    if (clock < 0) return;
    const prev = this.last;
    let n = this.frames;
    while (n / GHOST_HZ <= clock + 1e-9) {
      const ft = n / GHOST_HZ;
      const a = prev && clock > prev.t ? Math.min(1, Math.max(0, (ft - prev.t) / (clock - prev.t))) : 1;
      const p = prev ? { x: prev.x + (k.x - prev.x) * a, y: prev.y + (k.y - prev.y) * a, z: prev.z + (k.z - prev.z) * a, h: prev.h + wrapAngle(k.h - prev.h) * a } : k;
      this.f.push(r2(p.x), r2(p.y), r2(p.z), r3(p.h));
      n++;
    }
    this.last = { t: clock, x: k.x, y: k.y, z: k.z, h: k.h };
  }

  /** The finished run. Frames are cut or padded to the run's length. */
  finish(time: number): Ghost {
    const want = Math.ceil(time * GHOST_HZ) + 1;
    const f = this.f.slice(0, want * 4);
    while (f.length && f.length < want * 4) f.push(f[f.length - 4], f[f.length - 3], f[f.length - 2], f[f.length - 1]);
    return { v: 1, track: this.track, char: this.char, time, f };
  }
}

/** Where the ghost is at race time `t`, or null well after it finished. Before the start it waits on the grid. */
export function ghostAt(g: Ghost, t: number): Pose | null {
  const n = g.f.length / 4;
  if (n === 0 || t > g.time + 1.5) return null;
  const x = Math.max(0, t) * GHOST_HZ;
  const i = Math.min(n - 1, Math.floor(x));
  const j = Math.min(n - 1, i + 1);
  const a = Math.min(1, x - i);
  const A = i * 4, B = j * 4;
  return {
    x: g.f[A] + (g.f[B] - g.f[A]) * a,
    y: g.f[A + 1] + (g.f[B + 1] - g.f[A + 1]) * a,
    z: g.f[A + 2] + (g.f[B + 2] - g.f[A + 2]) * a,
    h: g.f[A + 3] + wrapAngle(g.f[B + 3] - g.f[A + 3]) * a,
  };
}

/** Read a saved ghost, or null if it is missing or damaged. */
export function parseGhost(text: string | null): Ghost | null {
  if (!text) return null;
  try {
    const g = JSON.parse(text) as Ghost;
    if (g?.v !== 1 || typeof g.track !== 'string' || typeof g.char !== 'string' || !(g.time > 0) || !Array.isArray(g.f)) return null;
    if (g.f.length < 8 || g.f.length % 4 !== 0 || g.f.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return null;
    return g;
  } catch {
    return null;
  }
}
