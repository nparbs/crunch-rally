// Builds the road and its edges from the sampled centerline: textured road surfaces,
// curbs, safe non-overlapping embankments, open-air bridge decks & rails, themed landmark
// arches, boost pads, ramps, and the start gantry.

import * as THREE from 'three';
import { SHOULDER, type Track } from '../sim/track';
import type { ArenaDef, TrackTheme } from '../sim/tracks';

class Builder {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  private c = new THREE.Color();
  quad(a: number[], b: number[], c: number[], d: number[], color: number, u0 = 0, u1 = 1, v0 = 0, v1 = 1): void {
    // a-b along one edge (u0), d-c along the other (u1): triangles a,b,c and a,c,d.
    this.c.setHex(color);
    const uvs = [[u0, v0], [u0, v1], [u1, v1], [u0, v0], [u1, v1], [u1, v0]];
    const pts = [a, b, c, a, c, d];
    for (let k = 0; k < 6; k++) {
      const p = pts[k];
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.uv.push(uvs[k][0], uvs[k][1]);
    }
  }
  mesh(mat: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    return new THREE.Mesh(g, mat);
  }
}

const shade = (hex: number, f: number) => new THREE.Color(hex).multiplyScalar(f).getHex();
const mix = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
const hexCss = (hex: number) => '#' + hex.toString(16).padStart(6, '0');
const hash2 = (a: number, b: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export function buildTrack(track: Track): THREE.Group {
  const th = track.def.theme;
  const group = new THREE.Group();
  const n = track.n;
  const P = (i: number, lat: number, dy = 0): number[] => {
    const idx = ((i % n) + n) % n;
    return [track.x[idx] - track.tz[idx] * lat, track.y[idx] + dy, track.z[idx] + track.tx[idx] * lat];
  };
  const half = (i: number) => track.w[((i % n) + n) % n] / 2;
  const surfAt = (i: number) => track.surface[((i % n) + n) % n];

  /** True if (x, z) is safely clear of all non-adjacent track segments (farther than half + pad). */
  const clearOfOtherRoad = (x: number, z: number, selfIdx: number, pad: number): boolean => {
    for (let k = 0; k < n; k++) {
      let di = Math.abs(k - selfIdx);
      if (di > n / 2) di = n - di;
      if (di <= 18) continue;
      const lim = track.w[k] * 0.5 + pad;
      const dx = x - track.x[k], dz = z - track.z[k];
      if (dx * dx + dz * dz < lim * lim) return false;
    }
    return true;
  };

  const b = new Builder(); // curbs, walls, shoulders, embankments, bridge underside
  const roadB = new Builder(); // textured asphalt/cobble/wood road
  const deckB = new Builder(); // textured bridge plank deck
  const decalB = new Builder(); // start finish checkered line & grid slots
  const ice = new Builder();
  const belt = new Builder();
  const griddle = new Builder();

  const iceC = th.ice ?? 0xc4ecff;
  const beltC = th.belt ?? 0x3b4454;
  const griddleC = th.griddle ?? 0x8f9aa8;
  const GROUND_Y = -0.35;

  for (let i = 0; i < n; i++) {
    const j = i + 1;
    const jMod = j % n;
    const hi = half(i), hj = half(j);
    const edge = track.edge[i];
    const bridge = track.bridge[i];
    const sf = surfAt(i);
    const s0 = track.s[i];
    const s1 = j === n ? track.length : track.s[jMod];
    const v0 = s0 / 12, v1 = s1 / 12;

    if (sf === 'ice') {
      const rim = surfAt(i - 1) !== 'ice' || surfAt(i + 1) !== 'ice';
      const col = rim ? 0xffffff : mix(iceC, 0xffffff, 0.14);
      ice.quad(P(i, -hi, 0.025), P(j, -hj, 0.025), P(j, hj, 0.025), P(i, hi, 0.025), col, 0, 1, s0 / 10, s1 / 10);
    } else if (sf === 'belt') {
      belt.quad(P(i, -hi, 0.025), P(j, -hj, 0.025), P(j, hj, 0.025), P(i, hi, 0.025), beltC, 0, 1, s0 / 5, s1 / 5);
    } else if (sf === 'griddle') {
      griddle.quad(P(i, -hi, 0.025), P(j, -hj, 0.025), P(j, hj, 0.025), P(i, hi, 0.025), griddleC, 0, 1, s0 / 7, s1 / 7);
    } else if (bridge && th.deck !== undefined) {
      deckB.quad(P(i, -hi, 0.02), P(j, -hj, 0.02), P(j, hj, 0.02), P(i, hi, 0.02), 0xffffff, 0, 1, s0 / 6, s1 / 6);
    } else {
      roadB.quad(P(i, -hi, 0.02), P(j, -hj, 0.02), P(j, hj, 0.02), P(i, hi, 0.02), 0xffffff, 0, 1, v0, v1);
    }

    // Start/finish checkered band (2 samples long).
    if (i < 2) {
      const cells = 12;
      for (let c = 0; c < cells; c++) {
        const l0 = -hi + (c / cells) * hi * 2, l1 = -hi + ((c + 1) / cells) * hi * 2;
        decalB.quad(P(i, l0, 0.04), P(j, l0, 0.04), P(j, l1, 0.04), P(i, l1, 0.04), (c + i) % 2 ? 0x12141a : 0xffffff);
      }
    }
    // Starting grid slot boxes behind the start line (12 racers).
    for (let slot = 0; slot < 12; slot++) {
      const sGrid = track.length - 6 - Math.floor(slot / 2) * 5.2;
      const gi = track.indexAt(sGrid);
      if (i === gi) {
        const col = slot % 2, row = Math.floor(slot / 2);
        const lat = (col === 0 ? -1 : 1) * Math.min(3.4, hi * 0.42) + (row % 2 ? 0.7 : -0.7);
        const bw = 1.25;
        // Front white bar + side L-brackets.
        decalB.quad(P(i, lat - bw, 0.036), P(j, lat - bw, 0.036), P(j, lat + bw, 0.036), P(i, lat + bw, 0.036), mix(th.road, 0xffffff, 0.22));
        decalB.quad(P(i, lat - bw, 0.038), P(j, lat - bw, 0.038), P(j, lat - bw + 0.22, 0.038), P(i, lat - bw + 0.22, 0.038), 0xffffff);
        decalB.quad(P(i, lat + bw - 0.22, 0.038), P(j, lat + bw - 0.22, 0.038), P(j, lat + bw, 0.038), P(i, lat + bw, 0.038), 0xffffff);
      }
    }

    // Curbs both sides.
    const curb = Math.floor(i / 2) % 2 ? th.curbA : th.curbB;
    for (const s of [-1, 1]) {
      b.quad(P(i, s * hi, 0.028), P(j, s * hj, 0.028), P(j, s * (hj + 1.0), 0.065), P(i, s * (hi + 1.0), 0.065), curb);
    }

    const yi = track.y[i], yj = track.y[jMod];
    for (const s of [-1, 1]) {
      if (edge === 'grass') {
        const out = SHOULDER.grass;
        b.quad(P(i, s * (hi + 1.0), 0.065), P(j, s * (hj + 1.0), 0.065), P(j, s * (hj + out), 0), P(i, s * (hi + out), 0), th.ground2);
        if (yi > 0.05 || yj > 0.05) {
          const ri = hi + out + yi * 1.4, rj = hj + out + yj * 1.4;
          const foot = P(i, s * ri, GROUND_Y - yi);
          if (clearOfOtherRoad(foot[0], foot[2], i, 3.0)) {
            b.quad(P(i, s * (hi + out)), P(j, s * (hj + out)), P(j, s * rj, GROUND_Y - yj), P(i, s * ri, GROUND_Y - yi), shade(th.ground, 0.88));
          } else {
            b.quad(P(i, s * (hi + out)), P(j, s * (hj + out)), P(j, s * (hj + out + 0.4), -0.9), P(i, s * (hi + out + 0.4), -0.9), shade(th.ground, 0.72));
          }
        }
      } else if (edge === 'wall') {
        const w0 = hi + 1.0, w1 = hj + 1.0;
        const top = bridge ? 1.05 : 1.15;
        const wc =
          bridge && th.deck !== undefined
            ? i % 2
              ? shade(th.deck, 1.05)
              : th.deck2 ?? shade(th.deck, 0.88)
            : Math.floor(i / 4) % 2
              ? th.wall
              : shade(th.wall, 0.84);
        // Inner wall face + beveled top cap.
        b.quad(P(i, s * w0, 0.05), P(j, s * w1, 0.05), P(j, s * w1, top), P(i, s * w0, top), wc);
        b.quad(P(i, s * w0, top), P(j, s * w1, top), P(j, s * (w1 + 0.65), top), P(i, s * (w0 + 0.65), top), th.night ? mix(wc, th.curbA, 0.35) : shade(wc, 1.14));

        if (bridge) {
          // CRITICAL FIX: Bridge outer wall stops cleanly at the deck underside (-0.95),
          // NEVER hanging down to y = 0 across roads underneath!
          b.quad(P(i, s * (w0 + 0.65), top), P(j, s * (w1 + 0.65), top), P(j, s * (w1 + 0.65), -0.95), P(i, s * (w0 + 0.65), -0.95), shade(wc, 0.72));
          // Accent stripe along bridge girder edge.
          b.quad(P(i, s * (w0 + 0.68), -0.15), P(j, s * (w1 + 0.68), -0.15), P(j, s * (w1 + 0.68), -0.55), P(i, s * (w0 + 0.68), -0.55), th.curbA);
        } else {
          // Non-bridge wall: check whether dropping down to ground or adding an embankment clears other road loops.
          const outerPt = P(i, s * (w0 + 0.65), 0);
          const canDrop = clearOfOtherRoad(outerPt[0], outerPt[2], i, 2.5);
          const dropI = canDrop ? GROUND_Y - yi : -0.95;
          const dropJ = canDrop ? GROUND_Y - yj : -0.95;
          b.quad(P(i, s * (w0 + 0.65), top), P(j, s * (w1 + 0.65), top), P(j, s * (w1 + 0.65), dropJ), P(i, s * (w0 + 0.65), dropI), shade(wc, 0.76));
          if (canDrop && (yi > 0.35 || yj > 0.35)) {
            const ri = w0 + 0.65 + yi * 1.35, rj = w1 + 0.65 + yj * 1.35;
            const foot = P(i, s * ri, GROUND_Y - yi);
            if (clearOfOtherRoad(foot[0], foot[2], i, 3.2)) {
              b.quad(P(i, s * (w0 + 0.65), 0), P(j, s * (w1 + 0.65), 0), P(j, s * rj, GROUND_Y - yj), P(i, s * ri, GROUND_Y - yi), shade(th.ground, 0.88));
            }
          }
        }
      } else {
        // Kill edge: rocky/icy lip and cliff down into salsa or meltwater.
        const out = SHOULDER.kill;
        b.quad(P(i, s * (hi + 1.0), 0.065), P(j, s * (hj + 1.0), 0.065), P(j, s * (hj + out), 0), P(i, s * (hi + out), 0), shade(th.ground2, 0.82));
        b.quad(P(i, s * (hi + out), 0), P(j, s * (hj + out), 0), P(j, s * (hj + out), GROUND_Y - yj - 0.6), P(i, s * (hi + out), GROUND_Y - yi - 0.6), shade(th.ground2, 0.58));
      }
    }

    // Bridge deck underside + support beam underside.
    if (bridge) {
      const o = hi + 1.65, oj = hj + 1.65;
      b.quad(P(i, -o, -0.95), P(j, -oj, -0.95), P(j, oj, -0.95), P(i, o, -0.95), shade(th.wall, 0.55));
    }
  }

  const structMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
  const structMesh = b.mesh(structMat);
  structMesh.receiveShadow = true;
  group.add(structMesh);

  // Textured main road surface.
  const rTex = roadSurfaceTexture(th);
  const roadMat = th.night
    ? new THREE.MeshPhongMaterial({ map: rTex, shininess: 48, specular: 0x6070a8, side: THREE.DoubleSide })
    : new THREE.MeshLambertMaterial({ map: rTex, side: THREE.DoubleSide });
  const roadMesh = roadB.mesh(roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'road';
  group.add(roadMesh);

  if (deckB.pos.length) {
    const dTex = deckPlankTexture(th.deck ?? 0xcfa25e, th.deck2 ?? shade(th.deck ?? 0xcfa25e, 0.85));
    const deckMesh = deckB.mesh(new THREE.MeshLambertMaterial({ map: dTex, side: THREE.DoubleSide }));
    deckMesh.receiveShadow = true;
    deckMesh.name = 'deck';
    group.add(deckMesh);
  }

  if (decalB.pos.length) {
    const decalMesh = decalB.mesh(
      new THREE.MeshLambertMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    decalMesh.receiveShadow = true;
    group.add(decalMesh);
  }

  if (ice.pos.length) {
    const iTex = iceSurfaceTexture(iceC);
    const iceMesh = ice.mesh(
      new THREE.MeshPhongMaterial({
        map: iTex,
        vertexColors: true,
        side: THREE.DoubleSide,
        shininess: 140,
        specular: 0xc0ecff,
      }),
    );
    iceMesh.receiveShadow = true;
    iceMesh.name = 'ice';
    group.add(iceMesh);
  }

  const animatedTex: THREE.Texture[] = [];
  if (belt.pos.length) {
    const bTex = beltTexture();
    animatedTex.push(bTex);
    const beltMesh = belt.mesh(new THREE.MeshLambertMaterial({ map: bTex, side: THREE.DoubleSide }));
    beltMesh.receiveShadow = true;
    beltMesh.name = 'belt';
    group.add(beltMesh);
  }
  if (griddle.pos.length) {
    const gTex = griddleTexture();
    const gMesh = griddle.mesh(
      new THREE.MeshPhongMaterial({
        map: gTex,
        shininess: 100,
        specular: 0xffb860,
        emissive: 0x3b1200,
        emissiveIntensity: 0.5,
        side: THREE.DoubleSide,
      }),
    );
    gMesh.receiveShadow = true;
    gMesh.name = 'griddle';
    group.add(gMesh);
  }

  // Bridge pillars + railing posts, verified strictly clear of ALL non-adjacent road segments.
  const pillarGeo = new THREE.CylinderGeometry(0.85, 1.15, 1, 8);
  const pillarMat = new THREE.MeshLambertMaterial({ color: shade(th.wall, 0.72), flatShading: true });
  const railPostGeo = new THREE.BoxGeometry(0.28, 0.6, 0.28);
  const railPostMat = new THREE.MeshLambertMaterial({ color: th.curbB });
  for (let i = 0; i < n; i++) {
    if (!track.bridge[i]) continue;
    // Decorative bridge rail posts every 3 samples.
    if (i % 3 === 0) {
      for (const s of [-1, 1]) {
        const rp = P(i, s * (half(i) + 1.32), 1.32);
        const post = new THREE.Mesh(railPostGeo, railPostMat);
        post.position.set(rp[0], rp[1], rp[2]);
        group.add(post);
      }
    }
    if (i % 8 !== 0 || track.y[i] < 3.5) continue;
    for (const s of [-1, 1]) {
      const p = P(i, s * (half(i) + 0.55));
      if (!clearOfOtherRoad(p[0], p[2], i, 5.0)) continue;
      const h = track.y[i] - 0.9 - GROUND_Y;
      if (h <= 1) continue;
      const m = new THREE.Mesh(pillarGeo, pillarMat);
      m.scale.y = h;
      m.position.set(p[0], GROUND_Y + h / 2, p[2]);
      group.add(m);
    }
  }

  // Ground plane, well below minY (>= 0.39) and below salsa/meltwater (-0.12) to eliminate Z-fighting.
  const groundTex = groundPatchTexture(th.ground, th.ground2);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(1400, 48),
    new THREE.MeshLambertMaterial({ map: groundTex }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND_Y;
  ground.receiveShadow = true;
  group.add(ground);

  // Boost pads, super turbo pads, and ramps.
  const padTex = chevronTexture('#ff9a1f', '#fff36b');
  const superPadTex = chevronTexture('#0090ff', '#a8f8ff');
  animatedTex.push(superPadTex);
  for (const pd of track.def.pads) {
    const s = pd.at * track.length;
    const w = pd.w ?? 4;
    const p = track.pointAt(s + 1.75, pd.lat);
    if (pd.kind === 'boost' || pd.kind === 'superboost') {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, pd.kind === 'superboost' ? 4.4 : 3.6),
        new THREE.MeshBasicMaterial({
          map: pd.kind === 'superboost' ? superPadTex : padTex,
          transparent: true,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      m.rotation.order = 'YXZ';
      m.rotation.y = Math.PI / 2 - p.h;
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.PI;
      m.position.set(p.x, p.y + 0.08, p.z);
      m.name = pd.kind;
      group.add(m);
    } else {
      const len = 6;
      const g = new THREE.BufferGeometry();
      const v = [
        -w / 2, 0, -len, w / 2, 0, -len, w / 2, 1.1, 0, -w / 2, 0, -len, w / 2, 1.1, 0, -w / 2, 1.1, 0,
        -w / 2, 0, 0, -w / 2, 1.1, 0, w / 2, 1.1, 0, -w / 2, 0, 0, w / 2, 1.1, 0, w / 2, 0, 0,
        -w / 2, 0, -len, -w / 2, 1.1, 0, -w / 2, 0, 0, w / 2, 0, -len, w / 2, 0, 0, w / 2, 1.1, 0,
      ];
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xff8a1f, side: THREE.DoubleSide, flatShading: true }));
      const q = track.pointAt(s, pd.lat);
      m.position.set(q.x, q.y + 0.02, q.z);
      m.rotation.y = Math.PI / 2 - q.h;
      m.castShadow = true;
      group.add(m);
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.9, len * 1.02), new THREE.MeshBasicMaterial({ map: padTex, transparent: true }));
      stripe.rotation.order = 'YXZ';
      stripe.rotation.y = Math.PI / 2 - q.h;
      stripe.rotation.x = -Math.PI / 2 - Math.atan2(1.1, len);
      stripe.rotation.z = Math.PI;
      const mid = track.pointAt(s - len / 2, pd.lat);
      stripe.position.set(mid.x, mid.y + 0.6, mid.z);
      group.add(stripe);
    }
  }

  // Corner warning chevron signs on sharp turns — strictly verified clear of bridges and adjacent roads.
  const signTex = chevronSignTexture();
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
  const signPostMat = new THREE.MeshLambertMaterial({ color: 0x333344 });
  for (let i = 10; i < n - 10; i += 14) {
    if (track.bridge[i]) continue;
    const turn = track.turnAhead(i, 24);
    if (Math.abs(turn) < 0.72) continue;
    const outerSign = turn > 0 ? -1 : 1;
    const lat = outerSign * (half(i) + 2.3);
    const sp = track.pointAt(track.s[i], lat);
    if (!clearOfOtherRoad(sp.x, sp.z, i, 4.5)) continue;
    const sign = new THREE.Group();
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 0.25), signPostMat);
    post.position.y = 1.6;
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 0.2), signMat);
    board.position.y = 2.9;
    if (turn > 0) board.rotation.z = Math.PI;
    sign.add(post, board);
    sign.position.set(sp.x, sp.y, sp.z);
    sign.rotation.y = Math.PI / 2 - sp.h + Math.PI;
    group.add(sign);
  }

  // Themed overhead landmark arches (2 per track on clear non-bridge stretches).
  const archFracs: Record<TrackTheme['props'], number[]> = {
    picnic: [0.28, 0.72],
    nacho: [0.2, 0.84],
    freezer: [0.18, 0.56],
    sushi: [0.16, 0.72],
    diner: [0.22, 0.62],
  };
  for (const frac of archFracs[th.props]) {
    const idx = track.indexAt(frac * track.length);
    if (track.bridge[idx]) continue;
    const aw = half(idx) + 2.4;
    const lp = track.pointAt(track.s[idx], -aw);
    const rp = track.pointAt(track.s[idx], aw);
    if (!clearOfOtherRoad(lp.x, lp.z, idx, 3.5) || !clearOfOtherRoad(rp.x, rp.z, idx, 3.5)) continue;
    const cp = track.pointAt(track.s[idx], 0);
    const arch = buildThemedArch(th, aw);
    arch.position.set(cp.x, cp.y, cp.z);
    arch.rotation.y = Math.PI / 2 - cp.h;
    group.add(arch);
  }

  // Start gantry with 3D countdown lights.
  const st = track.pointAt(0, 0);
  const gw = half(0) + 2.2;
  const gantry = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: th.night ? 0x2a2f4a : 0x33384a });
  const accentMat = new THREE.MeshLambertMaterial({ color: th.curbA });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(1.0, 9.0, 1.0), postMat);
    post.position.set(s * gw, 4.5, 0);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.2, 1.5), accentMat);
    base.position.set(s * gw, 0.6, 0);
    gantry.add(post, base);
  }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(gw * 2 + 1.1, 2.4, 0.6), [
    postMat, postMat, postMat, postMat,
    new THREE.MeshBasicMaterial({ map: bannerTexture(th) }),
    new THREE.MeshBasicMaterial({ map: bannerTexture(th) }),
  ]);
  banner.position.y = 7.9;
  gantry.add(banner);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.3, 0.7), postMat);
  housing.position.y = 5.8;
  gantry.add(housing);
  const lights: THREE.MeshStandardMaterial[] = [];
  const bulbGeo = new THREE.SphereGeometry(0.38, 12, 10);
  for (let idx = 0; idx < 3; idx++) {
    const lm = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x000000, emissiveIntensity: 1.6, roughness: 0.3 });
    lights.push(lm);
    for (const z of [0.28, -0.28]) {
      const bulb = new THREE.Mesh(bulbGeo, lm);
      bulb.position.set((idx - 1) * 1.3, 5.8, z);
      gantry.add(bulb);
    }
  }
  gantry.position.set(st.x, st.y, st.z);
  gantry.rotation.y = Math.PI / 2 - st.h;
  group.add(gantry);

  group.userData = { animatedTex, lights };
  return group;
}

