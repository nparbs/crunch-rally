// Track layouts. Each control point is [x, z, height, road width, edge?, bridge?].
// Forward along the lap is the order of the points; the start line is at point 0.

export type EdgeKind = 'wall' | 'grass' | 'kill';
export type ControlPoint = [number, number, number, number, EdgeKind?, boolean?];

export interface PadDef {
  at: number; // fraction of the lap 0..1
  lat: number; // sideways offset in meters (+ = right)
  kind: 'boost' | 'superboost' | 'ramp';
  w?: number; // width across the road (default 4)
}

export interface HazardDef {
  kind: 'pea' | 'geyser' | 'barrel';
  at: number; // fraction of the lap 0..1
  lat: number; // center sideways offset in meters
  span?: number; // lateral oscillation amplitude (m)
  speed?: number; // oscillation speed (rad/s) or cycle rate
  phase?: number;
}

/**
 * What the road is made of. 'road' is the default everywhere a track doesn't say otherwise.
 * To add a kind: add it here, give it a row in SURFACES (src/sim/kart.ts) and a look in
 * src/render/trackMesh.ts. Per-zone numbers (a conveyor's push, a griddle's heat) go on ZoneDef.
 */
export type SurfaceKind = 'road' | 'ice' | 'belt' | 'griddle';

/** A stretch of the lap with a special surface. `from > to` wraps over the start line. */
export interface ZoneDef {
  from: number; // fraction of the lap 0..1
  to: number;
  kind: Exclude<SurfaceKind, 'road'>;
  power?: number; // belt speed in m/s, griddle heat, etc. Ice ignores it.
}

export interface TrackTheme {
  sky: number;
  skyTop?: number;
  skyHorizon?: number;
  fog: number;
  ground: number;
  ground2: number; // patches
  road: number;
  road2: number; // stripes
  curbA: number;
  curbB: number;
  wall: number;
  kill: number; // what you fall into
  props: 'picnic' | 'nacho' | 'freezer' | 'sushi' | 'diner';
  ice?: number; // ice zones (default pale blue)
  belt?: number;
  griddle?: number;
  night?: boolean;
  deck?: number; // road color on bridges (default: same as road)
  deck2?: number;
}

export interface TrackDef {
  id: string;
  name: string;
  blurb: string;
  edge: EdgeKind; // default edge for points that don't say
  points: ControlPoint[];
  itemRows: number[]; // fractions of the lap with a row of snack crates
  pads: PadDef[];
  zones?: ZoneDef[]; // special surfaces; later zones win where they overlap
  hazards?: HazardDef[];
  theme: TrackTheme;
}

export interface ArenaPillar {
  x: number;
  z: number;
  r: number;
  kind: 'milk' | 'juice' | 'thermos' | 'sandwich';
}

export interface ArenaPad {
  x: number;
  z: number;
  h: number;
  w: number;
  kind: 'boost' | 'superboost' | 'ramp';
}

export interface ArenaDef {
  id: string;
  name: string;
  blurb: string;
  radius: number;
  pillars: ArenaPillar[];
  pads: ArenaPad[];
  crates: [number, number][];
  spawns: [number, number, number][]; // [x, z, heading]
  theme: {
    sky: number;
    skyTop: number;
    skyHorizon: number;
    fog: number;
    floorA: number;
    floorB: number;
    wall: number;
    rim: number;
  };
}

