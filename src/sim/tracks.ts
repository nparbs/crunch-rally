// Track layouts. Each control point is [x, z, height, road width, edge?, bridge?].
// Forward along the lap is the order of the points; the start line is at point 0.

export type EdgeKind = 'wall' | 'grass' | 'kill';
export type ControlPoint = [number, number, number, number, EdgeKind?, boolean?];

export interface PadDef {
  at: number; // fraction of the lap 0..1
  lat: number; // sideways offset in meters (+ = right)
  kind: 'boost' | 'ramp';
  w?: number; // width across the road (default 4)
}

/**
 * What the road is made of. 'road' is the default everywhere a track doesn't say otherwise.
 * To add a kind: add it here, give it a row in SURFACES (src/sim/kart.ts) and a look in
 * src/render/trackMesh.ts. Per-zone numbers (a conveyor's push, a griddle's heat) go on ZoneDef.
 */
export type SurfaceKind = 'road' | 'ice';

/** A stretch of the lap with a special surface. `from > to` wraps over the start line. */
export interface ZoneDef {
  from: number; // fraction of the lap 0..1
  to: number;
  kind: Exclude<SurfaceKind, 'road'>;
  power?: number; // free for later kinds (belt speed in m/s, heat...). Ice ignores it.
}

export interface TrackTheme {
  sky: number;
  fog: number;
  ground: number;
  ground2: number; // patches
  road: number;
  road2: number; // stripes
  curbA: number;
  curbB: number;
  wall: number;
  kill: number; // what you fall into
  props: 'picnic' | 'nacho' | 'freezer';
  ice?: number; // ice zones (default pale blue)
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
  theme: TrackTheme;
}

export const TRACKS: TrackDef[] = [
  {
    id: 'picnic',
    name: 'Picnic Park',
    blurb: 'A wide, friendly loop around a giant picnic. One hill with a jump on top.',
    edge: 'grass',
    points: [
      [0, 0, 0, 18],
      [60, 0, 0, 18],
      [110, 4, 0, 17],
      [145, 25, 0, 16],
      [157, 65, 1, 16],
      [137, 100, 2, 15, 'wall'],
      [100, 110, 3, 15, 'wall'],
      [80, 137, 4, 15, 'wall'],
      [96, 172, 5, 15],
      [80, 205, 7, 16],
      [30, 217, 7, 16],
      [-20, 202, 4, 16],
      [-45, 166, 2, 16],
      [-32, 130, 1, 15],
      [-57, 95, 0, 15],
      [-77, 55, 0, 16],
      [-62, 15, 0, 17],
      [-32, 0, 0, 18],
    ],
    itemRows: [0.12, 0.47, 0.78],
    pads: [
      { at: 0.3, lat: 3, kind: 'boost' },
      { at: 0.555, lat: 0, kind: 'ramp', w: 8 },
      { at: 0.87, lat: -4, kind: 'boost' },
    ],
    theme: {
      sky: 0x9fd8ff,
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
      [0, 0, 0, 15],
      [70, 0, 0, 15],
      [120, -15, 0, 14],
      [150, -50, 0.5, 13, 'kill'],
      [140, -95, 2, 13, 'kill'],
      [100, -117, 4, 13, 'kill'],
      [55, -100, 6, 13],
      [36, -62, 8, 13],
      [30, -25, 10, 13, 'wall', true],
      [26, 25, 10, 13, 'wall', true],
      [12, 60, 9, 13, 'wall', true],
      [-30, 86, 7, 13],
      [-75, 80, 5, 13, 'kill'],
      [-105, 50, 3, 13, 'kill'],
      [-110, 10, 1, 14],
      [-90, -20, 0, 14],
      [-55, -28, 0, 15],
      [-25, -12, 0, 15],
    ],
    itemRows: [0.06, 0.42, 0.7],
    pads: [
      { at: 0.24, lat: 3, kind: 'boost' },
      { at: 0.5, lat: 0, kind: 'boost', w: 6 },
      { at: 0.9, lat: -3, kind: 'boost' },
    ],
    theme: {
      sky: 0xffb070,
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
      [0, 0, 0.3, 16],
      [60, 0, 0.3, 16],
      [110, -10, 0.5, 17],
      [150, -45, 1.2, 18, 'kill'],
      [160, -95, 1.5, 18, 'kill'],
      [135, -140, 1.2, 18],
      [90, -160, 0.8, 17],
      [40, -165, 1, 15, 'kill'],
      [-10, -185, 1.5, 14, 'kill'],
      [-55, -185, 2, 14],
      [-85, -165, 3, 14],
      [-80, -135, 3.5, 14],
      [-50, -125, 4, 14],
      [-26, -122, 4.5, 14],
      [-8, -104, 5, 14],
      [-26, -87, 5.6, 14],
      [-55, -83, 6, 13, 'wall', true],
      [-85, -80, 6, 13, 'wall', true],
      [-110, -55, 6, 13, 'wall', true],
      [-95, -25, 5, 14],
      [-60, -15, 3, 15, 'kill'],
      [-30, -5, 1, 16, 'kill'],
    ],
    itemRows: [0.1, 0.47, 0.8],
    pads: [
      { at: 0.04, lat: -3, kind: 'boost' },
      { at: 0.41, lat: 0, kind: 'boost', w: 6 },
      { at: 0.76, lat: 0, kind: 'boost' },
      { at: 0.93, lat: 0, kind: 'ramp', w: 8 },
    ],
    zones: [{ from: 0.1, to: 0.4, kind: 'ice' }],
    theme: {
      sky: 0xbfe6ff,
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
];

export const trackById = (id: string) => TRACKS.find((t) => t.id === id) ?? TRACKS[0];
