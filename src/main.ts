// Crunch Rally: screens, the race loop and the HUD.

import '@fontsource/lilita-one/400.css';
import './ui/style.css';
import { sfx, type SfxName } from './audio/sfx';
import { RaceClient, type ClientEvent } from './game/raceClient';
import { buzz, isTouch, mountTouch, readControls } from './game/input';
import { GhostRecorder, ghostAt, parseGhost, type Ghost } from './game/ghost';
import { Hints, type HintId } from './game/hints';
import { MEDALS, MEDAL_ICON, MEDAL_TIMES, TRIAL_LAPS, medalFor, nextMedal } from './game/medals';
import { Records } from './game/records';
import { SPEED_LABEL, boardConditions, dailyBoard, dailyFor, dailyKey, trackBoard, untilNextDaily, type Daily } from './game/daily';
import { getBoard, getGhost, sendRun, type BoardView, type SendResult } from './game/online';
import { onPrefs, prefs } from './game/prefs';
import { LocalLink, WsLink, hello, savedSession, type Link } from './net/link';
import { EMOTES, type PlayerInfo, type RoomSettings, type ServerMsg } from './net/protocol';
import { mountSettings } from './ui/settings';
import { World, TIER_COLORS } from './render/world';
import { ABILITIES, CHARACTERS, charById } from './sim/characters';
import { ITEMS, type ItemId } from './sim/items';
import { DRIFT_TIERS, SPEED_CLASSES, type SpeedClass } from './sim/kart';
import { BATTLE_DURATION, HOLDABLE, type RaceMode, type Result, type Resume } from './sim/race';
import { CPU_LEVELS, type CpuLevel } from './sim/bot';
import { ARENAS, TRACKS, trackById, type TrackDef } from './sim/tracks';

declare const __APP_VERSION__: string;

// ---- Saved profile --------------------------------------------------------------------------

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem('crunch.' + k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem('crunch.' + k, v);
    } catch {
      /* private mode */
    }
  },
};
const profile = {
  name: store.get('name') ?? '',
  char: charById(store.get('char') ?? CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)].id).id,
};

const records = new Records();
const hints = new Hints();

// ---- State ------------------------------------------------------------------------------------

const ui = document.getElementById('ui')!;
const world = new World(document.getElementById('view') as HTMLCanvasElement);
let link: Link | null = null;
let room: Extract<ServerMsg, { t: 'room' }> | null = null;
let rc: RaceClient | null = null;
let screen: 'title' | 'lobby' | 'race' = 'title';
let paused = false;
let results: Result[] | null = null;
let titleError = '';
let podiumOn = false; // the podium scene is showing instead of the race
let podiumTimer: ReturnType<typeof setTimeout> | null = null;

/** Which tune plays on which track or mode. */
const TUNE: Record<string, number> = { picnic: 0, freezer: 1, nacho: 2, sushi: 4, diner: 5, battle: 6 };

// Saved settings drive the sound levels and the camera effects.
function applyPrefs(): void {
  sfx.setVolume(prefs.master);
  sfx.setMusicVolume(prefs.music);
  sfx.setSfxVolume(prefs.sfx);
  world.shakeScale = prefs.shake ? 1 : 0;
  world.speedFx = prefs.speedFx;
}
applyPrefs();
onPrefs(applyPrefs);

function openSettings(): void {
  if (ui.querySelector('.overlay.set')) return;
  const el = document.createElement('div');
  el.className = 'overlay set';
  el.innerHTML = `<div class="panel"><h2>Settings</h2><div class="set-body"></div>
    <div class="lobby-actions"><button class="btn go" id="setdone">Done</button></div></div>`;
  ui.appendChild(el);
  const off = mountSettings(el.querySelector<HTMLElement>('.set-body')!, { touch: isTouch() });
  el.querySelector<HTMLButtonElement>('#setdone')!.onclick = () => {
    off();
    el.remove();
  };
}

/** A banner while an online room's connection is being won back. */
function netBanner(on: boolean): void {
  let el = document.getElementById('net');
  if (!on) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'net';
    el.textContent = 'Connection lost. Reconnecting…';
    document.body.appendChild(el);
  }
}

const ITEM_SVG: Record<ItemId, string> = {
  jawbreaker: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#e8443a" stroke="#2a1a10" stroke-width="4"/><path d="M12 24Q32 14 52 24" fill="none" stroke="#ffd23f" stroke-width="5"/><path d="M10 35Q32 45 54 35" fill="none" stroke="#fff" stroke-width="5"/><circle cx="24" cy="22" r="4" fill="#fff" opacity=".6"/></svg>`,
  taffy: `<svg viewBox="0 0 64 64"><g transform="rotate(-25 32 32)"><polygon points="6,22 18,32 6,42" fill="#ff7fb5" stroke="#2a1a10" stroke-width="3"/><polygon points="58,22 46,32 58,42" fill="#ff7fb5" stroke="#2a1a10" stroke-width="3"/><rect x="15" y="21" width="34" height="22" rx="10" fill="#ff7fb5" stroke="#2a1a10" stroke-width="3.5"/><line x1="25" y1="22" x2="25" y2="42" stroke="#fff" stroke-width="4"/><line x1="39" y1="22" x2="39" y2="42" stroke="#fff" stroke-width="4"/></g></svg>`,
  butter: `<svg viewBox="0 0 64 64"><ellipse cx="32" cy="42" rx="26" ry="12" fill="#3a7bd5" stroke="#2a1a10" stroke-width="3.5"/><rect x="18" y="20" width="28" height="20" rx="4" fill="#ffd84a" stroke="#2a1a10" stroke-width="3.5"/><rect x="20" y="22" width="24" height="6" rx="2" fill="#ffee9a"/></svg>`,
  espresso: `<svg viewBox="0 0 64 64"><ellipse cx="32" cy="48" rx="22" ry="7" fill="#fff" stroke="#2a1a10" stroke-width="3.5"/><path d="M16 24h28l-4 22H20z" fill="#fff" stroke="#2a1a10" stroke-width="3.5"/><ellipse cx="30" cy="24" rx="14" ry="4" fill="#4e2715" stroke="#2a1a10" stroke-width="3"/><path d="M44 27c7 0 7 12-2 12" fill="none" stroke="#2a1a10" stroke-width="4"/></svg>`,
  gum: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#ff8fc7" fill-opacity=".65" stroke="#2a1a10" stroke-width="3.5"/><circle cx="23" cy="22" r="6" fill="#fff" opacity=".8"/></svg>`,
  sugarCrash: `<svg viewBox="0 0 64 64"><line x1="32" y1="36" x2="32" y2="58" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="24" r="18" fill="#ff5fa8" stroke="#2a1a10" stroke-width="3.5"/><path d="M32 24a6 6 0 0 1 6 6 10 10 0 0 1-10 10 14 14 0 0 1-14-14" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>`,
};
const ITEM_ICON: Record<ItemId, string> = ITEM_SVG;

