// The page's side of a race. My kart is simulated here every frame (so it feels instant) and
// reported to the room; everyone else is drawn about 100 ms in the past, smoothly interpolated.

import {
  SPEED_CLASS_MUL, applyBuff, applyHit, bump, newKart, padsFor, placeInArena, placeOnGrid, slipstream, stepArenaKart, stepKart,
  type Input, type Kart, type KartEvent, type PadRuntime, type SpeedClass,
} from '../sim/kart';
import type { ItemId } from '../sim/items';
import { lerp, wrapAngle } from '../sim/math';
import {
  COUNTDOWN, DT, Flag, HOLDABLE, type Entrant, type RaceEvent, type RaceMode, type Result, type Resume, type Snapshot,
} from '../sim/race';
import { getTrack, type Track } from '../sim/track';
import { arenaById, trackById, type ArenaDef } from '../sim/tracks';
import type { ClientMsg } from '../net/protocol';

const INTERP_DELAY = 0.1;
const REPORT_EVERY = 0.05;

export interface ObjView {
  id: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  seen: number;
  owner: string; // set while it trails behind that racer's kart
  target: string; // set when a seeker is locked onto a racer
}

export interface Other {
  id: string;
  kart: Kart;
  place: number;
  meter: number;
  flags: number;
}

export type ClientEvent = KartEvent | RaceEvent;

export class RaceClient {
  readonly track: Track;
  readonly arena: ArenaDef | null;
  readonly mode: RaceMode;
  readonly speedClass: SpeedClass;
  readonly pads: PadRuntime[];
  readonly me: Kart;
  readonly others = new Map<string, Other>();
  readonly objs = new Map<number, ObjView>();
  readonly entrants: Entrant[];
  boxes = '';
  sprinkles = '';
  clock = -COUNTDOWN; // local race clock
  rev = 0; // countdown rev needle 0..1
  item: ItemId | null = null;
  count = 0;
  rollT = 0; // roulette time left
  meter = 0;
  place = 0;
  finishPlace = 0;
  results: Result[] | null = null;
  started = false;
  incoming: { kind: string; dist: number } | null = null;
  private holdT = 0;
  private acc = 0;
  private reportT = 0;
  private snaps: { at: number; s: Snapshot }[] = [];
  private serverT = -COUNTDOWN; // best guess at the room's race clock
  private grapId = '';
  private lastWall = 0;
  private holding = false; // the item button is down on an item that trails behind the kart

  constructor(
    trackId: string,
    readonly laps: number,
    entrants: Entrant[],
    readonly myId: string,
    private send: (m: ClientMsg) => void,
    private onEvent: (e: ClientEvent, mine: boolean) => void,
    resume?: Resume,
    opts: { speed?: SpeedClass; mirror?: boolean; mode?: RaceMode } = {},
  ) {
    this.mode = opts.mode ?? 'race';
    this.speedClass = opts.speed ?? 'crispy';
    this.arena = this.mode === 'battle' ? arenaById(trackId) : null;
    this.track = getTrack(trackById(this.arena ? 'picnic' : trackId), !!opts.mirror);
    this.pads = this.arena ? [] : padsFor(this.track);
    this.entrants = entrants;
    const speedMul = SPEED_CLASS_MUL[this.speedClass] ?? 1;
    let mine: Kart | null = null;
    entrants.forEach((e, slot) => {
      const k = newKart(e.id, e.char);
      k.speedMul = speedMul;
      if (this.arena) placeInArena(k, this.arena, slot);
      else placeOnGrid(k, this.track, slot);
      if (e.id === myId) mine = k;
      else this.others.set(e.id, { id: e.id, kart: k, place: slot, meter: 0, flags: 0 });
    });
    this.me = mine ?? newKart(myId, 'hal');
    this.me.speedMul = speedMul;
    this.place = entrants.findIndex((e) => e.id === myId);
    if (resume) {
      // Picking the race back up after a dropped connection: the room says where my kart is now.
      Object.assign(this.me, resume.kart);
      this.me.speedMul = speedMul;
      this.clock = this.serverT = resume.time;
      this.started = resume.time >= 0;
      this.item = resume.item;
      this.count = resume.count;
    }
  }

