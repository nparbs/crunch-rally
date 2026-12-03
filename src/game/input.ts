// Keyboard, gamepad and touch, merged into one Input each frame.
// Phones get drag-to-steer on the left half, and gas, brake, drift, item and ability buttons on the right.
// A thumb can slide between GAS, DRIFT and BRAKE without lifting. Holding DRIFT also gives gas.

import type { Input } from '../sim/kart';
import '../ui/settings.css'; // the mirrored touch layout lives there
import { onPrefs, prefs } from './prefs';

export interface Controls extends Input {
  item: boolean; // pressed this frame
  itemHeld: boolean; // item key/button is down (also true on the frame it was pressed)
  itemUp: boolean; // item key/button was released this frame
  lookBack: boolean; // held
  ability: boolean;
  boostTap: boolean; // CTR chain boost tap while drifting
  emote: number; // -1 or an emote index pressed this frame
  pause: boolean;
}

const keys = new Set<string>();
const pressed = new Set<string>();
const released = new Set<string>();
const ITEM_KEYS = ['KeyE', 'KeyJ', 'KeyX', 'ControlLeft', 'Enter'];
if (typeof window !== 'undefined') {
  addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    if (!keys.has(e.code)) pressed.add(e.code);
    keys.add(e.code);
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && document.body.classList.contains('racing')) e.preventDefault();
  });
  addEventListener('keyup', (e) => {
    if (keys.delete(e.code)) released.add(e.code);
  });
  addEventListener('blur', () => {
    for (const c of keys) released.add(c);
    keys.clear();
  });
}

const touch = { steer: 0, steerActive: false, gas: false, drift: false, brake: false, item: false, itemHeld: false, itemUp: false, ability: false, back: false, chain: false, used: false };
/** Which pedal button each finger is on, by pointer id. */
const pedalFingers = new Map<number, Pedal>();
type Pedal = 'gas' | 'drift' | 'brake';
function syncPedals(): void {
  const on = new Set(pedalFingers.values());
  touch.gas = on.has('gas');
  touch.drift = on.has('drift');
  touch.brake = on.has('brake');
}
let padPrev: boolean[] = [];
let lastRead = 0;

// ---- Haptics ----------------------------------------------------------------------------------

/** Vibrate if the device can. Never throws. */
export function buzz(ms: number | number[]): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* ignore */
  }
}

// ---- Auto-drift assist ------------------------------------------------------------------------

export interface AutoDriftState {
  t: number; // seconds steering has been held hard in `dir`
  on: boolean;
  dir: number; // -1, 0, 1
}
export const AUTO_DRIFT = { engage: 0.75, release: 0.25, hold: 0.2 };
export const newAutoDrift = (): AutoDriftState => ({ t: 0, on: false, dir: 0 });

/**
 * Advance the auto-drift assist by `dt` and return the drift input to send.
 * Engages after steering is held hard (|steer| > 0.75) with gas for 0.2 s, in one direction. Stays on
 * until steering eases (|steer| < 0.25), flips direction, or gas is released. The false-to-true edge is
 * the kart's hop; the drift itself starts when it lands. Letting go fires the boost. Mutates `s`.
 */
export function stepAutoDrift(s: AutoDriftState, steer: number, gas: boolean, dt: number): boolean {
  const a = Math.abs(steer);
  const dir = Math.sign(steer);
  if (!gas) {
    s.t = 0; s.on = false; s.dir = 0;
    return false;
  }
  if (s.on) {
    if (a < AUTO_DRIFT.release || dir !== s.dir) {
      s.on = false; s.t = 0; s.dir = 0;
      return false;
    }
    return true;
  }
  if (a > AUTO_DRIFT.engage) {
    if (dir !== s.dir) { s.dir = dir; s.t = 0; }
    s.t += dt;
    if (s.t >= AUTO_DRIFT.hold) { s.on = true; return true; }
  } else {
    s.t = 0; s.dir = 0;
  }
  return false;
}
const autoDrift = newAutoDrift();