function trackMiniSvg(t: TrackDef): string {
  const pts = t.points;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const sc = 36 / Math.max(1, x1 - x0, z1 - z0);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const d = pts.map(([x, z], i) => `${i ? 'L' : 'M'}${(23 + (x - cx) * sc).toFixed(1)},${(17 + (z - cz) * sc).toFixed(1)}`).join(' ') + ' Z';
  return `<svg class="mini" viewBox="0 0 46 34"><path d="${d}" fill="none" stroke="#2a1a10" stroke-width="5.5" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff6e3" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
}

function trackBadge(t: TrackDef): string {
  const z = t.zones?.[0]?.kind;
  if (z === 'ice') return 'Ice Rink';
  if (z === 'belt') return 'Conveyor';
  if (z === 'griddle') return 'Hot Griddle';
  if (t.points.some((p) => p[5])) return 'Bridge';
  return 'Park Loop';
}
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ordinal = (n: number) => n + (['th', 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10] || 'th');
const fmtShort = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

document.body.classList.toggle('touchui', isTouch());
const unlockAudio = () => {
  sfx.unlock();
  if (screen !== 'race' && !podiumOn) sfx.music(true, 'title');
};
addEventListener('pointerdown', unlockAudio, { once: false });
addEventListener('keydown', unlockAudio);

// ---- Title screen ---------------------------------------------------------------------------

function showTitle(): void {
  runCtx = null;
  screen = 'title';
  rc = null;
  results = null;
  endPodium();
  sfx.stopRivals();
  document.body.classList.remove('racing');
  world.showPreview(profile.char);
  sfx.stopEngine();
  sfx.musicTempo(1);
  sfx.music(true, 'title');
  const code = new URLSearchParams(location.search).get('room') ?? '';
  ui.innerHTML = `
    <div class="screen title">
      <div class="title-left">
        <h1 class="logo">CRUNCH RALLY<small>snack-mascot kart racing</small></h1>
        <div class="panel">
          <p class="label">Pick your racer (${CHARACTERS.length} mascots)</p>
          <div class="chars">${CHARACTERS.map((c) => `<button class="char${c.id === profile.char ? ' on' : ''}" data-c="${c.id}"><span class="dot" style="background:${hex(c.color)}"></span>${esc(c.name)}</button>`).join('')}</div>
        </div>
        <div class="panel who"></div>
      </div>
      <div class="title-right">
        <div class="panel">
          <p class="label">Your name</p>
          <input class="field" id="name" maxlength="14" placeholder="Racer" value="${esc(profile.name)}" autocomplete="off" />
        </div>
        <div class="mode-grid">
          <button class="btn gp" id="gp">🏆 Grand Prix</button>
          <button class="btn go" id="solo">🏁 Single Race</button>
          <button class="btn" id="tt">⏱ Time Trial</button>
          <button class="btn battle" id="battle">🍒 Topping Battle</button>
        </div>
        <div class="mode-grid">
          <button class="btn daily" id="daily">📅 Daily Challenge</button>
          <button class="btn alt" id="boards">🏅 Leaderboards</button>
        </div>
        <button class="btn" id="create">🌐 Create Online Room</button>
        <div class="row"><input class="field code-in grow" id="code" maxlength="4" placeholder="CODE" value="${esc(code.toUpperCase())}" /><button class="btn alt" id="join">Join</button></div>
        <div class="err">${esc(titleError)}</div>
        <div class="panel keys">${isTouch() ? 'Drag on the left to steer. Hold <b>GAS</b> to drive (rev into the green zone on countdown!). Hold <b>DRIFT</b> while turning; tap <b>TURBO!</b> when sparks glow to chain boosts, or release for a mini-turbo.' : '<kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> / <kbd>WASD</kbd> drive · <kbd>Space</kbd> hop & drift · <kbd>Shift</kbd> / <kbd>F</kbd> chain boost while drifting · <kbd>E</kbd> item (hold to shield) · <kbd>Q</kbd> ability · <kbd>B</kbd> rear view'}</div>
        <div class="foot"><a href="#" id="settings">Settings</a> · v${__APP_VERSION__} · <a href="https://github.com/nparbs/crunch-rally" target="_blank" rel="noopener">source</a></div>
      </div>
    </div>`;
  titleError = '';
  renderWho();
  for (const b of ui.querySelectorAll<HTMLButtonElement>('.char')) {
    b.onclick = () => {
      profile.char = b.dataset.c!;
      store.set('char', profile.char);
      ui.querySelectorAll('.char').forEach((x) => x.classList.toggle('on', x === b));
      world.showPreview(profile.char);
      world.celebratePreview();
      renderWho();
      sfx.play('rev', { vol: 0.8 });
    };
  }
  const nameIn = ui.querySelector<HTMLInputElement>('#name')!;
  nameIn.oninput = () => {
    profile.name = nameIn.value;
    store.set('name', profile.name);
  };
  const name = () => profile.name.trim() || 'Racer';
  const startLocal = (preset: Partial<RoomSettings>) => {
    store.set('trial', preset.mode === 'trial' ? '1' : '0');
    const l = new LocalLink(name(), profile.char);
    connect(l);
    l.send({ t: 'settings', settings: { track: TRACKS[0].id, laps: 3, fill: true, cpu: 'normal', ...preset } });
    l.flush();
  };
  ui.querySelector<HTMLButtonElement>('#gp')!.onclick = () => startLocal({ cup: true, mode: 'cup', fill: true });
  ui.querySelector<HTMLButtonElement>('#solo')!.onclick = () => startLocal({ cup: false, mode: 'race', fill: true });
  ui.querySelector<HTMLButtonElement>('#tt')!.onclick = () => startLocal({ ...TRIAL_SETTINGS, mode: 'trial' });
  ui.querySelector<HTMLButtonElement>('#battle')!.onclick = () => startLocal({ track: ARENAS[0].id, mode: 'battle', cup: false, fill: true });
  ui.querySelector<HTMLButtonElement>('#daily')!.onclick = () => showBoards(dailyBoard(dailyKey()));
  ui.querySelector<HTMLButtonElement>('#boards')!.onclick = () => showBoards(trackBoard(TRACKS[0].id));
  ui.querySelector<HTMLButtonElement>('#create')!.onclick = () => connect(new WsLink(hello(name(), profile.char)));
  const codeIn = ui.querySelector<HTMLInputElement>('#code')!;
  const join = () => {
    const c = codeIn.value.trim().toUpperCase();
    if (c.length !== 4) return setTitleError('Room codes are 4 letters.');
    connect(new WsLink(hello(name(), profile.char, c)));
  };
  ui.querySelector<HTMLButtonElement>('#join')!.onclick = join;
  codeIn.onkeydown = (e) => e.key === 'Enter' && join();
  ui.querySelector<HTMLAnchorElement>('#settings')!.onclick = (e) => {
    e.preventDefault();
    openSettings();
  };
}

function setTitleError(msg: string): void {
  const el = ui.querySelector('.err');
  if (el) el.textContent = msg;
}

function renderWho(): void {
  const c = charById(profile.char);
  const ab = ABILITIES[c.ability];
  const bar = (label: string, v: number) => `<span>${label}</span><div class="bar"><i style="width:${v * 20}%"></i></div>`;
  ui.querySelector('.who')!.innerHTML = `
    <h2>${esc(c.name)}</h2><p class="snack">${esc(c.snack)}</p><p class="bio">${esc(c.bio)}</p>
    <div class="stats">${bar('Speed', c.speed)}${bar('Accel', c.accel)}${bar('Handling', c.handling)}${bar('Weight', c.weight)}</div>
    <div class="ability"><b>★ ${esc(ab.name)}</b><br>${esc(ab.text)}</div>`;
}

// ---- Connection and lobby -------------------------------------------------------------------

function connect(l: Link): void {
  link?.close();
  link = l;
  sfx.play('click');
  l.onMessage = onMessage;
  l.onStatus = (st) => {
    if (link !== l) return;
    netBanner(st === 'reconnecting');
    if (st === 'ok') sfx.play('reconnect');
  };
  l.onClose = (reason) => {
    if (link !== l) return;
    netBanner(false);
    link = null;
    room = null;
    titleError = reason;
    showTitle();
  };
  if (l instanceof LocalLink) l.flush();
}

function leave(): void {
  paused = false; // quitting from the pause menu must not leave the next solo room frozen
  netBanner(false);
  link?.close();
  link = null;
  room = null;
  history.replaceState(null, '', location.pathname);
  showTitle();
}

function onMessage(m: ServerMsg): void {
  switch (m.t) {
    case 'error':
      if (m.refresh) {
        titleError = m.msg;
        location.reload();
        return;
      }
      link?.close();
      link = null;
      titleError = m.msg;
      if (screen === 'title') setTitleError(m.msg);
      else showTitle();
      break;
    case 'room': {
      const first = !room;
      room = m;
      if (!link?.local && first) history.replaceState(null, '', `?room=${m.code}`);
      if (link?.local && first && store.get('trial') === '1') link.send({ t: 'settings', settings: { ...m.settings, ...TRIAL_SETTINGS } });
      // Back from a dropped connection to find the race already over: return to the lobby.
      const stale = screen === 'race' && !results && !m.players.find((p) => p.id === m.you)?.racing;
      if (stale) toLobby();
      else if (screen !== 'race') showLobby();
      break;
    }
    case 'race':
      startRace(m.track, m.laps, m.entrants, m.resume, { speed: m.speed, mirror: m.mirror, mode: m.mode });
      break;
    case 'snap':
      rc?.snapshot(m.s);
      break;
    case 'ev':
      rc?.event(m.e);
      break;
    case 'emote': {
      const p = room?.players.find((x) => x.id === m.id);
      feed(`${esc(p?.name ?? '?')}: ${EMOTES[m.e] ?? ''}`);
      break;
    }
  }
}

function showLobby(): void {
  if (!room || !link) return;
  screen = 'lobby';
  document.body.classList.remove('racing', 'drifting');
  if (!world.hasPreview) world.showPreview(myChar());
  sfx.musicTempo(1);
  sfx.music(true, 'title');
  const solo = link.local;
  const host = room.host === room.you;
  const s = room.settings;
  const inRace = room.phase === 'race';
  const mode: RaceMode = s.mode ?? (s.cup ? 'cup' : solo && !s.fill ? 'trial' : 'race');
  const cup = room.cup;
  const cupOn = mode === 'cup';
  const battleOn = mode === 'battle';
  const trialOn = mode === 'trial' || (solo && !s.fill && !battleOn);
  const speedClass: SpeedClass = s.speed ?? 'crispy';
  const mirrorOn = !!s.mirror && !battleOn;
  const midCup = cupOn && !!cup && cup.round > 0 && cup.round < cup.tracks.length;
  const myVote = room.players.find((p) => p.id === room!.you)?.vote ?? '';
  const votesFor = (id: string) => room!.players.filter((p) => p.vote === id && p.id !== room!.host).length;
  const canVote = !host && !cupOn && !battleOn;
  const trackLabel = battleOn
    ? 'Battle Arena (last racer with toppings standing wins!)'
    : trialOn
      ? 'Track (your best time and medal)'
      : cupOn
        ? midCup
          ? `Grand Prix: race ${cup!.round + 1} of ${cup!.tracks.length} is ${esc(trackById(cup!.tracks[cup!.round]).name)}`
          : `Grand Prix: 5-track Snack Cup starting here${host ? '' : ' (the host picks)'}`
        : host
          ? solo || room.players.length < 2
            ? 'Track'
            : 'Track (your pick goes in a hat with everyone\'s votes)'
          : 'Track (tap to vote; one pick is drawn from the hat)';
  const share = `${location.origin}${location.pathname}?room=${room.code}`;
  const cards = battleOn
    ? ARENAS.map((a) => `<button class="track on" data-t="${a.id}" disabled><div class="track-head"><b>🍒 ${esc(a.name)}</b></div><span class="badge">Arena · 90s</span><span>${esc(a.blurb)}</span></button>`).join('')
    : TRACKS.map((t) => `<button class="track${t.id === s.track ? ' on' : ''}${t.id === myVote ? ' voted' : ''}" data-t="${t.id}" ${host || canVote ? '' : 'disabled'}>
        <div class="track-head"><b>${esc(t.name)}${votesFor(t.id) ? `<i class="votes">${'★'.repeat(votesFor(t.id))}</i>` : ''}</b>${trackMiniSvg(t)}</div>
        <span class="badge">${trackBadge(t)}</span>
        <span>${esc(t.blurb)}</span>${trialOn ? recLine(t.id) : ''}</button>`).join('');

  ui.innerHTML = `
    <div class="screen lobby">
      <div class="panel">
        <div class="lobby-top">
          ${solo ? '<h2 class="logo" style="font-size:34px">ARCADE LOBBY</h2>' : `<div><p class="label">Room code</p><div class="code">${room.code}</div></div>
          <button class="btn alt" id="copy">Copy invite link</button>`}
        </div>
        ${solo ? '' : `<ul class="players">${room.players.map((p) => playerRow(p)).join('')}</ul>`}
        <p class="label">${trackLabel}</p>
        <div class="tracks${trialOn ? ' tt' : ''}">${cards}</div>
        <div class="setting">Mode
          <button class="pill${mode === 'race' ? ' on' : ''}" data-mode="race" ${host ? '' : 'disabled'}>Single race</button>
          <button class="pill${mode === 'cup' ? ' on' : ''}" data-mode="cup" ${host ? '' : 'disabled'}>Grand Prix</button>
          ${solo ? `<button class="pill${mode === 'trial' ? ' on' : ''}" data-mode="trial">Time trial</button>` : ''}
          <button class="pill${mode === 'battle' ? ' on' : ''}" data-mode="battle" ${host ? '' : 'disabled'}>Topping Battle</button>
        </div>
        <div class="setting">Speed Class
          ${SPEED_CLASSES.map((sp) => `<button class="pill${sp === speedClass ? ' on' : ''}" data-sp="${sp}" ${host ? '' : 'disabled'}>${sp === 'extra' ? 'Extra Crispy' : sp[0].toUpperCase() + sp.slice(1)}</button>`).join('')}
          ${battleOn ? '' : `<span style="margin-left:10px">Mirror</span> <button class="pill${mirrorOn ? ' on' : ''}" id="mirror" ${host ? '' : 'disabled'}>${mirrorOn ? 'On' : 'Off'}</button>`}
        </div>
        ${trialOn || battleOn
          ? `<div class="setting">${battleOn ? '90s showdown · 3 toppings each' : `${TRIAL_LAPS} laps, alone on the track. Ghost <button class="pill${store.get('ghost') === '0' ? '' : ' on'}" id="ghost">${store.get('ghost') === '0' ? 'Off' : 'On'}</button> Share times <button class="pill${store.get('share') === '0' ? '' : ' on'}" id="share">${store.get('share') === '0' ? 'Off' : 'On'}</button>`}</div>`
          : `<div class="setting">Laps ${[1, 2, 3, 4, 5].map((n) => `<button class="pill${n === s.laps ? ' on' : ''}" data-l="${n}" ${host ? '' : 'disabled'}>${n}</button>`).join('')}
            ${solo ? '' : `<span style="margin-left:12px">CPU racers</span> <button class="pill${s.fill ? ' on' : ''}" id="fill" ${host ? '' : 'disabled'}>${s.fill ? 'On' : 'Off'}</button>`}
          </div>`}
        ${(solo && !trialOn) || (!solo && s.fill) ? `<div class="setting">CPUs ${CPU_LEVELS.map((c) => `<button class="pill${c === s.cpu ? ' on' : ''}" data-c="${c}" ${host ? '' : 'disabled'}>${c[0].toUpperCase() + c.slice(1)}</button>`).join('')}</div>` : ''}
        <div class="setting">Racer: <span style="font-family:var(--font);font-size:20px">${esc(charById(myChar()).name)}</span>
          <button class="pill" id="prev">◀</button><button class="pill" id="next">▶</button></div>
        <div class="lobby-actions">
          <button class="btn alt" id="leave">${solo ? 'Back' : 'Leave room'}</button>
          ${host ? `<button class="btn go" id="start" ${inRace ? 'disabled' : ''}>${inRace ? 'Race in progress…' : battleOn ? 'Start battle' : midCup ? 'Next race' : cupOn ? 'Start Grand Prix' : trialOn ? 'Start time trial' : 'Start race'}</button>` : `<span style="font-weight:800;align-self:center">${inRace ? 'A race is on. You join the next one.' : 'Waiting for the host to start…'}</span>`}
        </div>
      </div>
    </div>`;
  const send = (settings: Partial<RoomSettings>) => link?.send({ t: 'settings', settings: { ...s, ...settings } });
  ui.querySelectorAll<HTMLButtonElement>('.track').forEach(
    (b) =>
      (b.onclick = () => {
        if (battleOn) return;
        if (host) send({ track: b.dataset.t! });
        else {
          link?.send({ t: 'vote', track: b.dataset.t === myVote ? '' : b.dataset.t! });
          sfx.play('vote');
        }
      }),
  );
  ui.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(
    (b) =>
      (b.onclick = () => {
        const m = b.dataset.mode as RaceMode;
        store.set('trial', m === 'trial' ? '1' : '0');
        if (m === 'trial') send({ ...TRIAL_SETTINGS, mode: 'trial' });
        else if (m === 'battle') send({ mode: 'battle', cup: false, fill: true, track: ARENAS[0].id });
        else send({ mode: m, cup: m === 'cup', fill: solo ? true : s.fill, track: trackById(s.track).id });
      }),
  );
  ui.querySelectorAll<HTMLButtonElement>('[data-sp]').forEach((b) => (b.onclick = () => send({ speed: b.dataset.sp as SpeedClass })));
  const mirrorBtn = ui.querySelector<HTMLButtonElement>('#mirror');
  if (mirrorBtn) mirrorBtn.onclick = () => send({ mirror: !mirrorOn });
  const ghostBtn = ui.querySelector<HTMLButtonElement>('#ghost');
  if (ghostBtn)
    ghostBtn.onclick = () => {
      store.set('ghost', store.get('ghost') === '0' ? '1' : '0');
      showLobby();
    };
  const shareBtn = ui.querySelector<HTMLButtonElement>('#share');
  if (shareBtn)
    shareBtn.onclick = () => {
      store.set('share', store.get('share') === '0' ? '1' : '0');
      showLobby();
    };
  ui.querySelectorAll<HTMLButtonElement>('[data-l]').forEach((b) => (b.onclick = () => send({ laps: Number(b.dataset.l) })));
  ui.querySelectorAll<HTMLButtonElement>('[data-c]').forEach((b) => (b.onclick = () => send({ cpu: b.dataset.c as CpuLevel })));
  const fill = ui.querySelector<HTMLButtonElement>('#fill');
  if (fill) fill.onclick = () => send({ fill: !s.fill });
  const cycle = (d: number) => {
    const i = CHARACTERS.findIndex((c) => c.id === myChar());
    const c = CHARACTERS[(i + d + CHARACTERS.length) % CHARACTERS.length].id;
    profile.char = c;
    store.set('char', c);
    link?.send({ t: 'char', char: c });
    world.showPreview(c);
    world.celebratePreview();
    sfx.play('rev', { vol: 0.7 });
  };
  ui.querySelector<HTMLButtonElement>('#prev')!.onclick = () => cycle(-1);
  ui.querySelector<HTMLButtonElement>('#next')!.onclick = () => cycle(1);
  ui.querySelector<HTMLButtonElement>('#leave')!.onclick = leave;
  const start = ui.querySelector<HTMLButtonElement>('#start');
  if (start) start.onclick = () => link?.send({ t: 'start' });
  const copy = ui.querySelector<HTMLButtonElement>('#copy');
  if (copy)
    copy.onclick = () => {
      navigator.clipboard?.writeText(share).then(() => (copy.textContent = 'Copied!'), () => (copy.textContent = share));
    };
  if (solo && link instanceof LocalLink) link.flush();
}

const TRIAL_SETTINGS = { fill: false, laps: TRIAL_LAPS, cup: false };

/** The medal and best time on a track, for the time-trial track list. */
function recLine(track: string): string {
  const r = records.get(track);
  if (!r) return `<span class="rec">No time yet. 🥇 ${fmtShort(MEDAL_TIMES[track]?.gold ?? 0)}</span>`;
  const m = records.medal(track);
  return `<span class="rec">${m ? MEDAL_ICON[m] + ' ' : ''}Best ${fmtTime(r.best)}</span>`;
}

function myChar(): string {
  return room?.players.find((p) => p.id === room!.you)?.char ?? profile.char;
}

function playerRow(p: PlayerInfo): string {
  const c = charById(p.char);
  const tags = [p.id === room?.host ? 'host' : '', p.id === room?.you ? 'you' : '', p.away ? 'reconnecting' : p.racing ? 'racing' : ''].filter(Boolean).join(' · ');
  return `<li><span class="dot" style="background:${hex(c.color)}"></span>${esc(p.name)}<small>${tags}</small></li>`;
}

// ---- Race -------------------------------------------------------------------------------------

let hud: {
  root: HTMLElement; place: HTMLElement; lap: HTMLElement; time: HTMLElement; slot: HTMLElement; meter: HTMLElement; center: HTMLElement;
  wrong: HTMLElement; feed: HTMLElement; map: HTMLCanvasElement; blind: HTMLElement; abBtn: HTMLElement | null;
  tbest: HTMLElement; hint: HTMLElement;
  sprinkles: HTMLElement; turboSpd: HTMLElement; turboFire: HTMLElement; turboArc: HTMLElement; turboRes: HTMLElement; turboTip: HTMLElement;
  revGauge: HTMLElement; revFill: HTMLElement; incoming: HTMLElement; battleBar: HTMLElement;
} | null = null;
let centerT = 0;
let lastCount = 99;
let finalLapShown = false;
let lastPlace = -1;
let lastWarnT = 0;

/** A time trial in progress: the run being recorded, the ghost to race and the lap splits. */
let trial: { track: string; rec: GhostRecorder; ghost: Ghost | null; splits: number[]; prev: { x: number; z: number } | null } | null = null;
let hintT = 0;
let hintId: HintId | null = null;
let steerHold = 0;

function startRace(
  track: string,
  laps: number,
  entrants: { id: string; name: string; char: string; bot: boolean }[],
  resume?: Resume,
  opts: { speed?: SpeedClass; mirror?: boolean; mode?: RaceMode } = {},
): void {
  if (!room || !link) return;
  screen = 'race';
  paused = false;
  results = null;
  endPodium();
  lastCount = resume && resume.time >= 0 ? 0 : 99;
  finalLapShown = !!resume && resume.kart.lap >= laps;
  lastPlace = -1;
  lastWarnT = 0;
  hintT = 0;
  hintId = null;
  steerHold = 0;
  trial = null;
  const mode: RaceMode = opts.mode ?? room.settings.mode ?? (room.settings.cup ? 'cup' : link.local && !room.settings.fill ? 'trial' : 'race');
  const speed = opts.speed ?? room.settings.speed ?? 'crispy';
  const mirror = opts.mirror ?? !!room.settings.mirror;
  document.body.classList.add('racing');
  document.body.classList.remove('drifting');
  document.body.classList.toggle('touchui', isTouch());
  rc = new RaceClient(track, laps, entrants, room.you, (m) => link?.send(m), onRaceEvent, resume, { speed, mirror, mode });
  world.setupRace(rc);
  if (mode === 'trial' && !resume) {
    const ghost = runCtx ? runCtx.ghost : store.get('ghost') === '0' ? null : records.ghost(track);
    trial = { track, rec: new GhostRecorder(track, myChar()), ghost, splits: [], prev: null };
    world.setGhost(ghost?.char ?? null);
  }
  const ab = ABILITIES[charById(myChar()).ability];
  ui.innerHTML = `
    <div class="hud${trial ? ' trial' : ''}${mode === 'battle' ? ' battle' : ''}">
      <div class="blind"></div>
      <div class="lap"></div><div class="time"></div><div class="tbest"></div><div class="hint"></div>
      <div class="battle-bar"></div>
      <canvas class="map" width="260" height="260"></canvas>
      <div class="place"></div>
      <div class="sprinkles">✦ 0/10</div>
      <div class="meter"><div class="mbar"><i></i></div><div class="mname">★ ${esc(ab.name)}${isTouch() ? '' : ' [Q]'}</div></div>
      <div class="slot"></div>
      <div class="turbo-hud">
        <div class="turbo-top"><div class="turbo-spd">0<small>KM/H</small></div><div class="turbo-fire"></div></div>
        <div class="turbo-arc"><i></i><div class="sweet"></div></div>
        <div class="turbo-res"><i></i></div>
        <div class="turbo-tip"></div>
      </div>
      <div class="rev-gauge"><div class="rev-lbl">HOLD GAS FOR GREEN ZONE!</div><div class="rev-bar"><div class="rev-sweet"></div><div class="rev-red"></div><div class="rev-fill"></div></div></div>
      <div class="incoming">⚠ INCOMING!</div>
      <div class="center"></div><div class="wrong"></div><div class="feed"></div>
    </div>
    <div class="touch"></div>
    <button class="pausebtn" id="pause">II</button>`;
  const q = <T extends HTMLElement>(s: string) => ui.querySelector<T>(s)!;
  mountTouch(q('.touch'));
  hud = {
    root: q('.hud'),
    place: q('.place'), lap: q('.lap'), time: q('.time'), slot: q('.slot'), meter: q('.meter'), center: q('.center'),
    wrong: q('.wrong'), feed: q('.feed'), map: q<HTMLCanvasElement>('.map'), blind: q('.blind'), abBtn: ui.querySelector('.tb-ability'),
    tbest: q('.tbest'), hint: q('.hint'),
    sprinkles: q('.sprinkles'),
    turboSpd: q('.turbo-spd'), turboFire: q('.turbo-fire'), turboArc: q('.turbo-arc i'), turboRes: q('.turbo-res i'), turboTip: q('.turbo-tip'),
    revGauge: q('.rev-gauge'), revFill: q('.rev-fill'), incoming: q('.incoming'), battleBar: q('.battle-bar'),
  };
  if (trial) {
    const r = records.get(track), m = records.medal(track);
    if (runCtx?.daily) hud.tbest.innerHTML = `DAILY · ${esc(conditionsText(runCtx.daily))}${trial.ghost ? ' · GHOST' : ''} <span class="gdelta"></span>`;
    else hud.tbest.innerHTML = `${r ? `${m ? MEDAL_ICON[m] + ' ' : ''}BEST ${fmtTime(r.best)}` : 'FIRST TRY'}${trial.ghost ? ' · GHOST' : ''} <span class="gdelta"></span>`;
  }
  q('#pause').onclick = togglePause;
  drawMapBase();
  sfx.musicTempo(finalLapShown && laps > 1 ? 1.18 : 1);
  sfx.music(true, mode === 'battle' ? TUNE.battle : TUNE[track] ?? 0);
}

function onRaceEvent(e: ClientEvent, mine: boolean): void {
  if (!rc) return;
  const play = (n: SfxName, vol = 1, opts?: { pitch?: number }) => sfx.play(n, { vol, ...opts });
  const near = (x: number, z: number) => Math.max(0, 1 - Math.hypot(x - rc!.me.x, z - rc!.me.z) / 60);
  switch (e.k) {
    case 'mt':
      if (mine) {
        hideHint('boost');
        hints.take('boost');
        if (rc.clock < 0.25 && rc.started) center('ROCKET START!', true);
      }
      play('miniturbo', 0.6 + e.tier * 0.2);
      if (mine) world.burst(rc.me.x, rc.me.y, rc.me.z, [TIER_COLORS[e.tier]], 10, 5, 0.4);
      break;
    case 'chain':
      if (mine) {
        play(e.perfect ? 'perfectBoost' : 'miniturbo', 0.85);
        if (e.fire >= 3) play('hyperFlame');
        center(e.perfect ? `PERFECT ×${e.chain}!` : `BOOST ×${e.chain}!`, true);
        world.burst(rc.me.x, rc.me.y, rc.me.z, [e.fire >= 3 ? 0x3bf0ff : TIER_COLORS[e.tier]], 12, 6, 0.45);
      }
      break;
    case 'stall':
      if (mine) {
        play('stall');
        center('STALL!', true);
        world.addShake(0.4);
      }
      break;
    case 'superpad':
      play('hyperFlame');
      if (mine) center('HYPER FLAME!', true);
      break;
    case 'sprinkle':
      if (e.id === rc.myId) {
        play(e.crispy ? 'extraCrispy' : 'sprinkle', 1, { pitch: 0.95 + e.count * 0.05 });
        if (e.crispy) center('EXTRA CRISPY!', true);
      }
      break;
    case 'spill':
      world.burst(e.x, e.y, e.z, [0xffd23f, 0xff8fc7, 0x3bd1ff], e.n * 4, 7, 0.45);
      break;
    case 'ko':
      play('ko', e.id === rc.myId || e.by === rc.myId ? 1 : 0.45);
      if (e.id === rc.myId) {
        center(e.toppingsLeft > 0 ? `${e.toppingsLeft} TOPPING${e.toppingsLeft === 1 ? '' : 'S'} LEFT!` : 'KNOCKED OUT!', true);
      } else if (e.by === rc.myId) {
        const who = rc.entrant(e.id);
        feed(`KO! Hit ${esc(who?.name ?? '?')}${e.toppingsLeft <= 0 ? ' (ELIMINATED!)' : ''}`);
      }
      break;
    case 'tier':
      if (e.tier > 0) {
        play(`tier${e.tier}` as SfxName);
        if (mine) {
          hideHint('drift');
          showHint('boost');
        }
      }
      break;
    case 'hop': play('hop', 0.5); break;
    case 'trick':
      play('trick');
      center('TRICK!', true);
      break;
    case 'ramp': play('ramp'); break;
    case 'land': play('land'); break;
    case 'pad': play('boostpad'); break;
    case 'draft':
      play('boostpad', 0.7);
      if (mine) center('SLIPSTREAM!', true);
      break;
    case 'wall':
      buzz(15);
      play('wall', Math.min(1, e.power / 20));
      world.addShake(Math.min(0.4, e.power / 60));
      break;
    case 'fall': play('fall'); break;
    case 'respawn': play('respawn'); break;
    case 'lap':
      if (e.lap === rc.laps && rc.laps > 1 && !finalLapShown) {
        finalLapShown = true;
        center('FINAL LAP!', true);
        play('finallap');
        sfx.musicTempo(1.18);
      } else if (e.lap > 1 && e.lap <= rc.laps) {
        center(`LAP ${e.lap}`, true);
        play('lap');
      }
      if (trial && e.lap > 1 && e.lap <= rc.laps) {
        const at = rc.clock, was = trial.splits.length ? trial.splits[trial.splits.length - 1] : 0;
        trial.splits.push(at);
        feed(`Lap ${e.lap - 1}: ${fmtTime(at - was)}`);
      }
      break;
    case 'item':
      if (mine && e.roll > 0) play('crate');
      break;
    case 'box': {
      const p = world && rc;
      if (p) play('crate', near(rc.me.x, rc.me.z) * 0.3);
      break;
    }
    case 'hit':
      world.burst(e.x, rc.me.y, e.z, [0xffffff, 0xffd23f], 12, 6, 0.5);
      if (mine) {
        play(e.kind === 'slow' ? 'slowed' : 'hit');
        world.addShake(0.5);
        buzz(e.kind === 'spin' || e.kind === 'pop' ? 80 : 30);
        const who = rc.entrant(e.by);
        if (who && e.by !== rc.myId && (e.kind === 'spin' || e.kind === 'pop')) feed(`${esc(who.name)} got you!`);
      } else {
        play('hit', near(e.x, e.z) * 0.6);
        const who = rc.entrant(e.id);
        if (who && e.by === rc.myId && (e.kind === 'spin' || e.kind === 'pop')) feed(`You got ${esc(who.name)}!`);
      }
      break;
    case 'blocked':
      world.burst(e.x, rc.me.y + 1, e.z, [0xff8fd0, 0xffffff], 16, 7, 0.5);
      play('blocked', mine ? 1 : near(e.x, e.z));
      break;
    case 'buff':
      if (mine) play(e.buff === 'gum' ? 'shield' : 'whoosh');
      break;
    case 'ability': {
      const who = rc.entrant(e.id);
      play(mine ? 'ability' : 'pop', mine ? 1 : 0.4);
      if (!mine && who) feed(`${esc(who.name)}: ${esc(ABILITIES[e.ability].name)}!`);
      if (mine) center(ABILITIES[e.ability].name.toUpperCase() + '!', true);
      break;
    }
    case 'pop':
      if (e.r > 0) world.ring(e.x, e.y, e.z, e.r, 0xfff3c4);
      else world.burst(e.x, e.y, e.z, [0xff3fd2, 0xffd23f, 0x4fd8ff], 18, 8, 0.5);
      play('pop', near(e.x, e.z));
      break;
    case 'go':
      break;
    case 'finish':
      if (mine) {
        center(`${ordinal(e.place)}!`, false);
        centerT = 99;
        play('finish');
      } else {
        const who = rc.entrant(e.id);
        if (who && e.place === 1) feed(`${esc(who.name)} wins!`);
      }
      break;
    case 'done':
      results = e.results;
      setTimeout(() => {
        if (screen === 'race' && results) showResults();
      }, mineFinished() ? 1800 : 300);
      break;
  }
}

const mineFinished = () => !!rc?.me.finished;

function endPodium(): void {
  podiumOn = false;
  if (podiumTimer) clearTimeout(podiumTimer);
  podiumTimer = null;
}

/** Leave the race screen for the lobby. */
function toLobby(): void {
  endPodium();
  sfx.music(false);
  sfx.stopEngine();
  sfx.stopRivals();
  world.clearRace();
  rc = null;
  results = null;
  screen = 'lobby';
  document.body.classList.remove('racing');
  world.showPreview(myChar());
  showLobby();
}

/** After a race: a podium for a single race or the end of a cup, then the results table. */
function showResults(): void {
  if (!results || !room) return;
  sfx.stopEngine();
  sfx.stopRivals();
  sfx.musicTempo(1);
  if (trial) {
    showTrialResults();
    return;
  }
  const cup = room.settings.cup ? room.cup : null;
  const cupOver = !!cup && cup.round >= cup.tracks.length;
  if (cup && !cupOver) {
    showTable();
    return;
  }
  // Podium: the race scene is swapped for the top three.
  const top = (cupOver ? cup!.table : results).slice(0, 3);
  podiumOn = true;
  hud = null;
  world.showPodium(top.map((r) => ({ char: r.char, name: r.name })));
  sfx.music(true, 'podium');
  sfx.play('podium');
  const won = top[0]?.id === room.you;
  ui.innerHTML = `<div class="podium-cap"><h2>${won ? 'You win' : esc(top[0]?.name ?? '') + ' wins'}${cupOver ? ' the Snack Cup' : ''}!</h2>
    <button class="btn go" id="pnext">Results</button></div>`;
  ui.querySelector<HTMLButtonElement>('#pnext')!.onclick = showTable;
  podiumTimer = setTimeout(showTable, 6000);
}

/** A time trial that belongs to a leaderboard (a daily, or a track run against a downloaded ghost), kept while "Try again" repeats it. */
let runCtx: { board: string; daily: Daily | null; ghost: Ghost | null } | null = null;

const conditionsText = (d: Daily) => `${SPEED_LABEL[d.speed]}${d.mirror ? ' · Mirror' : ''}`;

/** Standard conditions are what the track leaderboards accept: Crispy, no mirror, 3 laps. */
function standardRun(): boolean {
  const s = room?.settings;
  return (s?.speed ?? 'crispy') === 'crispy' && !s?.mirror && (s?.laps ?? TRIAL_LAPS) === TRIAL_LAPS;
}

const myName = () => profile.name.trim() || 'Racer';

/** Send a finished run (if it beats what this browser already sent) and write the rank into `el`. */
async function postRun(board: string, time: number, ghost: Ghost, el: HTMLElement | null): Promise<void> {
  if (!el) return;
  if (store.get('share') === '0') {
    el.textContent = 'Sharing is off, so this time stays on this device.';
    return;
  }
  const sent = Number(store.get('sub.' + board));
  let res: SendResult | null = null;
  if (!(sent > 0) || time < sent) {
    el.textContent = 'Posting your time…';
    res = await sendRun(board, myName(), time, ghost);
    if (res?.ok) store.set('sub.' + board, String(res.time));
  }
  let text = '';
  if (res?.ok) text = `Online: rank ${res.rank} of ${res.total}${res.improved ? '' : ` (your best there is ${fmtTime(res.time)})`}`;
  else if (res) text = `Not posted: ${res.error}`;
  else {
    const v = await getBoard(board);
    text = v ? (v.me ? `Online: rank ${v.me.rank} of ${v.total}` : 'Not on the board yet.') : 'Offline: this time was not posted.';
  }
  if (el.isConnected) el.textContent = text;
}

/** The end of a time trial: time, medal, best-time news, lap splits and the medal targets. */
function showTrialResults(): void {
  const t = trial;
  if (!t || !results || !room || ui.querySelector('.overlay.res')) return;
  const mine = results.find((r) => r.id === room!.you);
  const time = mine?.time ?? null;
  const daily = runCtx?.daily ?? null;
  const laps: number[] = [];
  if (time && t.splits.length === TRIAL_LAPS - 1) {
    let prev = 0;
    for (const sp of [...t.splits, time]) {
      laps.push(sp - prev);
      prev = sp;
    }
  }
  const ghost = time ? t.rec.finish(time) : null;
  // A daily has its own best and ghost (its conditions differ from the track's), and no medals.
  let dailyOld: number | null = null;
  if (daily && time && ghost) {
    const g = parseGhost(store.get('dailyghost')) as (Ghost & { d?: string }) | null;
    dailyOld = g && g.d === daily.key ? g.time : null;
    if (dailyOld === null || time < dailyOld) store.set('dailyghost', JSON.stringify({ ...ghost, d: daily.key }));
  }
  const sub = time && !daily ? records.submit(t.track, time, laps, ghost) : null;
  const rec = daily ? null : records.get(t.track);
  const goals = MEDAL_TIMES[t.track];
  const got = time && !daily ? medalFor(t.track, time) : null;
  const next = daily ? null : nextMedal(t.track, time);
  const bestLap = laps.length ? Math.min(...laps) : 0;
  const best = daily ? Math.min(time ?? Infinity, dailyOld ?? Infinity) : rec?.best ?? time ?? 0;
  const isBest = daily ? !!time && (dailyOld === null || time < dailyOld) : !!sub?.newBest;
  const prevBest = daily ? dailyOld : sub?.previous ?? null;
  const news = !time ? '' : isBest
    ? `NEW BEST!${prevBest ? ` <small>${(prevBest - time).toFixed(2)} s faster</small>` : ''}`
    : `<small>${(time - best).toFixed(2)} s off your best ${fmtTime(best)}</small>`;
  const board = daily ? dailyBoard(daily.key) : runCtx?.board ?? (standardRun() ? trackBoard(t.track) : null);
  const el = document.createElement('div');
  el.className = 'overlay res';
  el.innerHTML = `<div class="panel trialres"><h2>${daily ? `Daily: ${esc(trackById(t.track).name)}` : `Time trial: ${esc(trackById(t.track).name)}`}</h2>
    <div class="tr-top">
      <div class="medal-big ${got ?? 'none'}">${daily ? '📅' : got ? MEDAL_ICON[got] : '·'}</div>
      <div><div class="tr-time">${time ? fmtTime(time) : '—'}</div><div class="tr-news">${news}</div>
      <div class="tr-next">${daily ? esc(conditionsText(daily)) : got === 'gold' ? 'Gold! Beat your own ghost next.' : next ? `Next: ${MEDAL_ICON[next.medal]} ${next.medal} at ${fmtTime(next.time)}${time ? ` (${(time - next.time).toFixed(2)} s to find)` : ''}` : ''}</div>
      <div class="tr-online" id="online"></div></div>
    </div>
    <div class="res-wrap">
      <table class="results">${laps.map((l, i) => `<tr class="${l === bestLap ? 'me' : ''}"><td>Lap ${i + 1}</td><td class="t">${fmtTime(l)}${l === bestLap ? ' ★' : ''}</td></tr>`).join('')}
        ${rec ? `<tr><td>Best lap ever</td><td class="t">${fmtTime(rec.bestLap)}</td></tr>` : ''}</table>
      ${daily ? '' : `<table class="results medals">${[...MEDALS].reverse().map((m) => `<tr class="${got === m ? 'me' : ''}${time && time <= goals[m] ? '' : ' miss'}"><td>${MEDAL_ICON[m]} ${m}</td><td class="t">${fmtTime(goals[m])}</td></tr>`).join('')}</table>`}
    </div>
    <div class="lobby-actions"><button class="btn alt" id="cont">${board && (runCtx || daily) ? 'Leaderboard' : 'Lobby'}</button>${board && !runCtx ? '<button class="btn alt" id="lb">🏅</button>' : ''}<button class="btn go" id="again">Try again</button></div></div>`;
  ui.appendChild(el);
  if (sub?.medalUp || (daily && isBest)) sfx.play('podium');
  const toBoard = () => {
    leave();
    showBoards(board!);
  };
  el.querySelector<HTMLButtonElement>('#cont')!.onclick = board && (runCtx || daily) ? toBoard : toLobby;
  const lb = el.querySelector<HTMLButtonElement>('#lb');
  if (lb) lb.onclick = toBoard;
  const go = el.querySelector<HTMLButtonElement>('#again')!;
  go.onclick = () => {
    go.disabled = true;
    link?.send({ t: 'start' });
    if (link instanceof LocalLink) link.flush();
  };
  if (time && ghost && board) void postRun(board, time, ghost, el.querySelector<HTMLElement>('#online'));
}

// ---- Leaderboards -----------------------------------------------------------------------------

let boardSeq = 0;

function fmtLeft(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** The leaderboard screen: today's daily and one tab per track. Top 20, your rank, and a ghost to race from each row. */
function showBoards(board: string): void {
  const seq = ++boardSeq;
  screen = 'title';
  runCtx = null;
  rc = null;
  document.body.classList.remove('racing');
  const todayKey = dailyKey();
  const isDaily = board.startsWith('d:');
  const d = isDaily ? dailyFor(board.slice(2)) : null;
  const trackId = d ? d.track : board.slice(2);
  const tdef = trackById(trackId);
  const tabs = [
    `<button class="pill${isDaily ? ' on' : ''}" data-b="${dailyBoard(todayKey)}">📅 Daily</button>`,
    ...TRACKS.map((t) => `<button class="pill${!isDaily && t.id === trackId ? ' on' : ''}" data-b="${trackBoard(t.id)}">${esc(t.name)}</button>`),
  ].join('');
  const info = d
    ? `<b>${esc(tdef.name)}</b> · ${esc(charById(d.char).name)} · ${esc(conditionsText(d))} · ${TRIAL_LAPS} laps<br><small>Same for everyone today. A new one in ${fmtLeft(untilNextDaily())} (UTC midnight).</small>`
    : `<b>${esc(tdef.name)}</b> · ${TRIAL_LAPS} laps · Crispy, no mirror · any racer<br><small>Your fastest time is posted by itself (switch it off in the time trial lobby).</small>`;
  ui.innerHTML = `<div class="screen boards"><div class="panel">
      <h2 class="logo" style="font-size:30px">LEADERBOARDS</h2>
      <div class="tabs">${tabs}</div>
      <div class="bd-info">${info}</div>
      <div class="bd-list"><p class="bd-msg">Loading…</p></div>
      <div class="bd-note err"></div>
      <div class="lobby-actions"><button class="btn alt" id="bback">Back</button><button class="btn go" id="bstart">${d ? 'Start daily run' : 'Start time trial'}</button></div>
    </div></div>`;
  const note = (msg: string) => {
    const n = ui.querySelector('.bd-note');
    if (n) n.textContent = msg;
  };
  ui.querySelectorAll<HTMLButtonElement>('.tabs [data-b]').forEach((b) => (b.onclick = () => showBoards(b.dataset.b!)));
  ui.querySelector<HTMLButtonElement>('#bback')!.onclick = showTitle;
  ui.querySelector<HTMLButtonElement>('#bstart')!.onclick = () => void startBoardRun(board, 0, note);
  void (async () => {
    await syncOldBest(board);
    const v = await getBoard(board);
    if (seq !== boardSeq || screen !== 'title') return;
    const list = ui.querySelector('.bd-list');
    if (!list) return;
    list.innerHTML = boardHtml(v);
    list.querySelectorAll<HTMLButtonElement>('[data-r]').forEach((b) => (b.onclick = () => void startBoardRun(board, Number(b.dataset.r), note)));
  })();
}

function boardHtml(v: BoardView | null): string {
  if (!v) return `<p class="bd-msg">Can't reach the leaderboard right now.</p>`;
  if (!v.top.length) return `<p class="bd-msg">No times yet. Be the first!</p>`;
  const row = (r: BoardView['top'][number]) =>
    `<tr class="${r.you ? 'me' : ''}"><td>${r.rank}</td><td><span class="dot" style="background:${hex(charById(r.char).color)}"></span>${esc(r.name)}</td><td class="t">${fmtTime(r.time)}</td><td>${r.ghost ? `<button class="pill gh" data-r="${r.rank}" title="Race this ghost">👻</button>` : ''}</td></tr>`;
  const outside = v.me && !v.top.some((r) => r.you);
  return `<div class="bd-scroll"><table class="results">${v.top.map(row).join('')}${outside ? `<tr class="gap"><td colspan="4">…</td></tr>${row(v.me!)}` : ''}</table></div>
    <p class="bd-msg">${v.me ? `You: rank ${v.me.rank} of ${v.total}` : `${v.total} racer${v.total === 1 ? '' : 's'} so far`}</p>`;
}

