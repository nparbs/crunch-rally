import { describe, expect, it } from 'vitest';
import { SURFACES, newKart, padsFor, placeOnGrid, stepKart, type Input, type Kart } from '../src/sim/kart';
import { wrapAngle } from '../src/sim/math';
import { Track, getTrack } from '../src/sim/track';
import { TRACKS, trackById, type TrackDef } from '../src/sim/tracks';

const DT = 1 / 60;
const picnic = trackById('picnic');
/** Picnic Park's layout with the whole lap iced over, to compare against the plain one. */
const icedDef: TrackDef = { ...picnic, id: 'iced-picnic', zones: [{ from: 0, to: 1, kind: 'ice' }] };

function run(k: Kart, t: Track, inp: Input, seconds: number) {
  const pads = padsFor(t).filter(() => false); // no pads: only the surface should differ
  for (let i = 0; i < Math.round(seconds / DT); i++) stepKart(k, inp, t, DT, pads);
}

/** A kart up to speed on the start straight. */
function rolling(t: Track): Kart {
  const k = newKart('a', 'dill');
  placeOnGrid(k, t, 0);
  k.speed = 24;
  return k;
}

describe('surface zones', () => {
  it('Freezer Aisle is on the track list with an ice zone', () => {
    const def = trackById('freezer');
    expect(def.id).toBe('freezer');
    expect(def.name).toBe('Freezer Aisle');
    expect(def.theme.props).toBe('freezer');
    expect(def.zones?.some((z) => z.kind === 'ice')).toBe(true);
    expect(def.itemRows.length).toBe(3);
    expect(def.pads.some((p) => p.kind === 'ramp')).toBe(true);
  });

  it('locate() reports ice inside the zone and plain road outside it', () => {
    const def = trackById('freezer');
    const t = getTrack(def);
    const zone = def.zones![0];
    const at = (f: number) => {
      const p = t.pointAt(f * t.length, 1.5);
      return t.locate(p.x, p.z, t.indexAt(f * t.length), p.y);
    };
    const mid = at((zone.from + zone.to) / 2);
    expect(mid.surface).toBe('ice');
    expect(mid.zone).toBe(zone);
    expect(at(zone.from + 0.01).surface).toBe('ice');
    expect(at(zone.to - 0.01).surface).toBe('ice');
    for (const f of [zone.from - 0.02, zone.to + 0.02, 0.6, 0.95]) {
      const loc = at(f);
      expect(loc.surface).toBe('road');
      expect(loc.zone).toBeNull();
    }
    expect(t.surfaceAt(((zone.from + zone.to) / 2) * t.length)).toBe('ice');
    // The share of iced samples matches the zone's share of the lap.
    const iced = t.surface.filter((s) => s === 'ice').length / t.n;
    expect(iced).toBeCloseTo(zone.to - zone.from, 1);
  });

  it('tracks without zones are plain road everywhere', () => {
    for (const def of TRACKS.filter((d) => !d.zones?.length)) {
      const t = getTrack(def);
      expect(t.surface.every((s) => s === 'road')).toBe(true);
      expect(t.locate(t.x[5], t.z[5], -1, t.y[5]).surface).toBe('road');
    }
  });

  it('a zone with from > to wraps over the start line', () => {
    const t = new Track({ ...picnic, id: 'wrap', zones: [{ from: 0.9, to: 0.1, kind: 'ice' }] });
    expect(t.surfaceAt(0.95 * t.length)).toBe('ice');
    expect(t.surfaceAt(0.05 * t.length)).toBe('ice');
    expect(t.surfaceAt(0.5 * t.length)).toBe('road');
    expect(t.surfaceAt(0.12 * t.length)).toBe('road');
  });
});

