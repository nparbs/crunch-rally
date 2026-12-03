// Synthesized audio for Crunch Rally. No audio files; everything is Web Audio.
//
// Graph:  sfx one-shots / engine / rivals -> sfxBus -> master -> compressor -> out
//         music (per-run session gain)    -> musicBus -> master
//
// Public API summary (see the `sfx` object at the bottom):
//   unlock(), play(name, opts), engine(...), stopEngine(),
//   rivals(list), stopRivals(),
//   music(on, tune?)  tune: 0 classic (default), 1 ice, 2 volcano, 3 or 'podium' results jingle,
//   musicTempo(mult), setVolume(v), setMusicVolume(v), setSfxVolume(v), muted.

export type SfxName =
  | 'countdown' | 'go' | 'hop' | 'tier1' | 'tier2' | 'tier3' | 'miniturbo' | 'boostpad' | 'ramp' | 'trick' | 'land'
  | 'wall' | 'crate' | 'roulette' | 'itemget' | 'throw' | 'drop' | 'hit' | 'blocked' | 'pop' | 'fall' | 'respawn'
  | 'lap' | 'finallap' | 'finish' | 'ability' | 'abilityReady' | 'shield' | 'slowed' | 'click' | 'whoosh'
  | 'overtake' | 'losePlace' | 'vote' | 'podium' | 'reconnect'
  | 'sprinkle' | 'extraCrispy' | 'hyperFlame' | 'perfectBoost' | 'warning' | 'iceSkid' | 'sizzle' | 'ko' | 'rev' | 'stall';

export type RivalInfo = { dist: number; speed01: number; drifting: boolean; boosting: boolean; pan: number };
export type TuneId = number | 'podium' | 'title';

type Opts = { vol?: number; pitch?: number };

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let masterVol = 0.8;
let musicVol = 1;
let sfxVol = 1;
let muted = false;
let hooksInstalled = false;

const MUSIC_BASE = 0.22; // musicBus gain at musicVol = 1

// engine nodes
let eng: {
  o1: OscillatorNode; o2: OscillatorNode; lp: BiquadFilterNode; g: GainNode;
  nSrc: AudioBufferSourceNode; nBP: BiquadFilterNode; squeal: GainNode;
  nLP: BiquadFilterNode; rumble: GainNode;
} | null = null;
let engineKillTimer: ReturnType<typeof setTimeout> | null = null;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function applyMaster(): void {
  if (!master || !ctx) return;
  master.gain.setTargetAtTime(muted ? 0 : masterVol, ctx.currentTime, 0.02);
}

function applyBuses(): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (sfxBus) sfxBus.gain.setTargetAtTime(sfxVol, t, 0.02);
  if (musicBus) musicBus.gain.setTargetAtTime(MUSIC_BASE * musicVol, t, 0.02);
}

function ready(): boolean {
  return !!ctx && !!sfxBus && !muted && ctx.state !== 'closed';
}

/** Try to get a suspended / iOS-"interrupted" context running again. Safe to call often. */
function wake(): void {
  if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
  try { void ctx.resume().catch(() => { /* needs a user gesture; try again later */ }); } catch { /* ignore */ }
}

function makeNoise(c: AudioContext): AudioBuffer {
  const len = c.sampleRate * 2;
  const b = c.createBuffer(1, len, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

// ---- one-shot helpers ----
function tone(
  type: OscillatorType, f0: number, f1: number, t0: number, dur: number, vol: number,
  bus: AudioNode | null = sfxBus, attack = 0.005,
): void {
  if (!ctx || !bus) return;
  t0 = Math.max(t0, ctx.currentTime); // never schedule in the past
  attack = Math.min(attack, dur * 0.5);
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(bus);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
  o.onended = () => { o.disconnect(); g.disconnect(); };
}

function noise(
  t0: number, dur: number, vol: number, f0: number, f1: number,
  type: BiquadFilterType = 'bandpass', q = 1, bus: AudioNode | null = sfxBus,
): void {
  if (!ctx || !bus || !noiseBuf) return;
  t0 = Math.max(t0, ctx.currentTime);
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t0);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.01, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f).connect(g).connect(bus);
  s.start(t0, Math.random() * 1.2, dur + 0.02); // offset + dur always stays inside the 2 s buffer
  s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); };
}

const hz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

function ding(t: number, f: number, vol: number, dur = 0.35): void {
  tone('sine', f, f, t, dur, vol);
  tone('triangle', f * 2, f * 2, t, dur * 0.6, vol * 0.4);
}