/** Build a signature overhead landmark arch tailored to each track theme. */
function buildThemedArch(th: TrackTheme, halfSpan: number): THREE.Group {
  const g = new THREE.Group();
  const w = halfSpan * 2;
  if (th.props === 'sushi') {
    // Vermilion Torii gate with dark curved lintel and glowing hanging red lanterns.
    const red = new THREE.MeshLambertMaterial({ color: 0xd93025 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x1d1b22 });
    const lanternMat = new THREE.MeshBasicMaterial({ color: 0xff6230 });
    for (const s of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 11.2, 10), red);
      col.position.set(s * halfSpan, 5.6, 0);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.25, 1.4, 10), dark);
      foot.position.set(s * halfSpan, 0.7, 0);
      g.add(col, foot);
    }
    const lowerBeam = new THREE.Mesh(new THREE.BoxGeometry(w + 3.6, 0.9, 0.9), red);
    lowerBeam.position.y = 8.4;
    const upperBeam = new THREE.Mesh(new THREE.BoxGeometry(w + 5.8, 1.1, 1.2), red);
    upperBeam.position.y = 10.6;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 6.4, 0.55, 1.45), dark);
    cap.position.y = 11.4;
    const strut = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.0, 0.8), dark);
    strut.position.y = 9.5;
    g.add(lowerBeam, upperBeam, cap, strut);
    for (const frac of [-0.32, -0.11, 0.11, 0.32]) {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.65, 10, 8), lanternMat);
      l.scale.set(0.85, 1.25, 0.85);
      l.position.set(frac * w, 7.1, 0);
      g.add(l);
    }
  } else if (th.props === 'diner') {
    // 1950s Chrome & Neon Drive-In Arch!
    const chrome = new THREE.MeshPhongMaterial({ color: 0xd8e0f0, shininess: 110, specular: 0xffffff });
    const cyan = new THREE.MeshBasicMaterial({ color: 0x3bf0ff });
    const pink = new THREE.MeshBasicMaterial({ color: 0xff3fd2 });
    const gold = new THREE.MeshBasicMaterial({ color: 0xffd23f });
    for (const s of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.75, 10.2, 10), chrome);
      col.position.set(s * halfSpan, 5.1, 0);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.3, 8.8, 1.4), s < 0 ? cyan : pink);
      stripe.position.set(s * (halfSpan - 0.5), 4.8, 0);
      g.add(col, stripe);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w + 2.4, 1.1, 1.1), chrome);
    beam.position.y = 9.8;
    const tube1 = new THREE.Mesh(new THREE.BoxGeometry(w + 2.8, 0.28, 1.3), cyan);
    tube1.position.y = 10.55;
    const tube2 = new THREE.Mesh(new THREE.BoxGeometry(w + 2.8, 0.28, 1.3), pink);
    tube2.position.y = 9.05;
    const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(1.7, 0), gold);
    diamond.scale.set(1.4, 0.9, 0.45);
    diamond.position.y = 11.4;
    g.add(beam, tube1, tube2, diamond);
  } else if (th.props === 'freezer') {
    // Frosted Glacier Crystal Arch with pastel popsicle accents.
    const iceM = new THREE.MeshPhongMaterial({ color: 0xaee6ff, shininess: 120, specular: 0xffffff, flatShading: true });
    const snowM = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const berryM = new THREE.MeshLambertMaterial({ color: 0xff6fa5 });
    for (const s of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.25, 9.8, 6), iceM);
      col.position.set(s * halfSpan, 4.9, 0);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.2, 6), snowM);
      cap.position.set(s * halfSpan, 10.8, 0);
      g.add(col, cap);
    }
    const span = new THREE.Mesh(new THREE.BoxGeometry(w + 2.2, 1.4, 1.4), iceM);
    span.position.y = 9.2;
    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 0), berryM);
    crest.scale.set(1.5, 0.9, 0.6);
    crest.position.y = 10.8;
    g.add(span, crest);
  } else if (th.props === 'nacho') {
    // Carved Volcanic Stone Arch with glowing salsa braziers on top.
    const stone = new THREE.MeshLambertMaterial({ color: 0x7c4c34, flatShading: true });
    const gold = new THREE.MeshLambertMaterial({ color: 0xf2b640, flatShading: true });
    const fire = new THREE.MeshBasicMaterial({ color: 0xff5a18 });
    for (const s of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.5, 9.8, 1.5), stone);
      col.position.set(s * halfSpan, 4.9, 0);
      const flame = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), fire);
      flame.scale.set(1, 1.4, 1);
      flame.position.set(s * halfSpan, 10.9, 0);
      g.add(col, flame);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 3.2, 1.7, 1.6), stone);
    lintel.position.y = 9.4;
    const chip = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.6, 3), gold);
    chip.position.y = 11.4;
    g.add(lintel, chip);
  } else {
    // Picnic Park festive wooden arch with rainbow bunting pennants.
    const wood = new THREE.MeshLambertMaterial({ color: 0xb77a3a });
    const pennantCols = [0xe8443a, 0xffd23f, 0x3bd1ff, 0x5cc24a, 0xff8fc7];
    for (const s of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.68, 9.6, 8), wood);
      col.position.set(s * halfSpan, 4.8, 0);
      g.add(col);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w + 2.4, 0.8, 0.8), wood);
    bar.position.y = 9.4;
    g.add(bar);
    const count = 9;
    const penGeo = new THREE.ConeGeometry(0.75, 1.5, 3);
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count - 0.5;
      const pen = new THREE.Mesh(penGeo, new THREE.MeshLambertMaterial({ color: pennantCols[k % pennantCols.length] }));
      pen.rotation.x = Math.PI;
      pen.position.set(t * (w - 1.2), 8.2 - Math.cos(t * Math.PI) * 0.65, 0);
      g.add(pen);
    }
  }
  return g;
}

