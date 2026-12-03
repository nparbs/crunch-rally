// Builds the road and its edges from the sampled centerline: road, curbs, shoulders and
// embankments, walls, cliffs into salsa, bridge decks with pillars, boost pads, the ramp,
// and the start gantry. One vertex-colored mesh for most of it keeps draw calls low.

import * as THREE from 'three';
import { SHOULDER, type Track } from '../sim/track';
import type { ArenaDef } from '../sim/tracks';

class Builder {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  private c = new THREE.Color();
  quad(a: number[], b: number[], c: number[], d: number[], color: number, u0 = 0, u1 = 1, v0 = 0, v1 = 1): void {
    // a-b along one edge, d-c along the other: triangles a,b,c and a,c,d.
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
const hash2 = (a: number, b: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export function buildTrack(track: Track): THREE.Group {
  const th = track.def.theme;
  const group = new THREE.Group();
  const n = track.n;
  const P = (i: number, lat: number, dy = 0): number[] => {
    i = ((i % n) + n) % n;
    return [track.x[i] - track.tz[i] * lat, track.y[i] + dy, track.z[i] + track.tx[i] * lat];
  };
  const half = (i: number) => track.w[((i % n) + n) % n] / 2;
  const b = new Builder();
  const ice = new Builder(); // glossy surfaces get their own mesh and material
  const belt = new Builder();
  const griddle = new Builder();
  const iceC = th.ice ?? 0xc4ecff;
  const beltC = th.belt ?? 0x3b4454;
  const griddleC = th.griddle ?? 0x8f9aa8;
  const surfAt = (i: number) => track.surface[((i % n) + n) % n];

  for (let i = 0; i < n; i++) {
    const j = i + 1;
    const hi = half(i), hj = half(j);
    const edge = track.edge[i];
    const bridge = track.bridge[i];
    // Road surface in three lanes, with a dashed center line.
    const band = Math.floor(i / 3) % 2;
    const sf = surfAt(i);
    if (sf === 'ice') {
      // Ice: pale glossy strips with long skate-mark streaks, and a frosty white band where it
      // starts and ends so the change of surface reads from a distance.
      const rim = surfAt(i - 1) !== 'ice' || surfAt(i + 1) !== 'ice';
      const strips = 12;
      for (let c = 0; c < strips; c++) {
        const a0 = -1 + (2 * c) / strips, a1 = -1 + (2 * (c + 1)) / strips;
        const r = hash2(c * 7.3, Math.floor((i + c * 5) / 5));
        const col = rim ? 0xffffff : r > 0.8 ? mix(iceC, 0xffffff, 0.5) : r < 0.3 ? mix(iceC, 0x5fb8ec, 0.35) : iceC;
        ice.quad(P(i, a0 * hi, 0.02), P(j, a0 * hj, 0.02), P(j, a1 * hj, 0.02), P(i, a1 * hi, 0.02), col);
      }
    } else if (sf === 'belt') {
      belt.quad(P(i, -hi, 0.025), P(j, -hj, 0.025), P(j, hj, 0.025), P(i, hi, 0.025), beltC, 0, 1, i * 0.25, (i + 1) * 0.25);
    } else if (sf === 'griddle') {
      griddle.quad(P(i, -hi, 0.025), P(j, -hj, 0.025), P(j, hj, 0.025), P(i, hi, 0.025), griddleC, 0, 1, i * 0.2, (i + 1) * 0.2);
    } else if (bridge && th.deck !== undefined) {
      // Plank deck (popsicle sticks): one plank per sample, no center line.
      const plank = i % 2 ? th.deck : th.deck2 ?? shade(th.deck, 0.9);
      b.quad(P(i, -hi, 0.02), P(j, -hj, 0.02), P(j, hj, 0.02), P(i, hi, 0.02), shade(plank, 0.96 + 0.08 * hash2(i, 3)));
    } else {
      const roadC = band ? th.road : shade(th.road, 0.96);
      b.quad(P(i, -hi, 0.02), P(j, -hj, 0.02), P(j, -0.3, 0.02), P(i, -0.3, 0.02), roadC);
      b.quad(P(i, 0.3, 0.02), P(j, 0.3, 0.02), P(j, hj, 0.02), P(i, hi, 0.02), roadC);
      b.quad(P(i, -0.3, 0.02), P(j, -0.3, 0.02), P(j, 0.3, 0.02), P(i, 0.3, 0.02), band ? th.road2 : roadC);
    }
    // Start line: a checkered band + starting grid slot marks behind it.
    if (i < 2) {
      const cells = 10;
      for (let c = 0; c < cells; c++) {
        const l0 = -hi + (c / cells) * hi * 2, l1 = -hi + ((c + 1) / cells) * hi * 2;
        b.quad(P(i, l0, 0.035), P(j, l0, 0.035), P(j, l1, 0.035), P(i, l1, 0.035), (c + i) % 2 ? 0x111111 : 0xffffff);
      }
    }
    for (let slot = 0; slot < 8; slot++) {
      const sGrid = track.length - 6 - Math.floor(slot / 2) * 5.5;
      const gi = track.indexAt(sGrid);
      if (i === gi) {
        const col = slot % 2, row = Math.floor(slot / 2);
        const lat = (col === 0 ? -1 : 1) * Math.min(3.2, hi * 0.4) + (row % 2 ? 0.8 : -0.8);
        b.quad(P(i, lat - 1.1, 0.032), P(i, lat - 1.1, 0.032), P(i, lat + 1.1, 0.032), P(i, lat + 1.1, 0.032), 0xffffff);
        b.quad(P(i, lat - 1.1, 0.032), P(j, lat - 1.1, 0.032), P(j, lat + 1.1, 0.032), P(i, lat + 1.1, 0.032), mix(th.road, 0xffffff, 0.35));
      }
    }
    // Curbs both sides.
    const curb = Math.floor(i / 2) % 2 ? th.curbA : th.curbB;
    for (const s of [-1, 1]) {
      b.quad(P(i, s * hi, 0.03), P(j, s * hj, 0.03), P(j, s * (hj + 1), 0.06), P(i, s * (hi + 1), 0.06), curb);
    }
    const yi = track.y[i], yj = track.y[(j) % n];
    for (const s of [-1, 1]) {
      if (edge === 'grass') {
        const out = SHOULDER.grass;
        b.quad(P(i, s * (hi + 1), 0.06), P(j, s * (hj + 1), 0.06), P(j, s * (hj + out), 0), P(i, s * (hi + out), 0), th.ground2);
        // Embankment down to the ground.
        if (yi > 0.05 || yj > 0.05) {
          const ri = hi + out + yi * 1.6, rj = hj + out + yj * 1.6;
          b.quad(P(i, s * (hi + out)), P(j, s * (hj + out)), P(j, s * rj, -yj - 0.02), P(i, s * ri, -yi - 0.02), shade(th.ground, 0.9));
        }
      } else if (edge === 'wall') {
        const w0 = hi + 1, w1 = hj + 1;
        const top = 1.1;
        // On a plank bridge the rails are a fence of sticks, one per sample.
        const wc = bridge && th.deck !== undefined ? (i % 2 ? shade(th.deck, 1.04) : th.deck2 ?? shade(th.deck, 0.9)) : Math.floor(i / 4) % 2 ? th.wall : shade(th.wall, 0.86);
        b.quad(P(i, s * w0), P(j, s * w1), P(j, s * w1, top), P(i, s * w0, top), wc);
        b.quad(P(i, s * w0, top), P(j, s * w1, top), P(j, s * (w1 + 0.6), top), P(i, s * (w0 + 0.6), top), shade(wc, 1.1));
        b.quad(P(i, s * (w0 + 0.6), top), P(j, s * (w1 + 0.6), top), P(j, s * (w1 + 0.6), -yj), P(i, s * (w0 + 0.6), -yi), shade(wc, 0.8));
        if (!bridge && (yi > 0.05 || yj > 0.05)) {
          const ri = w0 + 0.6 + yi * 1.6, rj = w1 + 0.6 + yj * 1.6;
          b.quad(P(i, s * (w0 + 0.6), -yi * 0.0), P(j, s * (w1 + 0.6), 0), P(j, s * rj, -yj - 0.02), P(i, s * ri, -yi - 0.02), shade(th.ground, 0.9));
        }
      } else {
        // Kill edge: a rocky lip, then a cliff down into the salsa.
        const out = SHOULDER.kill;
        b.quad(P(i, s * (hi + 1), 0.06), P(j, s * (hj + 1), 0.06), P(j, s * (hj + out), 0), P(i, s * (hi + out), 0), shade(th.ground2, 0.8));
        b.quad(P(i, s * (hi + out)), P(j, s * (hj + out)), P(j, s * (hj + out), -yj - 1), P(i, s * (hi + out), -yi - 1), shade(th.ground2, 0.6));
      }
    }
    // Bridge deck underside.
    if (bridge) {
      const o = hi + 1.6, oj = hj + 1.6;
      b.quad(P(i, -o, -0.9), P(j, -oj, -0.9), P(j, oj, -0.9), P(i, o, -0.9), shade(th.wall, 0.6));
    }
  }

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
  const road = b.mesh(mat);
  road.receiveShadow = true;
  group.add(road);
  if (ice.pos.length) {
    const iceMesh = ice.mesh(new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, shininess: 120, specular: 0x6f93a8 }));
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
    const gMesh = griddle.mesh(new THREE.MeshPhongMaterial({ map: gTex, shininess: 90, specular: 0xffa040, emissive: 0x331000, emissiveIntensity: 0.45, side: THREE.DoubleSide }));
    gMesh.receiveShadow = true;
    gMesh.name = 'griddle';
    group.add(gMesh);
  }

  // Bridge pillars, skipping spots where they would stand on a road underneath.
  const pillarGeo = new THREE.CylinderGeometry(0.9, 1.1, 1, 8);
  const pillarMat = new THREE.MeshLambertMaterial({ color: shade(th.wall, 0.75), flatShading: true });
  for (let i = 0; i < n; i += 7) {
    if (!track.bridge[i] || track.y[i] < 3) continue;
    for (const s of [-1, 1]) {
      const p = P(i, s * (half(i) + 0.4));
      const below = track.locate(p[0], p[2], -1, 0);
      if (Math.abs(below.lat) < below.half + 3 && below.y < track.y[i] - 3) continue;
      const m = new THREE.Mesh(pillarGeo, pillarMat);
      m.scale.y = track.y[i];
      m.position.set(p[0], track.y[i] / 2 - 0.5, p[2]);
      group.add(m);
    }
  }

  // Ground.
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 48), new THREE.MeshLambertMaterial({ color: th.ground }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.03;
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
        new THREE.PlaneGeometry(w, pd.kind === 'superboost' ? 4.2 : 3.5),
        new THREE.MeshBasicMaterial({ map: pd.kind === 'superboost' ? superPadTex : padTex, transparent: true }),
      );
      m.rotation.order = 'YXZ';
      m.rotation.y = Math.PI / 2 - p.h;
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.PI;
      m.position.set(p.x, p.y + 0.075, p.z);
      m.name = pd.kind;
      group.add(m);
    } else {
      // A wedge rising to the launch point.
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
      m.position.set(q.x, q.y, q.z);
      m.rotation.y = Math.PI / 2 - q.h;
      m.castShadow = true;
      group.add(m);
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.9, len * 1.02), new THREE.MeshBasicMaterial({ map: padTex, transparent: true }));
      // Same flip as the pads, then tilt to match the wedge, which rises toward the launch point.
      stripe.rotation.order = 'YXZ';
      stripe.rotation.y = Math.PI / 2 - q.h;
      stripe.rotation.x = -Math.PI / 2 - Math.atan2(1.1, len);
      stripe.rotation.z = Math.PI;
      const mid = track.pointAt(s - len / 2, pd.lat);
      stripe.position.set(mid.x, mid.y + 0.57, mid.z);
      group.add(stripe);
    }
  }

  // Corner warning chevron signs on sharp turns.
  const signTex = chevronSignTexture();
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide });
  const signPostMat = new THREE.MeshLambertMaterial({ color: 0x333344 });
  for (let i = 10; i < n - 10; i += 14) {
    const turn = track.turnAhead(i, 24);
    if (Math.abs(turn) < 0.72) continue;
    const outerSign = turn > 0 ? -1 : 1;
    const lat = outerSign * (half(i) + 2.0);
    const sp = track.pointAt(track.s[i], lat);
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

  // Start gantry with 3D countdown lights.
  const st = track.pointAt(0, 0);
  const gw = half(0) + 2;
  const gantry = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: 0x333344 });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.9, 8.6, 0.9), postMat);
    post.position.set(s * gw, 4.3, 0);
    gantry.add(post);
  }
  const banner = new THREE.Mesh(new THREE.BoxGeometry(gw * 2 + 0.9, 2.3, 0.55), [
    postMat, postMat, postMat, postMat,
    new THREE.MeshBasicMaterial({ map: bannerTexture() }),
    new THREE.MeshBasicMaterial({ map: bannerTexture() }),
  ]);
  banner.position.y = 7.6;
  gantry.add(banner);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.25, 0.65), postMat);
  housing.position.y = 5.6;
  gantry.add(housing);
  const lights: THREE.MeshStandardMaterial[] = [];
  const bulbGeo = new THREE.SphereGeometry(0.36, 12, 10);
  for (let idx = 0; idx < 3; idx++) {
    const lm = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x000000, emissiveIntensity: 1.5, roughness: 0.3 });
    lights.push(lm);
    for (const z of [0.25, -0.25]) {
      const bulb = new THREE.Mesh(bulbGeo, lm);
      bulb.position.set((idx - 1) * 1.25, 5.6, z);
      gantry.add(bulb);
    }
  }
  gantry.position.set(st.x, st.y, st.z);
  gantry.rotation.y = Math.PI / 2 - st.h;
  group.add(gantry);

  group.userData = { animatedTex, lights };
  return group;
}

