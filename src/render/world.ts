// Draws everything with Three.js: the menu turntable, and races (track, karts, items, effects).

import * as THREE from 'three';
import { charById } from '../sim/characters';
import type { Kart } from '../sim/kart';
import type { Track } from '../sim/track';
import type { RaceClient } from '../game/raceClient';
import { crateSpots, sprinkleSpots } from '../sim/race';
import { buildItem, buildRacer, disposeObject, type RacerModel } from './models';
import { animateScenery, buildScenery } from './props';
import { buildArena, buildTrack } from './trackMesh';

export const TIER_COLORS = [0xffffff, 0x4fd8ff, 0xff9a1f, 0xff3fd2];
const FIRE_COLORS = [0xff9a1f, 0xff9a1f, 0xff3fd2, 0x3bf0ff] as const;

interface RacerView {
  model: RacerModel;
  shield: THREE.Object3D;
  aura: THREE.Object3D;
  tag: THREE.Sprite | null;
  stars: THREE.Group;
  roll: number;
  spin: number;
  // Squash and stretch spring.
  sq: number;
  sqv: number;
  flash: number;
  // Previous-frame state, used to notice events (boost fired, tier up, landing, spin start).
  pBoost: number;
  pTier: number;
  pAir: boolean;
  pSpin: number;
  // Shoulder detection for karts whose `lat` isn't synced.
  si: number;
  off: boolean;
  frame: number;
  trickRot: number;
}