/** A best time from before the leaderboards existed is sent once, the first time a track's board is opened. */
async function syncOldBest(board: string): Promise<void> {
  if (!board.startsWith('t:') || store.get('share') === '0' || store.get('sub.' + board)) return;
  const g = records.ghost(board.slice(2));
  if (!g) return;
  store.set('sub.' + board, String(g.time)); // one try only; the server may refuse a non-standard run
  await sendRun(board, myName(), g.time, g);
}

/** Start a time trial for a board: the daily's fixed racer and conditions, or the standard ones. `rank` > 0 races that run's ghost. */
async function startBoardRun(board: string, rank: number, note: (m: string) => void): Promise<void> {
  const cond = boardConditions(board);
  if (!cond) return;
  const daily = board.startsWith('d:') ? dailyFor(board.slice(2)) : null;
  let ghost: Ghost | null = null;
  if (rank > 0) {
    note('Loading the ghost…');
    ghost = await getGhost(board, rank);
    if (!ghost) {
      note('That ghost is not available.');
      return;
    }
  } else if (daily) {
    const g = parseGhost(store.get('dailyghost')) as (Ghost & { d?: string }) | null;
    ghost = g && g.d === daily.key && store.get('ghost') !== '0' ? g : null;
  } else if (store.get('ghost') !== '0') {
    ghost = records.ghost(cond.track);
  }
  if (screen !== 'title') return;
  runCtx = { board, daily, ghost };
  store.set('trial', '1');
  const l = new LocalLink(myName(), daily ? daily.char : profile.char);
  connect(l);
  l.send({ t: 'settings', settings: { track: cond.track, laps: cond.laps, fill: false, cpu: 'normal', cup: false, mode: 'trial', speed: cond.speed, mirror: cond.mirror } });
  l.send({ t: 'start' });
  l.flush();
}

