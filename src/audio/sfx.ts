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

const MUSIC_BASE = 0.28; // musicBus gain at musicVol = 1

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
// 16th-note groove sequencer with warm filtered synth instruments, chord comping,
// stereo slapback echo, swing feel, and bar-4 drum fills.
// Melody encoding (16 steps per bar, 2-bar = 32-step phrases):
//   >= 0 : MIDI offset above tune.baseMidi
//   -1   : rest
//   -2   : sustain (extend previous note by 1 step)

type LeadStyle = 'brass' | 'marimba' | 'koto' | 'organ' | 'synth';
type DrumStyle = 'circuit' | 'winter' | 'fiesta' | 'rockabilly' | 'tokyo' | 'funk' | 'party' | 'lounge';

type Tune = {
  bpm: number;
  swing: number; // 0..0.18 shuffle amount on odd 16ths
  baseMidi: number;
  roots: number[]; // bass MIDI root per bar (length 8)
  chords: number[][]; // chord intervals above root (length 8)
  melody: number[][]; // array of 32-step (2-bar) phrases
  bass: number[]; // 16-step pattern (semitones above root, -1 = rest)
  comp: number[]; // 16-step chord comping (0 = off, 1 = short stab, 2 = warm hold)
  lead: LeadStyle;
  leadVol: number;
  bassVol: number;
  compVol: number;
  bell: number; // sparkle overtone multiplier (0..0.5)
  drums: DrumStyle;
  gain: number;
};

const _ = -100; // rest
const H = -99; // hold / sustain

