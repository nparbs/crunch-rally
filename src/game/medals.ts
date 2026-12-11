// Time-trial medal times: 3 laps, alone on the track, from GO to the finish.
//
// How they were picked (scripts/medals.ts): one CPU drives 3 laps alone (no rivals, so no hits or
// slipstream) for every racer, 3 runs each, at each CPU level (24 runs per level and track).
//   bronze = the slowest Easy CPU, rounded up to a whole second   (anyone who finishes cleanly)
//   silver = the median Normal CPU, rounded to the nearest second  (a tidy run)
//   gold   = the median Hard CPU, rounded to the nearest second    (beats half the Hard CPUs)
// Measured (easy max / normal median / hard median), seconds:
//   picnic  89.2 / 80.7 / 76.5      nacho  103.4 / 84.6 / 84.1     freezer  126.1 / 113.3 / 107.7
//   sushi  107.3 / 90.4 / 86.4      diner  100.4 / 87.5 / 83.8
// Re-run `scripts/medals.ts` after changing physics.

export type Medal = 'bronze' | 'silver' | 'gold';
export const MEDALS: Medal[] = ['bronze', 'silver', 'gold'];
export const TRIAL_LAPS = 3;

export const MEDAL_TIMES: Record<string, Record<Medal, number>> = {
  picnic: { bronze: 90, silver: 81, gold: 77 },
  nacho: { bronze: 104, silver: 86, gold: 83 },
  freezer: { bronze: 127, silver: 113, gold: 108 },
  sushi: { bronze: 108, silver: 90, gold: 86 },
  diner: { bronze: 101, silver: 88, gold: 84 },
};

export const MEDAL_ICON: Record<Medal, string> = { bronze: '🥉', silver: '🥈', gold: '🥇' };

/** The best medal a time earns on a track, or null. */
export function medalFor(track: string, time: number): Medal | null {
  const m = MEDAL_TIMES[track];
  if (!m || !(time > 0)) return null;
  for (const k of ['gold', 'silver', 'bronze'] as Medal[]) if (time <= m[k]) return k;
  return null;
}

/** The next medal up from a time (the first one not reached yet), with its target. Null once gold is earned. */
export function nextMedal(track: string, time: number | null): { medal: Medal; time: number } | null {
  const m = MEDAL_TIMES[track];
  if (!m) return null;
  const order: Medal[] = ['gold', 'silver', 'bronze'];
  let out: { medal: Medal; time: number } | null = null;
  for (const k of order) if (time === null || time > m[k]) out = { medal: k, time: m[k] };
  // `out` is now the easiest medal not yet reached (bronze first, then silver, then gold).
  return out;
}