/** Instanced pool of drift skid marks stamped under rear wheels. */
class SkidMarks {
  readonly mesh: THREE.InstancedMesh;
  private next = 0;
  private dummy = new THREE.Object3D();
  private c = new THREE.Color();
  constructor(readonly max = 320) {
    const geo = new THREE.PlaneGeometry(0.45, 1.0);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.clear();
  }
  clear(): void {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.max; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  stamp(x: number, y: number, z: number, yaw: number, color: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.dummy.position.set(x, y + 0.05, z);
    this.dummy.rotation.set(0, Math.PI / 2 - yaw, 0);
    this.dummy.scale.set(1, 1, 1);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.setColorAt(i, this.c.setHex(color));
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** A small pool of instanced particles. */
class Particles {
  readonly mesh: THREE.InstancedMesh;
  private p: { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; grav: number; grow: number }[] = [];
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private next = 0;
  constructor(readonly max = 500) {
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) {
      this.p.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0, grav: 0, grow: 0 });
      this.mesh.setColorAt(i, this.c.setHex(0xffffff));
    }
  }
  /** `grow` > 0 makes a puff swell as it ages (smoke and dust) instead of just shrinking. */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, size: number, life: number, grav = 0, grow = 0): void {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    Object.assign(this.p[i], { x, y, z, vx, vy, vz, life, max: life, size, grav, grow });
    this.mesh.setColorAt(i, this.c.setHex(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }
  clear(): void {
    this.m.makeScale(0, 0, 0);
    this.p.forEach((q, i) => {
      q.life = 0;
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      const q = this.p[i];
      if (q.life <= 0) {
        this.m.makeScale(0, 0, 0);
      } else {
        q.life -= dt;
        q.vy -= q.grav * dt;
        if (q.grow > 0) {
          const d = Math.max(0, 1 - dt * 2.2);
          q.vx *= d;
          q.vz *= d;
        }
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.z += q.vz * dt;
        const f = Math.max(0, q.life / q.max);
        const s = q.grow > 0 ? q.size * (1 + q.grow * (1 - f)) * Math.min(1, f * 2.5) : q.size * f;
        this.m.makeScale(s, s, s).setPosition(q.x, q.y, q.z);
      }
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Radial streaks near the screen edges, parented to the camera, shown while boosting. */
class SpeedLines {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private st: { a: number; p: number; sp: number; w: number }[] = [];
  private mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false });
  private alpha = 0;
  constructor(readonly n: number) {
    this.pos = new Float32Array(n * 9);
    const g = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(this.pos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr);
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 999;
    this.mesh.visible = false;
    for (let i = 0; i < n; i++) this.st.push({ a: Math.random() * 6.283, p: Math.random(), sp: 1.6 + Math.random(), w: 0.6 + Math.random() * 0.8 });
  }
  hide(): void {
    this.alpha = 0;
    this.mesh.visible = false;
  }
  update(dt: number, target: number, fovDeg: number, aspect: number): void {
    this.alpha += (target - this.alpha) * Math.min(1, dt * (target > this.alpha ? 8 : 5));
    if (this.alpha < 0.02) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.mat.opacity = Math.min(0.42, this.alpha * 0.42);
    const th = Math.tan((fovDeg * Math.PI) / 360);
    const sx = th * aspect, sy = th;
    for (let i = 0; i < this.n; i++) {
      const q = this.st[i];
      q.p += dt * q.sp * (0.7 + this.alpha * 0.6);
      if (q.p > 1) {
        q.p = 0;
        q.a = Math.random() * 6.283;
        q.sp = 1.6 + Math.random();
        q.w = 0.6 + Math.random() * 0.8;
      }
      const ro = 0.55 + q.p * 0.85, rt = Math.max(0.5, ro - (0.1 + 0.22 * q.p));
      const hw = q.w * (0.008 + 0.018 * q.p);
      const ca = Math.cos(q.a), sa = Math.sin(q.a);
      const o = i * 9;
      this.pos[o] = ca * rt * sx;
      this.pos[o + 1] = sa * rt * sy;
      this.pos[o + 2] = -1;
      this.pos[o + 3] = (ca * ro - sa * hw) * sx;
      this.pos[o + 4] = (sa * ro + ca * hw) * sy;
      this.pos[o + 5] = -1;
      this.pos[o + 6] = (ca * ro + sa * hw) * sx;
      this.pos[o + 7] = (sa * ro - ca * hw) * sy;
      this.pos[o + 8] = -1;
    }
    (this.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

interface PodiumSlot {
  root: THREE.Object3D;
  model: RacerModel;
  base: number;
  amp: number;
  speed: number;
  phase: number;
  tag: THREE.Sprite;
  tagBase: number;
}

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.3, 3000);
  private scene = new THREE.Scene();
  private hemi = new THREE.HemisphereLight(0xffffff, 0x667744, 1.4);
  private sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private trackGroup: THREE.Group | null = null;
  private scenery: THREE.Group | null = null;
  private skyDome: THREE.Mesh | null = null;
  private racers = new Map<string, RacerView>();
  private boxes: THREE.Object3D[] = [];
  private sprinkles: THREE.Object3D[] = [];
  private objs = new Map<number, THREE.Object3D>();
  private particles: Particles;
  private skids: SkidMarks;
  private speedLines: SpeedLines;
  private preview: { model: RacerModel; group: THREE.Group; ring: THREE.Mesh; popT: number } | null = null;
  private podium: { group: THREE.Group; slots: PodiumSlot[] } | null = null;
  private camYaw = 0;
  private camPos = new THREE.Vector3();
  private shake = 0;
  private time = 0;
  private meId = '';
  // Camera feel state.
  private pull = 0;
  private kick = 0;
  private roll = 0;
  private lookT = 0; // 0 = looking ahead, 1 = looking back (eased)
  private ghostModel: RacerModel | null = null;
  private ghostRoll = 0;
  /** Held rear-view button: the camera swings round to look behind the kart. */
  lookBack = false;
  readonly lowPower: boolean;
  /** Multiplies camera shake (accessibility setting). 0 turns it off. */
  shakeScale = 1;
  /** Speed lines, speed-scaled FOV and boost kick. When false the camera behaves like the original (+8 FOV on boost). */
  speedFx = true;

  /** True while the menu turntable is showing. */
  get hasPreview(): boolean {
    return !!this.preview;
  }
  /** True while the podium is showing. */
  get hasPodium(): boolean {
    return !!this.podium;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.lowPower = matchMedia('(pointer: coarse)').matches;
    this.particles = new Particles(this.lowPower ? 360 : 760);
    this.skids = new SkidMarks(this.lowPower ? 120 : 320);
    this.speedLines = new SpeedLines(this.lowPower ? 14 : 26);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.lowPower, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.lowPower ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.lowPower;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.add(this.hemi);
    this.sun.position.set(60, 120, 40);
    this.sun.castShadow = !this.lowPower;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -45;
    sc.right = sc.top = 45;
    sc.near = 1;
    sc.far = 300;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.particles.mesh);
    this.scene.add(this.skids.mesh);
    this.camera.add(this.speedLines.mesh);
    this.scene.add(this.camera);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize(): void {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private resetSun(): void {
    this.sun.position.set(60, 120, 40);
    this.sun.target.position.set(0, 0, 0);
  }

  // ---- Menu turntable -----------------------------------------------------------------

  showPreview(charId: string): void {
    this.clearRace();
    this.clearPodium();
    if (this.preview) {
      this.preview.group.removeFromParent();
      disposeObject(this.preview.group);
    }
    const group = new THREE.Group();
    const def = charById(charId);
    const model = buildRacer(def);
    group.add(model.root);
    // Arcade showroom turntable with checkered edge ring and spotlight backdrop.
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.6, 0.45, 36), new THREE.MeshLambertMaterial({ color: 0xffe2a8 }));
    disc.position.y = -0.22;
    disc.receiveShadow = true;
    group.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.45, 0.14, 8, 36), new THREE.MeshBasicMaterial({ color: def.color }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.02;
    group.add(ring);
    const stage = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 0.2, 32), new THREE.MeshLambertMaterial({ color: 0xffa042 }));
    stage.position.y = -0.5;
    stage.receiveShadow = true;
    this.scene.add(group);
    group.add(stage);
    this.preview = { model, group, ring, popT: 0.4 };
    this.scene.background = new THREE.Color(0xffb35c);
    this.scene.fog = null;
    this.hemi.color.setHex(0xffffff);
    this.hemi.groundColor.setHex(0x667744);
    this.hemi.intensity = 1.4;
    this.sun.color.setHex(0xffffff);
    this.sun.intensity = 2.2;
    this.resetSun();
    this.camera.fov = 66;
    this.camera.updateProjectionMatrix();
  }

  /** Trigger a joyful kart hop & exhaust flash when picking a racer. */
  celebratePreview(): void {
    if (!this.preview) return;
    this.preview.popT = 0.45;
  }

  // ---- Podium -------------------------------------------------------------------------------

  /** Show a podium with up to three racers (1st in the middle and highest, 2nd on the left, 3rd on the right). Replaces the race scene / menu turntable until showPreview() or setupRace() is called. */
  showPodium(top: { char: string; name: string }[]): void {
    this.clearRace();
    this.clearPodium();
    if (this.preview) {
      this.preview.group.removeFromParent();
      disposeObject(this.preview.group);
      this.preview = null;
    }
    const group = new THREE.Group();
    // Cake plate to stand on, with sprinkles scattered around.
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(10, 10.3, 0.4, 40), new THREE.MeshLambertMaterial({ color: 0xfff0e0 }));
    plate.position.y = -0.2;
    plate.receiveShadow = true;
    group.add(plate);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(10.1, 0.18, 6, 48), new THREE.MeshLambertMaterial({ color: 0xff8fc7 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.02;
    group.add(rim);
    const sprG = new THREE.BoxGeometry(0.5, 0.12, 0.14);
    const sprC = [0xff3b3b, 0xffd23f, 0x3bd1ff, 0x4cd964, 0xffffff, 0x9b59ff].map((c) => new THREE.MeshLambertMaterial({ color: c }));
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, r = 5.5 + Math.random() * 4;
      const sp = new THREE.Mesh(sprG, sprC[i % sprC.length]);
      sp.position.set(Math.cos(a) * r, 0.06, Math.sin(a) * r * 0.9);
      sp.rotation.y = Math.random() * 3;
      group.add(sp);
    }
    // Three cake tiers: 1st in the middle, 2nd left, 3rd right.
    const spec = [
      { x: 0, h: 2.4, n: 1, i: 0 },
      { x: -4, h: 1.7, n: 2, i: 1 },
      { x: 4, h: 1.1, n: 3, i: 2 },
    ];
    const slots: PodiumSlot[] = [];
    for (const sp of spec) {
      const entry = top[sp.i];
      if (!entry) continue;
      group.add(podiumTier(sp.x, sp.h, sp.n));
      const model = buildRacer(charById(entry.char));
      model.root.position.set(sp.x, sp.h, 0.1);
      model.root.rotation.y = sp.x < 0 ? 0.4 : sp.x > 0 ? -0.4 : 0;
      group.add(model.root);
      const tag = nameTag(entry.name);
      tag.position.set(sp.x, sp.h + 3.9, 0.1);
      group.add(tag);
      slots.push({ root: model.root, model, base: sp.h, amp: sp.n === 1 ? 0.6 : 0.22, speed: sp.n === 1 ? 5.2 : 3.6, phase: sp.n * 1.3, tag, tagBase: sp.h + 3.9 });
    }
    this.scene.add(group);
    this.podium = { group, slots };
    this.scene.background = new THREE.Color(0xffb8d6);
    this.scene.fog = null;
    this.hemi.color.setHex(0xffffff);
    this.hemi.groundColor.setHex(0x886677);
    this.hemi.intensity = 1.45;
    this.sun.color.setHex(0xffffff);
    this.sun.intensity = 2.2;
    this.sun.position.set(14, 30, 22);
    this.sun.target.position.set(0, 0, 0);
    this.camera.fov = 48;
    this.camera.updateProjectionMatrix();
    this.particles.clear();
    this.speedLines.hide();
    for (let i = 0; i < (this.lowPower ? 60 : 160); i++) this.confetti(Math.random() * 12);
  }

  private confetti(height: number): void {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 9;
    this.particles.emit(Math.cos(a) * r, 11 - height * 0.6, Math.sin(a) * r, (Math.random() - 0.5) * 1.4, -2.2 - Math.random() * 2.2, (Math.random() - 0.5) * 1.4, CONFETTI[Math.floor(Math.random() * CONFETTI.length)] as number, 0.26 + Math.random() * 0.14, 3.2 + Math.random() * 1.2, 0);
  }

  private clearPodium(): void {
    if (!this.podium) return;
    this.podium.group.removeFromParent();
    disposeObject(this.podium.group);
    this.podium = null;
    this.particles.clear();
  }

  private drawPodium(dt: number): void {
    const pd = this.podium!;
    const t = this.time;
    for (const s of pd.slots) {
      const u = Math.abs(Math.sin(t * s.speed + s.phase));
      s.root.position.y = s.base + u * s.amp;
      s.model.body.scale.set(1 - (0.5 - u) * 0.06, 1 + (u - 0.5) * 0.1, 1 - (0.5 - u) * 0.06);
      s.model.body.rotation.z = Math.sin(t * s.speed * 0.5 + s.phase) * 0.03;
      s.model.driver.position.y = (s.model.driver.userData.baseY ?? 0.5) + u * 0.05;
      for (const w of s.model.wheels) w.rotation.x += dt * 2;
      s.tag.position.y = s.tagBase + u * s.amp;
    }
    // Confetti rain, plus golden sparkles from the winner.
    const n = (this.lowPower ? 14 : 34) * dt;
    for (let i = 0, c = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); i < c; i++) this.confetti(0);
    const win = pd.slots[0];
    if (win && Math.random() < dt * 14) {
      const a = Math.random() * 6.283;
      this.particles.emit(Math.cos(a) * 1.3, win.base + 0.8, Math.sin(a) * 1.3 + 0.1, Math.cos(a) * 1.2, 2.5 + Math.random() * 2, Math.sin(a) * 1.2, 0xffe36a, 0.3, 0.8, 2);
    }
    this.particles.update(dt);
    // Slow sway around the front, distance chosen to frame all three on any aspect ratio.
    const fov = 48, tf = Math.tan((fov * Math.PI) / 360);
    const asp = this.camera.aspect;
    const halfH = 4.3, halfW = 6.0;
    const d = Math.max((halfH / tf) * 1.1, (halfW / (tf * asp)) * 1.14);
    const ang = Math.sin(t * 0.4) * 0.4;
    const cy = 3.2;
    this.camera.position.set(Math.sin(ang) * d, cy + d * 0.16 + Math.sin(t * 0.3) * 0.3, Math.cos(ang) * d);
    this.camera.lookAt(0, cy, 0);
    this.renderer.render(this.scene, this.camera);
  }

  // ---- Races ------------------------------------------------------------------------------

  setupRace(rc: RaceClient): void {
    this.clearRace();
    this.clearPodium();
    this.resetSun();
    if (this.preview) {
      this.preview.group.removeFromParent();
      disposeObject(this.preview.group);
      this.preview = null;
    }
    this.meId = rc.myId;
    this.pull = 0;
    this.kick = 0;
    this.roll = 0;
    this.skids.clear();
    const tr = rc.track;
    const arena = rc.arena;
    const th = tr.def.theme;
    const isNight = !arena && !!th.night;
    const skyBg = arena ? arena.theme.sky : th.sky;
    const skyTop = arena ? arena.theme.skyTop : th.skyTop ?? th.sky;
    const skyHor = arena ? arena.theme.skyHorizon : th.skyHorizon ?? th.fog;
    const fogCol = arena ? arena.theme.fog : th.fog;
    this.scene.background = new THREE.Color(skyBg);
    this.scene.fog = new THREE.Fog(fogCol, 120, this.lowPower ? 420 : 680);
    this.skyDome = buildSkyDome(skyTop, skyHor, isNight);
    this.scene.add(this.skyDome);
    if (isNight) {
      // Crisp neon-moonlight palette so night asphalt, neon stripes, and karts read vibrantly.
      this.hemi.color.setHex(0x9cb4ff);
      this.hemi.groundColor.setHex(0x3a2452);
      this.hemi.intensity = 1.05;
      this.sun.color.setHex(0xd4e4ff);
      this.sun.intensity = 1.35;
    } else if (!arena && th.props === 'sushi') {
      // Warm twilight lantern atmosphere.
      this.hemi.color.setHex(0xffd2b8);
      this.hemi.groundColor.setHex(0x4c3558);
      this.hemi.intensity = 1.3;
      this.sun.color.setHex(0xffdfb8);
      this.sun.intensity = 2.0;
    } else {
      this.hemi.color.setHex(0xffffff);
      this.hemi.groundColor.setHex(0x667744);
      this.hemi.intensity = 1.4;
      this.sun.color.setHex(0xffffff);
      this.sun.intensity = 2.2;
    }

    if (arena) {
      this.trackGroup = buildArena(arena);
      this.scene.add(this.trackGroup);
    } else {
      this.trackGroup = buildTrack(tr);
      this.scene.add(this.trackGroup);
      this.scenery = buildScenery(tr);
      this.scene.add(this.scenery);
    }

    for (const e of rc.entrants) {
      const model = buildRacer(charById(e.char));
      model.headlights.visible = isNight;
      const shield = buildItem('gum');
      shield.visible = false;
      model.root.add(shield);
      const aura = buildItem('sugar');
      aura.visible = false;
      model.root.add(aura);
      const tag = !e.bot && e.id !== rc.myId ? nameTag(e.name) : null;
      if (tag) model.root.add(tag);
      const stars = new THREE.Group();
      const sg = new THREE.OctahedronGeometry(0.22, 0), sm = new THREE.MeshBasicMaterial({ color: 0xffe14a });
      for (let i = 0; i < 4; i++) {
        const st = new THREE.Mesh(sg, sm);
        const a = (i / 4) * Math.PI * 2;
        st.position.set(Math.cos(a) * 0.9, Math.sin(a * 2) * 0.1, Math.sin(a) * 0.9);
        st.scale.set(1, 1.5, 0.5);
        stars.add(st);
      }
      stars.position.y = 2.6;
      stars.visible = false;
      model.root.add(stars);
      this.scene.add(model.root);
      this.racers.set(e.id, { model, shield, aura, tag, stars, roll: 0, spin: 0, sq: 0, sqv: 0, flash: 0, pBoost: 0, pTier: 0, pAir: false, pSpin: 0, si: -1, off: false, frame: 0, trickRot: 0 });
    }
    const spots = arena ? arena.crates.map(([x, z]) => ({ x, y: 0, z })) : crateSpots(tr);
    for (const p of spots) {
      const box = buildItem('crate');
      box.position.set(p.x, p.y + 1.3, p.z);
      this.scene.add(box);
      this.boxes.push(box);
    }
    const spSpots = arena
      ? Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2, rad = i % 2 ? 28 : 42;
        return { x: Math.cos(a) * rad, y: 0, z: Math.sin(a) * rad };
      })
      : sprinkleSpots(tr);
    for (const p of spSpots) {
      const sp = buildItem('sprinkle');
      sp.position.set(p.x, p.y + 0.85, p.z);
      this.scene.add(sp);
      this.sprinkles.push(sp);
    }
    const me = rc.me;
    this.camYaw = me.h;
    this.camPos.set(me.x - Math.cos(me.h) * 30, me.y + 12, me.z - Math.sin(me.h) * 30);
  }

  /** Show a see-through kart for a time-trial ghost, or remove it with null. Call after setupRace(). */
  setGhost(charId: string | null): void {
    if (this.ghostModel) {
      this.ghostModel.root.removeFromParent();
      disposeObject(this.ghostModel.root);
      this.ghostModel = null;
    }
    if (!charId) return;
    const model = buildRacer(charById(charId));
    model.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = false;
      m.receiveShadow = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const x of mats) {
        x.transparent = true;
        x.opacity = 0.42;
        x.depthWrite = false;
      }
    });
    model.root.visible = false;
    this.scene.add(model.root);
    this.ghostModel = model;
  }

  /** Place the ghost for this frame; null hides it. */
  ghostAt(p: { x: number; y: number; z: number; h: number } | null, speed = 0, dt = 0): void {
    const g = this.ghostModel;
    if (!g) return;
    g.root.visible = !!p;
    if (!p) return;
    g.root.position.set(p.x, p.y, p.z);
    g.root.rotation.y = Math.PI / 2 - p.h;
    this.ghostRoll += (speed * dt) / 0.36;
    for (const w of g.wheels) w.rotation.x = this.ghostRoll;
  }

  clearRace(): void {
    this.setGhost(null);
    this.skids.clear();
    for (const g of [this.trackGroup, this.scenery, this.skyDome]) {
      if (g) {
        g.removeFromParent();
        disposeObject(g);
      }
    }
    this.trackGroup = this.scenery = this.skyDome = null;
    for (const v of this.racers.values()) {
      v.model.root.removeFromParent();
      disposeObject(v.model.root);
    }
    this.racers.clear();
    for (const b of this.boxes) {
      b.removeFromParent();
      disposeObject(b);
    }
    this.boxes = [];
    for (const sp of this.sprinkles) {
      sp.removeFromParent();
      disposeObject(sp);
    }
    this.sprinkles = [];
    for (const o of this.objs.values()) {
      o.removeFromParent();
      disposeObject(o);
    }
    this.objs.clear();
    this.clearPodium();
    this.speedLines.hide();
  }

  /** A burst of effect particles somewhere (hits, crates, pops). */
  burst(x: number, y: number, z: number, colors: number[], n = 14, speed = 8, size = 0.7): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random();
      this.particles.emit(x, y + 1, z, Math.cos(a) * speed * (0.4 + u), 3 + Math.random() * speed * 0.8, Math.sin(a) * speed * (0.4 + u), colors[i % colors.length], size, 0.6 + Math.random() * 0.4, 18);
    }
  }

  ring(x: number, y: number, z: number, r: number, color: number): void {
    const n = Math.max(12, Math.round(r * 3));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.particles.emit(x, y + 0.8, z, Math.cos(a) * r * 1.6, 1.5, Math.sin(a) * r * 1.6, color, 1.1, 0.6, 0);
    }
  }

  addShake(v: number): void {
    this.shake = Math.max(this.shake, v);
  }

  render(dt: number, rc: RaceClient | null): void {
    this.time += dt;
    if (this.preview) {
      const p = this.preview;
      const g = p.group;
      g.rotation.y += dt * 0.65;
      if (p.popT > 0) {
        p.popT = Math.max(0, p.popT - dt);
        const u = Math.sin((p.popT / 0.45) * Math.PI);
        p.model.root.position.y = u * 0.7;
        p.model.body.scale.set(1 - u * 0.08, 1 + u * 0.14, 1 - u * 0.08);
        for (const fm of p.model.flames) {
          fm.visible = true;
          fm.scale.set(1, 1, 1.3);
        }
      } else {
        p.model.root.position.y = 0;
        p.model.body.scale.set(1, 1, 1);
        for (const fm of p.model.flames) fm.visible = false;
      }
      const narrow = innerWidth < innerHeight;
      this.camera.position.set(0, 2.5, narrow ? 9.2 : 6.8);
      this.camera.lookAt(0, 1.0, 0);
      if (narrow) this.camera.position.y += 1.1;
      p.model.driver.position.y = (p.model.driver.userData.baseY ?? 0.5) + Math.abs(Math.sin(this.time * 3)) * 0.08;
      for (const w of p.model.wheels) w.rotation.x += dt * 4;
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.podium) {
      this.drawPodium(dt);
      return;
    }
    if (!rc) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.skyDome) this.skyDome.position.set(this.camPos.x, 0, this.camPos.z);
    // Scroll conveyor belts & super boost pad textures + drive 3D countdown lights.
    if (this.trackGroup) {
      const ud = this.trackGroup.userData as { animatedTex?: THREE.Texture[]; lights?: THREE.MeshStandardMaterial[] };
      if (ud.animatedTex) for (const tex of ud.animatedTex) tex.offset.y -= dt * 1.4;
      if (ud.lights && ud.lights.length === 3) {
        const clk = rc.clock;
        for (let i = 0; i < 3; i++) {
          const lm = ud.lights[i];
          if (clk >= 0) lm.emissive.setHex(clk < 2 ? 0x3dff5a : 0x000000);
          else if (clk > -3 + i) lm.emissive.setHex(0xff2b2b);
          else lm.emissive.setHex(0x000000);
        }
      }
    }
    for (const k of rc.allKarts()) this.drawKart(k, dt, rc);
    // Crates.
    this.boxes.forEach((b, i) => {
      const on = rc.boxes ? rc.boxes[i] !== '0' : true;
      const target = on ? 1 : 0;
      const s = b.scale.x + (target - b.scale.x) * Math.min(1, dt * (on ? 4 : 30));
      b.scale.setScalar(Math.max(0.001, s));
      b.rotation.y += dt * 1.4;
      b.position.y += Math.sin(this.time * 2.5 + i) * 0.004;
    });
    // Crunch Sprinkles.
    this.sprinkles.forEach((sp, i) => {
      const on = rc.sprinkles ? rc.sprinkles[i] !== '0' : true;
      const target = on ? 1 : 0;
      const s = sp.scale.x + (target - sp.scale.x) * Math.min(1, dt * (on ? 5 : 30));
      sp.scale.setScalar(Math.max(0.001, s));
      sp.rotation.y += dt * 3.0;
    });
    this.drawObjs(rc, dt);
    this.particles.update(dt);
    if (this.scenery) animateScenery(this.scenery, this.time);
    this.updateCamera(rc, dt);
    this.renderer.render(this.scene, this.camera);
  }

  /** Integer number of events for a rate (per second) over dt, with the fraction rolled randomly. */
  private rate(perSec: number, dt: number): number {
    const x = perSec * dt;
    return Math.floor(x) + (Math.random() < x % 1 ? 1 : 0);
  }

  private drawKart(k: Kart, dt: number, rc: RaceClient): void {
    const v = this.racers.get(k.id);
    if (!v) return;
    const m = v.model;
    const isMe = k.id === this.meId;
    const lowP = this.lowPower;
    m.root.position.set(k.x, k.y, k.z);
    m.root.rotation.y = Math.PI / 2 - k.h;
    v.spin = k.spinT > 0 ? v.spin + dt * 15 : v.spin * Math.max(0, 1 - dt * 12);
    const driftYaw = -k.drift * 0.38;
    // Slick karts (pickle puddle, butter) fishtail a little.
    const wobble = k.slickT > 0 ? Math.sin(this.time * 13) * 0.22 : 0;
    m.body.rotation.y += (driftYaw + wobble + v.spin - m.body.rotation.y) * Math.min(1, dt * 12);
    if (k.spinT > 0) m.body.rotation.y = driftYaw + v.spin;
    m.body.rotation.z = k.drift * 0.08 + Math.sin(k.t * 30) * (k.drift ? 0.015 : 0) + wobble * 0.15;
    if (k.trickT > 0) {
      v.trickRot += dt * 14;
      m.body.rotation.x = v.trickRot;
    } else {
      v.trickRot = 0;
      m.body.rotation.x = k.air ? -0.12 : 0;
    }
    v.roll += (k.speed * dt) / 0.36;
    for (const w of m.wheels) w.rotation.x = v.roll;
    for (const w of m.frontWheels) w.rotation.y = -k.steerVis * 0.45;
    m.steeringWheel.rotation.z = -k.steerVis * 0.65;
    m.driver.rotation.z = -k.steerVis * 0.16;
    m.driver.position.y = (m.driver.userData.baseY ?? 0.5) + Math.abs(Math.sin(k.t * 10)) * 0.04 * Math.min(1, Math.abs(k.speed) / 10);
    m.driver.scale.y = k.slowT > 0 ? 0.85 : 1;
    m.brakeMat.emissiveIntensity = k.speed < 0 || k.drift !== 0 ? 1.8 : 0.35;
    // Dynamic 3D exhaust flames scaled & colored by fireLevel (orange -> magenta -> blue hyper flame!).
    const boosting = k.boostT > 0;
    const fl = boosting ? Math.max(1, k.fireLevel) : 0;
    const fCol = FIRE_COLORS[fl] ?? 0xff9a1f;
    for (const fm of m.flames) {
      fm.visible = boosting;
      if (boosting) {
        (fm.material as THREE.MeshBasicMaterial).color.setHex(fCol);
        const pulse = 0.85 + Math.sin(this.time * 42) * 0.25;
        const len = (0.7 + fl * 0.45) * pulse;
        const wid = 0.75 + fl * 0.18;
        fm.scale.set(wid, wid, len);
      }
    }
    // Battle mode floating toppings.
    for (let i = 0; i < 3; i++) {
      const orb = m.toppings[i];
      if (rc.mode === 'battle' && i < k.toppings) {
        orb.visible = true;
        orb.position.y = 2.4 + Math.sin(this.time * 4.5 + i * 2.1) * 0.14;
      } else orb.visible = false;
    }
    v.shield.visible = k.shieldT > 0;
    if (v.shield.visible) v.shield.rotation.y += dt;
    v.aura.visible = k.sugarT > 0;
    if (v.aura.visible) v.aura.rotation.y += dt * 6;
    m.root.visible = !(k.invulnT > 0 && k.sugarT <= 0 && k.shieldT <= 0 && Math.floor(this.time * 14) % 2 === 0 && k.fallT <= 0);

    // Far-away karts skip the expensive effects.
    const dx = k.x - this.camPos.x, dz = k.z - this.camPos.z;
    const near = isMe || dx * dx + dz * dz < 80 * 80;

    // ---- Events noticed from state changes ----
    const fx = Math.cos(k.h), fz = Math.sin(k.h);
    const rx = -fz, rz = fx;
    const P = this.particles;
    const boostFired = k.boostT > 0 && (v.pBoost <= 0.001 || k.boostT > v.pBoost + 0.12);
    const tierUp = k.drift !== 0 && k.tier > v.pTier && k.tier > 0;
    const landed = v.pAir && !k.air && k.fallT <= 0;
    const took = !v.pAir && k.air;
    const spinStart = v.pSpin <= 0 && k.spinT > 0;
    const strength = Math.min(1, Math.max(0.2, (k.boostMul - 1.2) / 0.18));
    if (boostFired) {
      v.sqv += 4 * strength;
      if (isMe && this.speedFx) {
        this.kick = Math.max(this.kick, 3 + 3 * strength + v.pTier);
        this.addShake(0.08 + 0.1 * strength);
      }
      if (near) {
        const n = Math.round((lowP ? 8 : 14) * (0.6 + strength) + v.pTier * 3);
        for (let i = 0; i < n; i++) {
          const side = i % 2 ? 0.3 : -0.3;
          const sp = 9 + Math.random() * 11;
          P.emit(k.x - fx * 1.5 + rx * side, k.y + 0.55, k.z - fz * 1.5 + rz * side, -fx * sp + rx * (Math.random() - 0.5) * 4, 0.3 + Math.random() * 2, -fz * sp + rz * (Math.random() - 0.5) * 4, [0xfff3b0, 0xffd23f, 0xff7a1a, 0xff4a10][i % 4] as number, 0.6 + Math.random() * 0.7, 0.25 + Math.random() * 0.2, 0);
        }
        for (let i = 0; i < 4; i++) P.emit(k.x - fx * 1.8, k.y + 0.5, k.z - fz * 1.8, -fx * 5 + (Math.random() - 0.5) * 3, 0.8, -fz * 5 + (Math.random() - 0.5) * 3, 0xdad6d0, 0.8, 0.6, 0, 1.6);
      }
    }
    if (tierUp) {
      v.flash = 1;
      if (isMe && this.speedFx) this.kick = Math.max(this.kick, 1.5);
      if (near) {
        const col = TIER_COLORS[k.tier] as number, n = (lowP ? 8 : 12) + k.tier * 4;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2, sp = 5 + k.tier * 1.5;
          P.emit(k.x - fx * 0.6, k.y + 0.5, k.z - fz * 0.6, Math.cos(a) * sp, 1.5 + Math.random() * 2.5, Math.sin(a) * sp, i % 3 === 0 ? 0xffffff : col, 0.45 + k.tier * 0.08, 0.4, 5);
        }
      }
    }
    if (landed) {
      v.sqv -= 3 + Math.min(4, Math.abs(k.vy) * 0.15);
      if (near) {
        const n = lowP ? 7 : 12;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.4, sp = 3 + Math.random() * 3;
          P.emit(k.x + Math.cos(a) * 0.9, k.y + 0.2, k.z + Math.sin(a) * 0.9, Math.cos(a) * sp, 0.8 + Math.random(), Math.sin(a) * sp, 0xe6d3a8, 0.7, 0.5 + Math.random() * 0.2, 0, 1.3);
        }
      }
    }
    if (took) v.sqv += 3;
    if (spinStart) {
      v.sqv -= 7;
      if (near) this.burst(k.x, k.y, k.z, [0xd9a25a, 0xffe2a8, 0xfff3c4], lowP ? 6 : 10, 6, 0.35);
    }
    v.pBoost = k.boostT;
    v.pTier = k.drift ? k.tier : 0;
    v.pAir = k.air;
    v.pSpin = k.spinT;
    v.flash = Math.max(0, v.flash - dt * 3.5);

    // ---- Squash and stretch ----
    let target = (k.air ? 0.07 : 0) + (k.slowT > 0 ? -0.08 : 0);
    if (k.spinT > 0) target += Math.sin(this.time * 18) * 0.07;
    v.sqv += (-180 * (v.sq - target) - 16 * v.sqv) * dt;
    v.sq = Math.max(-0.3, Math.min(0.3, v.sq + v.sqv * dt));
    const pulse = 1 + v.flash * 0.08;
    m.body.scale.set((1 - v.sq * 0.6) * pulse, (1 + v.sq) * pulse, (1 - v.sq * 0.6) * pulse);

    // Stars circle a kart that is spinning.
    v.stars.visible = k.spinT > 0;
    if (v.stars.visible) {
      v.stars.rotation.y += dt * 9;
      v.stars.position.y = 2.4 + Math.sin(this.time * 8) * 0.1;
    }

    if (!near) return;

    // ---- Continuous particles ----
    // Shoulder: my own kart knows its lateral offset; others are located on the track every other frame.
    let off = false;
    if (!k.air && k.fallT <= 0 && Math.abs(k.speed) > 4) {
      const tr = rc.track;
      if (isMe) {
        off = k.si >= 0 && Math.abs(k.lat) > (tr.w[k.si] as number) / 2;
      } else {
        if (v.frame++ % 2 === 0) {
          const loc = tr.locate(k.x, k.z, v.si, k.y);
          v.si = loc.i;
          v.off = Math.abs(loc.lat) > loc.half;
        }
        off = v.off;
      }
    }
    const rearL = (s: number, back = 0.8) => [k.x - fx * back + rx * s * 0.66, k.z - fz * back + rz * s * 0.66] as const;
    if (off) {
      for (let i = this.rate(lowP ? 18 : 34, dt); i > 0; i--) {
        const [x, z] = rearL(Math.random() < 0.5 ? -1 : 1);
        P.emit(x, k.y + 0.15, z, (Math.random() - 0.5) * 2 - fx * 2, 0.8 + Math.random() * 1.2, (Math.random() - 0.5) * 2 - fz * 2, Math.random() < 0.5 ? 0xc9a96a : 0x9ab85a, 0.5, 0.55, 0, 1.2);
      }
    }
    if (k.drift && !k.air) {
      // Stamp drift skid marks under rear tires (every frame on desktop, half rate on lowPower).
      if (Math.abs(k.speed) > 10 && (!lowP || v.frame % 2 === 0)) {
        const skidCol = k.fireLevel >= 3 ? 0x3bf0ff : k.surface === 'ice' ? 0xdff5ff : 0x1a1410;
        for (const side of [-1, 1]) {
          const [sx, sz] = rearL(side, 0.72);
          this.skids.stamp(sx, k.y, sz, k.h, skidCol);
        }
      }
      // Tyre smoke from the rear wheels.
      if (Math.abs(k.speed) > 8) {
        for (let i = this.rate(lowP ? 14 : 28, dt); i > 0; i--) {
          const [x, z] = rearL(Math.random() < 0.5 ? -1 : 1, 0.9);
          P.emit(x, k.y + 0.15, z, (Math.random() - 0.5) * 1.5 - fx * 1.5, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 1.5 - fz * 1.5, 0xe6e2dc, 0.6, 0.7, 0, 2);
        }
      }
      // Sparks, clearly more and bigger with each tier.
      if (k.tier > 0) {
        const col = TIER_COLORS[k.tier] as number;
        const per = (lowP ? 10 : 14) + (lowP ? 8 : 12) * k.tier;
        for (const side of [-1, 1]) {
          for (let i = this.rate(per, dt); i > 0; i--) {
            const x = k.x - fx * 0.95 + rx * side * 0.78, z = k.z - fz * 0.95 + rz * side * 0.78;
            const out = side * (2 + Math.random() * (1.5 + k.tier));
            P.emit(x, k.y + 0.2, z, rx * out - fx * (3 + Math.random() * 3), 2 + Math.random() * (2 + k.tier * 1.5), rz * out - fz * (3 + Math.random() * 3), Math.random() < 0.25 * k.tier ? 0xffffff : col, 0.16 + k.tier * 0.05, 0.24 + k.tier * 0.04, 20);
          }
        }
      }
    }
    if (k.boostT > 0) {
      const fCol = k.fireLevel >= 3 ? [0x3bf0ff, 0xffffff] : k.fireLevel === 2 ? [0xff3fd2, 0xffd23f] : [0xffd23f, 0xff6a1f];
      for (let i = 0; i < 2; i++) {
        const side = i ? 0.35 : -0.35;
        const len = 6 + strength * 4;
        P.emit(k.x - fx * 1.5 + rx * side, k.y + 0.55, k.z - fz * 1.5 + rz * side, -fx * len, 0.5, -fz * len, fCol[i % 2], 0.5 + strength * 0.25, 0.22, 0);
      }
    }
    if (!k.air && k.surface === 'ice' && Math.abs(k.slip) > 0.15) {
      for (let i = this.rate(lowP ? 10 : 20, dt); i > 0; i--) {
        const [x, z] = rearL(Math.random() < 0.5 ? -1 : 1, 0.8);
        P.emit(x, k.y + 0.15, z, (Math.random() - 0.5) * 3, 1.2 + Math.random(), (Math.random() - 0.5) * 3, 0xe8f8ff, 0.36, 0.35, 8);
      }
    }
    if (!k.air && k.surface === 'griddle' && Math.abs(k.speed) > 8) {
      for (let i = this.rate(lowP ? 8 : 16, dt); i > 0; i--) {
        const [x, z] = rearL(Math.random() < 0.5 ? -1 : 1, 0.8);
        P.emit(x, k.y + 0.15, z, (Math.random() - 0.5) * 2.5, 1.8 + Math.random() * 1.5, (Math.random() - 0.5) * 2.5, Math.random() < 0.5 ? 0xff7a1a : 0xffd23f, 0.24, 0.3, 10);
      }
    }
    if (k.draftT > 0.35 && Math.random() < 0.3 + k.draftT * 0.4) {
      // Wind lines streaming past while tucked in a slipstream.
      const side = (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.5);
      P.emit(k.x + fx * 1.5 + rx * side, k.y + 0.6 + Math.random() * 0.8, k.z + fz * 1.5 + rz * side, -fx * 16, 0, -fz * 16, 0xffffff, 0.22, 0.25, 0);
    }
    if (k.fireT > 0) P.emit(k.x - fx * 1.8, k.y + 0.4, k.z - fz * 1.8, 0, 3, 0, 0xff3b1f, 0.8, 0.35, -2);
    if (k.slowT > 0 && Math.random() < dt * 14) P.emit(k.x + (Math.random() - 0.5) * 0.8, k.y + 2.2, k.z + (Math.random() - 0.5) * 0.8, 0, 1.5, 0, 0x5cc24a, 0.6, 0.6, 0);
    if (k.slickT > 0 && Math.random() < dt * 20) P.emit(k.x + (Math.random() - 0.5) * 1.4, k.y + 0.3, k.z + (Math.random() - 0.5) * 1.4, 0, 1.8, 0, 0xd6e04a, 0.35, 0.5, 6);
    if (k.spinT > 0 && Math.random() < dt * 16) {
      const a = Math.random() * 6.283;
      P.emit(k.x + Math.cos(a) * 0.8, k.y + 1 + Math.random(), k.z + Math.sin(a) * 0.8, Math.cos(a) * 3, 2, Math.sin(a) * 3, Math.random() < 0.5 ? 0xd9a25a : 0xfff3c4, 0.3, 0.45, 12);
    }
    if (k.fallT > 0 && Math.random() < 0.5) P.emit(k.x, k.y + 0.5, k.z, (Math.random() - 0.5) * 3, 4, (Math.random() - 0.5) * 3, 0xd8321c, 0.6, 0.5, 12);
  }

  private drawObjs(rc: RaceClient, dt: number): void {
    for (const [id, o] of this.objs) {
      if (!rc.objs.has(id)) {
        o.removeFromParent();
        disposeObject(o);
        this.objs.delete(id);
      }
    }
    for (const v of rc.objs.values()) {
      let o = this.objs.get(v.id);
      if (!o) {
        o = makeObj(v.kind);
        this.scene.add(o);
        this.objs.set(v.id, o);
        o.position.set(v.x, v.y, v.z);
      }
      const dx = v.x - o.position.x, dz = v.z - o.position.z;
      if (dx * dx + dz * dz > 0.0001 && (v.kind === 'taffy' || v.kind === 'rocket')) o.rotation.y = Math.atan2(dx, dz);
      o.position.set(v.x, v.kind === 'jawbreaker' || v.kind === 'taffy' || v.kind === 'rocket' || v.kind === 'chip' ? v.y - 0.3 : v.y + 0.02, v.z);
      if (v.kind === 'jawbreaker') o.rotation.x += dt * 10;
      if (v.kind === 'pretzel' || v.kind === 'chip') o.rotation.y += dt * 14;
      if (v.kind === 'pea' || v.kind === 'barrel') o.rotation.z += dt * 4;
      if (v.kind === 'geyser') o.scale.y = 0.85 + Math.sin(this.time * 24 + v.id) * 0.2;
      if (v.kind === 'flame') o.scale.setScalar(0.9 + Math.sin(this.time * 20 + v.id) * 0.15);
      if (v.kind === 'stink') o.rotation.y += dt * 0.5;
      if (v.kind === 'rocket' && Math.random() < 0.7) this.particles.emit(v.x, v.y, v.z, 0, 1, 0, 0xffffff, 0.6, 0.4, 0);
    }
  }

  private updateCamera(rc: RaceClient, dt: number): void {
    const k = rc.me;
    const narrow = innerWidth < innerHeight;
    const fall = k.fallT > 0;
    const fx = this.speedFx;
    const sc = narrow ? 0.7 : 1; // portrait already has a wide FOV, so keep the extra smaller
    const sf = Math.min(1.3, Math.abs(k.speed) / 26);
    const boosting = k.boostT > 0;
    const bAmt = boosting ? Math.min(1, Math.max(0, (k.boostMul - 1.2) / 0.18)) : 0;
    // Pull the camera back a touch at speed and on boosts, then ease it home.
    const pullT = fx ? (0.7 * sf + (boosting ? 0.5 + 0.9 * bAmt : 0)) * (narrow ? 1.5 : 1) : 0;
    this.pull += (pullT - this.pull) * Math.min(1, dt * (pullT > this.pull ? 3 : 1.6));
    this.kick *= Math.exp(-dt * 4.5);
    this.camYaw += wrap(k.h - this.camYaw) * Math.min(1, dt * (k.drift ? 3.2 : 5));
    // Rear view: swing the camera round to the front of the kart (eased, so it sweeps rather than jumps).
    const lookGoal = this.lookBack && rc.clock >= 0 ? 1 : 0;
    this.lookT += (lookGoal - this.lookT) * Math.min(1, dt * 10);
    if (Math.abs(lookGoal - this.lookT) < 0.002) this.lookT = lookGoal;
    const ease = this.lookT * this.lookT * (3 - 2 * this.lookT);
    const yaw = this.camYaw + Math.PI * ease;
    const back = (narrow ? 12 : 7.6) + this.pull;
    const up = (narrow ? 5.6 : 3.3) + this.pull * 0.12;
    const target = new THREE.Vector3(k.x - Math.cos(yaw) * back, (fall ? k.y + 6 : k.y) + up, k.z - Math.sin(yaw) * back);
    if (rc.clock < -0.6) {
      // Dramatic sweeping grid intro camera before snapping behind the kart.
      const a = Math.max(0, Math.min(1, (rc.clock + 3.2) / 2.6));
      target.lerp(new THREE.Vector3(k.x + Math.cos(k.h + 0.5) * 18, k.y + 7.5, k.z + Math.sin(k.h + 0.5) * 18), Math.pow(1 - a, 1.4));
    } else if (k.finished) {
      // Gentle celebratory victory orbit.
      const ang = this.time * 0.9;
      target.set(k.x + Math.cos(ang) * 9, k.y + 3.8, k.z + Math.sin(ang) * 9);
    }
    this.camPos.lerp(target, Math.min(1, dt * (this.lookT > 0 && this.lookT < 1 ? 14 : 8)));
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      const sh = this.shake * this.shakeScale;
      this.camera.position.x += (Math.random() - 0.5) * sh;
      this.camera.position.y += (Math.random() - 0.5) * sh;
      this.shake = Math.max(0, this.shake - dt * 2);
    }
    this.camera.lookAt(k.x + Math.cos(k.h + Math.PI * ease) * 4, k.y + 1.2, k.z + Math.sin(k.h + Math.PI * ease) * 4);
    // A slight lean into drifts.
    const rollT = fx && !fall ? -k.drift * 0.035 * Math.min(1, Math.abs(k.speed) / 15) : 0;
    this.roll += (rollT - this.roll) * Math.min(1, dt * 5);
    if (Math.abs(this.roll) > 1e-4) this.camera.rotateZ(this.roll);
    const base = narrow ? 82 : 70;
    const fov = fx ? base + (4 * sf + (boosting ? 3 + 3 * bAmt : 0)) * sc + this.kick * sc : base + (boosting ? 8 : 0);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();
    // Speed lines while boosting.
    const lines = fx && boosting ? 0.5 + 0.5 * Math.min(1, Math.max(0, (k.speed - 26) / 10)) : 0;
    this.speedLines.update(dt, lines, this.camera.fov, this.camera.aspect);
    this.sun.position.set(k.x + 40, k.y + 90, k.z + 30);
    this.sun.target.position.set(k.x, k.y, k.z);
  }
}