  /** True while one of my items is trailing behind my kart. */
  get trailing(): boolean {
    for (const o of this.objs.values()) if (o.owner === this.myId) return true;
    return false;
  }

  /** Everyone, me included, for drawing. */
  allKarts(): Kart[] {
    return [this.me, ...[...this.others.values()].map((o) => o.kart)];
  }

  entrant(id: string): Entrant | undefined {
    return this.entrants.find((e) => e.id === id);
  }

  private boostTapQueued = false;
  update(dt: number, inp: Input): void {
    this.clock += dt;
    this.serverT += dt;
    if (this.rollT > 0) this.rollT = Math.max(0, this.rollT - dt);
    if (inp.boostTap) this.boostTapQueued = true;

    this.acc = Math.min(this.acc + dt, 0.2);
    while (this.acc >= DT) {
      this.acc -= DT;
      this.step({ ...inp, boostTap: this.boostTapQueued });
      this.boostTapQueued = false;
    }

    this.reportT -= dt;
    if (this.reportT <= 0 && this.started) {
      this.reportT = REPORT_EVERY;
      const k = this.me;
      const r2 = (v: number) => Math.round(v * 100) / 100;
      this.send({
        t: 'st',
        s: { x: r2(k.x), y: r2(k.y), z: r2(k.z), h: r2(k.h), sp: r2(k.speed), dr: k.drift, tr: k.tier, air: k.air, boost: k.boostT > 0, fall: k.fallT > 0, fl: k.fireLevel },
      });
    }
    this.interpolate();
  }

  private step(inp: Input): void {
    const k = this.me;
    if (this.clock < 0) {
      // Countdown: build rev needle; landing in the sweet spot gives Rocket Start, redlining stalls!
      this.holdT = inp.throttle > 0.5 ? this.holdT + DT : 0;
      this.rev = inp.throttle > 0.5 ? Math.min(1, this.rev + DT * 0.52) : Math.max(0, this.rev - DT * 0.9);
      k.steerVis += (inp.steer - k.steerVis) * 0.15;
      return;
    }
    if (!this.started) {
      this.started = true;
      if ((this.rev >= 0.45 && this.rev <= 0.94) || (this.holdT > 0.25 && this.holdT < 1.15 && this.rev <= 0.94)) {
        applyBuff(k, 'start');
        this.onEvent({ k: 'mt', tier: 2 }, true);
      } else if (this.rev > 0.95) {
        k.spinT = 0.7;
        this.onEvent({ k: 'stall' }, true);
      }
    }
    if (this.grapId) {
      const t = this.others.get(this.grapId)?.kart;
      if (t && k.grapT > 0) {
        k.grapX = t.x;
        k.grapZ = t.z;
      } else this.grapId = '';
    }
    const ai = k.finished ? { throttle: this.arena ? 0 : 0.6, steer: this.arena ? 0 : autoSteer(this.track, k), drift: false } : inp;
    const ev = this.arena ? stepArenaKart(k, ai, this.arena, DT) : stepKart(k, ai, this.track, DT, this.pads);
    const draft = slipstream(k, [...this.others.values()].map((o) => o.kart), DT);
    if (draft) ev.push(draft);
    for (const e of ev) {
      if (e.k === 'mt') this.send({ t: 'mt', tier: e.tier });
      if (e.k === 'chain') this.send({ t: 'mt', tier: e.tier, chain: true });
      if (e.k === 'wall') {
        if (this.clock - this.lastWall < 0.4) continue;
        this.lastWall = this.clock;
      }
      if (!this.arena && e.k === 'lap' && e.lap > this.laps) k.finished = true;
      this.onEvent(e, true);
    }
    for (const o of this.others.values()) {
      if (!(o.flags & Flag.Fall)) bump(k, o.kart, true, false);
    }
  }