// ---- First-race hints -----------------------------------------------------------------------

function showHint(id: HintId): void {
  if (!hud || hintT > 0 || hints.has(id)) return;
  hints.take(id);
  hud.hint.textContent = hints.text(id, isTouch());
  hud.hint.classList.add('on');
  hintId = id;
  hintT = 5;
}

function hideHint(id?: HintId): void {
  if (id && hintId !== id) return;
  hintT = 0;
  hintId = null;
  hud?.hint.classList.remove('on');
}

function updateHints(dt: number, steer: number): void {
  if (!rc || !hud) return;
  const k = rc.me;
  if (hintT > 0 && (hintT -= dt) <= 0) hideHint();
  if (rc.clock > -2.6 && rc.clock < 1) showHint('start');
  else if (hintId === 'start') hideHint('start');
  if (k.drift !== 0) {
    hideHint('drift');
    hints.take('drift'); // already drifting: no need to explain it
  }
  steerHold = rc.clock > 1 && !k.finished && Math.abs(steer) > 0.6 && Math.abs(k.speed) > 14 && k.drift === 0 ? steerHold + dt : 0;
  if (steerHold > 0.6) showHint('drift');
  if (rc.item && rc.rollT <= 0 && rc.clock > 3) showHint('item');
  else if (!rc.item) hideHint('item');
}