const TUNES: Tune[] = [
  {
    // 0: Picnic Park — Sunny arcade circuit brass + bouncy Rhodes comp in C major (I - V - vi - iii | IV - I - ii - V)
    bpm: 128, swing: 0.06, baseMidi: 72,
    roots: [48, 43, 45, 40, 41, 48, 50, 43],
    chords: [
      [0, 4, 7, 11], [0, 4, 7, 10], [0, 3, 7, 10], [0, 3, 7, 10],
      [0, 4, 7, 11], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      // Bars 1-2: Catchy bouncy main hook
      [4, H, 7, _, 12, H, 11, 9, 7, H, _, 4, 7, _, 9, _,  7, H, H, _, 4, _, 2, 4, 7, H, _, _, _, _, _, _],
      // Bars 3-4: Answer phrase rising
      [9, H, 12, _, 16, H, 14, 12, 11, H, _, 7, 9, _, 11, _,  12, H, 9, _, 7, _, 4, _, 7, H, _, _, _, _, _, _],
      // Bars 5-6: B-section soar on IV -> I
      [12, H, 14, 16, 17, H, 16, 14, 16, H, 12, _, 9, _, 12, _,  14, H, 16, 14, 12, H, 9, 7, 9, H, 12, _, _, _, _, _],
      // Bars 7-8: Turnaround buildup back to C
      [14, H, 14, 12, 14, _, 16, _, 17, H, 14, _, 12, _, 11, _,  14, H, 16, _, 19, H, 16, 14, 12, H, H, _, _, _, _, _],
    ],
    bass: [0, _, 0, _, 12, _, 7, _, 0, _, 12, _, 7, _, 10, _],
    comp: [2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0],
    lead: 'brass', leadVol: 0.24, bassVol: 0.36, compVol: 0.13, bell: 0.12,
    drums: 'circuit', gain: 1.0,
  },
  {
    // 1: Freezer Aisle — Shimmering winter marimba & celesta in D minor / F major
    bpm: 120, swing: 0.04, baseMidi: 74,
    roots: [50, 46, 53, 48, 50, 46, 43, 45],
    chords: [
      [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 11], [0, 4, 7, 10],
      [0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      [0, _, 3, _, 7, H, 10, _, 9, H, 7, _, 3, _, 5, _,  7, H, _, 3, 5, _, 7, _, 10, H, H, _, _, _, _, _],
      [12, _, 10, _, 9, H, 7, _, 5, H, 3, _, 5, _, 7, _,  9, H, 10, _, 12, H, 14, _, 12, H, _, _, _, _, _, _],
      [15, H, 14, 12, 10, H, 7, _, 12, H, 10, 9, 7, H, 3, _,  5, _, 7, _, 10, H, 12, _, 14, H, 12, 10, 9, H, _, _],
      [7, _, 10, _, 14, H, 12, 10, 9, H, 7, _, 5, _, 3, _,  5, H, 7, _, 9, H, 12, _, 10, H, 9, _, 7, _, _, _],
    ],
    bass: [0, _, _, _, 7, _, 12, _, 0, _, _, 7, 10, _, 7, _],
    comp: [2, 0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0],
    lead: 'marimba', leadVol: 0.28, bassVol: 0.34, compVol: 0.12, bell: 0.38,
    drums: 'winter', gain: 1.02,
  },
  {
    // 2: Nacho Volcano — Blazing spicy fiesta brass in E Phrygian / flamenco kart turbo!
    bpm: 146, swing: 0.02, baseMidi: 76,
    roots: [40, 41, 43, 41, 40, 41, 43, 47],
    chords: [
      [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10], [0, 4, 7, 11],
      [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      [0, _, 0, 1, 4, H, 5, 4, 1, H, 0, _, 4, _, 7, _,  8, H, 7, 5, 4, H, 1, _, 0, H, _, _, _, _, _, _],
      [7, _, 7, 8, 10, H, 8, 7, 5, H, 4, _, 5, _, 7, _,  8, H, 10, _, 12, H, 10, 8, 7, H, _, _, _, _, _, _],
      [12, _, 12, 13, 16, H, 13, 12, 10, H, 8, _, 7, _, 8, _,  10, H, 8, 7, 5, H, 4, 5, 7, H, _, _, _, _, _, _],
      [12, H, 10, 8, 7, _, 8, 10, 12, H, 13, _, 12, _, 10, _,  11, H, 12, _, 11, _, 7, _, 4, H, 7, _, 12, H, _, _],
    ],
    bass: [0, 0, _, 12, 0, _, 7, _, 0, 0, _, 12, 10, _, 7, _],
    comp: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0],
    lead: 'brass', leadVol: 0.25, bassVol: 0.35, compVol: 0.14, bell: 0.08,
    drums: 'fiesta', gain: 0.96,
  },
  {
    // 3: Podium / Victory — Jubilant triumphant brass & glockenspiel in G major
    bpm: 126, swing: 0.05, baseMidi: 79,
    roots: [43, 48, 50, 43, 40, 45, 48, 50],
    chords: [
      [0, 4, 7, 11], [0, 4, 7, 11], [0, 4, 7, 10], [0, 4, 7, 11],
      [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 11], [0, 4, 7, 10],
    ],
    melody: [
      [0, _, 4, _, 7, H, 12, _, 11, H, 9, _, 7, _, 4, _,  5, H, 7, _, 9, H, 12, _, 11, H, 7, _, _, _, _, _],
      [9, _, 11, _, 12, H, 14, _, 16, H, 14, _, 12, _, 9, _,  11, H, 14, _, 16, H, 19, _, 19, H, H, _, _, _, _, _],
    ],
    bass: [0, _, 12, _, 7, _, 12, _, 0, _, 7, _, 12, _, 7, _],
    comp: [2, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 0, 1, 0, 0],
    lead: 'brass', leadVol: 0.24, bassVol: 0.34, compVol: 0.14, bell: 0.32,
    drums: 'party', gain: 0.96,
  },
  {
    // 4: Conveyor Sushi Bar — Funky Tokyo fusion koto lead + slap bass in D Yo-pentatonic
    bpm: 138, swing: 0.05, baseMidi: 74,
    roots: [50, 48, 45, 48, 50, 53, 55, 45],
    chords: [
      [0, 2, 7, 10], [0, 4, 7, 9], [0, 3, 7, 10], [0, 5, 7, 10],
      [0, 2, 7, 10], [0, 4, 7, 9], [0, 5, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      [0, _, 5, 7, 10, _, 7, 5, 0, _, 3, 5, 7, H, _, _,  10, _, 12, _, 14, H, 12, 10, 7, H, 5, _, 3, _, _, _],
      [5, _, 7, 10, 12, _, 10, 7, 5, _, 3, 0, 3, _, 5, _,  7, _, 10, 12, 15, H, 12, 10, 12, H, _, _, _, _, _, _],
      [14, _, 14, 12, 10, _, 7, 5, 7, _, 10, _, 12, H, _, _,  15, _, 14, 12, 10, _, 7, _, 10, H, 12, _, 14, _, _, _],
      [17, H, 15, 14, 12, _, 10, 7, 10, _, 12, 14, 12, _, 10, _,  7, _, 5, 7, 10, H, 7, 5, 0, H, H, _, _, _, _, _],
    ],
    bass: [0, _, 0, 12, _, 7, 10, _, 0, _, 12, _, 7, _, 10, 12],
    comp: [1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    lead: 'koto', leadVol: 0.3, bassVol: 0.38, compVol: 0.12, bell: 0.25,
    drums: 'tokyo', gain: 1.0,
  },
  {
    // 5: Midnight Diner — Swinging 1950s neon jukebox rock-n-roll in A major (organ + walking boogie bass!)
    bpm: 136, swing: 0.15, baseMidi: 69,
    roots: [45, 45, 50, 50, 45, 52, 50, 52],
    chords: [
      [0, 4, 7, 9], [0, 4, 7, 10], [0, 4, 7, 9], [0, 4, 7, 10],
      [0, 4, 7, 9], [0, 4, 7, 10], [0, 4, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      [4, _, 7, 9, 12, H, 9, 7, 4, _, 3, 4, 7, _, 4, _,  0, _, 4, 7, 9, H, 7, 4, 7, H, _, _, _, _, _, _],
      [9, _, 12, 14, 16, H, 14, 12, 9, _, 7, 9, 12, H, _, _,  14, _, 12, 9, 7, _, 4, _, 9, H, _, _, _, _, _, _],
      [16, H, 15, 16, 19, H, 16, 14, 12, H, 9, _, 12, _, 14, _,  16, _, 14, 12, 9, _, 7, _, 12, H, 9, _, 7, _, _, _],
      [12, _, 11, 12, 14, H, 12, 9, 7, _, 9, 12, 16, H, _, _,  19, H, 16, 14, 12, _, 9, 7, 12, H, H, _, _, _, _, _],
    ],
    bass: [0, _, 4, _, 7, _, 9, _, 10, _, 9, _, 7, _, 4, _],
    comp: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
    lead: 'organ', leadVol: 0.25, bassVol: 0.38, compVol: 0.14, bell: 0.1,
    drums: 'rockabilly', gain: 0.98,
  },
  {
    // 6: Battle Arena — High-energy arcade funk in G minor
    bpm: 144, swing: 0.08, baseMidi: 79,
    roots: [43, 43, 48, 46, 43, 46, 48, 50],
    chords: [
      [0, 3, 7, 10], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 10],
      [0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 10],
    ],
    melody: [
      [0, _, 3, 5, 7, _, 6, 5, 3, _, 0, -2, 0, _, 3, _,  7, H, 5, 3, 5, _, 3, 0, 3, H, _, _, _, _, _, _],
      [12, _, 10, 7, 10, _, 7, 5, 7, _, 5, 3, 5, _, 7, _,  10, H, 12, _, 15, H, 12, 10, 12, H, _, _, _, _, _, _],
    ],
    bass: [0, 0, _, 12, _, 0, 10, _, 0, _, 12, _, 7, _, 10, 11],
    comp: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0],
    lead: 'synth', leadVol: 0.24, bassVol: 0.38, compVol: 0.14, bell: 0.08,
    drums: 'funk', gain: 0.96,
  },
  {
    // 7: Title / Showroom — Breezy sunset arcade chill in F major (FMaj7 - Dm7 - Gm7 - C9)
    bpm: 118, swing: 0.1, baseMidi: 77,
    roots: [41, 50, 43, 48, 41, 45, 46, 48],
    chords: [
      [0, 4, 7, 11], [0, 3, 7, 10], [0, 3, 7, 10], [0, 4, 7, 10],
      [0, 4, 7, 11], [0, 3, 7, 10], [0, 4, 7, 11], [0, 5, 7, 10],
    ],
    melody: [
      [4, H, 7, _, 9, H, 7, 4, 2, H, 4, _, 7, H, _, _,  9, H, 12, _, 11, H, 9, 7, 4, H, H, _, _, _, _, _],
      [7, H, 9, 12, 14, H, 12, 9, 12, H, 9, _, 7, _, 4, _,  5, H, 7, _, 9, H, 7, 4, 0, H, H, _, _, _, _, _],
    ],
    bass: [0, _, _, 7, 12, _, 7, _, 0, _, _, 7, 10, _, 7, _],
    comp: [2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0],
    lead: 'marimba', leadVol: 0.24, bassVol: 0.34, compVol: 0.15, bell: 0.25,
    drums: 'lounge', gain: 0.88,
  },
];

const PODIUM_TUNE = 3;
const TITLE_TUNE = 7;
const STEPS_PER_BAR = 16;
const MUSIC_TICK_MS = 60;

let musicOn = false;
let tuneIdx = 0;
let tempoMult = 1;
let musicTimer: ReturnType<typeof setInterval> | null = null;
let musicSess: GainNode | null = null;
let musicDry: GainNode | null = null;
let musicFx: GainNode | null = null;
let musicCleanup: (() => void) | null = null;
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

const stepDur = (tune: Tune) => 60 / tune.bpm / 4 / tempoMult;

// ---- Warm Musical Synth Voices ----

function voiceLead(style: LeadStyle, freq: number, t: number, dur: number, vol: number, bell: number): void {
  if (!ctx || !musicDry) return;
  t = Math.max(t, ctx.currentTime);
  const g = ctx.createGain();
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.connect(g);
  g.connect(musicDry);
  if (musicFx) {
    const send = ctx.createGain();
    send.gain.value = style === 'marimba' || style === 'koto' ? 0.38 : 0.24;
    g.connect(send).connect(musicFx);
    setTimeout(() => { try { send.disconnect(); } catch { /* ignore */ } }, (dur + 0.5) * 1000);
  }

  const oscs: OscillatorNode[] = [];
  const addOsc = (type: OscillatorType, f: number, detune = 0, gainMul = 1) => {
    const o = ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (detune) o.detune.setValueAtTime(detune, t);
    if (gainMul !== 1) {
      const og = ctx!.createGain();
      og.gain.value = gainMul;
      o.connect(og).connect(lp);
      o.onended = () => { o.disconnect(); og.disconnect(); };
    } else {
      o.connect(lp);
      o.onended = () => { o.disconnect(); };
    }
    o.start(t);
    o.stop(t + dur + 0.05);
    oscs.push(o);
  };

  if (style === 'brass') {
    lp.Q.value = 1.8;
    lp.frequency.setValueAtTime(Math.min(6200, freq * 7), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(900, freq * 2.6), t + Math.min(0.14, dur * 0.7));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.014);
    g.gain.setValueAtTime(vol * 0.82, t + Math.max(0.02, dur * 0.65));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.03);
    addOsc('sawtooth', freq, -7, 0.55);
    addOsc('sawtooth', freq, 7, 0.55);
  } else if (style === 'marimba') {
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(4800, t);
    lp.frequency.exponentialRampToValueAtTime(1600, t + Math.min(0.16, dur));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
    addOsc('sine', freq, 0, 0.85);
    addOsc('triangle', freq * 2, 0, 0.25);
    addOsc('sine', freq * 4, 0, 0.12);
  } else if (style === 'koto') {
    lp.Q.value = 2.2;
    lp.frequency.setValueAtTime(5400, t);
    lp.frequency.exponentialRampToValueAtTime(950, t + Math.min(0.11, dur * 0.8));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.03);
    addOsc('sawtooth', freq, -4, 0.5);
    addOsc('triangle', freq * 2, 4, 0.35);
  } else if (style === 'organ') {
    lp.Q.value = 1.0;
    lp.frequency.setValueAtTime(3400, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.setValueAtTime(vol * 0.85, t + Math.max(0.015, dur * 0.78));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.025);
    addOsc('triangle', freq, 0, 0.6);
    addOsc('sine', freq * 2, 3, 0.32);
    addOsc('sine', freq * 3, -3, 0.16);
  } else {
    // 'synth' punchy arcade lead
    lp.Q.value = 2.4;
    lp.frequency.setValueAtTime(4800, t);
    lp.frequency.exponentialRampToValueAtTime(1400, t + Math.min(0.15, dur * 0.8));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.03);
    addOsc('square', freq, -6, 0.42);
    addOsc('sawtooth', freq, 6, 0.42);
  }

  if (bell > 0) {
    tone('sine', freq * 2, freq * 2, t, Math.min(dur * 1.15, 0.38), vol * bell, musicDry, 0.003);
  }

  const last = oscs[oscs.length - 1];
  if (last) {
    const prevEnd = last.onended;
    last.onended = (ev) => {
      if (prevEnd) prevEnd.call(last, ev);
      lp.disconnect();
      g.disconnect();
    };
  }
}

