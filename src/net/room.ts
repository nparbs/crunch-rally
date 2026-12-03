// A room: up to 8 players, a host who picks the track and laps, and a race when they start.
// No sockets here: the server wraps each connection as a Peer, and solo play uses one local Peer.

import { CHARACTERS, charById } from '../sim/characters';
import { SPEED_CLASSES, type SpeedClass } from '../sim/kart';
import { Race, DT, type Entrant, type RaceMode } from '../sim/race';
import { CPU_LEVELS } from '../sim/bot';
import { ARENAS, TRACKS, arenaById, trackById } from '../sim/tracks';
import { CUP_POINTS, MAX_RACERS, cleanName, type ClientMsg, type CupInfo, type PlayerInfo, type RoomSettings, type ServerMsg } from './protocol';

export interface Peer {
  id: string;
  send(m: ServerMsg): void;
}

interface Member {
  peer: Peer;
  name: string;
  char: string;
  racing: boolean;
  lastEmote: number;
  key: string; // secret that lets this player's page take the seat back after a dropped connection
  away: number; // 0 while connected, otherwise the room time the connection dropped
  vote: string;
}

const SNAP_EVERY = 3; // ticks between snapshots (20 a second)
/** How long a seat is held after a connection drops, in seconds. */
export const AWAY_GRACE = 25;

export class Room {
  readonly members = new Map<string, Member>();
  host = '';
  settings: RoomSettings = { track: TRACKS[0].id, laps: 3, fill: true, cpu: 'normal', cup: false };
  race: Race | null = null;
  cup: CupInfo | null = null;
  private ticks = 0;
  private seed = 1;
  private now = 0;
  emptySince = 0;

  constructor(readonly code: string) {}

  get size(): number {
    return this.members.size;
  }

  /** Seat a new player. Returns their rejoin key, or '' if the room is full. */
  add(peer: Peer, name: string, char: string): string {
    if (this.members.size >= MAX_RACERS) return '';
    const key = newKey();
    this.members.set(peer.id, { peer, name: cleanName(name), char: validChar(char), racing: false, lastEmote: -9, key, away: 0, vote: '' });
    if (!this.host || this.members.get(this.host)?.away) this.host = peer.id;
    this.broadcastRoom();
    return key;
  }

  /** The player left for good. */
  remove(id: string): void {
    if (!this.members.delete(id)) return;
    this.race?.takeOver(id);
    this.passHost(id);
    if (this.race && ![...this.members.values()].some((m) => m.racing)) this.race = null;
    this.broadcastRoom();
  }

  /**
   * The player's connection dropped. Their seat is kept for AWAY_GRACE seconds and a CPU drives
   * their kart meanwhile. Ignored if `peer` is no longer the one in the seat (they already rejoined).
   */
  detach(id: string, peer: Peer): void {
    const m = this.members.get(id);
    if (!m || m.peer !== peer || m.away) return;
    m.away = this.now || 1e-9;
    m.vote = '';
    this.race?.takeOver(id);
    this.passHost(id);
    this.broadcastRoom();
  }

  /** A page is back with the right key: give it the seat, and its kart if the race is still on. */
  rejoin(peer: Peer, key: string): boolean {
    const m = this.members.get(peer.id);
    if (!m || !key || m.key !== key) return false;
    m.peer = peer;
    m.away = 0;
    const host = this.members.get(this.host);
    if (!host || host.away) this.host = peer.id;
    this.broadcastRoom();
    if (this.race && m.racing) {
      const resume = this.race.giveBack(peer.id) ?? undefined;
      peer.send({
        t: 'race',
        track: this.race.arena ? this.race.arena.id : this.race.track.def.id,
        laps: this.race.laps,
        entrants: this.race.racers.map(({ id, name, char, bot }) => ({ id, name, char, bot })),
        resume,
        speed: this.race.speedClass,
        mirror: this.race.track.mirrored,
        mode: this.race.mode,
      });
    }
    return true;
  }

