import { describe, expect, it } from 'vitest';
import { newKart, padsFor, placeOnGrid, stepKart } from '../src/sim/kart';
import { SHOULDER, Track } from '../src/sim/track';
import { TRACKS } from '../src/sim/tracks';

describe('track geometry and wall collision invariants', () => {
  for (const baseDef of TRACKS) {
    for (const mirrored of [false, true]) {
      const label = `${baseDef.id}${mirrored ? ' (mirrored)' : ''}`;

      it(`${label}: stays above ground plane with zero wall folds and clean bridge crossings`, () => {
        const t = new Track(baseDef, mirrored);
        const N = t.n;
        let minY = Infinity;
        let folds = 0;
        let badCrossings = 0;

        for (let i = 0; i < N; i++) {
          const half = t.w[i] * 0.5;
          if (t.y[i] < minY) minY = t.y[i];

          // Inner wall/curb curvature radius must exceed half + 3.0 m so quads never fold across the road.
          const p = (i - 1 + N) % N;
          const n = (i + 1) % N;
          const dtx = t.tx[n] - t.tx[p];
          const dtz = t.tz[n] - t.tz[p];
          const ds = (t.s[n] - t.s[p] + t.length) % t.length;
          const curv = Math.hypot(dtx, dtz) / Math.max(ds, 1e-4);
          const R = curv > 1e-5 ? 1 / curv : 1e9;
          if (R < half + 3.0) folds++;

          // Any horizontal overlap between non-adjacent segments must be a properly separated bridge crossing.
          for (let j = i + 20; j < N; j++) {
            if (N - j + i < 20) continue;
            const d = Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]);
            if (d < half + t.w[j] * 0.5 + 2.5) {
              const dy = Math.abs(t.y[i] - t.y[j]);
              const upper = t.y[i] > t.y[j] ? i : j;
              if (dy < 8.0 || !t.bridge[upper]) badCrossings++;
            }
          }
        }

        expect(minY).toBeGreaterThanOrEqual(0.3);
        expect(folds).toBe(0);
        expect(badCrossings).toBe(0);
      });
    }
  }

  it('steering hard into walled tracks never lets the kart clip into the wall mesh', () => {
    for (const def of TRACKS.filter((d) => d.edge === 'wall')) {
      const t = new Track(def);
      const pads = padsFor(t);
      const k = newKart('p', 'dill');
      placeOnGrid(k, t, 0);
      for (let step = 0; step < 240; step++) {
        stepKart(k, { throttle: 1, steer: 1, drift: false }, t, 1 / 60, pads);
        const loc = t.locate(k.x, k.z, k.si, k.y);
        if (loc.edge === 'wall') {
          // Outer tires are ~0.85 m from kart center and visual wall inner face is at half + 1.0 m.
          expect(Math.abs(loc.lat)).toBeLessThanOrEqual(loc.half + SHOULDER.wall + 0.15);
        }
      }
    }
  });
});