// ---- Tilt steering ----------------------------------------------------------------------------

const TILT = { dead: 3, full: 25 }; // degrees
let tiltRaw = 0;
let tiltOffset = 0;
let tiltSeen = false;
let tiltAuto = true; // calibrate on the next reading (after enabling or rotating the phone)
let tiltListening = false;

function wrap180(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

function onOrient(e: DeviceOrientationEvent): void {
  if (e.beta == null || e.gamma == null) return;
  const angle = ((screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) + 360) % 360;
  // Portrait: roll is gamma. Landscape: the phone is a wheel, so roll is beta (sign flips with the side).
  tiltRaw = angle === 90 ? -e.beta : angle === 270 ? e.beta : angle === 180 ? -e.gamma : e.gamma;
  tiltSeen = true;
  if (tiltAuto) {
    tiltOffset = tiltRaw;
    tiltAuto = false;
  }
}

function listenTilt(): void {
  if (tiltListening) return;
  tiltListening = true;
  addEventListener('deviceorientation', onOrient);
  try {
    screen.orientation?.addEventListener('change', () => (tiltAuto = true));
  } catch {
    /* ignore */
  }
  addEventListener('orientationchange', () => (tiltAuto = true));
}

type OrientCtor = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };

/** Ask for motion access (iOS needs a user gesture) and start listening. Returns false if unsupported or denied. */
export async function enableTilt(): Promise<boolean> {
  try {
    const D = (window as { DeviceOrientationEvent?: OrientCtor }).DeviceOrientationEvent;
    if (!D) return false;
    if (typeof D.requestPermission === 'function' && (await D.requestPermission()) !== 'granted') return false;
    listenTilt();
    tiltAuto = true;
    return true;
  } catch {
    return false;
  }
}

/** Make the phone's current angle the centre. */
export function calibrateTilt(): void {
  if (tiltSeen) tiltOffset = tiltRaw;
  else tiltAuto = true;
}

function tiltSteer(): number {
  if (!tiltSeen) return 0;
  const d = wrap180(tiltRaw - tiltOffset);
  const a = Math.abs(d);
  if (a < TILT.dead) return 0;
  return Math.sign(d) * Math.min(1, ((a - TILT.dead) / (TILT.full - TILT.dead)) * prefs.tiltSens);
}