function showTable(): void {
  if (!results || !room || ui.querySelector('.overlay.res')) return;
  if (podiumTimer) clearTimeout(podiumTimer);
  podiumTimer = null;
  ui.querySelector('.podium-cap')?.remove();
  const you = room.you;
  const host = room.host === you;
  const battle = room.settings.mode === 'battle';
  const cup = !battle && room.settings.cup ? room.cup : null;
  const cupOver = !!cup && cup.round >= cup.tracks.length;
  const dot = (char: string) => `<span class="dot" style="background:${hex(charById(char).color)}"></span>`;
  const raceRows = results
    .map((r) => {
      const pts = cup?.table.find((x) => x.id === r.id)?.last;
      const right = battle
        ? `${r.toppings ? '🍒'.repeat(r.toppings) : 'OUT'} · ${r.kos ?? 0} KO`
        : r.time !== null
          ? fmtTime(r.time)
          : '—';
      return `<tr class="${r.id === you ? 'me' : ''}"><td>${ordinal(r.place)}</td><td>${dot(r.char)}${esc(r.name)}${r.bot ? ' <small>(CPU)</small>' : ''}</td><td class="t">${right}</td>${cup ? `<td class="t">+${pts ?? 0}</td>` : ''}</tr>`;
    })
    .join('');
  const cupRows = cup
    ? cup.table.map((r, i) => `<tr class="${r.id === you ? 'me' : ''}"><td>${ordinal(i + 1)}</td><td>${dot(r.char)}${esc(r.name)}</td><td class="t">${r.pts} pts</td></tr>`).join('')
    : '';
  const next = cup && !cupOver ? trackById(cup.tracks[cup.round]).name : '';
  const again = battle ? 'Battle again' : cup ? (cupOver ? 'New cup' : `Next: ${esc(next)}`) : 'Race again';
  const el = document.createElement('div');
  el.className = 'overlay res';
  el.innerHTML = `<div class="panel${cup ? ' wide' : ''}"><h2>${battle ? 'Topping Battle: Results' : cup ? (cupOver ? 'Snack Cup: final standings' : `Snack Cup: race ${cup.round} of ${cup.tracks.length}`) : 'Results'}</h2>
    <div class="res-wrap">
      <table class="results">${raceRows}</table>
      ${cup ? `<table class="results cup">${cupRows}</table>` : ''}
    </div>
    <div class="lobby-actions"><button class="btn alt" id="cont">Lobby</button>
      ${host ? `<button class="btn go" id="again">${again}</button>` : '<span class="waiting">Waiting for the host…</span>'}</div></div>`;
  ui.appendChild(el);
  el.querySelector<HTMLButtonElement>('#cont')!.onclick = toLobby;
  const go = el.querySelector<HTMLButtonElement>('#again');
  if (go)
    go.onclick = () => {
      go.disabled = true;
      link?.send({ t: 'start' });
      if (link instanceof LocalLink) link.flush();
    };
}