function playNow(name: SfxName, o: Opts): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  const v = o.vol ?? 1;
  const p = o.pitch ?? 1;
  switch (name) {
    case 'countdown': tone('square', 440, 440, t, 0.18, 0.22 * v); break;
    case 'go':
      tone('square', 880, 880, t, 0.5, 0.22 * v);
      tone('triangle', 1760, 1760, t, 0.4, 0.12 * v);
      break;
    case 'hop': tone('sine', 300, 600, t, 0.12, 0.25 * v); break;
    case 'tier1': ding(t, 988 * p, 0.25 * v); break;
    case 'tier2': ding(t, 1319 * p, 0.27 * v); ding(t + 0.07, 1568 * p, 0.2 * v, 0.3); break;
    case 'tier3':
      ding(t, 1568 * p, 0.27 * v);
      ding(t + 0.07, 1976 * p, 0.25 * v);
      ding(t + 0.14, 2637 * p, 0.25 * v, 0.45);
      break;
    case 'miniturbo': {
      const s = 0.6 + 0.4 * (o.pitch ?? 1);
      noise(t, 0.45, 0.35 * v * s, 600, 4000, 'bandpass', 1.2);
      tone('sawtooth', 200, 900 * Math.max(0.6, p), t, 0.4, 0.14 * v * s);
      break;
    }
    case 'boostpad':
      noise(t, 0.5, 0.3 * v, 500, 5000, 'bandpass', 1);
      tone('square', 330, 1100, t, 0.4, 0.12 * v);
      break;
    case 'ramp': tone('sine', 250, 900, t, 0.3, 0.25 * v); noise(t, 0.25, 0.12 * v, 800, 3000); break;
    case 'trick':
      [0, 4, 7, 12].forEach((n, i) => tone('triangle', hz(72 + n), hz(72 + n), t + i * 0.05, 0.18, 0.2 * v));
      break;
    case 'land':
      tone('sine', 140, 50, t, 0.18, 0.4 * v);
      noise(t, 0.12, 0.2 * v, 400, 150, 'lowpass');
      break;
    case 'wall':
      tone('square', 120, 60, t, 0.14, 0.25 * v);
      noise(t, 0.12, 0.3 * v, 1200, 300, 'bandpass', 0.8);
      break;
    case 'crate':
      noise(t, 0.2, 0.35 * v, 3000, 800, 'bandpass', 0.7);
      tone('square', 600, 300, t, 0.1, 0.12 * v);
      break;
    case 'roulette': tone('square', 1200 * p, 1200 * p, t, 0.03, 0.12 * v, sfxBus, 0.002); break;
    case 'itemget':
      [0, 4, 7].forEach((n, i) => tone('square', hz(76 + n), hz(76 + n), t + i * 0.06, 0.12, 0.14 * v));
      break;
    case 'throw': // lob: airy whoosh falling away plus a soft "thwip"
      noise(t, 0.18, 0.28 * v, 2500, 600, 'bandpass', 1.5);
      tone('sine', 500, 250, t, 0.12, 0.15 * v);
      break;
    case 'drop': // plop behind the kart
      tone('sine', 400, 120, t, 0.15, 0.3 * v);
      break;
    case 'hit':
      tone('square', 220, 90, t, 0.12, 0.35 * v);
      tone('triangle', 500, 120, t + 0.1, 0.5, 0.25 * v);
      // wobble via stepped sine blips
      for (let i = 1; i <= 4; i++) tone('sine', 300 - i * 30, 250 - i * 30, t + 0.1 + i * 0.07, 0.07, 0.08 * v);
      break;
    case 'blocked':
      tone('square', 800, 800, t, 0.05, 0.2 * v);
      tone('square', 600, 600, t + 0.05, 0.08, 0.2 * v);
      break;
    case 'pop':
      for (let i = 0; i < 5; i++) noise(t + i * 0.035 + Math.random() * 0.02, 0.03, 0.3 * v, 1500 + Math.random() * 3000, 800, 'bandpass', 3);
      tone('sine', 700, 300, t, 0.06, 0.15 * v);
      break;
    case 'fall': tone('sine', 900, 80, t, 0.9, 0.25 * v); break;
    case 'respawn':
      [0, 7, 12, 16].forEach((n, i) => tone('triangle', hz(67 + n), hz(67 + n), t + i * 0.07, 0.2, 0.2 * v));
      break;
    case 'lap':
      ding(t, 1319, 0.25 * v); ding(t + 0.1, 1760, 0.25 * v, 0.4);
      break;
    case 'finallap':
      [0, 4, 7, 12].forEach((n, i) => tone('square', hz(72 + n), hz(72 + n), t + i * 0.09, 0.18, 0.15 * v));
      ding(t + 0.4, 2093, 0.2 * v, 0.6);
      break;
    case 'finish': {
      const seq: [number, number][] = [[0, 0], [4, 0.14], [7, 0.28], [12, 0.42], [7, 0.62], [12, 0.76]];
      seq.forEach(([n, d], i) => {
        const dur = i === seq.length - 1 ? 0.7 : 0.16;
        tone('square', hz(67 + n), hz(67 + n), t + d, dur, 0.16 * v);
        tone('triangle', hz(55 + n), hz(55 + n), t + d, dur, 0.18 * v);
      });
      break;
    }
    case 'ability':
      [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => tone('triangle', hz(72 + n), hz(72 + n), t + i * 0.05, 0.2, 0.18 * v));
      break;
    case 'abilityReady':
      ding(t, 1568, 0.2 * v, 0.25); ding(t + 0.09, 2093, 0.2 * v, 0.35);
      break;
    case 'shield':
      tone('sine', 400, 900, t, 0.25, 0.2 * v);
      tone('triangle', 1200, 1200, t + 0.1, 0.3, 0.1 * v);
      break;
    case 'slowed':
      tone('sawtooth', 400, 100, t, 0.5, 0.15 * v);
      break;
    case 'click': tone('square', 900, 900, t, 0.03, 0.12 * v, sfxBus, 0.002); break;
    case 'whoosh': noise(t, 0.3, 0.25 * v, 400 * p, 3000 * p, 'bandpass', 1); break;
    case 'overtake': // tiny rising two-note blip
      tone('triangle', hz(84), hz(84), t, 0.07, 0.14 * v);
      tone('triangle', hz(91), hz(91), t + 0.06, 0.1, 0.14 * v);
      break;
    case 'losePlace': // tiny falling two-note blip, a bit duller
      tone('sine', hz(79), hz(79), t, 0.07, 0.15 * v);
      tone('sine', hz(72), hz(72), t + 0.06, 0.11, 0.15 * v);
      break;
    case 'vote': tone('triangle', 1400, 1400, t, 0.04, 0.12 * v, sfxBus, 0.002); break;
    case 'podium': { // short bright fanfare: ta-ta-ta-TAAA
      const seq: [number, number, number][] = [[0, 0, 0.1], [0, 0.12, 0.1], [4, 0.24, 0.1], [7, 0.36, 0.22], [12, 0.6, 0.7]];
      seq.forEach(([n, d, dur]) => {
        tone('square', hz(72 + n), hz(72 + n), t + d, dur, 0.13 * v);
        tone('triangle', hz(60 + n), hz(60 + n), t + d, dur, 0.18 * v);
      });
      ding(t + 0.6, hz(84), 0.12 * v, 0.7);
      break;
    }
    case 'reconnect': // soft two-note chime
      tone('sine', hz(81), hz(81), t, 0.3, 0.14 * v, sfxBus, 0.01);
      tone('sine', hz(88), hz(88), t + 0.12, 0.45, 0.14 * v, sfxBus, 0.01);
      break;
    case 'sprinkle':
      ding(t, 1175 * p, 0.22 * v, 0.16);
      ding(t + 0.05, 1760 * p, 0.18 * v, 0.22);
      break;
    case 'extraCrispy':
      [0, 4, 7, 12, 16].forEach((n, i) => ding(t + i * 0.055, hz(76 + n), 0.22 * v, 0.35));
      break;
    case 'hyperFlame':
      noise(t, 0.7, 0.4 * v, 900, 6000, 'bandpass', 1.4);
      tone('sawtooth', 260, 1400, t, 0.55, 0.16 * v);
      ding(t + 0.04, 2093, 0.2 * v, 0.45);
      break;
    case 'perfectBoost':
      ding(t, 1480, 0.25 * v, 0.22);
      ding(t + 0.05, 2217, 0.25 * v, 0.32);
      break;
    case 'warning':
      tone('square', 1100, 1100, t, 0.07, 0.18 * v);
      tone('square', 1480, 1480, t + 0.08, 0.07, 0.18 * v);
      break;
    case 'iceSkid':
      noise(t, 0.14, 0.18 * v, 3200, 4800, 'bandpass', 3.5);
      break;
    case 'sizzle':
      noise(t, 0.18, 0.2 * v, 4500, 2500, 'highpass', 1.2);
      break;
    case 'ko':
      tone('sawtooth', 320, 80, t, 0.35, 0.3 * v);
      noise(t, 0.25, 0.3 * v, 1500, 300, 'lowpass');
      break;
    case 'rev':
      tone('sawtooth', 95, 210, t, 0.22, 0.18 * v);
      break;
    case 'stall':
      tone('sawtooth', 160, 45, t, 0.5, 0.32 * v);
      noise(t, 0.3, 0.25 * v, 500, 150, 'lowpass');
      break;
  }
}

