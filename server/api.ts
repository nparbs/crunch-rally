// The leaderboard HTTP API: GET /api/board, GET /api/ghost, POST /api/run.
// Abuse limits live here: a body size cap, per-IP token buckets, an Origin check on writes.

import type http from 'node:http';
import { Boards } from './boards';

/** Largest accepted request body. A 3-lap ghost is about 40 KB; the slowest allowed run (300 s) is about 200 KB. */
export const MAX_BODY = 256 * 1024;

export class Bucket {
  private m = new Map<string, { tokens: number; at: number }>();
  /** `burst` requests at once, refilling `perSecond` tokens a second. */
  constructor(private burst: number, private perSecond: number, private now: () => number = Date.now) {}

  take(key: string): boolean {
    const t = this.now();
    const e = this.m.get(key) ?? { tokens: this.burst, at: t };
    e.tokens = Math.min(this.burst, e.tokens + ((t - e.at) / 1000) * this.perSecond);
    e.at = t;
    const ok = e.tokens >= 1;
    if (ok) e.tokens -= 1;
    this.m.set(key, e);
    return ok;
  }

  /** Forget callers that have been idle long enough to be full again. */
  sweep(): void {
    const t = this.now();
    for (const [k, e] of this.m) if (t - e.at > (this.burst / this.perSecond) * 1000 + 1000) this.m.delete(k);
  }
}

export interface ApiOptions {
  boards: Boards;
  allowedOrigins: string[];
  clientIp: (req: http.IncomingMessage) => string;
  /** Runs one address may send in a burst (default 8); then one every 20 s. */
  writeBurst?: number;
}

export function makeApi(o: ApiOptions) {
  // Reads: 60 at once, then 2 a second. Writes: 8 at once, then one every 20 s (a run takes over a minute anyway).
  const reads = new Bucket(60, 2);
  const writes = new Bucket(o.writeBurst ?? 8, 1 / 20);
  setInterval(() => (reads.sweep(), writes.sweep()), 60_000).unref();

  const json = (res: http.ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}) => {
    const s = JSON.stringify(body);
    res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
    res.end(s);
  };

  /** Returns true if the request was for /api and has been answered. */
  return (req: http.IncomingMessage, res: http.ServerResponse): boolean => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://x');
    } catch {
      return false;
    }
    if (!url.pathname.startsWith('/api/')) return false;
    const ip = o.clientIp(req);
    try {
      if (req.method === 'GET' && (url.pathname === '/api/board' || url.pathname === '/api/ghost')) {
        if (!reads.take(ip)) return json(res, 429, { error: 'Slow down.' }, { 'retry-after': '5' }), true;
        const b = url.searchParams.get('b') ?? '';
        if (url.pathname === '/api/board') {
          const view = o.boards.view(b, url.searchParams.get('pid') ?? undefined);
          return view ? json(res, 200, view) : json(res, 404, { error: 'Unknown board.' }), true;
        }
        const g = o.boards.ghost(b, Number(url.searchParams.get('rank') ?? 1));
        if (!g) return json(res, 404, { error: 'No ghost there.' }), true;
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(g), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(g);
        return true;
      }
      if (req.method === 'POST' && url.pathname === '/api/run') {
        const origin = req.headers.origin ?? '';
        if (o.allowedOrigins.length && !o.allowedOrigins.includes(origin)) return json(res, 403, { error: 'Not allowed.' }), true;
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'JSON only.' }), true;
        const len = Number(req.headers['content-length'] ?? NaN);
        // No content-length (chunked through a proxy) is fine: the streaming cap below still applies.
        if (Number.isFinite(len) && len > MAX_BODY) return json(res, 413, { error: 'Too big.' }, { connection: 'close' }), req.destroy(), true;
        if (!writes.take(ip)) return json(res, 429, { error: 'Too many runs sent. Try again in a minute.' }, { 'retry-after': '20' }), true;
        const chunks: Buffer[] = [];
        let size = 0;
        const timer = setTimeout(() => req.destroy(), 10_000);
        req.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_BODY) {
            clearTimeout(timer);
            json(res, 413, { error: 'Too big.' }, { connection: 'close' });
            req.destroy();
          } else chunks.push(c);
        });
        req.on('error', () => clearTimeout(timer));
        req.on('end', () => {
          clearTimeout(timer);
          if (res.writableEnded) return;
          let body: unknown;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            return json(res, 400, { error: 'Bad JSON.' });
          }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'Bad JSON.' });
          let out;
          try {
            out = o.boards.submit(body as Record<string, unknown>);
          } catch (e) {
            console.error('submit error', e);
            return json(res, 500, { error: 'Server error.' });
          }
          json(res, out.ok ? 200 : 422, out);
        });
        return true;
      }
    } catch (e) {
      console.error('api error', e);
      if (!res.headersSent) json(res, 500, { error: 'Server error.' });
      return true;
    }
    json(res, 404, { error: 'Not found.' });
    return true;
  };
}
