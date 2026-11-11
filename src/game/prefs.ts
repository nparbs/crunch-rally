// Saved player preferences. Stored as one JSON blob in localStorage under `crunch.prefs`.

export interface Prefs {
  master: number; // 0..1
  music: number; // 0..1
  sfx: number; // 0..1
  shake: boolean; // camera shake
  speedFx: boolean; // speed lines / FOV kick
  autoDrift: boolean; // touch assist
  tilt: boolean; // tilt steering on phones
  tiltSens: number; // 0.5..2
  steerSide: 'left' | 'right'; // which side the touch steering zone is on
}

export const DEFAULT_PREFS: Readonly<Prefs> = {
  master: 0.8,
  music: 0.7,
  sfx: 1,
  shake: true,
  speedFx: true,
  autoDrift: false,
  tilt: false,
  tiltSens: 1,
  steerSide: 'left',
};

const RANGES: Partial<Record<keyof Prefs, [number, number]>> = {
  master: [0, 1],
  music: [0, 1],
  sfx: [0, 1],
  tiltSens: [0.5, 2],
};

/** Check one value against its pref; returns the cleaned value, or the default when it is the wrong type or not finite. */
function clean<K extends keyof Prefs>(k: K, v: unknown): Prefs[K] {
  const def = DEFAULT_PREFS[k];
  if (typeof def === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return def;
    const [lo, hi] = RANGES[k]!;
    return Math.min(hi, Math.max(lo, v)) as Prefs[K];
  }
  if (typeof def === 'boolean') return (typeof v === 'boolean' ? v : def) as Prefs[K];
  return (v === 'left' || v === 'right' ? v : def) as Prefs[K];
}

/** Turn anything (parsed JSON, garbage, null) into a complete, valid Prefs. Pure. */
export function sanitizePrefs(raw: unknown): Prefs {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_PREFS };
  for (const k of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) (out as Record<string, unknown>)[k] = clean(k, src[k]);
  return out;
}

const KEY = 'crunch.prefs';

function load(): Prefs {
  try {
    const s = localStorage.getItem(KEY);
    return sanitizePrefs(s ? JSON.parse(s) : null);
  } catch {
    return sanitizePrefs(null);
  }
}

/** Live values. Mutated in place by setPref, so it is safe to hold on to. */
export const prefs: Prefs = load();

const listeners = new Set<(p: Prefs) => void>();

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]): void {
  const next = clean(k, v);
  if (prefs[k] === next) return;
  prefs[k] = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
  for (const fn of [...listeners]) fn(prefs);
}

/** Subscribe to changes. Returns an unsubscribe function. */
export function onPrefs(fn: (p: Prefs) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