// ---- engine ----
function ensureEngine(): void {
  if (engineKillTimer !== null) { clearTimeout(engineKillTimer); engineKillTimer = null; }
  if (!ctx || !sfxBus || !noiseBuf || eng) return;
  const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
  const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 55.8;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 2;
  const g = ctx.createGain(); g.gain.value = 0;
  o1.connect(lp); o2.connect(lp); lp.connect(g).connect(sfxBus);
  const nSrc = ctx.createBufferSource(); nSrc.buffer = noiseBuf; nSrc.loop = true;
  const nBP = ctx.createBiquadFilter(); nBP.type = 'bandpass'; nBP.frequency.value = 2600; nBP.Q.value = 4;
  const squeal = ctx.createGain(); squeal.gain.value = 0;
  const nLP = ctx.createBiquadFilter(); nLP.type = 'lowpass'; nLP.frequency.value = 180;
  const rumble = ctx.createGain(); rumble.gain.value = 0;
  nSrc.connect(nBP).connect(squeal).connect(sfxBus);
  nSrc.connect(nLP).connect(rumble).connect(sfxBus);
  o1.start(); o2.start(); nSrc.start();
  eng = { o1, o2, lp, g, nSrc, nBP, squeal, nLP, rumble };
}

function destroyEngine(): void {
  if (!eng) return;
  const e = eng;
  eng = null;
  try { e.o1.stop(); e.o2.stop(); e.nSrc.stop(); } catch { /* ignore */ }
  [e.o1, e.o2, e.lp, e.g, e.nSrc, e.nBP, e.squeal, e.nLP, e.rumble].forEach((n) => { try { n.disconnect(); } catch { /* ignore */ } });
}