  private passHost(from: string): void {
    if (this.host !== from) return;
    for (const [id, m] of this.members) {
      if (id !== from && !m.away) {
        this.host = id;
        return;
      }
    }
    if (!this.members.has(from)) this.host = this.members.keys().next().value ?? '';
  }

  handle(id: string, m: ClientMsg): void {
    const me = this.members.get(id);
    if (!me) return;
    const race = this.race;
    switch (m.t) {
      case 'char':
        if (!me.racing) {
          me.char = validChar(m.char);
          this.broadcastRoom();
        }
        break;
      case 'settings': {
        if (id !== this.host || !m.settings) return;
        const mode: RaceMode =
          m.settings.mode && ['race', 'cup', 'trial', 'battle'].includes(m.settings.mode)
            ? m.settings.mode
            : m.settings.cup
              ? 'cup'
              : !m.settings.fill && this.settings.mode === 'trial'
                ? 'trial'
                : 'race';
        const cup = m.settings.cup === undefined ? mode === 'cup' : !!m.settings.cup;
        const speed: SpeedClass = m.settings.speed && SPEED_CLASSES.includes(m.settings.speed) ? m.settings.speed : this.settings.speed ?? 'crispy';
        const mirror = m.settings.mirror === undefined ? !!this.settings.mirror : !!m.settings.mirror;
        const isBattle = mode === 'battle';
        this.settings = {
          track: isBattle ? arenaById(String(m.settings.track)).id : trackById(String(m.settings.track)).id,
          laps: Math.max(1, Math.min(5, Math.round(Number(m.settings.laps)) || 3)),
          fill: isBattle ? true : !!m.settings.fill,
          cpu: CPU_LEVELS.includes(m.settings.cpu) ? m.settings.cpu : this.settings.cpu,
          cup,
          ...(m.settings.speed !== undefined || this.settings.speed !== undefined ? { speed } : {}),
          ...(m.settings.mirror !== undefined || this.settings.mirror !== undefined ? { mirror } : {}),
          ...(m.settings.mode !== undefined || this.settings.mode !== undefined ? { mode } : {}),
        };
        if (!cup && !this.race) this.cup = null;
        this.broadcastRoom();
        break;
      }
      case 'vote': {
        const v = TRACKS.find((t) => t.id === m.track)?.id ?? '';
        if (v === me.vote) return;
        me.vote = v;
        this.broadcastRoom();
        break;
      }
      case 'start':
        if (id === this.host && !this.race) this.start();
        break;
      case 'st':
        if (race && me.racing && m.s) race.report(id, m.s);
        break;
      case 'mt':
        if (race && me.racing) race.driftBoost(id, Number(m.tier));
        break;
      case 'hold':
        if (race && me.racing) race.holdItem(id);
        break;
      case 'use':
        if (race && me.racing) race.useItem(id, !!m.back);
        break;
      case 'ab':
        if (race && me.racing) race.useAbility(id);
        break;
      case 'emote': {
        const e = Math.round(Number(m.e));
        if (!(e >= 0 && e < 8) || this.now - me.lastEmote < 1.5) return;
        me.lastEmote = this.now;
        this.broadcast({ t: 'emote', id, e });
        break;
      }
    }
  }