function togglePause(): void {
  if (!rc || results) return;
  const existing = ui.querySelector('.overlay.pause');
  if (existing) {
    existing.remove();
    paused = false;
    return;
  }
  paused = !!link?.local;
  const el = document.createElement('div');
  el.className = 'overlay pause';
  el.innerHTML = `<div class="panel"><h2>${paused ? 'Paused' : 'Menu'}</h2>
    <p style="text-align:center;font-weight:700">${paused ? '' : 'The race keeps going while this is open.'}</p>
    ${link?.local ? '' : `<div class="row" style="flex-wrap:wrap;justify-content:center">${EMOTES.map((e, i) => `<button class="pill" data-e="${i}">${e}</button>`).join('')}</div>`}
    <div class="setting" style="justify-content:center">Sound <button class="pill${sfx.muted ? '' : ' on'}" id="snd">${sfx.muted ? 'Off' : 'On'}</button><button class="pill" id="pset">Settings</button></div>
    <div class="lobby-actions"><button class="btn alt" id="quit">Leave race</button><button class="btn go" id="resume">Resume</button></div></div>`;
  ui.appendChild(el);
  el.querySelector<HTMLButtonElement>('#resume')!.onclick = togglePause;
  el.querySelector<HTMLButtonElement>('#pset')!.onclick = openSettings;
  el.querySelector<HTMLButtonElement>('#quit')!.onclick = () => {
    sfx.music(false);
    leave();
  };
  el.querySelector<HTMLButtonElement>('#snd')!.onclick = (ev) => {
    sfx.muted = !sfx.muted;
    (ev.target as HTMLElement).textContent = sfx.muted ? 'Off' : 'On';
    (ev.target as HTMLElement).classList.toggle('on', !sfx.muted);
  };
  el.querySelectorAll<HTMLButtonElement>('[data-e]').forEach((b) => (b.onclick = () => link?.send({ t: 'emote', e: Number(b.dataset.e) })));
}