/** Build the Lunchbox Battle Arena with checkered cloth floor, bumper rim, and 4 giant snack pillars. */
export function buildArena(arena: ArenaDef): THREE.Group {
  const group = new THREE.Group();
  const th = arena.theme;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 40), new THREE.MeshLambertMaterial({ color: 0x89c968 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.35;
  group.add(ground);

  const floorTex = arenaFloorTexture(th.floorA, th.floorB);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(arena.radius + 0.5, 48),
    new THREE.MeshLambertMaterial({ map: floorTex }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const wallMat = new THREE.MeshLambertMaterial({ color: th.wall, side: THREE.DoubleSide });
  const rimMat = new THREE.MeshLambertMaterial({ color: th.rim });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(arena.radius + 0.5, arena.radius + 0.5, 4.2, 48, 1, true), wallMat);
  wall.position.y = 2.0;
  group.add(wall);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(arena.radius + 0.5, 0.65, 8, 48), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 4.1;
  group.add(rim);

  for (const pil of arena.pillars) {
    const pg = new THREE.Group();
    if (pil.kind === 'milk') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.4, 14, pil.r * 1.4), new THREE.MeshLambertMaterial({ color: 0xfff8ee }));
      m.position.y = 7;
      const band = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.44, 4, pil.r * 1.44), new THREE.MeshLambertMaterial({ color: 0x3b82f6 }));
      band.position.y = 6.5;
      const top = new THREE.Mesh(new THREE.ConeGeometry(pil.r * 1.0, 3.6, 4), new THREE.MeshLambertMaterial({ color: 0x3b82f6 }));
      top.position.y = 15.8;
      top.rotation.y = Math.PI / 4;
      pg.add(m, band, top);
    } else if (pil.kind === 'juice') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.3, 12, pil.r * 1.1), new THREE.MeshLambertMaterial({ color: 0xff8a1f }));
      body.position.y = 6;
      const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 5, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      straw.position.set(1.2, 14, 0);
      straw.rotation.z = -0.25;
      pg.add(body, straw);
    } else if (pil.kind === 'thermos') {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(pil.r * 0.85, pil.r * 0.85, 14, 14), new THREE.MeshLambertMaterial({ color: 0xd7261e }));
      body.position.y = 7;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(pil.r * 0.8, pil.r * 0.88, 2.8, 14), new THREE.MeshLambertMaterial({ color: 0xdcdcdc }));
      cap.position.y = 15.4;
      pg.add(body, cap);
    } else {
      const bread = new THREE.MeshLambertMaterial({ color: 0xe3b866 });
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.5, 3, pil.r * 1.5), bread); b1.position.y = 1.5;
      const letM = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.6, 1.4, pil.r * 1.6), new THREE.MeshLambertMaterial({ color: 0x5cc24a })); letM.position.y = 3.7;
      const chs = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.55, 1.2, pil.r * 1.55), new THREE.MeshLambertMaterial({ color: 0xffd23f })); chs.position.y = 5.0;
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(pil.r * 1.5, 3, pil.r * 1.5), bread); b2.position.y = 7.1;
      pg.add(b1, letM, chs, b2);
    }
    pg.position.set(pil.x, 0, pil.z);
    group.add(pg);
  }

  const padTex = chevronTexture('#ff9a1f', '#fff36b');
  const superTex = chevronTexture('#0090ff', '#a8f8ff');
  for (const pd of arena.pads) {
    const tex = pd.kind === 'superboost' ? superTex : padTex;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(pd.w, 4), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.rotation.order = 'YXZ';
    m.rotation.y = Math.PI / 2 - pd.h;
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.PI;
    m.position.set(pd.x, 0.06, pd.z);
    group.add(m);
  }

  group.userData = { animatedTex: [superTex], lights: [] };
  return group;
}