  /** Which track the next race runs on: the cup's next round, or a draw from everyone's votes. */
  private pickTrack(): string {
    if (this.settings.mode === 'battle') return ARENAS[0].id;
    if (this.settings.cup) {
      if (!this.cup || this.cup.round >= this.cup.tracks.length) {
        // A new cup starts on the host's track, then visits the others in a shuffled order.
        const rest = TRACKS.map((t) => t.id).filter((t) => t !== this.settings.track);
        for (let i = rest.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        this.cup = { round: 0, tracks: [this.settings.track, ...rest], table: [] };
      }
      return this.cup.tracks[this.cup.round];
    }
    this.cup = null;
    // The host's pick counts as their vote; everyone else's votes go in the hat with it.
    const hat = [this.settings.track];
    for (const [id, m] of this.members) if (id !== this.host && !m.away && m.vote) hat.push(m.vote);
    return hat[Math.floor(Math.random() * hat.length)];
  }

  start(): void {
    const track = this.pickTrack();
    const entrants: Entrant[] = [];
    for (const [id, m] of this.members) {
      m.vote = '';
      m.racing = !m.away;
      if (m.racing) entrants.push({ id, name: m.name, char: m.char, bot: false });
    }
    if (!entrants.length) return;
    if (!this.settings.cup) this.settings = { ...this.settings, track };
    if (this.settings.fill) {
      // CPUs take the characters nobody picked first, then repeats.
      const taken = new Set(entrants.map((e) => e.char));
      const pool = [...CHARACTERS.filter((c) => !taken.has(c.id)), ...CHARACTERS];
      let i = 0;
      while (entrants.length < MAX_RACERS) {
        const c = pool[i++ % pool.length];
        entrants.push({ id: 'cpu' + i, name: c.name, char: c.id, bot: true });
      }
    }
    // Players start at the back; CPUs fill the front of the grid.
    entrants.sort((a, b) => Number(a.bot ? 0 : 1) - Number(b.bot ? 0 : 1));
    const speed: SpeedClass = this.settings.speed ?? 'crispy';
    const mirror = !!this.settings.mirror && this.settings.mode !== 'battle';
    const mode: RaceMode = this.settings.mode ?? (this.settings.cup ? 'cup' : this.settings.fill ? 'race' : 'trial');
    this.seed = (this.seed * 1103515245 + 12345 + Date.now()) >>> 0;
    this.race = new Race(track, this.settings.laps, entrants, this.seed, (e) => this.broadcast({ t: 'ev', e }, true), this.settings.cpu, {
      speed,
      mirror,
      mode,
    });
    this.ticks = 0;
    this.broadcast({ t: 'race', track, laps: this.settings.laps, entrants, speed, mirror, mode }, true);
    this.broadcastRoom();
  }

  /** Add a finished race to the cup table. */
  private scoreCup(race: Race): void {
    const cup = this.cup;
    if (!cup) return;
    for (const row of cup.table) row.last = 0;
    for (const r of race.results) {
      let row = cup.table.find((x) => x.id === r.id);
      if (!row) cup.table.push((row = { id: r.id, name: r.name, char: r.char, bot: r.bot, pts: 0, last: 0 }));
      row.last = CUP_POINTS[r.place - 1] ?? 0;
      row.pts += row.last;
      row.name = r.name;
      row.char = r.char;
    }
    cup.table.sort((a, b) => b.pts - a.pts || b.last - a.last);
    cup.round++;
  }

  tick(dt = DT): void {
    this.now += dt;
    // Seats held for dropped connections run out.
    for (const [id, m] of this.members) if (m.away && this.now - m.away > AWAY_GRACE) this.remove(id);
    const race = this.race;
    if (!race) return;
    race.tick(dt);
    if (++this.ticks % SNAP_EVERY === 0 || race.phase === 'done') this.broadcast({ t: 'snap', s: race.snapshot() }, true);
    if (race.phase === 'done') {
      this.race = null;
      this.scoreCup(race);
      for (const m of this.members.values()) m.racing = false;
      this.broadcastRoom();
    }
  }

  broadcastRoom(): void {
    const players: PlayerInfo[] = [...this.members].map(([id, m]) => ({ id, name: m.name, char: m.char, racing: m.racing, away: m.away > 0 || undefined, vote: m.vote || undefined }));
    for (const [id, m] of this.members) {
      if (m.away) continue;
      m.peer.send({ t: 'room', code: this.code, you: id, host: this.host, phase: this.race ? 'race' : 'lobby', settings: this.settings, players, key: m.key, cup: this.cup });
    }
  }

  private broadcast(msg: ServerMsg, racersOnly = false): void {
    for (const m of this.members.values()) if (!m.away && (!racersOnly || m.racing)) m.peer.send(msg);
  }
}

function validChar(c: unknown): string {
  return charById(String(c)).id;
}

function newKey(): string {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
