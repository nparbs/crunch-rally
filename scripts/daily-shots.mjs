// Drives the leaderboard screens in headless Chrome: title, daily board, a daily run, a ghost run.
// Usage: URL=http://localhost:5183/ node scripts/daily-shots.mjs   (needs the game server and `npm run dev`)
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const URL = process.env.URL ?? 'http://localhost:5183/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
fs.mkdirSync('shots/v05', { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
for (const [name, w, h, touch] of [['desk', 1280, 720, false], ['land', 640, 360, true], ['port', 360, 640, true]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(name + ' ' + e));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(name + ' ' + m.text()); });
  const press = async (sel) => (touch ? page.tap(sel) : page.click(sel));
  await page.goto(URL);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/v05/${name}-title.png` });
  await press('#daily');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shots/v05/${name}-daily.png` });
  if (name === 'desk') {
    await page.click('.tabs [data-b^="t:"] >> nth=0');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `shots/v05/${name}-track.png` });
    await page.click('.tabs [data-b^="d:"]');
    await page.waitForTimeout(1000);
  }
  // Race the #1 ghost on today's daily.
  await press('.gh >> nth=0');
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `shots/v05/${name}-race.png` });
  const st = await page.evaluate(() => ({ screen: window.cr?.screen, track: window.cr?.room?.settings }));
  console.log(name, JSON.stringify(st));
  await ctx.close();
}
console.log('errors', errors.length, errors.slice(0, 5));
await browser.close();