// ---- Procedural Road & Surface Textures ----------------------------------------------------

function roadSurfaceTexture(th: TrackTheme): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = hexCss(th.road);
  g.fillRect(0, 0, 256, 256);

  if (th.props === 'picnic') {
    // Sunlit cobblestone parkway with gentle paver tiles and warm edge lines.
    const rows = 8, cols = 8;
    const rw = 256 / cols, rh = 256 / rows;
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        const ox = (r % 2) * (rw * 0.5);
        const h = hash2(r * 13 + 1, k * 17 + 2);
        g.fillStyle = hexCss(shade(th.road, 0.93 + h * 0.14));
        g.fillRect((k * rw + ox) % 256, r * rh + 1, rw - 2, rh - 2);
      }
    }
    g.fillStyle = 'rgba(255,248,232,0.55)';
    g.fillRect(8, 0, 7, 256);
    g.fillRect(241, 0, 7, 256);
    g.fillStyle = hexCss(th.road2);
    g.fillRect(123, 18, 10, 92);
    g.fillRect(123, 146, 10, 92);
  } else if (th.props === 'sushi') {
    // Warm polished Japanese cypress planks with rich wood grain and crimson side trim.
    for (let x = 0; x < 256; x += 32) {
      const h = hash2(x, 7);
      g.fillStyle = hexCss(shade(th.road, 0.9 + h * 0.18));
      g.fillRect(x, 0, 31, 256);
      g.fillStyle = 'rgba(40,20,10,0.22)';
      g.fillRect(x + 31, 0, 1, 256);
      for (let s = 0; s < 5; s++) {
        g.fillStyle = 'rgba(255,235,200,0.06)';
        g.fillRect(x + 4 + s * 5, 0, 2, 256);
      }
    }
    g.fillStyle = 'rgba(40,20,10,0.24)';
    g.fillRect(0, 126, 256, 3);
    g.fillStyle = '#e8443a';
    g.fillRect(6, 0, 6, 256);
    g.fillRect(244, 0, 6, 256);
    g.fillStyle = '#fff3d6';
    g.fillRect(124, 24, 8, 84);
    g.fillRect(124, 152, 8, 84);
  } else if (th.props === 'diner') {
    // Sleek dark midnight asphalt with neon cyan/pink shoulder pinstripes and yellow dashes.
    for (let i = 0; i < 650; i++) {
      const x = hash2(i, 3) * 256, y = hash2(i, 9) * 256;
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.14)';
      g.fillRect(x, y, 2, 3);
    }
    // Subtle dark tire tracks.
    g.fillStyle = 'rgba(10,12,24,0.28)';
    g.fillRect(46, 0, 36, 256);
    g.fillRect(174, 0, 36, 256);
    // Glowing neon shoulder edge stripes.
    g.fillStyle = '#3bf0ff';
    g.fillRect(6, 0, 7, 256);
    g.fillStyle = '#ff3fd2';
    g.fillRect(243, 0, 7, 256);
    // Bright gold highway dashes.
    g.fillStyle = '#ffd23f';
    g.fillRect(121, 14, 14, 88);
    g.fillRect(121, 142, 14, 88);
  } else if (th.props === 'freezer') {
    // Frosted pastel wafer-tile promenade with icy sheen and white racing lane marks.
    for (let r = 0; r < 8; r++) {
      for (let k = 0; k < 8; k++) {
        const h = hash2(r * 9, k * 11);
        g.fillStyle = hexCss(shade(th.road, 0.95 + h * 0.1));
        g.fillRect(k * 32, r * 32, 31, 31);
      }
    }
    g.fillStyle = 'rgba(255,255,255,0.65)';
    g.fillRect(8, 0, 7, 256);
    g.fillRect(241, 0, 7, 256);
    g.fillStyle = '#ffffff';
    g.fillRect(123, 20, 10, 88);
    g.fillRect(123, 148, 10, 88);
  } else {
    // Nacho Volcano: gritty dark volcanic asphalt with amber racing lines.
    for (let i = 0; i < 700; i++) {
      const x = hash2(i, 5) * 256, y = hash2(i, 13) * 256;
      g.fillStyle = i % 3 === 0 ? 'rgba(255,220,160,0.07)' : 'rgba(0,0,0,0.14)';
      g.fillRect(x, y, 3, 3);
    }
    g.fillStyle = 'rgba(255,210,63,0.7)';
    g.fillRect(7, 0, 7, 256);
    g.fillRect(242, 0, 7, 256);
    g.fillStyle = '#ffd23f';
    g.fillRect(123, 16, 10, 90);
    g.fillRect(123, 144, 10, 90);
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function deckPlankTexture(colA: number, colB: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const planks = 8;
  const ph = 256 / planks;
  for (let i = 0; i < planks; i++) {
    g.fillStyle = hexCss(i % 2 ? colA : colB);
    g.fillRect(0, i * ph, 256, ph - 2);
    g.fillStyle = 'rgba(40,22,8,0.35)';
    g.fillRect(0, (i + 1) * ph - 2, 256, 2);
    g.fillStyle = 'rgba(255,255,255,0.09)';
    g.fillRect(0, i * ph + 3, 256, 3);
    // Nail bolts on ends of each plank.
    g.fillStyle = 'rgba(35,20,10,0.45)';
    g.fillRect(14, i * ph + ph * 0.4, 5, 5);
    g.fillRect(237, i * ph + ph * 0.4, 5, 5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function iceSurfaceTexture(baseCol: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = hexCss(baseCol);
  g.fillRect(0, 0, 256, 256);
  // Crisp diagonal glacier sheen & skate scratch streaks.
  g.strokeStyle = 'rgba(255,255,255,0.48)';
  g.lineWidth = 3;
  for (let i = 0; i < 18; i++) {
    const x = hash2(i, 2) * 256, y = hash2(i, 7) * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 34, y + 60);
    g.stroke();
  }
  g.strokeStyle = 'rgba(70,155,220,0.28)';
  g.lineWidth = 5;
  for (let i = 0; i < 10; i++) {
    const x = hash2(i, 19) * 256, y = hash2(i, 23) * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - 28, y + 70);
    g.stroke();
  }
  // Frosted white side edges.
  g.fillStyle = 'rgba(255,255,255,0.65)';
  g.fillRect(0, 0, 12, 256);
  g.fillRect(244, 0, 12, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function groundPatchTexture(colA: number, colB: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = hexCss(colA);
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = hexCss(colB);
  for (let i = 0; i < 24; i++) {
    const x = hash2(i, 4) * 256, y = hash2(i, 11) * 256, r = 12 + hash2(i, 19) * 28;
    g.globalAlpha = 0.35;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(36, 36);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function chevronTexture(bg: string, fg: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = fg;
  for (let k = 0; k < 2; k++) {
    const y = 8 + k * 28;
    g.beginPath();
    g.moveTo(6, y + 20);
    g.lineTo(32, y);
    g.lineTo(58, y + 20);
    g.lineTo(46, y + 20);
    g.lineTo(32, y + 9);
    g.lineTo(18, y + 20);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function beltTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#333b48';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#202630';
  for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 128, 7);
  g.fillStyle = '#525f73';
  g.fillRect(0, 0, 10, 128);
  g.fillRect(118, 0, 10, 128);
  g.fillStyle = '#ffd23f';
  for (let y = 14; y < 128; y += 64) {
    g.beginPath();
    g.moveTo(22, y + 30); g.lineTo(64, y); g.lineTo(106, y + 30);
    g.lineTo(88, y + 30); g.lineTo(64, y + 12); g.lineTo(40, y + 30);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function griddleTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7c8696';
  g.fillRect(0, 0, 128, 128);
  // Glowing hot orange burner coils beneath the steel griddle!
  g.fillStyle = 'rgba(255, 95, 22, 0.5)';
  g.fillRect(10, 0, 18, 128);
  g.fillRect(100, 0, 18, 128);
  g.fillStyle = 'rgba(255, 210, 80, 0.32)';
  g.fillRect(15, 0, 8, 128);
  g.fillRect(105, 0, 8, 128);
  g.fillStyle = 'rgba(255, 255, 255, 0.16)';
  for (let y = 0; y < 128; y += 16) g.fillRect(0, y, 128, 2);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function chevronSignTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#241812';
  g.fillRect(0, 0, 128, 64);
  g.strokeStyle = '#ffd23f';
  g.lineWidth = 4;
  g.strokeRect(2, 2, 124, 60);
  g.fillStyle = '#ffd23f';
  for (let x = 14; x < 110; x += 36) {
    g.beginPath();
    g.moveTo(x, 10); g.lineTo(x + 24, 32); g.lineTo(x, 54);
    g.lineTo(x + 12, 54); g.lineTo(x + 34, 32); g.lineTo(x + 12, 10);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function arenaFloorTexture(colA: number, colB: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const a = hexCss(colA);
  const b = hexCss(colB);
  const m = '#' + new THREE.Color(colA).lerp(new THREE.Color(colB), 0.5).getHexString();
  g.fillStyle = a;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = m;
  g.fillRect(0, 0, 128, 256);
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = b;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 8);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bannerTexture(th: TrackTheme): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d')!;
  const cA = hexCss(th.curbA);
  const cB = hexCss(th.curbB);
  for (let x = 0; x < 512; x += 32) {
    g.fillStyle = (x / 32) % 2 ? cA : cB;
    g.fillRect(x, 0, 32, 64);
  }
  g.fillStyle = 'rgba(12,14,24,0.72)';
  g.fillRect(88, 6, 336, 52);
  g.strokeStyle = '#ffd23f';
  g.lineWidth = 3;
  g.strokeRect(90, 8, 332, 48);
  g.fillStyle = '#fff';
  g.font = 'bold 38px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('CRUNCH RALLY', 256, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