// ---- rival karts ----
// A fixed pool of cheap voices (one saw + lowpass, an optional noise squeal, a stereo panner).
const RIVAL_VOICES = 3;
const RIVAL_RANGE = 45;               // metres; inaudible beyond this
const RIVAL_DETUNE = [1, 1.021, 0.982]; // so three karts don't sound like one
const RIVAL_MIN_INTERVAL = 0.04;      // seconds; throttle param updates to ~25 Hz

type RivalVoice = {
  o: OscillatorNode; lp: BiquadFilterNode; g: GainNode; pan: StereoPannerNode | null;
  sq: AudioBufferSourceNode; sqBP: BiquadFilterNode; sqG: GainNode; det: number;
};
let rivalVoices: RivalVoice[] | null = null;
let rivalKillTimer: ReturnType<typeof setTimeout> | null = null;
let lastRivalT = -1;

function ensureRivals(): void {
  if (rivalKillTimer !== null) { clearTimeout(rivalKillTimer); rivalKillTimer = null; }
  if (!ctx || !sfxBus || !noiseBuf || rivalVoices) return;
  const c = ctx;
  const out = sfxBus;
  rivalVoices = [];
  for (let i = 0; i < RIVAL_VOICES; i++) {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 60 * RIVAL_DETUNE[i];
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 1;
    const g = c.createGain(); g.gain.value = 0;
    const pan = typeof c.createStereoPanner === 'function' ? c.createStereoPanner() : null;
    const dest: AudioNode = pan ?? out;
    if (pan) pan.connect(out);
    o.connect(lp).connect(g).connect(dest);
    const sq = c.createBufferSource(); sq.buffer = noiseBuf; sq.loop = true;
    const sqBP = c.createBiquadFilter(); sqBP.type = 'bandpass'; sqBP.frequency.value = 2400 + i * 300; sqBP.Q.value = 4;
    const sqG = c.createGain(); sqG.gain.value = 0;
    sq.connect(sqBP).connect(sqG).connect(dest);
    o.start();
    sq.start(0, Math.random() * 1.5);
    rivalVoices.push({ o, lp, g, pan, sq, sqBP, sqG, det: RIVAL_DETUNE[i] });
  }
}

function destroyRivals(): void {
  if (!rivalVoices) return;
  const vs = rivalVoices;
  rivalVoices = null;
  for (const v of vs) {
    try { v.o.stop(); v.sq.stop(); } catch { /* ignore */ }
    [v.o, v.lp, v.g, v.pan, v.sq, v.sqBP, v.sqG].forEach((n) => { try { n?.disconnect(); } catch { /* ignore */ } });
  }
}

// ---- music ----
// Step sequencer on an 8th-note grid (8 steps per bar). Every tune is a table entry:
//  - roots[]: bass root (MIDI) per bar, cycling; chords[]: arpeggio tones above the root, same indexing
//  - melody[]: 16-step phrases (2 bars each, offsets from C5 = MIDI 72, -1 = rest), cycling every 2 bars
//  - bars: loop length in bars
type DrumStyle = 'rock' | 'soft' | 'drive' | 'party';
type Tune = {
  bpm: number; bars: number;
  roots: number[]; chords: number[][]; melody: number[][];
  bass: number[]; bassWave: OscillatorType; bassVol: number;
  lead: OscillatorType; leadVol: number; leadLen: number; bell: number; // bell = extra sine octave above lead (volume, 0 = off)
  arpWave: OscillatorType; arpVol: number; arpOct: number;
  drums: DrumStyle; gain: number; // gain = per-tune loudness trim
};