function center(text: string, flash: boolean): void {
  if (!hud) return;
  hud.center.textContent = text;
  hud.center.classList.toggle('small', text.length > 6);
  hud.center.classList.remove('pop');
  void hud.center.offsetWidth;
  hud.center.classList.add('pop');
  centerT = flash ? 1.3 : 99;
}

function feed(html: string): void {
  if (!hud) return;
  const d = document.createElement('div');
  d.innerHTML = html;
  hud.feed.appendChild(d);
  setTimeout(() => d.remove(), 3000);
  while (hud.feed.children.length > 3) hud.feed.firstChild!.remove();
}

// Minimap: the track drawn once, karts drawn every frame.
let mapBase: HTMLCanvasElement | null = null;
let mapXf = { cx: 0, cz: 0, k: 1 };
function drawMapBase(): void {
  if (!rc || !hud) return;
  mapBase = document.createElement('canvas');
  mapBase.width = mapBase.height = 260;
  const g = mapBase.getContext('2d')!;
  if (rc.arena) {
    const rad = rc.arena.radius;
    mapXf = { cx: 0, cz: 0, k: 108 / rad };
    g.beginPath();
    g.arc(130, 130, 108, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255, 246, 227, .85)';
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(42, 26, 16, .85)';
    g.stroke();
    g.fillStyle = '#3b82f6';
    for (const pil of rc.arena.pillars) {
      const [px, py] = mapPt(pil.x, pil.z);
      g.beginPath();
      g.arc(px, py, pil.r * mapXf.k, 0, Math.PI * 2);
      g.fill();
    }
    return;
  }
  const t = rc.track;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < t.n; i++) {
    x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]);
    z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]);
  }
  mapXf = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, k: 220 / Math.max(x1 - x0, z1 - z0) };
  const P = (i: number) => mapPt(t.x[i], t.z[i]);
  for (const [w, c] of [[16, 'rgba(42,26,16,.85)'], [9, '#fff6e3']] as const) {
    g.lineWidth = w;
    g.strokeStyle = c;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i <= t.n; i++) {
      const [x, y] = P(i % t.n);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  }
  const [sx, sy] = P(0);
  g.fillStyle = '#e8443a';
  g.fillRect(sx - 6, sy - 6, 12, 12);
}
function mapPt(x: number, z: number): [number, number] {
  if (rc?.arena) return [130 + x * mapXf.k, 130 + z * mapXf.k];
  // Rotate so the start straight points up the map.
  const t = rc!.track;
  const a = -Math.PI / 2 - t.heading(0);
  const dx = (x - mapXf.cx) * mapXf.k, dz = (z - mapXf.cz) * mapXf.k;
  return [130 + dx * Math.cos(a) - dz * Math.sin(a), 130 + dx * Math.sin(a) + dz * Math.cos(a)];
}
function drawMap(): void {
  if (!rc || !hud || !mapBase) return;
  const g = hud.map.getContext('2d')!;
  g.clearRect(0, 0, 260, 260);
  g.drawImage(mapBase, 0, 0);
  const karts = rc.allKarts();
  for (let i = karts.length - 1; i >= 0; i--) {
    const k = karts[i];
    const [x, y] = mapPt(k.x, k.z);
    const me = k === rc.me;
    g.beginPath();
    g.arc(x, y, me ? 11 : 8, 0, Math.PI * 2);
    g.fillStyle = hex(charById(k.char).color);
    g.fill();
    g.lineWidth = me ? 4 : 2.5;
    g.strokeStyle = me ? '#fff' : '#2a1a10';
    g.stroke();
  }
}