export const TRACKS: TrackDef[] = [
  {
    id: 'picnic',
    name: 'Picnic Park',
    blurb: 'A wide, friendly loop around a giant picnic. One hill with a jump on top.',
    edge: 'grass',
    points: [
      [0, 0, 0.5, 18],
      [60, 0, 0.5, 18],
      [110, 4, 0.5, 17],
      [145, 25, 0.6, 16],
      [157, 65, 1.5, 16],
      [137, 100, 2.5, 15, 'wall'],
      [100, 110, 3.5, 15, 'wall'],
      [80, 137, 4.5, 15, 'wall'],
      [96, 172, 5.5, 15],
      [80, 205, 7.5, 16],
      [30, 217, 7.5, 16],
      [-20, 202, 4.5, 16],
      [-45, 166, 2.5, 16],
      [-32, 130, 1.5, 15],
      [-57, 95, 0.6, 15],
      [-77, 55, 0.5, 16],
      [-62, 15, 0.5, 17],
      [-32, 0, 0.5, 18],
    ],
    itemRows: [0.12, 0.47, 0.78],
    pads: [
      { at: 0.3, lat: 3, kind: 'boost' },
      { at: 0.555, lat: 0, kind: 'ramp', w: 8 },
      { at: 0.64, lat: -3, kind: 'superboost', w: 5 },
      { at: 0.87, lat: -4, kind: 'boost' },
    ],
    theme: {
      sky: 0x9fd8ff,
      skyTop: 0x4ca6ff,
      skyHorizon: 0xdff4ff,
      fog: 0xcdeeff,
      ground: 0x6cc24a,
      ground2: 0x5aae3c,
      road: 0xd9b27a,
      road2: 0xe8c896,
      curbA: 0xe8443a,
      curbB: 0xfff6e8,
      wall: 0x3f8f3a,
      kill: 0x3f8f3a,
      props: 'picnic',
    },
  },
  {
    id: 'nacho',
    name: 'Nacho Volcano',
    blurb: 'A figure-eight up and over itself, beside a river of hot salsa. Fall in and you get fished out.',
    edge: 'wall',
    points: [
      [0, 0, 0.5, 15],
      [70, 0, 0.5, 15],
      [120, -15, 0.5, 14],
      [150, -50, 1.0, 13, 'kill'],
      [140, -95, 2.5, 13, 'kill'],
      [100, -117, 4.5, 13, 'kill'],
      [55, -100, 7.0, 13],
      [36, -62, 9.5, 13, 'wall', true],
      [30, -25, 11.2, 13, 'wall', true],
      [26, 25, 11.2, 13, 'wall', true],
      [12, 60, 9.5, 13, 'wall', true],
      [-30, 86, 7.2, 13],
      [-75, 80, 5.2, 13, 'kill'],
      [-105, 50, 3.2, 13, 'kill'],
      [-110, 10, 1.4, 14],
      [-90, -20, 0.6, 14],
      [-55, -28, 0.5, 15],
      [-25, -12, 0.5, 15],
    ],
    itemRows: [0.06, 0.42, 0.7],
    pads: [
      { at: 0.24, lat: 3, kind: 'boost' },
      { at: 0.5, lat: 0, kind: 'superboost', w: 6 },
      { at: 0.9, lat: -3, kind: 'boost' },
    ],
    hazards: [
      { kind: 'geyser', at: 0.34, lat: -3.2, speed: 1.4, phase: 0 },
      { kind: 'geyser', at: 0.78, lat: 3.2, speed: 1.4, phase: 2.1 },
    ],
    theme: {
      sky: 0xffb070,
      skyTop: 0xe66a3c,
      skyHorizon: 0xffd194,
      fog: 0xffc890,
      ground: 0xd9a441,
      ground2: 0xc48d2e,
      road: 0x5a4a44,
      road2: 0x6b5a52,
      curbA: 0xffd23f,
      curbB: 0x2b2b2b,
      wall: 0xe0b44a,
      kill: 0xd8321c,
      props: 'nacho',
    },
  },
  {
    id: 'freezer',
    name: 'Freezer Aisle',
    blurb: 'A long slide round the ice rink, then tight switchbacks up to the popsicle-stick bridge. Mind the meltwater.',
    edge: 'wall',
    points: [
      [0, 0, 0.5, 16],
      [60, 0, 0.5, 16],
      [110, -10, 0.7, 17],
      [150, -45, 1.3, 18, 'kill'],
      [160, -95, 1.6, 18, 'kill'],
      [135, -140, 1.3, 18],
      [90, -160, 1.0, 17],
      [40, -168, 1.2, 15, 'kill'],
      [-12, -190, 1.8, 14, 'kill'],
      [-62, -192, 2.5, 14],
      [-104, -172, 3.2, 14],
      [-102, -130, 3.8, 14],
      [-58, -128, 4.4, 14],
      [-6, -126, 4.9, 14],
      [18, -98, 5.4, 14],
      [-6, -68, 5.9, 14],
      [-56, -70, 6.4, 13, 'wall', true],
      [-90, -76, 6.4, 13, 'wall', true],
      [-114, -52, 6.0, 13, 'wall', true],
      [-98, -22, 4.8, 14],
      [-62, -14, 2.8, 15, 'kill'],
      [-30, -5, 1.0, 16, 'kill'],
    ],
    itemRows: [0.1, 0.47, 0.8],
    pads: [
      { at: 0.04, lat: -3, kind: 'boost' },
      { at: 0.41, lat: 0, kind: 'boost', w: 6 },
      { at: 0.76, lat: 0, kind: 'superboost', w: 5 },
      { at: 0.93, lat: 0, kind: 'ramp', w: 8 },
    ],
    zones: [{ from: 0.1, to: 0.4, kind: 'ice' }],
    hazards: [
      { kind: 'pea', at: 0.22, lat: 0, span: 5.5, speed: 1.9, phase: 0 },
      { kind: 'pea', at: 0.33, lat: 0, span: 5.5, speed: 2.1, phase: 3.1 },
    ],
    theme: {
      sky: 0xbfe6ff,
      skyTop: 0x67b6f7,
      skyHorizon: 0xedf9ff,
      fog: 0xe2f4ff,
      ground: 0xc3deee,
      ground2: 0xb5ead8,
      road: 0xf5a3bd,
      road2: 0xffc4d6,
      curbA: 0x35c9a5,
      curbB: 0xffffff,
      wall: 0x8fd2f0,
      kill: 0x3aa7e0,
      props: 'freezer',
      ice: 0x9fd8f7,
      deck: 0xe2b877,
      deck2: 0xcfa25e,
    },
  },
  {
    id: 'sushi',
    name: 'Conveyor Sushi Bar',
    blurb: 'Speedy conveyor belts, rolling soy barrels, and an elevated bridge over the counter.',
    edge: 'wall',
    points: [
      [0, 0, 0.5, 17],
      [75, 0, 0.5, 17],
      [140, 6, 0.6, 16],
      [195, 34, 1.2, 16],
      [212, 88, 2.8, 15],
      [182, 136, 5.2, 15],
      [130, 146, 8.2, 15],
      [92, 110, 10.8, 14, 'wall', true],
      [88, 52, 11.6, 14, 'wall', true],
      [84, -18, 11.6, 14, 'wall', true],
      [72, -68, 9.8, 14, 'wall', true],
      [25, -96, 6.8, 15],
      [-35, -92, 3.8, 15],
      [-82, -60, 1.6, 16],
      [-92, -12, 0.6, 16],
      [-55, 10, 0.5, 17],
    ],
    itemRows: [0.1, 0.45, 0.77],
    pads: [
      { at: 0.18, lat: 3, kind: 'boost' },
      { at: 0.52, lat: 0, kind: 'superboost', w: 6 },
      { at: 0.85, lat: 0, kind: 'ramp', w: 8 },
    ],
    zones: [
      { from: 0.08, to: 0.25, kind: 'belt', power: 11 },
      { from: 0.65, to: 0.79, kind: 'belt', power: 9 },
    ],
    hazards: [
      { kind: 'barrel', at: 0.34, lat: 0, span: 5, speed: 1.8, phase: 0 },
      { kind: 'barrel', at: 0.91, lat: 0, span: 5, speed: 2.0, phase: 2.3 },
    ],
    theme: {
      sky: 0x3b2a52,
      skyTop: 0x1b1332,
      skyHorizon: 0xff8a65,
      fog: 0x4c3456,
      ground: 0x4a3123,
      ground2: 0x3b261b,
      road: 0x7a553a,
      road2: 0x946a4a,
      curbA: 0xe8443a,
      curbB: 0xfff5e4,
      wall: 0x264b3b,
      kill: 0x2d1d15,
      props: 'sushi',
      belt: 0x374151,
      deck: 0x9a6b42,
      deck2: 0x825734,
    },
  },
  {
    id: 'diner',
    name: 'Midnight Diner',
    blurb: 'Neon-lit night cruising, sweeping S-bends, and a sizzling hot steel griddle straightaway.',
    edge: 'wall',
    points: [
      [0, 0, 0.4, 17],
      [75, 0, 0.4, 17],
      [135, -18, 0.6, 16],
      [168, -68, 1.2, 16],
      [145, -120, 2.0, 16],
      [90, -145, 2.5, 16],
      [40, -120, 2.0, 15],
      [0, -155, 2.8, 15],
      [-58, -172, 3.8, 15],
      [-112, -145, 4.2, 15],
      [-126, -92, 3.5, 16],
      [-92, -52, 2.2, 16],
      [-96, -12, 1.0, 16],
      [-62, 12, 0.5, 17],
      [-28, 3, 0.4, 17],
    ],
    itemRows: [0.09, 0.44, 0.76],
    pads: [
      { at: 0.23, lat: -3, kind: 'boost' },
      { at: 0.56, lat: 0, kind: 'superboost', w: 6 },
      { at: 0.68, lat: 0, kind: 'ramp', w: 8 },
      { at: 0.9, lat: 3, kind: 'boost' },
    ],
    zones: [{ from: 0.34, to: 0.55, kind: 'griddle', power: 1 }],
    hazards: [
      { kind: 'geyser', at: 0.43, lat: -3.5, speed: 1.5, phase: 0.5 },
      { kind: 'geyser', at: 0.49, lat: 3.5, speed: 1.5, phase: 2.8 },
    ],
    theme: {
      sky: 0x0e132b,
      skyTop: 0x060814,
      skyHorizon: 0x3b1f5e,
      fog: 0x171836,
      ground: 0x1d2033,
      ground2: 0x292d47,
      road: 0x2c3042,
      road2: 0xff4fd8,
      curbA: 0x3bf0ff,
      curbB: 0xff3fd2,
      wall: 0x454a66,
      kill: 0x12131f,
      props: 'diner',
      griddle: 0x8f9aa8,
      night: true,
    },
  },
];

