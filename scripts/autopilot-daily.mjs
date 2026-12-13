// End-to-end check: a keyboard autopilot drives today's daily in headless Chrome and the page posts the run.
// Usage: URL=http://localhost:5183/ node scripts/autopilot-daily.mjs   (game server on 8913, vite on 5183)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const URL = process.env.URL ?? 'http://localhost:5183/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
fs.mkdirSync('shots/v05', { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 480, height: 270 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('crunch.name', 'Autopilot'); });
await page.reload();
await page.waitForTimeout(1500);
await page.click('#daily');
await page.waitForTimeout(1500);
await page.click('#bstart');
await page.evaluate(() => {
  const press = (code, on) => dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }));
  const held = new Set();
  const set = (code, on) => { if (on && !held.has(code)) { held.add(code); press(code, true); } else if (!on && held.has(code)) { held.delete(code); press(code, false); } };
  setInterval(() => {
    const rc = window.cr.rc;
    if (!rc || window.cr.screen !== 'race') return;
    const me = rc.me, tr = rc.track;
    const p = tr.pointAt(me.s + 12 + Math.abs(me.speed) * 0.35, 0);
    let err = Math.atan2(p.z - me.z, p.x - me.x) - me.h;
    while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
    set('ArrowUp', true);
    set('ArrowRight', err > 0.06);
    set('ArrowLeft', err < -0.06);
  }, 30);
});
const t0 = Date.now();
let last = '';
while (Date.now() - t0 < 9 * 60_000) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => ({ lap: window.cr.rc?.me.lap, clock: window.cr.rc?.clock, online: document.querySelector('#online')?.textContent }));
  const line = JSON.stringify(s);
  if (line !== last) console.log(Math.round((Date.now() - t0) / 1000) + 's', line);
  last = line;
  if (s.online && !/^Posting/.test(s.online)) break;
}
await page.screenshot({ path: 'shots/v05/autopilot-result.png' });
console.log('errors', errors);
await browser.close();
