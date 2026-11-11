// How the page talks to a room: over a WebSocket, or to a room running right here for solo races.

import { DT } from '../sim/race';
import { PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from './protocol';
import { Room } from './room';

export type LinkStatus = 'ok' | 'reconnecting';

export interface Link {
  readonly local: boolean;
  /** Told when an online link drops and is trying to get back, and when it's back. */
  onStatus: (s: LinkStatus) => void;
  send(m: ClientMsg): void;
  onMessage: (m: ServerMsg) => void;
  onClose: (reason: string) => void;
  close(): void;
  /** Local rooms are ticked by the page's own loop. */
  update(dt: number): void;
}

export class LocalLink implements Link {
  readonly local = true;
  onMessage: (m: ServerMsg) => void = () => {};
  onClose: (reason: string) => void = () => {};
  onStatus: (s: LinkStatus) => void = () => {};
  readonly room = new Room('SOLO');
  private queue: ServerMsg[] = [];
  private acc = 0;

  constructor(name: string, char: string) {
    this.room.add({ id: 'me', send: (m) => this.queue.push(m) }, name, char);
  }

  send(m: ClientMsg): void {
    if (m.t === 'create' || m.t === 'join' || m.t === 'leave') return;
    this.room.handle('me', m);
  }

  update(dt: number): void {
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= DT) {
      this.room.tick(DT);
      this.acc -= DT;
    }
    this.flush();
  }

  flush(): void {
    const q = this.queue;
    this.queue = [];
    for (const m of q) this.onMessage(m);
  }

  close(): void {}
}

/** Waits between reconnect attempts, in ms. Together they fit inside the room's AWAY_GRACE. */
const RETRY = [400, 800, 1500, 2000, 2500, 3000, 3000, 3000, 3000];
const SESSION_KEY = 'crunch.session';

interface Session {
  code: string;
  id: string;
  key: string;
  at: number;
}

/** The room this tab was last in, if it was recent enough that the seat may still be held. */
export function savedSession(): ClientMsg | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
    if (!s || typeof s.code !== 'string' || Date.now() - s.at > 20_000) return null;
    return { t: 'rejoin', v: PROTOCOL_VERSION, code: s.code, id: s.id, key: s.key };
  } catch {
    return null;
  }
}

export class WsLink implements Link {
  readonly local = false;
  onMessage: (m: ServerMsg) => void = () => {};
  onClose: (reason: string) => void = () => {};
  onStatus: (s: LinkStatus) => void = () => {};
  private ws!: WebSocket;
  private pending: ClientMsg[] = [];
  private closed = false;
  private session: Session | null = null;
  private tries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stampT = 0;

  constructor(first: ClientMsg) {
    this.open(first);
  }

  private open(first: ClientMsg): void {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = (this.ws = new WebSocket(`${proto}//${location.host}/ws`));
    this.pending = [first];
    ws.onopen = () => {
      for (const m of this.pending) ws.send(JSON.stringify(m));
      this.pending = [];
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      try {
        const m = JSON.parse(String(e.data)) as ServerMsg;
        if (m.t === 'room' && m.key) {
          this.session = { code: m.code, id: m.you, key: m.key, at: Date.now() };
          this.stamp();
          if (this.tries) {
            this.tries = 0;
            this.onStatus('ok');
          }
        }
        this.onMessage(m);
      } catch (err) {
        console.error(err);
      }
    };
    ws.onclose = () => {
      if (ws !== this.ws || this.closed) return;
      // Dropped. If we were seated in a room, try to get the seat back before giving up.
      if (this.session && this.tries < RETRY.length) {
        if (!this.tries) this.onStatus('reconnecting');
        const s = this.session;
        this.retryTimer = setTimeout(() => {
          if (!this.closed) this.open({ t: 'rejoin', v: PROTOCOL_VERSION, code: s.code, id: s.id, key: s.key });
        }, RETRY[this.tries++]);
        return;
      }
      this.closed = true;
      this.forget();
      this.onClose('Lost connection to the server.');
    };
  }

  private stamp(): void {
    if (!this.session) return;
    this.session.at = Date.now();
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(this.session));
    } catch {
      /* private mode */
    }
  }

  private forget(): void {
    this.session = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* private mode */
    }
  }

  send(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (this.ws.readyState === WebSocket.CONNECTING && !this.tries) this.pending.push(m);
  }

  /** Keep the saved session fresh, so a page refresh can take the seat back. */
  update(dt: number): void {
    this.stampT += dt;
    if (this.stampT > 4 && this.ws.readyState === WebSocket.OPEN) {
      this.stampT = 0;
      this.stamp();
    }
  }

  close(): void {
    this.closed = true;
    this.forget();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    try {
      this.ws.send(JSON.stringify({ t: 'leave' }));
    } catch {
      /* already gone */
    }
    this.ws.close();
  }
}

export const hello = (name: string, char: string, code?: string): ClientMsg =>
  code ? { t: 'join', v: PROTOCOL_VERSION, code, name, char } : { t: 'create', v: PROTOCOL_VERSION, name, char };