  /** Item button pressed: items that can trail behind the kart are held until the button is let go. */
  itemDown(): void {
    if (!this.item || this.rollT > 0 || !this.started) return;
    if (HOLDABLE.includes(this.item)) {
      this.holding = true;
      this.send({ t: 'hold' });
    } else this.send({ t: 'use' });
  }

  /** Item button let go: drop or throw what was being held. `back` throws it behind. */
  itemUp(back: boolean): void {
    if (!this.holding) return;
    this.holding = false;
    this.send({ t: 'use', back });
  }

  useAbility(): void {
    if (this.meter >= 1 && this.started) this.send({ t: 'ab' });
  }

  snapshot(s: Snapshot): void {
    this.snaps.push({ at: s.t, s });
    if (this.snaps.length > 12) this.snaps.shift();
    // Pull the clock estimate toward what the room says, gently.
    this.serverT = Math.abs(this.serverT - s.t) > 0.5 ? s.t : lerp(this.serverT, s.t, 0.1);
    this.boxes = s.b;
    if (s.sp !== undefined) this.sprinkles = s.sp;
    // Line the countdown up with the room's, so a slow connection doesn't start late.
    if (this.clock < 0 && s.t > this.clock && s.t - this.clock < 1.5) this.clock = s.t;
    for (const row of s.k) {
      const id = row[0] as string;
      if (id === this.myId) {
        this.place = row[9] as number;
        this.meter = row[11] as number;
        if (row[12] !== undefined) this.me.sprinkles = Number(row[12]);
        if (row[14] !== undefined) this.me.toppings = Number(row[14]);
        if (row[15] !== undefined) this.me.kos = Number(row[15]);
      }
    }
  }