function voiceBass(freq: number, t: number, dur: number, vol: number): void {
  if (!ctx || !musicDry) return;
  t = Math.max(t, ctx.currentTime);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.6;
  lp.frequency.setValueAtTime(1350, t);
  lp.frequency.exponentialRampToValueAtTime(280, t + Math.min(0.09, dur));
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.02);

  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(freq, t);
  const bite = ctx.createOscillator();
  bite.type = 'sawtooth';
  bite.frequency.setValueAtTime(freq, t);
  const bg = ctx.createGain();
  bg.gain.value = 0.42;

  sub.connect(g);
  bite.connect(bg).connect(lp).connect(g);
  g.connect(musicDry);
  sub.start(t);
  bite.start(t);
  sub.stop(t + dur + 0.03);
  bite.stop(t + dur + 0.03);
  sub.onended = () => { sub.disconnect(); bite.disconnect(); bg.disconnect(); lp.disconnect(); g.disconnect(); };
}

function voiceChord(notes: number[], t: number, dur: number, vol: number): void {
  if (!ctx || !musicDry) return;
  t = Math.max(t, ctx.currentTime);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(2100, t);
  lp.frequency.exponentialRampToValueAtTime(1100, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
  lp.connect(g).connect(musicDry);
  if (musicFx) {
    const send = ctx.createGain();
    send.gain.value = 0.25;
    g.connect(send).connect(musicFx);
    setTimeout(() => { try { send.disconnect(); } catch { /* ignore */ } }, (dur + 0.5) * 1000);
  }
  const per = 1 / Math.max(1, notes.length);
  const oscs: OscillatorNode[] = [];
  for (let i = 0; i < notes.length; i++) {
    const o = ctx.createOscillator();
    o.type = i === 0 ? 'triangle' : 'sawtooth';
    o.frequency.setValueAtTime(hz(notes[i]), t);
    const og = ctx.createGain();
    og.gain.value = per * (i === 0 ? 1.0 : 0.42);
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.05);
    o.onended = () => { o.disconnect(); og.disconnect(); };
    oscs.push(o);
  }
  const last = oscs[oscs.length - 1];
  if (last) {
    const prev = last.onended;
    last.onended = (ev) => { if (prev) prev.call(last, ev); lp.disconnect(); g.disconnect(); };
  }
}

