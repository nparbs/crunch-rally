// Best time-trial times and ghosts per track, kept in the browser (localStorage, under crunch.*).

import { type Ghost, parseGhost } from './ghost';
import { type Medal, medalFor } from './medals';

export interface KV {
  get(k: string): string | null;
  set(k: string, v: string): void;
}

export interface TrackRecord {
  best: number; // best 3-lap time
  bestLap: number; // best single lap, from any run
}

export interface Submission {
  newBest: boolean;
  newBestLap: boolean;
  previous: number | null; // the best time before this run
  medal: Medal | null; // earned by this run
  medalUp: boolean; // better than any medal this track had before
}

export const browserKV: KV = {
  get(k) {
    try {
      return localStorage.getItem('crunch.' + k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('crunch.' + k, v);
    } catch {
      /* private mode or full */
    }
  },
};

const rank = (m: Medal | null) => (m === 'gold' ? 3 : m === 'silver' ? 2 : m === 'bronze' ? 1 : 0);

export class Records {
  constructor(private kv: KV = browserKV) {}

  get(track: string): TrackRecord | null {
    try {
      const r = JSON.parse(this.kv.get('tt.' + track) ?? 'null') as TrackRecord | null;
      if (r && r.best > 0 && r.bestLap > 0) return { best: r.best, bestLap: r.bestLap };
    } catch {
      /* damaged */
    }
    return null;
  }

  ghost(track: string): Ghost | null {
    const g = parseGhost(this.kv.get('ghost.' + track));
    return g && g.track === track ? g : null;
  }

  /** Medal for the best time saved on a track. */
  medal(track: string): Medal | null {
    const r = this.get(track);
    return r ? medalFor(track, r.best) : null;
  }

  /** Record a finished run. `laps` are the single lap times. The ghost is kept only if the total time is a new best. */
  submit(track: string, time: number, laps: number[], ghost: Ghost | null): Submission {
    const old = this.get(track);
    const bestLap = Math.min(...laps.filter((l) => l > 0), Infinity);
    const valid = time > 0 && Number.isFinite(time);
    const newBest = valid && (!old || time < old.best);
    const newBestLap = valid && Number.isFinite(bestLap) && (!old || bestLap < old.bestLap);
    const medal = valid ? medalFor(track, time) : null;
    const medalUp = rank(medal) > rank(old ? medalFor(track, old.best) : null);
    if (newBest || newBestLap) {
      const rec: TrackRecord = { best: newBest ? time : old!.best, bestLap: newBestLap ? bestLap : old?.bestLap ?? bestLap };
      this.kv.set('tt.' + track, JSON.stringify(rec));
    }
    if (newBest && ghost) this.kv.set('ghost.' + track, JSON.stringify(ghost));
    return { newBest, newBestLap, previous: old?.best ?? null, medal, medalUp };
  }
}