  private interpolate(): void {
    const t = this.serverT - INTERP_DELAY;
    const S = this.snaps;
    if (!S.length) return;
    let a = S[0], b = S[0];
    for (let i = 0; i < S.length - 1; i++) {
      if (S[i].at <= t && S[i + 1].at >= t) {
        a = S[i];
        b = S[i + 1];
        break;
      }
      if (S[i + 1].at < t) a = b = S[i + 1];
    }
    const f = b.at > a.at ? Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))) : 1;
    const rowsA = new Map(a.s.k.map((r) => [r[0] as string, r]));
    for (const rb of b.s.k) {
      const id = rb[0] as string;
      const o = this.others.get(id);
      if (!o) continue;
      const ra = rowsA.get(id) ?? rb;
      const k = o.kart;
      const prevH = k.h;
      const n = (i: number) => lerp(ra[i] as number, rb[i] as number, f);
      k.x = n(1);
      k.y = n(2);
      k.z = n(3);
      k.h = (ra[4] as number) + wrapAngle((rb[4] as number) - (ra[4] as number)) * f;
      k.speed = n(5);
      k.drift = rb[6] as number;
      k.tier = rb[7] as number;
      const fl = rb[8] as number;
      o.flags = fl;
      o.place = rb[9] as number;
      k.lap = rb[10] as number;
      o.meter = rb[11] as number;
      k.spinT = fl & Flag.Spin ? Math.max(k.spinT, 0.01) : 0;
      k.shieldT = fl & Flag.Shield ? 1 : 0;
      k.invulnT = fl & Flag.Invuln ? 1 : 0;
      k.slowT = fl & Flag.Slow ? 1 : 0;
      k.fireT = fl & Flag.Fire ? 1 : 0;
      k.boostT = fl & Flag.Boost ? 1 : 0;
      k.air = !!(fl & Flag.Air);
      k.sugarT = fl & Flag.Sugar ? 1 : 0;
      k.grapT = fl & Flag.Grapple ? 1 : 0;
      k.fallT = fl & Flag.Fall ? 1 : 0;
      k.finished = !!(fl & Flag.Finished);
      if (rb[12] !== undefined) k.sprinkles = Number(rb[12]);
      if (rb[13] !== undefined) k.fireLevel = Number(rb[13]) as 0 | 1 | 2 | 3;
      if (rb[14] !== undefined) k.toppings = Number(rb[14]);
      if (rb[15] !== undefined) k.kos = Number(rb[15]);
      k.steerVis += (Math.max(-1, Math.min(1, wrapAngle(k.h - prevH) * 25)) - k.steerVis) * 0.2;
      k.t += 1 / 60;
    }
    // Objects: interpolate ones present in both snapshots.
    const objA = new Map(a.s.o.map((r) => [r[0] as number, r]));
    const seen = new Set<number>();
    let closestInc: { kind: string; dist: number } | null = null;
    for (const rb of b.s.o) {
      const id = rb[0] as number;
      const ra = objA.get(id) ?? rb;
      seen.add(id);
      let v = this.objs.get(id);
      if (!v) this.objs.set(id, (v = { id, kind: rb[1] as string, x: 0, y: 0, z: 0, seen: 0, owner: '', target: '' }));
      v.owner = (rb[5] as string | undefined) ?? '';
      v.target = (rb[6] as string | undefined) ?? '';
      const holder = v.owner ? (v.owner === this.myId ? this.me : this.others.get(v.owner)?.kart) : undefined;
      if (holder) {
        // Trailing behind a kart: follow the kart as drawn here, not the room's delayed position.
        v.x = holder.x - Math.cos(holder.h) * 2.5;
        v.z = holder.z - Math.sin(holder.h) * 2.5;
        v.y = holder.y + (v.kind === 'jawbreaker' ? 0.6 : 0);
        continue;
      }
      v.x = lerp(ra[2] as number, rb[2] as number, f);
      v.y = lerp(ra[3] as number, rb[3] as number, f);
      v.z = lerp(ra[4] as number, rb[4] as number, f);
      if (v.target === this.myId && (v.kind === 'taffy' || v.kind === 'rocket')) {
        const dist = Math.hypot(v.x - this.me.x, v.z - this.me.z);
        if (!closestInc || dist < closestInc.dist) closestInc = { kind: v.kind, dist };
      }
    }
    this.incoming = closestInc;
    for (const id of this.objs.keys()) if (!seen.has(id)) this.objs.delete(id);
  }

  event(e: RaceEvent): void {
    const k = this.me;
    let mine = false;
    switch (e.k) {
      case 'item':
        if (e.id !== this.myId) return;
        mine = true;
        this.item = e.item;
        this.count = e.count;
        if (e.roll > 0) this.rollT = e.roll;
        break;
      case 'hit':
        if (e.id === this.myId) {
          mine = true;
          applyHit(k, e.kind);
        }
        break;
      case 'blocked':
        if (e.id === this.myId) {
          mine = true;
          k.shieldT = 0;
        }
        break;
      case 'buff':
        if (e.id === this.myId) {
          mine = true;
          applyBuff(k, e.buff, e.x, e.z);
          if (e.buff === 'grapple') this.grapId = e.target ?? '';
        }
        break;
      case 'ability':
        mine = e.id === this.myId;
        break;
      case 'ko':
        if (e.id === this.myId) {
          mine = true;
          k.toppings = e.toppingsLeft;
          if (k.toppings <= 0) k.finished = true;
        }
        break;
      case 'finish':
        if (e.id === this.myId) {
          mine = true;
          this.finishPlace = e.place;
          k.finished = true;
        }
        break;
      case 'done':
        this.results = e.results;
        break;
    }
    this.onEvent(e, mine);
  }
}

/** After the finish line, the kart drives itself. */
function autoSteer(track: Track, k: Kart): number {
  const loc = track.locate(k.x, k.z, k.si, k.y);
  const p = track.pointAt(loc.s + 12, 0);
  return Math.max(-1, Math.min(1, wrapAngle(Math.atan2(p.z - k.z, p.x - k.x) - k.h) * 2));
}