function scheduleDrums(style: DrumStyle, inBar: number, bar: number, t: number, k: number): void {
  if (!musicDry) return;
  const bus = musicDry;
  const kick = (v: number) => {
    tone('sine', 165, 42, t, 0.13, v * k, bus, 0.002);
    tone('triangle', 95, 45, t, 0.04, v * 0.35 * k, bus, 0.001);
  };
  const snare = (v: number) => {
    noise(t, 0.11, v * k, 1900, 1200, 'bandpass', 0.85, bus);
    tone('triangle', 195, 118, t, 0.065, v * 0.7 * k, bus, 0.002);
  };
  const hat = (v: number, open = false) => {
    noise(t, open ? 0.13 : 0.028, v * k, 8500, 7500, 'highpass', 0.8, bus);
  };
  const tom = (f0: number, v: number) => tone('sine', f0, f0 * 0.62, t, 0.12, v * k, bus, 0.002);

  // Every 4th bar (last 4 sixteenths): playful arcade tom/snare fill!
  if (bar % 4 === 3 && inBar >= 12) {
    if (inBar === 12) snare(0.24);
    if (inBar === 13) tom(230, 0.28);
    if (inBar === 14) tom(185, 0.3);
    if (inBar === 15) snare(0.32);
    return;
  }

  switch (style) {
    case 'circuit':
      if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 14) kick(inBar % 8 === 0 ? 0.48 : 0.32);
      if (inBar === 4 || inBar === 12) snare(0.26);
      if (inBar % 2 === 0) hat(inBar % 4 === 2 ? 0.09 : 0.055, inBar === 10);
      break;
    case 'winter':
      if (inBar === 0 || inBar === 10) kick(0.36);
      if (inBar === 4 || inBar === 12) noise(t, 0.11, 0.14 * k, 3600, 2200, 'bandpass', 0.9, bus);
      if (inBar % 2 === 0) hat(inBar % 4 === 2 ? 0.07 : 0.04);
      break;
    case 'fiesta':
      if (inBar === 0 || inBar === 4 || inBar === 8 || inBar === 12 || inBar === 14) kick(0.46);
      if (inBar === 4 || inBar === 12) snare(0.27);
      if (inBar === 3 || inBar === 7 || inBar === 11) tom(240, 0.18);
      if (inBar % 2 === 1) hat(0.085);
      break;
    case 'rockabilly':
      if (inBar === 0 || inBar === 8 || inBar === 10) kick(0.42);
      if (inBar === 4 || inBar === 12) snare(0.28);
      if (inBar % 2 === 0) hat(inBar % 4 === 2 ? 0.095 : 0.05, inBar === 14);
      break;
    case 'tokyo':
      if (inBar === 0 || inBar === 3 || inBar === 8 || inBar === 11) kick(0.44);
      if (inBar === 4 || inBar === 12) snare(0.26);
      if (inBar === 7 || inBar === 15) snare(0.1);
      hat(inBar % 2 === 0 ? 0.075 : 0.035, inBar === 14);
      break;
    case 'funk':
      if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 10) kick(0.48);
      if (inBar === 4 || inBar === 12) snare(0.28);
      if (inBar === 9 || inBar === 15) snare(0.11);
      hat(inBar % 2 === 0 ? 0.08 : 0.04, inBar === 6);
      break;
    case 'party':
      if (inBar === 0 || inBar === 8) kick(0.44);
      if (inBar === 4 || inBar === 12) snare(0.24);
      if (inBar % 2 === 0) hat(0.075, inBar === 14);
      break;
    case 'lounge':
      if (inBar === 0 || inBar === 10) kick(0.32);
      if (inBar === 4 || inBar === 12) noise(t, 0.09, 0.11 * k, 3200, 1800, 'bandpass', 1.0, bus);
      if (inBar % 2 === 0) hat(0.045);
      break;
  }

  // Final lap: crisp 16th-note shaker drive!
  if (tempoMult > 1.05 && inBar % 2 === 1) {
    noise(t, 0.022, 0.065 * k, 9500, 8500, 'highpass', 0.9, bus);
  }
}

