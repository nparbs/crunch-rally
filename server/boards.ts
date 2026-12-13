// Server-side best times: one row per player per board, in SQLite (node:sqlite, no dependencies).
// Boards are "t:<track>" and "d:<date>". Only the top GHOSTS runs on a board keep their ghost, so
// the file stays small however many people play.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cleanName } from '../src/net/protocol';
import { boardConditions, dailyOpen } from '../src/game/daily';
import type { Ghost } from '../src/game/ghost';
import { verifyRun } from '../src/game/verify';
import { charById } from '../src/sim/characters';

export const TOP = 20;
export const GHOSTS = 20;
const MAX_ROWS = 1000; // per board
const KEEP_DAYS = 60; // daily boards older than this are deleted

export interface Row {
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
  top: Row[];
  me: Row | null;
}

export type SubmitResult = { ok: true; improved: boolean; rank: number; total: number; time: number } | { ok: false; error: string };

/** Display name: normalised, letters, digits and a little punctuation only, 14 characters at most. */
export function sanitizeName(s: unknown): string {
  if (typeof s !== 'string') return 'Racer';
  const n = s.normalize('NFKC').replace(/[._'-]{2,}/g, '-');
  return cleanName(n).replace(/\s{2,}/g, ' ');
}

export const validPid = (p: unknown): p is string => typeof p === 'string' && /^[0-9a-f]{16,32}$/.test(p);

export class Boards {
  private db: DatabaseSync;
  private nowFn: () => number;

  /** `file` is a path, or ':memory:'. The folder is created if it is missing, so the first start needs no database. */
  constructor(file: string, now: () => number = Date.now) {
    this.nowFn = now;
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS runs (
        board TEXT NOT NULL,
        pid TEXT NOT NULL,
        name TEXT NOT NULL,
        char TEXT NOT NULL,
        time REAL NOT NULL,
        at INTEGER NOT NULL,
        sig TEXT NOT NULL,
        ghost TEXT,
        PRIMARY KEY (board, pid)
      );
      CREATE INDEX IF NOT EXISTS runs_rank ON runs (board, time, at);
    `);
    this.prune();
  }

  close(): void {
    this.db.close();
  }

  /** Delete daily boards past their keep time. */
  prune(): void {
    const cutoff = new Date(this.nowFn() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    this.db.prepare("DELETE FROM runs WHERE board LIKE 'd:%' AND substr(board, 3) < ?").run(cutoff);
  }

  private rankOf(board: string, time: number, at: number): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE board = ? AND (time < ? OR (time = ? AND at < ?))').get(board, time, time, at) as { n: number };
    return r.n + 1;
  }

  private count(board: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE board = ?').get(board) as { n: number }).n;
  }

  view(board: string, pid?: string): BoardView | null {
    if (!boardConditions(board)) return null;
    const rows = this.db
      .prepare('SELECT pid, name, char, time, at, ghost IS NOT NULL AS g FROM runs WHERE board = ? ORDER BY time, at LIMIT ?')
      .all(board, TOP) as { pid: string; name: string; char: string; time: number; at: number; g: number }[];
    const top: Row[] = rows.map((r, i) => ({ rank: i + 1, name: r.name, char: r.char, time: r.time, ghost: !!r.g, you: !!pid && r.pid === pid }));
    let me: Row | null = top.find((r) => r.you) ?? null;
    if (!me && pid) {
      const r = this.db.prepare('SELECT name, char, time, at, ghost IS NOT NULL AS g FROM runs WHERE board = ? AND pid = ?').get(board, pid) as
        | { name: string; char: string; time: number; at: number; g: number }
        | undefined;
      if (r) me = { rank: this.rankOf(board, r.time, r.at), name: r.name, char: r.char, time: r.time, ghost: !!r.g, you: true };
    }
    return { board, total: this.count(board), top, me };
  }

  /** The ghost of the run at `rank` (1 is the best), only for the top GHOSTS. */
  ghost(board: string, rank: number): string | null {
    if (!boardConditions(board) || !Number.isInteger(rank) || rank < 1 || rank > GHOSTS) return null;
    const r = this.db.prepare('SELECT ghost FROM runs WHERE board = ? ORDER BY time, at LIMIT 1 OFFSET ?').get(board, rank - 1) as { ghost: string | null } | undefined;
    return r?.ghost ?? null;
  }

  submit(body: { b?: unknown; pid?: unknown; name?: unknown; time?: unknown; ghost?: unknown }): SubmitResult {
    const board = String(body.b ?? '');
    const cond = boardConditions(board);
    if (!cond) return { ok: false, error: 'Unknown board.' };
    if (board.startsWith('d:') && !dailyOpen(board.slice(2), this.nowFn())) return { ok: false, error: 'That daily is closed.' };
    if (!validPid(body.pid)) return { ok: false, error: 'Bad player id.' };
    const time = Number(body.time);
    const g = body.ghost as Ghost | undefined;
    if (!g || typeof g !== 'object' || typeof g.char !== 'string' || charById(g.char).id !== g.char) return { ok: false, error: 'Missing ghost.' };
    if (cond.char && g.char !== cond.char) return { ok: false, error: 'Wrong racer for this board.' };
    const why = verifyRun({ track: cond.track, laps: cond.laps, char: g.char, speed: cond.speed, mirror: cond.mirror, time: Math.round(time * 100) / 100, ghost: g });
    if (why) return { ok: false, error: 'That run was not accepted (' + why + ').' };
    const t = Math.round(time * 100) / 100;
    const ghost = JSON.stringify({ v: 1, track: g.track, char: g.char, time: g.time, f: g.f });
    const sig = createHash('sha1').update(JSON.stringify(g.f)).digest('hex');
    const name = sanitizeName(body.name);
    const pid = body.pid;
    const at = this.nowFn();
    // The same movements under another player id are a copied ghost.
    const dup = this.db.prepare('SELECT 1 FROM runs WHERE board = ? AND sig = ? AND pid <> ?').get(board, sig, pid);
    if (dup) return { ok: false, error: 'That run was not accepted (copy).' };
    const old = this.db.prepare('SELECT time, at FROM runs WHERE board = ? AND pid = ?').get(board, pid) as { time: number; at: number } | undefined;
    let improved = false;
    if (!old) {
      this.db.prepare('INSERT INTO runs (board, pid, name, char, time, at, sig, ghost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(board, pid, name, g.char, t, at, sig, ghost);
      improved = true;
    } else if (t < old.time) {
      this.db.prepare('UPDATE runs SET name = ?, char = ?, time = ?, at = ?, sig = ?, ghost = ? WHERE board = ? AND pid = ?').run(name, g.char, t, at, sig, ghost, board, pid);
      improved = true;
    } else {
      this.db.prepare('UPDATE runs SET name = ? WHERE board = ? AND pid = ?').run(name, board, pid);
    }
    if (improved) this.trim(board);
    const mine = this.db.prepare('SELECT time, at FROM runs WHERE board = ? AND pid = ?').get(board, pid) as { time: number; at: number } | undefined;
    if (!mine) return { ok: true, improved, rank: this.count(board) + 1, total: this.count(board), time: t };
    return { ok: true, improved, rank: this.rankOf(board, mine.time, mine.at), total: this.count(board), time: mine.time };
  }

  /** Only the best GHOSTS keep a ghost, and a board holds at most MAX_ROWS players. */
  private trim(board: string): void {
    this.db
      .prepare('UPDATE runs SET ghost = NULL WHERE board = ? AND ghost IS NOT NULL AND (pid) NOT IN (SELECT pid FROM runs WHERE board = ? ORDER BY time, at LIMIT ?)')
      .run(board, board, GHOSTS);
    this.db
      .prepare('DELETE FROM runs WHERE board = ? AND (pid) NOT IN (SELECT pid FROM runs WHERE board = ? ORDER BY time, at LIMIT ?)')
      .run(board, board, MAX_ROWS);
  }

  /** Write a consistent copy of the database (safe while the server is running). */
  backupTo(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.rmSync(file);
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }
}
