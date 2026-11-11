// Settings panel: volumes, effects, and touch assists. Only talks to prefs; the lead wires prefs to audio and rendering.

import './settings.css';
import { calibrateTilt, enableTilt } from '../game/input';
import { onPrefs, prefs, setPref, type Prefs } from '../game/prefs';

type NumKey = 'master' | 'music' | 'sfx' | 'tiltSens';
type BoolKey = 'shake' | 'speedFx' | 'autoDrift' | 'tilt';

const SLIDERS: { key: NumKey; label: string; min: number; max: number; step: number; touch?: boolean }[] = [
  { key: 'master', label: 'Master volume', min: 0, max: 1, step: 0.05 },
  { key: 'music', label: 'Music', min: 0, max: 1, step: 0.05 },
  { key: 'sfx', label: 'Sound effects', min: 0, max: 1, step: 0.05 },
];

const TOGGLES: { key: BoolKey; label: string; hint?: string }[] = [
  { key: 'shake', label: 'Camera shake' },
  { key: 'speedFx', label: 'Speed effects' },
];

const pct = (v: number) => Math.round(v * 100) + '%';

export function mountSettings(root: HTMLElement, opts: { touch?: boolean } = {}): () => void {
  const touch = !!opts.touch;
  const fs = !!document.fullscreenEnabled;
  const slider = (key: NumKey, label: string, min: number, max: number, step: number) => `
    <div class="srow">
      <span class="label">${label}</span>
      <input type="range" class="sl" data-s="${key}" min="${min}" max="${max}" step="${step}" aria-label="${label}">
      <output data-o="${key}"></output>
    </div>`;
  const toggle = (key: string, label: string, extra = '') => `
    <div class="srow">
      <span class="label">${label}</span>
      <button type="button" class="pill tg" data-t="${key}" aria-pressed="false"></button>${extra}
    </div>`;

  root.innerHTML = `
    <div class="settings">
      ${SLIDERS.map((s) => slider(s.key, s.label, s.min, s.max, s.step)).join('')}
      ${TOGGLES.map((t) => toggle(t.key, t.label)).join('')}
      ${
        touch
          ? `
        <div class="shead label">Touch</div>
        ${toggle('autoDrift', 'Auto-drift')}
        ${toggle('tilt', 'Tilt steering')}
        <div class="srow tiltonly">
          <span class="label">Tilt strength</span>
          <input type="range" class="sl" data-s="tiltSens" min="0.5" max="2" step="0.1" aria-label="Tilt strength">
          <output data-o="tiltSens"></output>
        </div>
        <div class="srow tiltonly">
          <span class="label">Centre</span>
          <button type="button" class="pill" data-cal>Calibrate</button>
        </div>
        <div class="srow">
          <span class="label">Steering side</span>
          <span class="seg">
            <button type="button" class="pill" data-side="left">Left</button>
            <button type="button" class="pill" data-side="right">Right</button>
          </span>
        </div>`
          : ''
      }
      ${fs ? `<div class="srow"><span class="label">Fullscreen</span><button type="button" class="pill" data-fs></button></div>` : ''}
      <div class="snote err" role="status"></div>
    </div>`;

  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const note = q('.snote')!;
  let noteTimer = 0;
  const say = (msg: string) => {
    note.textContent = msg;
    clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => (note.textContent = ''), 3500);
  };

  const sync = (p: Prefs) => {
    for (const el of root.querySelectorAll<HTMLInputElement>('input[data-s]')) {
      const k = el.dataset.s as NumKey;
      if (document.activeElement !== el || +el.value !== p[k]) el.value = String(p[k]);
      const o = q<HTMLOutputElement>(`[data-o="${k}"]`)!;
      o.textContent = k === 'tiltSens' ? p[k].toFixed(1) + 'x' : pct(p[k]);
    }
    for (const el of root.querySelectorAll<HTMLButtonElement>('[data-t]')) {
      const on = p[el.dataset.t as BoolKey];
      el.classList.toggle('on', on);
      el.textContent = on ? 'On' : 'Off';
      el.setAttribute('aria-pressed', String(on));
    }
    for (const el of root.querySelectorAll<HTMLButtonElement>('[data-side]')) el.classList.toggle('on', el.dataset.side === p.steerSide);
    root.querySelector('.settings')!.classList.toggle('tilt-off', !p.tilt);
  };

  const syncFs = () => {
    const b = q<HTMLButtonElement>('[data-fs]');
    if (!b) return;
    const on = !!document.fullscreenElement;
    b.classList.toggle('on', on);
    b.textContent = on ? 'On' : 'Off';
  };

  const onInput = (e: Event) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset?.s) setPref(el.dataset.s as NumKey, +el.value);
  };
  const onClick = async (e: Event) => {
    const el = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!el || !root.contains(el)) return;
    const t = el.dataset.t as BoolKey | undefined;
    if (t === 'tilt') {
      if (prefs.tilt) return setPref('tilt', false);
      const ok = await enableTilt();
      if (ok) setPref('tilt', true);
      else {
        setPref('tilt', false);
        sync(prefs);
        say('Tilt steering is not available on this device.');
      }
    } else if (t) setPref(t, !prefs[t]);
    else if (el.dataset.side) setPref('steerSide', el.dataset.side as Prefs['steerSide']);
    else if (el.hasAttribute('data-cal')) {
      calibrateTilt();
      say('Centred. Hold the phone the way you like to play.');
    } else if (el.hasAttribute('data-fs')) {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          screen.orientation?.unlock?.();
        } else {
          await document.documentElement.requestFullscreen();
          if (touch) await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {});
        }
      } catch {
        say('Fullscreen is not available here.');
      }
    }
  };

  root.addEventListener('input', onInput);
  root.addEventListener('click', onClick);
  document.addEventListener('fullscreenchange', syncFs);
  const off = onPrefs(sync);
  sync(prefs);
  syncFs();

  return () => {
    off();
    clearTimeout(noteTimer);
    root.removeEventListener('input', onInput);
    root.removeEventListener('click', onClick);
    document.removeEventListener('fullscreenchange', syncFs);
    root.innerHTML = '';
  };
}