function updateHud(dt: number): void {
  if (!rc || !hud) return;
  const k = rc.me;
  const n = rc.entrants.length;
  const battle = rc.mode === 'battle';
  document.body.classList.toggle('drifting', k.drift !== 0 && !k.finished);
  if (!battle) {
    const place = k.finished && rc.finishPlace ? rc.finishPlace : rc.place + 1;
    const ord = ordinal(place);
    if (place !== lastPlace) {
      if (lastPlace > 0 && rc.clock > 2 && !k.finished) {
        sfx.play(place < lastPlace ? 'overtake' : 'losePlace', { vol: 0.7 });
        hud.place.classList.remove('up', 'down');
        void hud.place.offsetWidth;
        hud.place.classList.add(place < lastPlace ? 'up' : 'down');
      }
      lastPlace = place;
      hud.place.innerHTML = `${place}<sup>${ord.slice(-2)}</sup><span style="font-size:.35em">/${n}</span>`;
    }
    hud.lap.textContent = `LAP ${Math.max(1, Math.min(rc.laps, k.lap))}/${rc.laps}`;
    hud.time.textContent = fmtTime(Math.max(0, k.finished && k.finishTime ? k.finishTime : rc.clock));
  } else {
    const rem = Math.max(0, BATTLE_DURATION - Math.max(0, rc.clock));
    hud.time.textContent = fmtShort(Math.ceil(rem));
    const alive = rc.allKarts().filter((x) => x.toppings > 0).length;
    hud.battleBar.innerHTML = `<span>${k.toppings > 0 ? '🍒'.repeat(k.toppings) : 'ELIMINATED'}</span><span>KO ${k.kos}</span><span>Alive ${alive}/${n}</span>`;
  }

  // Crunch Sprinkles counter.
  const sp = Math.min(10, k.sprinkles);
  hud.sprinkles.classList.toggle('max', sp >= 10);
  hud.sprinkles.innerHTML = sp >= 10 ? '✦ 10 <small>EXTRA CRISPY!</small>' : `✦ ${sp}/10`;

  // Chain Turbo + Speedometer HUD.
  const kmh = Math.round(Math.abs(k.speed) * 4.5);
  hud.turboSpd.innerHTML = `${kmh}<small>KM/H</small>`;
  const fl = k.boostT > 0 ? Math.max(1, k.fireLevel) : 0;
  hud.turboFire.className = `turbo-fire${fl ? ' f' + fl : ''}`;
  hud.turboFire.textContent = fl === 3 ? 'HYPER FLAME!' : fl === 2 ? 'SUPER' : fl === 1 ? 'FLAME' : '';
  const pct = k.drift !== 0 ? Math.min(100, Math.round((k.driftT / DRIFT_TIERS[3]) * 100)) : 0;
  hud.turboArc.style.width = `${pct}%`;
  hud.turboArc.className = k.tier >= 3 ? 't3' : k.tier === 2 ? 't2' : '';
  const resPct = k.boostT > 0 ? Math.min(100, Math.round((k.boostT / 3.5) * 100)) : 0;
  hud.turboRes.style.width = `${resPct}%`;
  hud.turboRes.className = fl >= 3 ? 'f3' : '';
  hud.turboTip.textContent =
    k.drift !== 0 && k.tier >= 1 && k.driftChain < 3
      ? isTouch() ? 'TAP TURBO!' : k.tier >= 2 ? 'PERFECT! TAP SHIFT/F!' : 'TAP SHIFT/F TO CHAIN'
      : '';

  // Countdown Rocket Start Rev Gauge.
  const inCount = rc.clock < 0;
  hud.revGauge.classList.toggle('on', inCount);
  if (inCount) hud.revFill.style.width = `${Math.round(rc.rev * 100)}%`;

  // Incoming homing missile alert.
  const inc = rc.incoming;
  hud.incoming.classList.toggle('on', !!inc);
  if (inc && rc.clock - lastWarnT > (inc.dist < 22 ? 0.25 : 0.55)) {
    lastWarnT = rc.clock;
    sfx.play('warning', { vol: 0.7 });
  }

  // Live Ghost Delta in Time Trial.
  if (trial?.ghost && rc.clock > 0 && !k.finished) {
    const gEl = hud.tbest.querySelector<HTMLElement>('.gdelta');
    const gp = ghostAt(trial.ghost, rc.clock);
    if (gEl && gp) {
      const gloc = rc.track.locate(gp.x, gp.z, -1, gp.y);
      const myProg = (k.lap - 1) * rc.track.length + k.s;
      const gLapsEst = Math.floor((rc.clock / Math.max(1, trial.ghost.time)) * rc.laps);
      const gProg = Math.min(rc.laps * rc.track.length, gLapsEst * rc.track.length + gloc.s);
      // Compare closest wrapped lap offset if near same lap.
      let diffS = myProg - gProg;
      if (Math.abs(diffS) > rc.track.length * 0.5) diffS -= Math.sign(diffS) * rc.track.length;
      const diffSec = -diffS / 25;
      if (Math.abs(diffSec) < 25) {
        const ahead = diffSec <= 0;
        gEl.className = `gdelta ${ahead ? 'ahead' : 'behind'}`;
        gEl.textContent = `${ahead ? '' : '+'}${diffSec.toFixed(2)}s`;
      }
    }
  }

  // Item slot with a roulette while rolling.
  if (rc.rollT > 0) {
    const ids = Object.keys(ITEMS) as ItemId[];
    const shown = ids[Math.floor(rc.clock * 14) % ids.length];
    hud.slot.innerHTML = ITEM_ICON[shown];
    if (Math.floor(rc.clock * 14) !== Math.floor((rc.clock - dt) * 14)) sfx.play('roulette', { vol: 0.4 });
    hud.slot.classList.add('rolling');
  } else {
    hud.slot.classList.remove('rolling');
    hud.slot.innerHTML = rc.item ? `${ITEM_ICON[rc.item]}${rc.count > 1 ? `<span class="count">×${rc.count}</span>` : ''}` : '';
  }
  hud.slot.classList.toggle('held', rc.trailing);
  hud.slot.classList.toggle('crispy', sp >= 10 && !!rc.item);
  const full = rc.meter >= 1;
  if (full && !hud.meter.classList.contains('full')) sfx.play('abilityReady');
  hud.meter.classList.toggle('full', full);
  hud.meter.querySelector<HTMLElement>('i')!.style.width = `${Math.round(rc.meter * 100)}%`;
  hud.abBtn?.classList.toggle('full', full);
  // Countdown.
  if (rc.clock < 0) {
    const c = Math.ceil(-rc.clock);
    if (c !== lastCount && c <= 3) {
      lastCount = c;
      center(String(c), true);
      sfx.play('countdown');
    }
  } else if (lastCount !== 0) {
    lastCount = 0;
    center(battle ? 'FIGHT!' : 'GO!', true);
    sfx.play('go');
  }
  centerT -= dt;
  if (centerT <= 0) hud.center.textContent = '';
  hud.wrong.textContent = !battle && k.wrongT > 1 && !k.finished ? 'WRONG WAY!' : '';
  hud.blind.classList.toggle('on', k.blindT > 0);
  drawMap();
}

// ---- Main loop --------------------------------------------------------------------------------

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const c = readControls();
  if (c.pause && screen === 'race') togglePause();
  if (!paused) link?.update(dt);
  if (rc && screen === 'race' && !paused && !podiumOn) {
    rc.update(dt, results ? { throttle: 0, steer: 0, drift: false } : c);
    world.lookBack = c.lookBack;
    if (trial && !results) {
      if (!rc.me.finished) trial.rec.sample(rc.clock, rc.me);
      const pose = trial.ghost ? ghostAt(trial.ghost, rc.clock) : null;
      const v = pose && trial.prev && dt > 0 ? Math.hypot(pose.x - trial.prev.x, pose.z - trial.prev.z) / dt : 0;
      trial.prev = pose;
      world.ghostAt(pose, Math.min(v, 40), dt);
    }
    if (c.item && rc.item && rc.rollT <= 0) {
      hints.take('item');
      hideHint('item');
      if (rc.item === 'taffy') sfx.play('throw');
      rc.itemDown();
    }
    if (c.itemUp) {
      if (rc.item && HOLDABLE.includes(rc.item)) sfx.play(rc.item === 'butter' ? 'drop' : 'throw');
      rc.itemUp(c.throttle < 0);
    }
    if (c.ability) rc.useAbility();
    if (c.emote >= 0 && !link?.local) link?.send({ t: 'emote', e: c.emote });
    updateHud(dt);
    updateHints(dt, c.steer);
    const k = rc.me;
    const loc = !rc.arena && Math.abs(k.lat) > rc.track.w[Math.max(0, k.si)] / 2 + 0.6;
    if (!results) {
      sfx.engine(Math.min(1, Math.abs(k.speed) / 34), rc.clock < 0 ? Math.max(0, c.throttle) : Math.abs(c.throttle), k.drift !== 0, k.boostT > 0, loc && !k.air);
      // Nearby rivals' engines, panned to the side they're on.
      const sinH = Math.sin(k.h), cosH = Math.cos(k.h);
      const near: { dist: number; speed01: number; drifting: boolean; boosting: boolean; pan: number }[] = [];
      for (const o of rc.others.values()) {
        const dx = o.kart.x - k.x, dz = o.kart.z - k.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 45 || o.kart.fallT > 0) continue;
        near.push({ dist, speed01: Math.min(1, Math.abs(o.kart.speed) / 34), drifting: o.kart.drift !== 0, boosting: o.kart.boostT > 0, pan: dist > 0.5 ? (dx * -sinH + dz * cosH) / dist : 0 });
      }
      sfx.rivals(near);
    }
  }
  world.render(dt, screen === 'race' && !podiumOn ? rc : null);
  requestAnimationFrame(frame);
}

// Expose for headless checks.
(window as unknown as { cr: object }).cr = { get rc() { return rc; }, get room() { return room; }, get link() { return link; }, world, get screen() { return screen; } };

showTitle();
const back = savedSession();
if (back) connect(new WsLink(back));
requestAnimationFrame(frame);
