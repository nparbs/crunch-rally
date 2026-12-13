// The page's side of the leaderboards: a random player id, and calls to the server's /api.
// Every call fails soft (null): the game works with no server, as in a solo page or a dev build.

import type { Ghost } from './ghost';
import { parseGhost } from './ghost';

export interface BoardRow {
  rank: number;
  name: string;
  char: string;
  time: number;
  ghost: boolean;
  you?: boolean;
}

export interface BoardView {
  board: string;
  total: number;
  top: BoardRow[];
  me: BoardRow | null;
}

export type SendResult = { ok: true; improved: boolean; rank: number; total: number; time: number } | { ok: false; error: string };

const KEY = 'crunch.pid';

/** A random id kept in this browser. It is how the server knows which row is yours; there are no accounts. */
export function playerId(): string {
  try {
    const old = localStorage.getItem(KEY);
    if (old && /^[0-9a-f]{16,32}$/.test(old)) return old;
    const b = new Uint8Array(12);
    crypto.getRandomValues(b);
    const id = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return ''; // private mode: no id, so no rank to show
  }
}

async function call(path: string, init?: RequestInit): Promise<Response | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    return await fetch(path, { ...init, signal: ctl.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getBoard(board: string): Promise<BoardView | null> {
  const pid = playerId();
  const r = await call(`api/board?b=${encodeURIComponent(board)}${pid ? `&pid=${pid}` : ''}`);
  if (!r?.ok) return null;
  try {
    const v = (await r.json()) as BoardView;
    return Array.isArray(v?.top) ? v : null;
  } catch {
    return null;
  }
}

/** The ghost of the run at `rank` on a board (1 is the best). */
export async function getGhost(board: string, rank: number): Promise<Ghost | null> {
  const r = await call(`api/ghost?b=${encodeURIComponent(board)}&rank=${rank}`);
  if (!r?.ok) return null;
  try {
    return parseGhost(await r.text());
  } catch {
    return null;
  }
}

export async function sendRun(board: string, name: string, time: number, ghost: Ghost): Promise<SendResult | null> {
  const pid = playerId();
  if (!pid) return null;
  const r = await call('api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ b: board, pid, name, time, ghost }) });
  if (!r) return null;
  try {
    const v = (await r.json()) as SendResult & { error?: string };
    if (v && v.ok === true) return v;
    return { ok: false, error: String(v?.error ?? 'Not accepted.') };
  } catch {
    return { ok: false, error: 'Not accepted.' };
  }
}