const TUNES: Tune[] = [
  { // 0: classic. C Am F G, bright and bouncy (the original tune, unchanged)
    bpm: 130, bars: 16,
    roots: [48, 45, 41, 43],
    chords: [[0, 4, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7]],
    melody: [
      [0, -1, 4, 7, 4, -1, 7, 9, 7, 4, 2, 4, 0, -1, -1, -1],
      [9, -1, 9, 7, 9, 12, 9, 7, 5, 7, 9, 5, 4, -1, 2, -1],
      [5, -1, 9, 12, 9, -1, 12, 14, 12, 9, 7, 9, 5, -1, -1, -1],
      [7, 11, 14, 11, 7, 11, 14, 11, 12, 11, 9, 7, 7, -1, -1, -1],
    ],
    bass: [0, -1, 12, -1, 0, -1, 7, -1], bassWave: 'triangle', bassVol: 0.35,
    lead: 'square', leadVol: 0.12, leadLen: 0.9, bell: 0,
    arpWave: 'square', arpVol: 0.04, arpOct: 24,
    drums: 'rock', gain: 1,
  },
  { // 1: ice. D minor-ish (Dm Bb F C), slower, glassy triangle lead with sparkle bells and light drums
    bpm: 112, bars: 16,
    roots: [50, 46, 53, 48],
    chords: [[0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7]],
    melody: [
      [14, -1, 17, 14, 12, -1, 9, -1, 10, -1, 14, 12, 10, 9, 5, -1],
      [9, 12, 17, 12, 9, 12, 16, 12, 7, 12, 16, 19, 16, 12, 7, -1],
      [17, -1, 14, -1, 17, 21, 19, 17, 14, -1, 17, -1, 14, 10, 12, 14],
      [12, -1, 9, 12, 17, -1, 16, 14, 12, -1, -1, 7, 12, 16, 14, -1],
    ],
    bass: [0, -1, -1, -1, 7, -1, 12, -1], bassWave: 'sine', bassVol: 0.42,
    lead: 'triangle', leadVol: 0.15, leadLen: 1.5, bell: 0.35,
    arpWave: 'sine', arpVol: 0.07, arpOct: 36,
    drums: 'soft', gain: 1,
  },
  { // 2: volcano. E minor/phrygian (Em Em G F), fast and driving, gritty saw bass, four-on-the-floor
    bpm: 148, bars: 16,
    roots: [40, 40, 43, 41],
    chords: [[0, 3, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7]],
    melody: [
      [4, -1, 4, 7, 4, -1, 5, 4, 4, -1, 11, 9, 7, -1, 5, 4],
      [7, -1, 7, 11, 14, -1, 11, 7, 5, -1, 5, 9, 12, -1, 9, 5],
      [16, -1, 16, 14, 11, -1, 14, 11, 9, 7, 9, 11, 7, -1, 4, -1],
      [14, 14, -1, 11, 7, 11, 14, -1, 12, 9, 5, 9, 12, -1, 11, -1],
    ],
    bass: [0, 0, 12, 0, 0, 0, 7, 12], bassWave: 'sawtooth', bassVol: 0.16,
    lead: 'square', leadVol: 0.1, leadLen: 0.75, bell: 0,
    arpWave: 'square', arpVol: 0.035, arpOct: 24,
    drums: 'drive', gain: 0.9,
  },
  { // 3: podium / results jingle. G major (G C D G), short, cheerful, 8 bars
    bpm: 124, bars: 8,
    roots: [55, 48, 50, 55],
    chords: [[0, 4, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7]],
    melody: [
      [7, -1, 11, 14, 19, -1, 14, 11, 12, -1, 16, 19, 16, -1, 12, -1],
      [14, 18, 21, 18, 14, -1, 18, -1, 19, -1, 14, 11, 7, -1, 11, 14],
      [19, -1, 19, 16, 12, 16, 19, -1, 24, -1, 19, 16, 12, -1, 16, -1],
      [21, -1, 18, 14, 18, 21, 18, -1, 19, -1, 14, 11, 14, 19, -1, 19],
    ],
    bass: [0, -1, 12, -1, 7, -1, 12, -1], bassWave: 'triangle', bassVol: 0.33,
    lead: 'square', leadVol: 0.11, leadLen: 0.85, bell: 0.3,
    arpWave: 'triangle', arpVol: 0.06, arpOct: 24,
    drums: 'party', gain: 0.95,
  },
  { // 4: sushi. D minor pentatonic / yo-scale plucky koto vibe + punchy drums
    bpm: 136, bars: 16,
    roots: [50, 48, 45, 48],
    chords: [[0, 2, 7], [0, 4, 7], [0, 3, 7], [0, 5, 7]],
    melody: [
      [14, -1, 17, 19, 21, -1, 19, 17, 14, -1, 12, 9, 12, -1, 14, -1],
      [21, -1, 19, 17, 14, 17, 19, -1, 17, 14, 12, 9, 7, -1, 9, -1],
      [12, 14, 17, -1, 19, 17, 14, 12, 9, -1, 12, 14, 17, -1, -1, -1],
      [24, -1, 21, 19, 17, 19, 21, -1, 19, 17, 14, 12, 14, -1, -1, -1],
    ],
    bass: [0, -1, 0, 7, 12, -1, 7, -1], bassWave: 'triangle', bassVol: 0.36,
    lead: 'triangle', leadVol: 0.16, leadLen: 0.55, bell: 0.45,
    arpWave: 'sine', arpVol: 0.06, arpOct: 24,
    drums: 'rock', gain: 0.98,
  },
  { // 5: diner. Swinging 1950s rock-n-roll in A major (A D E A)
    bpm: 142, bars: 16,
    roots: [45, 45, 50, 52],
    chords: [[0, 4, 7], [0, 4, 9], [0, 4, 7], [0, 4, 7]],
    melody: [
      [9, -1, 13, 16, 18, -1, 16, 13, 9, -1, 11, 12, 13, -1, 9, -1],
      [14, -1, 18, 21, 19, -1, 18, 14, 16, -1, 13, 11, 9, -1, -1, -1],
      [21, -1, 19, 18, 16, -1, 13, 11, 9, 11, 13, 16, 18, -1, 16, -1],
      [16, 14, 13, 11, 9, -1, 13, 16, 21, -1, 18, 16, 13, -1, 9, -1],
    ],
    bass: [0, 4, 7, 9, 10, 9, 7, 4], bassWave: 'sawtooth', bassVol: 0.14,
    lead: 'square', leadVol: 0.11, leadLen: 0.75, bell: 0.18,
    arpWave: 'triangle', arpVol: 0.05, arpOct: 24,
    drums: 'drive', gain: 0.92,
  },
  { // 6: battle. Fast arena funk in G minor
    bpm: 144, bars: 8,
    roots: [43, 43, 48, 46],
    chords: [[0, 3, 7], [0, 3, 10], [0, 3, 7], [0, 4, 7]],
    melody: [
      [7, -1, 10, 7, 14, -1, 13, 12, 10, -1, 7, 5, 7, -1, -1, -1],
      [19, -1, 17, 15, 14, -1, 10, 12, 14, 15, 17, 14, 19, -1, 15, -1],
      [12, -1, 15, 19, 17, -1, 15, 12, 10, -1, 12, 15, 14, -1, 10, -1],
      [17, 15, 14, 12, 10, -1, 12, 14, 19, -1, 17, 14, 15, -1, 19, -1],
    ],
    bass: [0, 0, -1, 12, 0, -1, 10, 7], bassWave: 'sawtooth', bassVol: 0.16,
    lead: 'square', leadVol: 0.11, leadLen: 0.65, bell: 0,
    arpWave: 'square', arpVol: 0.04, arpOct: 24,
    drums: 'drive', gain: 0.92,
  },
  { // 7: title / showroom groove. Warm, breezy arcade chill
    bpm: 116, bars: 8,
    roots: [48, 45, 41, 43],
    chords: [[0, 4, 7], [0, 3, 7], [0, 4, 7], [0, 5, 7]],
    melody: [
      [0, -1, 4, 7, 12, -1, 9, 7, 5, -1, 7, 9, 7, -1, 4, -1],
      [9, -1, 12, 16, 14, -1, 12, 9, 7, -1, 11, 14, 12, -1, -1, -1],
      [5, -1, 9, 12, 11, -1, 9, 7, 4, -1, 7, 9, 5, -1, -1, -1],
      [7, -1, 11, 14, 16, -1, 14, 11, 12, -1, 7, 4, 0, -1, -1, -1],
    ],
    bass: [0, -1, -1, 7, 12, -1, 7, -1], bassWave: 'sine', bassVol: 0.34,
    lead: 'triangle', leadVol: 0.12, leadLen: 1.1, bell: 0.25,
    arpWave: 'sine', arpVol: 0.05, arpOct: 24,
    drums: 'soft', gain: 0.78,
  },
];

