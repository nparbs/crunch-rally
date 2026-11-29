// Screenshots of the v0.3 solo features: time trial lobby, ghost, results, rear view and hints.
// Usage: URL=http://localhost:5202/ node scripts/trial-shots.mjs [desktop|phone|portrait ...]
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = process.env.OUT ?? 'shots/v03';
fs.mkdirSync(OUT, { recursive: true });
const SIZES = { desktop: [1280, 720, false], phone: [640, 360, true], portrait: [360, 640, true] };
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SIZES);
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const wait = (page, ms) => page.waitForTimeout(ms);

for (const name of want) {
  const [width, height, touch] = SIZES[name];
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { errors.push(`${name}: ${e}`); console.log('PAGEERR', String(e)); });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  const shot = async (n) => { await page.screenshot({ path: `${OUT}/${name}-${n}.png` }); console.log('shot', name, n); };
  const press = async (sel) => { const b = await page.locator(sel).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); };

  await page.goto(URL);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await wait(page, 1500);

  // --- First race: hints (fresh storage) ---
  await page.click('#solo');
  await wait(page, 500);
  await page.click('#start');
  await wait(page, 2200);
  await shot('hint-start');
  if (touch) await press('.tb-gas'); else await page.keyboard.down('ArrowUp');
  await wait(page, 4500);
  // Steer hard so the drift hint comes up.
  await page.evaluate(() => { window.cr.rc.me.speed = 26; });
  if (touch) {
    await page.mouse.up();
    const z = await page.locator('.steer-zone').boundingBox();
    await page.mouse.move(z.x + z.width * 0.4, z.y + z.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(z.x + z.width * 0.4 + 70, z.y + z.height * 0.6, { steps: 4 });
  } else await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 12; i++) {
    await wait(page, 500);
    await page.evaluate(() => { window.cr.rc.me.speed = Math.max(window.cr.rc.me.speed, 22); });
    if (await page.evaluate(() => document.querySelector('.hint')?.classList.contains('on'))) break;
  }
  await shot('hint-drift');
  console.log('hints seen', await page.evaluate(() => localStorage.getItem('crunch.hints')));
  if (!touch) { await page.keyboard.up('ArrowRight'); await page.keyboard.up('ArrowUp'); } else await page.mouse.up();

  // --- Rear view ---
  if (touch) {
    await page.evaluate(() => { window.cr.rc.me.speed = 20; });
    await shot('before-rear');
    await press('.tb-back');
    await wait(page, 900);
    await shot('rear-view');
    await page.mouse.up();
  } else {
    await page.evaluate(() => { window.cr.rc.me.speed = 20; });
    await page.keyboard.down('KeyB');
    await wait(page, 900);
    await shot('rear-view');
    await page.keyboard.up('KeyB');
  }
  // Back to the lobby through the pause menu.
  await page.click('#pause');
  await wait(page, 300);
  await page.click('#quit');
  await wait(page, 600);

  // --- Time trial lobby, empty ---
  await page.click('#solo');
  await wait(page, 600);
  await page.click('#trial');
  await wait(page, 3000);
  await shot('trial-lobby-empty');

  // --- A fast fake run (teleports over the line) for the results screen ---
  await page.click('#start');
  await wait(page, 3600);
  if (touch) await press('.tb-gas'); else await page.keyboard.down('ArrowUp');
  // The server ignores teleports, so cross the line locally for the lap splits, then finish the room's race by hand.
  for (let i = 0; i < 6 && (await page.evaluate(() => window.cr.rc.me.lap)) < 3; i++) {
    const before = await page.evaluate(() => window.cr.rc.me.lap);
    await page.evaluate(() => {
      const rc = window.cr.rc; const k = rc.me; const t = rc.track;
      const d = t.length - 4;
      const p = t.pointAt(d, 0);
      Object.assign(k, { x: p.x, y: p.y, z: p.z, h: p.h, speed: 26, si: t.indexAt(d), s: d, mask: 15 });
    });
    await page.waitForFunction((b) => window.cr.rc.me.lap > b, before, { timeout: 30000 });
  }
  await page.evaluate(() => { const race = window.cr.link.room.race; race.time = 84.3; race.finish(race.racers[0]); });
  await page.waitForSelector('#cont', { timeout: 30000 }).catch(async () => { console.log(await page.evaluate(() => JSON.stringify({ lap: window.cr.rc.me.lap, fin: window.cr.rc.me.finished, res: window.cr.rc.results, scr: window.cr.screen }))); throw new Error('no results'); });
  await wait(page, 800);
  console.log('trial done', await page.evaluate(() => ({ screen: window.cr.screen, rec: localStorage.getItem('crunch.tt.picnic') })));
  await shot('trial-results-gold');
  // Plant a believable ghost (3 laps along the racing line, ~95 s) in place of the fake run's.
  await page.evaluate(() => {
    const rc = window.cr.rc; const t = rc.track;
    const f = [];
    const time = 95;
    for (let i = 0; i <= time * 20; i++) {
      const d = ((i / 20) * (t.length * 3)) / time % t.length;
      const p = t.pointAt(d, 0);
      f.push(p.x, p.y, p.z, p.h);
    }
    localStorage.setItem('crunch.ghost.picnic', JSON.stringify({ v: 1, track: 'picnic', char: 'brie', time, f: f.map((n) => Math.round(n * 100) / 100) }));
    localStorage.setItem('crunch.tt.picnic', JSON.stringify({ best: 95, bestLap: 31.4 }));
  });
  if (touch) await page.mouse.up(); else await page.keyboard.up('ArrowUp');
  await page.click('#cont');
  await wait(page, 3000);
  await shot('trial-lobby-times');

  // --- Racing the ghost ---
  await page.click('#start');
  await wait(page, 3600);
  if (touch) await press('.tb-gas'); else await page.keyboard.down('ArrowUp');
  await page.waitForFunction(() => window.cr.rc.clock > 5, null, { timeout: 90000 });
  // Put the kart 9 m behind the ghost so both are in view.
  await page.evaluate(() => {
    const rc = window.cr.rc; const k = rc.me; const t = rc.track;
    const g = JSON.parse(localStorage.getItem('crunch.ghost.picnic'));
    const i = Math.min(g.f.length / 4 - 1, Math.floor(Math.max(0, rc.clock) * 20)) * 4;
    const h = g.f[i + 3];
    const x = g.f[i] - Math.cos(h) * 9, z = g.f[i + 2] - Math.sin(h) * 9;
    Object.assign(k, { x, y: g.f[i + 1], z, h, speed: 8 });
    const loc = t.locate(x, z, -1, g.f[i + 1]);
    k.si = loc.i; k.s = loc.s; k.mask = 15;
  });
  await wait(page, 900);
  await shot('ghost-on-track');
  if (touch) await page.mouse.up(); else await page.keyboard.up('ArrowUp');
  await ctx.close();
}
await browser.close();
if (errors.length) {
  console.log('ERRORS:\n' + [...new Set(errors)].join('\n'));
  process.exitCode = 1;
}