export const ARENAS: ArenaDef[] = [
  {
    id: 'lunchbox',
    name: 'Lunchbox Arena',
    blurb: 'Checkered picnic cloth inside a giant tin lunchbox. Knock rivals down to 0 toppings!',
    radius: 56,
    pillars: [
      { x: -20, z: -20, r: 5.2, kind: 'milk' },
      { x: 20, z: -20, r: 5.2, kind: 'juice' },
      { x: -20, z: 20, r: 5.2, kind: 'thermos' },
      { x: 20, z: 20, r: 5.2, kind: 'sandwich' },
    ],
    pads: [
      { x: 0, z: 0, h: 0, w: 6, kind: 'superboost' },
      { x: -34, z: 0, h: 0, w: 5, kind: 'ramp' },
      { x: 34, z: 0, h: Math.PI, w: 5, kind: 'ramp' },
      { x: 0, z: -34, h: Math.PI / 2, w: 5, kind: 'boost' },
      { x: 0, z: 34, h: -Math.PI / 2, w: 5, kind: 'boost' },
    ],
    crates: [
      [0, -12], [0, 12], [-12, 0], [12, 0],
      [-35, -35], [35, -35], [-35, 35], [35, 35],
    ],
    spawns: [
      [0, -45, Math.PI / 2],
      [32, -32, (3 * Math.PI) / 4],
      [45, 0, Math.PI],
      [32, 32, (-3 * Math.PI) / 4],
      [0, 45, -Math.PI / 2],
      [-32, 32, -Math.PI / 4],
      [-45, 0, 0],
      [-32, -32, Math.PI / 4],
    ],
    theme: {
      sky: 0x9fd8ff,
      skyTop: 0x45a3ff,
      skyHorizon: 0xfff0d4,
      fog: 0xdff2ff,
      floorA: 0xfff6e3,
      floorB: 0xf46055,
      wall: 0x3b82f6,
      rim: 0xffd23f,
    },
  },
];

export const trackById = (id: string) => TRACKS.find((t) => t.id === id) ?? TRACKS[0];
export const arenaById = (id: string) => ARENAS.find((a) => a.id === id) ?? ARENAS[0];