/** Build the Lunchbox Battle Arena with checkered cloth floor, bumper rim, and 4 giant snack pillars. */
export function buildArena(arena: ArenaDef): THREE.Group {
  const group = new THREE.Group();
  const th = arena.theme;
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 40), new THREE.MeshLambertMaterial({ color: 0x89c968 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.08;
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
  g.fillStyle = '#252b36';
  for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 128, 6);
  g.fillStyle = '#ffd23f';
  for (let y = 16; y < 128; y += 64) {
    g.beginPath();
    g.moveTo(24, y + 28); g.lineTo(64, y); g.lineTo(104, y + 28);
    g.lineTo(88, y + 28); g.lineTo(64, y + 11); g.lineTo(40, y + 28);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function griddleTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7e8896';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255, 90, 20, 0.35)';
  g.fillRect(10, 0, 16, 128);
  g.fillRect(102, 0, 16, 128);
  g.fillStyle = 'rgba(255, 255, 255, 0.14)';
  for (let y = 0; y < 128; y += 16) g.fillRect(0, y, 128, 2);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function chevronSignTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a1a10';
  g.fillRect(0, 0, 128, 64);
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
  const a = '#' + colA.toString(16).padStart(6, '0');
  const b = '#' + colB.toString(16).padStart(6, '0');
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

function bannerTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 512; x += 32) {
    g.fillStyle = (x / 32) % 2 ? '#e8443a' : '#ffd23f';
    g.fillRect(x, 0, 32, 64);
  }
  g.fillStyle = 'rgba(0,0,0,.55)';
  g.fillRect(96, 6, 320, 52);
  g.fillStyle = '#fff';
  g.font = 'bold 40px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('CRUNCH RALLY', 256, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