// Saved tilt: start listening again (Android needs no gesture; iOS gets re-asked on the first touch).
if (typeof window !== 'undefined') {
  if (prefs.tilt && !(window as { DeviceOrientationEvent?: OrientCtor }).DeviceOrientationEvent?.requestPermission) listenTilt();
  onPrefs((p) => {
    if (p.tilt) listenTilt();
  });
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches || touch.used;

export function readControls(): Controls {
  const k = (...c: string[]) => c.some((x) => keys.has(x));
  const p = (...c: string[]) => c.some((x) => pressed.has(x));
  let throttle = (k('ArrowUp', 'KeyW') ? 1 : 0) - (k('ArrowDown', 'KeyS') ? 1 : 0);
  let steer = (k('ArrowRight', 'KeyD') ? 1 : 0) - (k('ArrowLeft', 'KeyA') ? 1 : 0);
  let drift = k('Space', 'ShiftLeft', 'ShiftRight', 'KeyK');
  let boostTap = p('KeyF') || (k('Space', 'KeyK') && p('ShiftLeft', 'ShiftRight')) || (k('ShiftLeft', 'ShiftRight') && p('Space', 'KeyK'));
  let item = p(...ITEM_KEYS);
  let itemHeld = k(...ITEM_KEYS);
  let itemUp = ITEM_KEYS.some((c) => released.has(c));
  let lookBack = k('KeyB', 'KeyR');
  const now = performance.now();
  const dt = Math.min(0.1, Math.max(0, (now - (lastRead || now)) / 1000));
  lastRead = now;
  let ability = p('KeyQ', 'KeyL', 'KeyC');
  let emote = -1;
  for (let i = 1; i <= 8; i++) if (p('Digit' + i)) emote = i - 1;
  const pause = p('Escape', 'KeyP');

  // Gamepad (standard mapping).
  const gp = navigator.getGamepads?.().find((g) => g && g.mapping === 'standard');
  if (gp) {
    const b = (i: number) => !!gp.buttons[i]?.pressed;
    const was = (i: number) => !!padPrev[i];
    const ax = gp.axes[0] ?? 0;
    if (Math.abs(ax) > 0.15) steer = Math.sign(ax) * (Math.abs(ax) - 0.15) / 0.85;
    if (b(14)) steer = -1;
    if (b(15)) steer = 1;
    const gas = Math.max(b(0) ? 1 : 0, gp.buttons[7]?.value ?? 0);
    const brake = Math.max(b(1) ? 1 : 0, gp.buttons[6]?.value ?? 0);
    if (gas || brake) throttle = gas - brake;
    drift = drift || b(5) || b(4);
    if (b(4) && !was(4) && b(5)) boostTap = true;
    if (b(2) && !was(2)) item = true;
    itemHeld = itemHeld || b(2);
    if (!b(2) && was(2)) itemUp = true;
    lookBack = lookBack || b(10) || b(11);
    if (b(3) && !was(3)) ability = true;
    padPrev = gp.buttons.map((x) => x.pressed);
  }

  if (touch.used) {
    if (!keys.size) {
      throttle = touch.brake ? -1 : touch.gas || touch.drift ? 1 : 0;
      steer = touch.steerActive ? touch.steer : prefs.tilt ? tiltSteer() : 0;
    }
    drift = drift || touch.drift;
    if (prefs.autoDrift) {
      const auto = stepAutoDrift(autoDrift, steer, throttle > 0, dt);
      drift = drift || auto;
    } else if (autoDrift.on || autoDrift.t) Object.assign(autoDrift, newAutoDrift());
    item = item || touch.item;
    itemHeld = itemHeld || touch.itemHeld || touch.item;
    itemUp = itemUp || touch.itemUp;
    ability = ability || touch.ability;
    boostTap = boostTap || touch.chain;
    lookBack = lookBack || touch.back;
    touch.item = touch.ability = touch.itemUp = touch.chain = false;
  }
  pressed.clear();
  released.clear();
  return { throttle, steer: Math.max(-1, Math.min(1, steer)), drift, boostTap, item, itemHeld, itemUp, lookBack, ability, emote, pause };
}

/** Build the on-screen controls inside `root`. */
let unsubSide: (() => void) | null = null;
export function mountTouch(root: HTMLElement): void {
  releaseTouch();
  unsubSide?.();
  root.classList.toggle('steer-right', prefs.steerSide === 'right');
  unsubSide = onPrefs((p) => root.classList.toggle('steer-right', p.steerSide === 'right'));
  // iOS forgets motion permission between visits; ask again from the first touch.
  root.addEventListener('pointerdown', () => {
    if (prefs.tilt && !tiltListening) void enableTilt();
  });
  root.innerHTML = `
    <div class="steer-zone"><div class="steer-base"><div class="steer-knob"></div></div></div>
    <div class="tbtns">
      <button class="tb tb-ability" data-b="ability">★</button>
      <button class="tb tb-item" data-b="item">ITEM</button>
      <button class="tb tb-brake" data-p="brake">BRAKE</button>
      <button class="tb tb-drift" data-p="drift">DRIFT</button>
      <button class="tb tb-gas" data-p="gas">GAS</button>
    </div>
    <button class="tb tb-chain" data-b="chain">TURBO!</button>
    <button class="tb tb-back">REAR</button>`;
  const zone = root.querySelector<HTMLElement>('.steer-zone')!;
  const base = root.querySelector<HTMLElement>('.steer-base')!;
  const knob = root.querySelector<HTMLElement>('.steer-knob')!;
  let steerId = -1, startX = 0;
  const RANGE = 55;
  zone.addEventListener('pointerdown', (e) => {
    touch.used = true;
    touch.steerActive = true;
    steerId = e.pointerId;
    startX = e.clientX;
    zone.setPointerCapture(e.pointerId);
    base.style.left = `${e.clientX - zone.getBoundingClientRect().left}px`;
    base.style.top = `${e.clientY - zone.getBoundingClientRect().top}px`;
    base.classList.add('on');
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== steerId) return;
    const d = Math.max(-RANGE, Math.min(RANGE, e.clientX - startX));
    touch.steer = d / RANGE;
    knob.style.transform = `translateX(${d}px)`;
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== steerId) return;
    steerId = -1;
    touch.steer = 0;
    touch.steerActive = false;
    knob.style.transform = '';
    base.classList.remove('on');
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);

  // Item, ability, and drift chain: one press each.
  for (const btn of root.querySelectorAll<HTMLButtonElement>('.tb[data-b]')) {
    const which = btn.dataset.b as 'item' | 'ability' | 'chain';
    btn.addEventListener('pointerdown', (e) => {
      touch.used = true;
      touch[which] = true;
      if (which === 'item') touch.itemHeld = true;
      btn.classList.add('down');
      e.preventDefault();
    });
    const up = () => {
      btn.classList.remove('down');
      if (which === 'item' && touch.itemHeld) {
        touch.itemHeld = false;
        touch.itemUp = true;
      }
    };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Rear view: held, on the steering side where the other thumb rests.
  const rear = root.querySelector<HTMLButtonElement>('.tb-back')!;
  rear.addEventListener('pointerdown', (e) => {
    touch.used = true;
    touch.back = true;
    rear.setPointerCapture(e.pointerId);
    rear.classList.add('down');
    e.preventDefault();
  });
  const rearUp = () => {
    touch.back = false;
    rear.classList.remove('down');
  };
  rear.addEventListener('pointerup', rearUp);
  rear.addEventListener('pointercancel', rearUp);
  rear.addEventListener('contextmenu', (e) => e.preventDefault());

  // Pedals: a finger holds whichever pedal it's over, and can slide from one to another.
  const pedals = [...root.querySelectorAll<HTMLButtonElement>('.tb[data-p]')];
  const pedalAt = (x: number, y: number): Pedal | null => {
    for (const b of pedals) {
      const r = b.getBoundingClientRect();
      if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6) return b.dataset.p as Pedal;
    }
    return null;
  };
  const show = () => {
    const on = new Set(pedalFingers.values());
    for (const b of pedals) b.classList.toggle('down', on.has(b.dataset.p as Pedal));
  };
  const box = root.querySelector<HTMLElement>('.tbtns')!;
  for (const b of pedals) {
    b.addEventListener('pointerdown', (e) => {
      touch.used = true;
      b.releasePointerCapture?.(e.pointerId);
      box.setPointerCapture(e.pointerId);
      pedalFingers.set(e.pointerId, b.dataset.p as Pedal);
      syncPedals();
      show();
      e.preventDefault();
    });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  box.addEventListener('pointermove', (e) => {
    if (!pedalFingers.has(e.pointerId)) return;
    const p = pedalAt(e.clientX, e.clientY);
    if (p && p !== pedalFingers.get(e.pointerId)) {
      pedalFingers.set(e.pointerId, p);
      syncPedals();
      show();
    }
  });
  const lift = (e: PointerEvent) => {
    if (!pedalFingers.delete(e.pointerId)) return;
    syncPedals();
    show();
  };
  box.addEventListener('pointerup', lift);
  box.addEventListener('pointercancel', lift);
}

/** Let go of every touch pedal (e.g. when the race screen closes). */
export function releaseTouch(): void {
  pedalFingers.clear();
  syncPedals();
  touch.steer = 0;
  touch.steerActive = false;
  touch.itemHeld = false;
  touch.back = false;
  Object.assign(autoDrift, newAutoDrift());
}