const PODIUM_TUNE = 3;
const TITLE_TUNE = 7;
const STEPS_PER_BAR = 8;
const MUSIC_TICK_MS = 80;

let musicOn = false;
let tuneIdx = 0;
let tempoMult = 1;
let musicTimer: ReturnType<typeof setInterval> | null = null;
let musicSess: GainNode | null = null; // per-run gain so stopping / switching tunes cuts cleanly
let musicDest: AudioNode | null = null;
let nextStepTime = 0;
let stepIdx = 0;

function resolveTune(t: TuneId | undefined): number {
  if (t === 'podium') return PODIUM_TUNE;
  if (t === 'title') return TITLE_TUNE;
  if (typeof t === 'number' && Number.isFinite(t)) {
    const i = Math.floor(t);
    if (i >= 0 && i < TUNES.length) return i;
  }
  return 0;
}

const stepDur = (tune: Tune) => 60 / tune.bpm / 2 / tempoMult;

function scheduleStep(tune: Tune, i: number, t: number, sd: number): void {
  const bus = musicDest;
  if (!bus) return;
  const bar = Math.floor(i / STEPS_PER_BAR);
  const inBar = i % STEPS_PER_BAR;
  const ci = bar % tune.roots.length;
  const shift = tempoMult > 1.05 ? 1 : 0; // final lap: whole tune up a semitone
  const root = tune.roots[ci] + shift;
  const k = tune.gain;

  const b = tune.bass[inBar];
  if (b >= 0) tone(tune.bassWave, hz(root + b), hz(root + b), t, sd * 1.6, tune.bassVol * k, bus, 0.005);

  const m = tune.melody[Math.floor(bar / 2) % tune.melody.length][(bar % 2) * STEPS_PER_BAR + inBar];
  if (m >= 0) {
    const n = 72 + m + shift;
    tone(tune.lead, hz(n), hz(n), t, sd * tune.leadLen, tune.leadVol * k, bus, 0.004);
    if (tune.bell > 0) tone('sine', hz(n + 12), hz(n + 12), t, sd * 1.2, tune.leadVol * tune.bell * k, bus, 0.003);
  }

  if (inBar % 2 === 1) {
    const chord = tune.chords[ci];
    const a = root + tune.arpOct + chord[(inBar >> 1) % chord.length];
    tone(tune.arpWave, hz(a), hz(a), t, sd * 0.5, tune.arpVol * k, bus, 0.003);
  }

  // drums
  const kick = (v: number) => tone('sine', 150, 45, t, 0.14, v * k, bus, 0.002);
  const snare = (v: number) => noise(t, 0.09, v * k, 2500, 1800, 'highpass', 0.7, bus);
  const hat = (v: number) => noise(t, 0.025, v * k, 7000, 7000, 'highpass', 0.7, bus);
  switch (tune.drums) {
    case 'rock':
      if (inBar === 0 || inBar === 4) kick(0.5);
      if (inBar === 2 || inBar === 6) snare(0.22); else hat(0.08);
      break;
    case 'soft':
      if (inBar === 0 || inBar === 4) kick(0.32);
      if (inBar === 2 || inBar === 6) noise(t, 0.12, 0.1 * k, 4500, 3000, 'bandpass', 0.8, bus);
      if (inBar % 2 === 1) hat(0.05);
      break;
    case 'drive':
      if (inBar % 2 === 0) kick(0.5);
      if (inBar === 2 || inBar === 6) snare(0.24);
      if (inBar % 2 === 1) hat(0.09);
      break;
    case 'party':
      if (inBar === 0 || inBar === 4) kick(0.42);
      if (inBar === 2 || inBar === 6) snare(0.2);
      if (inBar % 2 === 1) hat(0.07);
      break;
  }
  // final lap: extra hi-hat on the off-subdivision for urgency
  if (tempoMult > 1.05) noise(t + sd * 0.5, 0.02, 0.06 * k, 8000, 8000, 'highpass', 0.7, bus);
}