function scheduleStep(tune: Tune, i: number, t: number, sd: number): void {
  if (!musicDry) return;
  const bar = Math.floor(i / STEPS_PER_BAR);
  const inBar = i % STEPS_PER_BAR;
  const ci = bar % tune.roots.length;
  const shift = tempoMult > 1.05 ? 1 : 0; // final lap: energetic +1 semitone key lift
  const root = tune.roots[ci] + shift;
  const k = tune.gain;

  // Apply gentle swing delay to odd 16th notes.
  const tNote = inBar % 2 === 1 ? t + sd * tune.swing : t;

  // 1. Slap / walking bass
  const b = tune.bass[inBar];
  if (b >= 0) {
    let bSteps = 1;
    while (bSteps < 4 && tune.bass[(inBar + bSteps) % STEPS_PER_BAR] < 0) bSteps++;
    voiceBass(hz(root + b), tNote, sd * Math.min(2.6, bSteps * 0.92), tune.bassVol * k);
  }

  // 2. Chord comping (warm filtered Rhodes / electric piano stabs)
  const cmp = tune.comp[inBar];
  if (cmp > 0) {
    const ch = tune.chords[ci];
    const voiced = ch.map((iv) => root + 12 + iv);
    const dur = cmp === 2 ? sd * 3.2 : sd * 1.25;
    voiceChord(voiced, tNote, dur, tune.compVol * k);
  }

  // 3. Lead melody with true multi-step sustain support
  const phrase = tune.melody[Math.floor(bar / 2) % tune.melody.length];
  const pIdx = (bar % 2) * STEPS_PER_BAR + inBar;
  const m = phrase[pIdx];
  if (m > -90) {
    let hold = 1;
    while (pIdx + hold < phrase.length && phrase[pIdx + hold] === H) hold++;
    const n = tune.baseMidi + m + shift;
    voiceLead(tune.lead, hz(n), tNote, sd * (hold * 0.94 + 0.12), tune.leadVol * k, tune.bell);
  }

  // 4. Layered groove drums + bar-4 fills
  scheduleDrums(tune.drums, inBar, bar, tNote, k);
}