describe('ice physics', () => {
  const road = new Track(picnic);
  const ice = new Track(icedDef);

  it('on ice the nose turns but the kart keeps sliding the way it was going', () => {
    const a = rolling(road), b = rolling(ice);
    const h0 = a.h;
    const start = { x: a.x, z: a.z };
    const steer: Input = { throttle: 1, steer: 1, drift: false };
    run(a, road, steer, 0.5);
    run(b, ice, steer, 0.5);
    expect(a.surface).toBe('road');
    expect(b.surface).toBe('ice');
    // Same steering: the heading swings round about as far on both.
    const turnedA = wrapAngle(a.h - h0), turnedB = wrapAngle(b.h - h0);
    expect(turnedA).toBeGreaterThan(0.5);
    expect(Math.abs(turnedB - turnedA)).toBeLessThan(0.1);
    // On road there is no slide. On ice the travel direction lags well behind the nose...
    expect(a.slip).toBe(0);
    expect(b.slip).toBeGreaterThan(0.3);
    expect(b.slip).toBeLessThanOrEqual(SURFACES.ice.maxSlip);
    // ...so the kart has moved sideways (to the right of its old heading) much less than on road.
    const side = (k: Kart) => (k.x - start.x) * -Math.sin(h0) + (k.z - start.z) * Math.cos(h0);
    expect(side(a)).toBeGreaterThan(1.5);
    expect(side(b)).toBeGreaterThan(0.2); // still steerable
    expect(side(b)).toBeLessThan(side(a) * 0.6);
    // Straighten up: grip comes back within a couple of seconds.
    run(b, ice, { throttle: 1, steer: 0, drift: false }, 2);
    expect(Math.abs(b.slip)).toBeLessThan(0.02);
  });

  it('driving straight on ice is the same as on road', () => {
    const a = rolling(road), b = rolling(ice);
    run(a, road, { throttle: 0, steer: 0, drift: false }, 0.1);
    run(b, ice, { throttle: 0, steer: 0, drift: false }, 0.1);
    expect(b.slip).toBe(0);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.05);
  });

  it('brakes and gas are weaker on ice', () => {
    const a = rolling(road), b = rolling(ice);
    run(a, road, { throttle: -1, steer: 0, drift: false }, 0.5);
    run(b, ice, { throttle: -1, steer: 0, drift: false }, 0.5);
    expect(a.speed).toBeLessThan(10);
    expect(b.speed).toBeGreaterThan(a.speed + 5);
    const c = rolling(road), d = rolling(ice);
    c.speed = d.speed = 5;
    run(c, road, { throttle: 1, steer: 0, drift: false }, 0.5);
    run(d, ice, { throttle: 1, steer: 0, drift: false }, 0.5);
    expect(d.speed).toBeGreaterThan(5);
    expect(d.speed).toBeLessThan(c.speed);
  });

  it('a drift still works on ice and charges faster', () => {
    const a = rolling(road), b = rolling(ice);
    const inp: Input = { throttle: 1, steer: 1, drift: true };
    run(a, road, inp, 0.6);
    run(b, ice, inp, 0.6);
    expect(a.drift).toBe(1);
    expect(b.drift).toBe(1);
    expect(b.driftT).toBeGreaterThan(a.driftT * 1.15);
    const ev = stepKart(b, { throttle: 1, steer: 0, drift: false }, ice, DT, []);
    expect(b.drift).toBe(0);
    expect(ev.some((e) => e.k === 'mt') || b.tier === 0).toBe(true);
  });

  it('leaving the ice ends the slide', () => {
    const k = rolling(road);
    k.slip = 0.5;
    run(k, road, { throttle: 1, steer: 0, drift: false }, 1);
    expect(k.slip).toBe(0);
  });

  it('is deterministic', () => {
    const a = rolling(ice), b = rolling(ice);
    const inp = (i: number): Input => ({ throttle: 1, steer: Math.sin(i * 0.05), drift: i % 200 > 120 });
    for (let i = 0; i < 600; i++) {
      stepKart(a, inp(i), ice, DT, []);
      stepKart(b, inp(i), ice, DT, []);
    }
    expect([a.x, a.z, a.h, a.slip, a.speed]).toEqual([b.x, b.z, b.h, b.slip, b.speed]);
  });
});