function musicTick(): void {
  if (!ctx || !musicOn || !musicDest) return;
  const tune = TUNES[tuneIdx];
  const total = tune.bars * STEPS_PER_BAR;
  const now = ctx.currentTime;
  // Hidden tabs throttle timers to ~1 Hz, so look further ahead then.
  const ahead = typeof document !== 'undefined' && document.hidden ? 1.4 : 0.3;
  let sd = stepDur(tune);
  if (nextStepTime < now - 0.1) {
    // Woke up late (throttled timer, context was suspended): skip the missed steps
    // instead of playing a burst, but keep our place in the tune.
    const missed = Math.ceil((now - nextStepTime) / sd);
    stepIdx = (stepIdx + missed) % total;
    nextStepTime += missed * sd;
  }
  let guard = 24;
  while (nextStepTime < now + ahead && guard-- > 0) {
    sd = stepDur(tune); // tempo changes land on the next step boundary
    if (nextStepTime >= now) scheduleStep(tune, stepIdx, nextStepTime, sd);
    nextStepTime += sd;
    stepIdx = (stepIdx + 1) % total;
  }
}

function startMusic(): void {
  if (!ctx || !musicBus || musicTimer !== null) return;
  musicSess = ctx.createGain();
  musicSess.gain.value = 1;
  musicSess.connect(musicBus);
  musicDest = musicSess;
  nextStepTime = ctx.currentTime + 0.1;
  stepIdx = 0;
  musicTick();
  musicTimer = setInterval(musicTick, MUSIC_TICK_MS);
}

function stopMusic(): void {
  if (musicTimer !== null) { clearInterval(musicTimer); musicTimer = null; }
  const s = musicSess;
  musicSess = null;
  musicDest = null;
  if (s && ctx) {
    // Cut already-scheduled notes (up to ~0.3 s ahead) with a quick fade, then free the node.
    s.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    setTimeout(() => { try { s.disconnect(); } catch { /* ignore */ } }, 1800);
  }
}

function installHooks(): void {
  if (hooksInstalled || typeof document === 'undefined') return;
  hooksInstalled = true;
  // iOS / mobile browsers suspend or "interrupt" the context on tab switch, calls, lock screen.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  addEventListener('pageshow', wake);
  addEventListener('focus', wake);
}

