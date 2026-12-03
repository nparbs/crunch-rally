// Messages between a page and a room. The same messages are used for online rooms (over a
// WebSocket) and solo races (a room running inside the page).

import type { KartReport, RaceEvent, RaceMode, Resume, Snapshot, Entrant } from '../sim/race';
import type { CpuLevel } from '../sim/bot';
import type { SpeedClass } from '../sim/kart';

/** Bump when old pages can no longer talk to the server; open pages are told to refresh. */
export const PROTOCOL_VERSION = 3;
export const MAX_RACERS = 8;

export interface RoomSettings {
  track: string;
  laps: number; // 1..5
  fill: boolean; // fill empty seats with CPU racers
  cpu: CpuLevel; // CPU difficulty
  cup?: boolean; // Snack Cup: one race on every track, with points
  speed?: SpeedClass; // mild | crispy | extra
  mirror?: boolean; // mirror tracks left-right
  mode?: RaceMode; // race | cup | trial | battle
}

/** Points for 1st..8th in a cup race. */
export const CUP_POINTS = [15, 12, 10, 8, 6, 4, 2, 1];

export interface CupRow {
  id: string;
  name: string;
  char: string;
  bot: boolean;
  pts: number;
  last: number; // points from the most recent race
}

export interface CupInfo {
  round: number; // races finished so far
  tracks: string[]; // the cup's running order
  table: CupRow[]; // best first
}

export interface PlayerInfo {
  id: string;
  name: string;
  char: string;
  racing: boolean; // in the current race (false = waiting for the next one)
  away?: boolean; // connection dropped; their seat is held for a moment
  vote?: string; // the track they'd like next
}

export type ClientMsg =
  | { t: 'create'; v: number; name: string; char: string }
  | { t: 'join'; v: number; code: string; name: string; char: string }
  | { t: 'rejoin'; v: number; code: string; id: string; key: string }
  | { t: 'vote'; track: string }
  | { t: 'hold' }
  | { t: 'char'; char: string }
  | { t: 'settings'; settings: RoomSettings }
  | { t: 'start' }
  | { t: 'st'; s: KartReport }
  | { t: 'mt'; tier: number; chain?: boolean }
  | { t: 'use'; back?: boolean }
  | { t: 'ab' }
  | { t: 'emote'; e: number }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'room'; code: string; you: string; host: string; phase: 'lobby' | 'race'; settings: RoomSettings; players: PlayerInfo[]; key?: string; cup?: CupInfo | null }
  | { t: 'race'; track: string; laps: number; entrants: Entrant[]; resume?: Resume; speed?: SpeedClass; mirror?: boolean; mode?: RaceMode }
  | { t: 'snap'; s: Snapshot }
  | { t: 'ev'; e: RaceEvent }
  | { t: 'emote'; id: string; e: number }
  | { t: 'error'; msg: string; refresh?: boolean };

export const EMOTES = ['👍', '😂', '😱', '😤', '🔥', '🍿', '🥨', 'GG'];

/** Room codes avoid letters that read alike. */
export const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

export function cleanName(s: unknown): string {
  const n = String(s ?? '').replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, 14);
  return n || 'Racer';
}
