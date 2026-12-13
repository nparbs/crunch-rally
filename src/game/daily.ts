// The daily challenge: one track, racer and set of conditions per UTC day, the same for everyone.
// Everything comes from the date string, so the page and the server agree without talking.

import { CHARACTERS } from '../sim/characters';
import type { SpeedClass } from '../sim/kart';
import { TRACKS } from '../sim/tracks';
import { TRIAL_LAPS } from './medals';

export interface Daily {
  key: string; // YYYY-MM-DD, UTC
  track: string;
  char: string;
  speed: SpeedClass;
  mirror: boolean;
  laps: number;
}

/** The UTC date as YYYY-MM-DD. */
export function dailyKey(now: number | Date = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export const isDailyKey = (k: unknown): k is string => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(Date.parse(k + 'T00:00:00Z')) && dailyKey(Date.parse(k + 'T00:00:00Z')) === k;

/** FNV-1a, then a few mixing rounds, so nearby dates give unrelated picks. */
function hash(s: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickTrack(key: string): number {
  return Math.floor(hash('crunch-daily-track:' + key)() * TRACKS.length);
}

const ANCHOR = '2026-12-01';
const memo = new Map<string, number>();

/** Never the same track two days running: a day whose pick matches yesterday's moves on one. Walked from a fixed start date so every day has one answer. */
function trackIndex(key: string): number {
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  let day = ANCHOR <= key ? ANCHOR : key;
  let prev = pickTrack(day);
  memo.set(day, prev);
  while (day < key) {
    day = dayAfter(day);
    const raw = pickTrack(day);
    prev = raw === prev ? (raw + 1) % TRACKS.length : raw;
    memo.set(day, prev);
  }
  return prev;
}

const dayAfter = (key: string) => dailyKey(Date.parse(key + 'T00:00:00Z') + 86_400_000);
const dayBefore = (key: string) => dailyKey(Date.parse(key + 'T00:00:00Z') - 86_400_000);

export function dailyFor(key: string): Daily {
  const r = hash('crunch-daily:' + key);
  const ti = trackIndex(key);
  const char = CHARACTERS[Math.floor(r() * CHARACTERS.length)].id;
  const sp = r();
  const speed: SpeedClass = sp < 0.25 ? 'mild' : sp < 0.75 ? 'crispy' : 'extra';
  const mirror = r() < 0.35;
  return { key, track: TRACKS[ti].id, char, speed, mirror, laps: TRIAL_LAPS };
}

export const SPEED_LABEL: Record<SpeedClass, string> = { mild: 'Mild', crispy: 'Crispy', extra: 'Extra Crispy' };

/** Boards are "t:<track>" (standard conditions, any racer) or "d:<date>" (the daily's conditions). */
export type BoardId = string;
export const trackBoard = (track: string): BoardId => 't:' + track;
export const dailyBoard = (key: string): BoardId => 'd:' + key;

export interface Conditions {
  track: string;
  speed: SpeedClass;
  mirror: boolean;
  /** The one racer allowed, or null for any. */
  char: string | null;
  laps: number;
}

/** What a board requires of a run, or null if the board id is not valid (or not open for new times). */
export function boardConditions(board: string): Conditions | null {
  if (board.startsWith('t:')) {
    const track = board.slice(2);
    return TRACKS.some((t) => t.id === track) ? { track, speed: 'crispy', mirror: false, char: null, laps: TRIAL_LAPS } : null;
  }
  if (board.startsWith('d:')) {
    const key = board.slice(2);
    if (!isDailyKey(key)) return null;
    const d = dailyFor(key);
    return { track: d.track, speed: d.speed, mirror: d.mirror, char: d.char, laps: d.laps };
  }
  return null;
}

/** Daily boards accept new times for today and the UTC day before it (a run that started before midnight). */
export function dailyOpen(key: string, now = Date.now()): boolean {
  const today = dailyKey(now);
  return key === today || key === dayBefore(today);
}

/** Milliseconds until the next UTC midnight. */
export function untilNextDaily(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}
