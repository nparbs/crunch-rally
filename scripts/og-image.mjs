// Makes public/og.png (the link-preview picture, 1200x630) from the game itself: a headless screenshot of a race
// with the logo on top. Usage: URL=http://localhost:5173/ node scripts/og-image.mjs   (needs `npm run dev`)
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.URL ?? 'http://localhost:5173/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
fs.mkdirSync('public', { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('page error', String(e)));
await page.goto(URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForTimeout(1500);
await page.click('#solo');
await page.waitForTimeout(1500);
await page.click('#start');
await page.waitForFunction(() => window.cr.rc && window.cr.rc.clock > 0.3, null, { timeout: 60000 });
// Hold gas, then a drift to get sparks, and let the karts spread out a little.
await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => window.cr.rc.me.speed > 14, null, { timeout: 60000 });
await page.keyboard.down('ArrowRight');
await page.keyboard.down('Space');
await page.waitForTimeout(2500);
await page.evaluate(() => {
  for (const sel of ['.hud', '.touch', '.pausebtn']) document.querySelector(sel)?.remove();
  const h = document.createElement('h1');
  h.className = 'logo';
  h.style.cssText = 'position:absolute;left:48px;top:28px;font-size:104px;margin:0;line-height:.95';
  h.innerHTML = 'CRUNCH RALLY<small style="font-size:34px;display:block">snack-mascot kart racing</small>';
  document.getElementById('ui').appendChild(h);
});
await page.waitForTimeout(1200);
await page.screenshot({ path: 'public/og.png' });
console.log('saved public/og.png');
await browser.close();