function musicTick(): void {
  if (!ctx || !musicOn || !musicDry) return;
  const tune = TUNES[tuneIdx];
  const bars = tune.melody.length * 2;
  const total = bars * STEPS_PER_BAR;
  const now = ctx.currentTime;
  const ahead = typeof document !== 'undefined' && document.hidden ? 1.2 : 0.26;
  let sd = stepDur(tune);
  if (nextStepTime < now - 0.1) {
    const missed = Math.ceil((now - nextStepTime) / sd);
    stepIdx = (stepIdx + missed) % total;
    nextStepTime += missed * sd;
  }
  let guard = 32;
  while (nextStepTime < now + ahead && guard-- > 0) {
    sd = stepDur(tune);
    if (nextStepTime >= now) scheduleStep(tune, stepIdx, nextStepTime, sd);
    nextStepTime += sd;
    stepIdx = (stepIdx + 1) % total;
  }
}

function startMusic(): void {
  if (!ctx || !musicBus || musicTimer !== null) return;
  const sess = ctx.createGain();
  sess.gain.value = 1;
  sess.connect(musicBus);

  const dry = ctx.createGain();
  dry.gain.value = 1;
  dry.connect(sess);

  // Warm tempo-friendly slapback echo bus for melodic richness & spatial polish.
  const fxIn = ctx.createGain();
  fxIn.gain.value = 1;
  const dly = ctx.createDelay(0.6);
  dly.delayTime.value = 0.21;
  const dlyLP = ctx.createBiquadFilter();
  dlyLP.type = 'lowpass';
  dlyLP.frequency.value = 2300;
  const fb = ctx.createGain();
  fb.gain.value = 0.22;
  const wet = ctx.createGain();
  wet.gain.value = 0.24;

  fxIn.connect(dly).connect(dlyLP).connect(wet).connect(sess);
  dlyLP.connect(fb).connect(dly);

  musicSess = sess;
  musicDry = dry;
  musicFx = fxIn;
  musicCleanup = () => {
    [fxIn, dly, dlyLP, fb, wet, dry, sess].forEach((n) => { try { n.disconnect(); } catch { /* ignore */ } });
  };
  nextStepTime = ctx.currentTime + 0.08;
  stepIdx = 0;
  musicTick();
  musicTimer = setInterval(musicTick, MUSIC_TICK_MS);
}

function stopMusic(): void {
  if (musicTimer !== null) { clearInterval(musicTimer); musicTimer = null; }
  const s = musicSess;
  const clean = musicCleanup;
  musicSess = null;
  musicDry = null;
  musicFx = null;
  musicCleanup = null;
  if (s && ctx) {
    s.gain.setTargetAtTime(0, ctx.currentTime, 0.025);
    setTimeout(() => { if (clean) clean(); }, 1200);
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