function buildSkyDome(topHex: number, horHex: number, night: boolean): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#' + topHex.toString(16).padStart(6, '0'));
  grad.addColorStop(0.55, '#' + horHex.toString(16).padStart(6, '0'));
  grad.addColorStop(1, '#' + horHex.toString(16).padStart(6, '0'));
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  if (night) {
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 80; i++) {
      const sx = ((i * 73) % 250) + 3;
      const sy = ((i * 41) % 120) + 4;
      g.globalAlpha = 0.4 + ((i * 19) % 6) * 0.1;
      g.fillRect(sx, sy, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1);
    }
    g.globalAlpha = 1;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(1500, 20, 14),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false }),
  );
}

function makeObj(kind: string): THREE.Object3D {
  const o = buildItem(kind as Parameters<typeof buildItem>[0]);
  if (kind === 'puddle') o.scale.set(6.5, 1, 6.5);
  if (kind === 'stink') o.scale.setScalar(6);
  return o;
}

function nameTag(name: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 8;
  g.strokeStyle = 'rgba(0,0,0,.7)';
  g.strokeText(name, 128, 32);
  g.fillStyle = '#fff';
  g.fillText(name, 128, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(4, 1, 1);
  s.position.y = 3.6;
  return s;
}

const CONFETTI = [0xff3b3b, 0xffd23f, 0x3bd1ff, 0x4cd964, 0xff8fc7, 0x9b59ff];

/** One cake tier of the podium: layered sponge and cream with pink frosting on top and a numbered plaque. */
function podiumTier(x: number, h: number, place: number): THREE.Group {
  const g = new THREE.Group();
  const R = 1.8, layers = Math.max(3, Math.round(h / 0.45)), lh = h / layers;
  const cols = [0x8a5230, 0xfff3d6];
  for (let i = 0; i < layers; i++) {
    const top = i === layers - 1;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 1.02, lh * (top ? 0.9 : 1), 28), new THREE.MeshLambertMaterial({ color: top ? 0xff8fc7 : cols[i % 2] }));
    m.position.set(x, lh * (i + 0.5), 0);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  // Frosting drips and a cherry or two on the rim.
  const drip = new THREE.Mesh(new THREE.TorusGeometry(R, 0.14, 6, 32), new THREE.MeshLambertMaterial({ color: 0xff6fb5 }));
  drip.rotation.x = Math.PI / 2;
  drip.position.set(x, h - 0.02, 0);
  g.add(drip);
  const cherry = new THREE.MeshLambertMaterial({ color: 0xd8212e }), cg = new THREE.SphereGeometry(0.2, 8, 6);
  for (const a of [0.7, 2.2, 3.9, 5.3]) {
    const c = new THREE.Mesh(cg, cherry);
    c.position.set(x + Math.cos(a) * (R - 0.25), h + 0.15, Math.sin(a) * (R - 0.25));
    g.add(c);
  }
  // Numbered plaque on the front.
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const t = c.getContext('2d')!;
  t.fillStyle = ['#ffd23f', '#d9dde3', '#d98c4a'][place - 1] as string;
  t.beginPath();
  t.arc(64, 64, 60, 0, Math.PI * 2);
  t.fill();
  t.lineWidth = 6;
  t.strokeStyle = 'rgba(80,40,10,.55)';
  t.stroke();
  t.font = 'bold 84px system-ui, sans-serif';
  t.textAlign = 'center';
  t.textBaseline = 'middle';
  t.fillStyle = '#5a2d0c';
  t.fillText(String(place), 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  plaque.position.set(x, h * 0.5, R + 0.03);
  g.add(plaque);
  return g;
}

function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export type { Track };
