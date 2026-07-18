/**
 * Drives the real UI in Chrome and screenshots it. Dev aid, not part of the
 * test suite — run with: node scripts/uicheck.mjs [route]
 */
import { chromium } from 'playwright-core';

const OUT = process.env.SHOT_DIR ?? '/tmp/bitshift-shots';
const BASE = 'http://localhost:5173';

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();

const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  console.log(`shot: ${name}`);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await shot('01-login');

// Sign in with the seeded demo account.
await page.fill('input[type=email]', 'demo@bitshift.app');
await page.fill('input[type=password]', 'demotrader2024');
await page.click('button[type=submit]');
await page.waitForTimeout(6000);
await shot('02-dashboard');

console.log('url after login:', page.url());
console.log('has order book:', await page.locator('text=Order book').count());
console.log('has ticket:', await page.locator('button:has-text("Buy BTC")').count());
console.log('price cells:', await page.locator('.num').count());

// Mobile, in its own context. Resizing a loaded page leaves the compositor
// showing a stale frame, which makes the screenshot lie about the layout.
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const mpage = await mobile.newPage();
await mpage.goto(BASE, { waitUntil: 'networkidle' });
await mpage.fill('input[type=email]', 'demo@bitshift.app');
await mpage.fill('input[type=password]', 'demotrader2024');
await mpage.click('button[type=submit]');
await mpage.waitForTimeout(6000);
await mpage.screenshot({ path: `${OUT}/03-mobile.png` });
console.log('shot: 03-mobile');
await mobile.close();

await page.goto(`${BASE}/leaderboard`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await shot('04-leaderboard');

console.log(errors.length ? `\nCONSOLE ERRORS (${errors.length}):` : '\nno console errors');
for (const e of [...new Set(errors)].slice(0, 12)) console.log(' -', e);

await browser.close();