export const sfx = {
  unlock(): void {
    if (typeof window === 'undefined') return;
    try {
      if (!ctx) {
        const AC: typeof AudioContext | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 12;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.2;
        master = ctx.createGain();
        sfxBus = ctx.createGain();
        musicBus = ctx.createGain();
        sfxBus.gain.value = sfxVol;
        musicBus.gain.value = MUSIC_BASE * musicVol;
        sfxBus.connect(master);
        musicBus.connect(master);
        master.connect(comp).connect(ctx.destination);
        noiseBuf = makeNoise(ctx);
        master.gain.value = muted ? 0 : masterVol;
        // iOS wants a sound started inside the gesture handler to really unlock output.
        const b = ctx.createBuffer(1, 1, ctx.sampleRate);
        const s = ctx.createBufferSource();
        s.buffer = b;
        s.connect(ctx.destination);
        s.start(0);
        installHooks();
        if (musicOn) startMusic();
      }
      wake();
    } catch {
      ctx = null; master = null; sfxBus = null; musicBus = null; noiseBuf = null;
      eng = null; rivalVoices = null;
    }
  },

  /** Master volume 0..1. */
  setVolume(v: number): void {
    masterVol = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    applyMaster();
  },
  /** Music-only volume 0..1 (on top of master). Safe before unlock(). */
  setMusicVolume(v: number): void {
    musicVol = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    applyBuses();
  },
  /** Effects volume 0..1 (one-shots, own engine, rivals; on top of master). Safe before unlock(). */
  setSfxVolume(v: number): void {
    sfxVol = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    applyBuses();
  },
  get volume(): number { return masterVol; },
  get musicVolume(): number { return musicVol; },
  get sfxVolume(): number { return sfxVol; },

  get muted(): boolean { return muted; },
  set muted(m: boolean) { muted = m; applyMaster(); },

  engine(speed01: number, throttle: number, drifting: boolean, boosting: boolean, offroad: boolean): void {
    if (!ready()) return;
    ensureEngine();
    if (!eng || !ctx) return;
    const t = ctx.currentTime;
    const s = Math.max(0, Math.min(1, speed01));
    const th = Math.max(0, Math.min(1, throttle));
    const f = 55 + s * 135 + (boosting ? 25 : 0);
    eng.o1.frequency.setTargetAtTime(f, t, 0.05);
    eng.o2.frequency.setTargetAtTime(f * 1.012, t, 0.05);
    eng.lp.frequency.setTargetAtTime(300 + s * 900 + th * 400 + (boosting ? 400 : 0), t, 0.06);
    eng.g.gain.setTargetAtTime(0.05 + th * 0.07 + s * 0.04, t, 0.08);
    eng.squeal.gain.setTargetAtTime(drifting ? 0.07 : 0, t, 0.04);
    eng.nBP.frequency.setTargetAtTime(2200 + s * 1200, t, 0.1);
    eng.rumble.gain.setTargetAtTime(offroad ? 0.25 : 0, t, 0.08);
  },

  stopEngine(): void {
    if (!eng || !ctx) return;
    const t = ctx.currentTime;
    eng.g.gain.setTargetAtTime(0, t, 0.08);
    eng.squeal.gain.setTargetAtTime(0, t, 0.08);
    eng.rumble.gain.setTargetAtTime(0, t, 0.08);
    const e = eng;
    if (engineKillTimer !== null) clearTimeout(engineKillTimer);
    // engine() cancels this timer if a new race starts within the fade
    engineKillTimer = setTimeout(() => { engineKillTimer = null; if (eng === e) destroyEngine(); }, 500);
  },

  /**
   * Call every frame during a race with the nearest rivals.
   * dist in metres, speed01 0..1, pan -1 (left) .. 1 (right). The nearest 3 within 45 m are voiced.
   */
  rivals(list: RivalInfo[]): void {
    if (!ready() || !ctx) return;
    const now = ctx.currentTime;
    if (now - lastRivalT < RIVAL_MIN_INTERVAL && now >= lastRivalT) return;
    lastRivalT = now;
    ensureRivals();
    const vs = rivalVoices;
    if (!vs) return;
    // pick the nearest RIVAL_VOICES in range without sorting the caller's array
    const pick: RivalInfo[] = [];
    for (const r of list) {
      if (!(r.dist < RIVAL_RANGE)) continue;
      let at = pick.length;
      while (at > 0 && pick[at - 1].dist > r.dist) at--;
      if (at < RIVAL_VOICES) { pick.splice(at, 0, r); if (pick.length > RIVAL_VOICES) pick.pop(); }
    }
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      const r = pick[i];
      if (!r) {
        v.g.gain.setTargetAtTime(0, now, 0.08);
        v.sqG.gain.setTargetAtTime(0, now, 0.05);
        continue;
      }
      const s = clamp(r.speed01, 0, 1);
      const near = 1 - clamp(r.dist, 0, RIVAL_RANGE) / RIVAL_RANGE;
      const att = near * near; // falls off smoothly to silence at the range edge
      const f = (62 + s * 120 + (r.boosting ? 20 : 0)) * v.det;
      v.o.frequency.setTargetAtTime(f, now, 0.08);
      v.lp.frequency.setTargetAtTime(350 + s * 550 + (r.boosting ? 250 : 0), now, 0.08);
      v.g.gain.setTargetAtTime(0.065 * att * (0.45 + 0.55 * s), now, 0.08);
      v.sqG.gain.setTargetAtTime(r.drifting ? 0.04 * att : 0, now, 0.05);
      if (v.pan) v.pan.pan.setTargetAtTime(clamp(r.pan, -1, 1) * 0.9, now, 0.06);
    }
  },

  /** Silence and free the rival voices (race ended). */
  stopRivals(): void {
    if (!rivalVoices || !ctx) return;
    const now = ctx.currentTime;
    for (const v of rivalVoices) {
      v.g.gain.setTargetAtTime(0, now, 0.06);
      v.sqG.gain.setTargetAtTime(0, now, 0.06);
    }
    const rv = rivalVoices;
    if (rivalKillTimer !== null) clearTimeout(rivalKillTimer);
    rivalKillTimer = setTimeout(() => { rivalKillTimer = null; if (rivalVoices === rv) destroyRivals(); }, 500);
    lastRivalT = -1;
  },

  play(name: SfxName, opts?: Opts): void {
    if (!ready()) return;
    wake();
    try { playNow(name, opts ?? {}); } catch { /* ignore */ }
  },

  /**
   * Start / stop the music. tune: 0 classic (default), 1 ice, 2 volcano, 3 or 'podium' = results jingle (8-bar loop).
   * Calling with a different tune while playing switches over immediately.
   */
  music(on: boolean, tune?: TuneId): void {
    const wanted = resolveTune(tune);
    if (on) {
      if (musicOn && musicTimer !== null && wanted === tuneIdx) return;
      if (musicTimer !== null) stopMusic();
      musicOn = true;
      tuneIdx = wanted;
      startMusic(); // no-op until the context exists; unlock() starts it then
    } else {
      musicOn = false;
      stopMusic();
    }
  },

  /** Music speed multiplier (1 = normal, ~1.18 = final lap). Takes effect from the next scheduled step. */
  musicTempo(mult: number): void {
    tempoMult = clamp(Number.isFinite(mult) ? mult : 1, 0.5, 2);
  },
};
