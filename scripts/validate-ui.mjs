/**
 * Manual-equivalent validation: drives the real UI through every user-facing
 * requirement and asserts on what the browser actually shows.
 *
 *   node scripts/validate-ui.mjs
 */
import { chromium } from 'playwright-core';

const BASE = 'http://localhost:5173';
const SHOTS = '/tmp/bitshift-validate';

const results = [];
const pass = (name, detail = '') => { results.push({ ok: true, name, detail }); console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`); };
const fail = (name, detail = '') => { results.push({ ok: false, name, detail }); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); };
const check = (cond, name, detail) => (cond ? pass(name, detail) : fail(name, detail));
const section = (t) => console.log(`\n── ${t} ──`);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await ctx.newPage();

const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(`PAGEERROR ${e.message}`));
// This script deliberately provokes some failures (bad registration, duplicate
// email, wrong password). Those are expected; anything else is not.
const EXPECTED = [
  { path: '/api/auth/refresh', status: 401 },  // probing for a session pre-login
  { path: '/api/auth/register', status: 400 }, // invalid-input probe
  { path: '/api/auth/register', status: 409 }, // duplicate-email probe
  { path: '/api/auth/login', status: 401 },    // wrong-password probe
];
page.on('response', (r) => {
  if (r.status() < 400) return;
  const expected = EXPECTED.some((e) => r.url().includes(e.path) && r.status() === e.status);
  if (!expected) consoleErrors.push(`HTTP ${r.status()} ${r.url()}`);
});

const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png` });
const text = async (sel) => (await page.locator(sel).first().textContent().catch(() => ''))?.trim() ?? '';
const num = (s) => Number(String(s).replace(/[^0-9.-]/g, ''));

const uniq = Date.now().toString().slice(-7);
const NEW_USER = { email: `val${uniq}@test.dev`, password: 'validate12345', name: `Validator ${uniq}` };

// ───────────────────────────── registration ─────────────────────────────
section('Registration');
await page.goto(`${BASE}/register`, { waitUntil: 'networkidle' });

// Client should not submit an obviously bad password; server must reject it.
await page.fill('input[autocomplete=nickname]', 'X');
await page.fill('input[type=email]', 'not-an-email');
await page.fill('input[type=password]', 'short');
await page.click('button[type=submit]');
await page.waitForTimeout(1200);
const badErr = await text('[role=alert]');
check(badErr.length > 0, 'invalid registration is rejected with a message', badErr.slice(0, 60));
check(page.url().includes('/register'), 'stays on the register page after a failed attempt');

// Field-level errors should point at the offending inputs.
const invalidFields = await page.locator('input[aria-invalid=true]').count();
check(invalidFields > 0, 'errors are attached to the specific fields', `${invalidFields} field(s) flagged`);

// Now a valid registration.
await page.fill('input[autocomplete=nickname]', NEW_USER.name);
await page.fill('input[type=email]', NEW_USER.email);
await page.fill('input[type=password]', NEW_USER.password);
await page.click('button[type=submit]');
await page.waitForURL((u) => !u.pathname.includes('register'), { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(4000);
check(!page.url().includes('/register'), 'valid registration signs the user in', page.url());
await shot('01-after-register');

const startCash = num(await text('section[aria-label=Wallet] .num'));
check(Math.abs(startCash - 100000) < 1, 'new account is funded with 100,000 USDT', String(startCash));

// Duplicate email must be refused.
await page.click('button:has-text("Sign out")');
await page.waitForTimeout(2500);
await page.goto(`${BASE}/register`, { waitUntil: 'networkidle' });
await page.fill('input[autocomplete=nickname]', 'Impostor');
await page.fill('input[type=email]', NEW_USER.email);
await page.fill('input[type=password]', NEW_USER.password);
await page.click('button[type=submit]');
await page.waitForTimeout(2000);
const dupeErr = await text('[role=alert]');
check(/already registered/i.test(dupeErr), 'duplicate email is refused', dupeErr.slice(0, 50));

// ───────────────────────────── login / session ─────────────────────────────
section('Login and session');
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });

await page.fill('input[type=email]', NEW_USER.email);
await page.fill('input[type=password]', 'wrongpassword123');
await page.click('button[type=submit]');
await page.waitForTimeout(1500);
const wrongErr = await text('[role=alert]');
check(/incorrect/i.test(wrongErr), 'wrong password is rejected', wrongErr.slice(0, 50));

await page.fill('input[type=email]', NEW_USER.email);
await page.fill('input[type=password]', NEW_USER.password);
await page.click('button[type=submit]');
await page.waitForURL((u) => u.pathname === '/', { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(3000);
check(page.url().endsWith('/'), 'correct password signs in');

// Session must survive a hard reload (refresh-cookie bootstrap).
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3500);
check(!page.url().includes('login'), 'session survives a page reload');

// Protected route must not be reachable signed out.
await page.click('button:has-text("Sign out")');
await page.waitForTimeout(2500);
check(page.url().includes('/login'), 'sign out returns to login');
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
check(page.url().includes('/login'), 'dashboard is not reachable after sign out');

// Back in as the demo account for the trading checks.
await page.fill('input[type=email]', 'demo@bitshift.app');
await page.fill('input[type=password]', 'demotrader2024');
await page.click('button[type=submit]');
await page.waitForURL((u) => u.pathname === '/', { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(5000);

// ───────────────────────────── realtime data ─────────────────────────────
section('Real-time market data');

const liveBadge = await text('header span:has-text("Live")');
check(/live/i.test(liveBadge), 'connection indicator reports live');

const marketRows = await page.locator('section[aria-label=Markets] button').count();
check(marketRows >= 8, 'dashboard lists multiple coins', `${marketRows} markets`);

// Prices must actually change over time, not just render once.
// Sample every market for 20s: an individual coin can genuinely sit flat for
// several seconds during quiet trade, so asserting on one would be flaky.
const movement = await page.evaluate(() => new Promise((resolve) => {
  const last = {}, moves = {};
  const read = () => [...document.querySelectorAll('section[aria-label=Markets] button')].map((el, i) => ({
    k: el.querySelector('.font-semibold')?.textContent?.trim() ?? 'row' + i,
    v: el.querySelector('.num')?.textContent?.trim(),
  }));
  read().forEach(({ k, v }) => { last[k] = v; moves[k] = 0; });
  const t = setInterval(() => read().forEach(({ k, v }) => { if (v !== last[k]) { moves[k]++; last[k] = v; } }), 300);
  setTimeout(() => { clearInterval(t); resolve(moves); }, 20000);
}));
const movedSymbols = Object.entries(movement).filter(([, n]) => n > 0);
const totalTicks = Object.values(movement).reduce((a, b) => a + b, 0);
check(Object.keys(movement).length >= 8, 'prices render for every market');
check(movedSymbols.length > 0, 'prices update live without a reload',
  `${movedSymbols.length} symbols moved, ${totalTicks} updates in 20s`);
const headerPrice = num(await text('.panel .num'));
check(headerPrice > 1000, 'focused market shows a plausible BTC price', String(headerPrice));

// Order book depth.
const bidCount = await page.locator('section[aria-label*="Order book"] button').count();
check(bidCount >= 20, 'market depth renders both sides', `${bidCount} levels`);
const spreadTxt = await text('section[aria-label*="Order book"] .border-y .num:last-child');
check(spreadTxt.length > 0, 'spread is displayed', spreadTxt);

// Switching market must re-subscribe and repaint.
await page.locator('section[aria-label=Markets] button', { hasText: 'ETH' }).first().click();
await page.waitForTimeout(6000);
const ethHeader = await text('.panel .eyebrow');
check(ethHeader.includes('ETH'), 'switching market updates the focused symbol', ethHeader);
const ethBook = await page.locator('section[aria-label*="Order book"] button').count();
check(ethBook >= 20, 'order book repopulates for the new market', `${ethBook} levels`);
await shot('02-eth-selected');

await page.locator('section[aria-label=Markets] button', { hasText: 'BTC' }).first().click();
await page.waitForTimeout(5000);

// ───────────────────────────── chart ─────────────────────────────
section('Price chart');
const canvases = await page.locator('section[aria-label*="chart"] canvas').count();
check(canvases > 0, 'chart renders', `${canvases} canvas layers`);
await page.getByRole('button',{name:'15m',exact:true}).click();
await page.waitForTimeout(3500);
const pressed = (await page.getByRole('button',{name:'15m',exact:true}).getAttribute("aria-pressed")) === "true" ? 1 : 0;
check(pressed === 1, 'chart timeframe switching works');
await page.getByRole('button',{name:'1m',exact:true}).click();
await page.waitForTimeout(2500);

// ───────────────────────────── trading ─────────────────────────────
section('Trading — market order');

const cashBefore = num(await text('section[aria-label=Wallet] .num'));

// Empty form must not be submittable.
const submitDisabled = await page.locator('form button[type=submit]').isDisabled();
check(submitDisabled, 'buy button is disabled until the form is valid');

// Over-spend must be caught before submitting.
await page.fill('input[inputmode=decimal]', '999');
await page.waitForTimeout(900);
const overErr = await text('[role=alert]');
check(/not enough/i.test(overErr), 'over-spending is caught client-side', overErr.slice(0, 60));
const stillDisabled = await page.locator('form button[type=submit]').isDisabled();
check(stillDisabled, 'cannot submit an unaffordable order');

// Percentage helper.
await page.fill('input[inputmode=decimal]', '');
await page.locator('button:has-text("25%")').click();
await page.waitForTimeout(700);
const pctQty = await page.locator('input[inputmode=decimal]').inputValue();
check(Number(pctQty) > 0, 'percentage buttons fill an affordable quantity', pctQty);

// Real market buy.
await page.fill('input[inputmode=decimal]', '0.4');
await page.waitForTimeout(600);
await page.locator('form button[type=submit]').click();
await page.waitForTimeout(1500);
// Toasts self-dismiss after 6s, so assert while it's still on screen.
const toast = await page.locator('[aria-live=polite] article').count();
const toastText = await text('[aria-live=polite] article');
check(toast > 0, 'order execution raises a notification', toastText.replace(/\s+/g, ' ').slice(0, 60));
await page.waitForTimeout(3000);
const fillMsg = await text('[role=status]');
check(/filled/i.test(fillMsg), 'market buy fills with instant feedback', fillMsg.slice(0, 60));
await shot('03-after-buy');

// Wallet must reflect it.
await page.waitForTimeout(2000);
const walletText = await text('section[aria-label=Wallet]');
check(/BTC/.test(walletText), 'wallet shows the new holding');
const cashAfter = num(await text('section[aria-label=Wallet] .num'));
check(cashAfter < cashBefore, 'portfolio value reflects the fee paid', `${cashBefore} → ${cashAfter}`);


// ───────────────────────────── history ─────────────────────────────
section('Transaction history');
await page.locator('button:has-text("Transaction history")').click();
await page.waitForTimeout(1500);
const headers = await page.locator('section[aria-label*="activity"] th').allTextContents();
const need = ['Coin', 'Type', 'Quantity', 'Price', 'Time'];
const missing = need.filter((h) => !headers.some((x) => x.trim().toLowerCase().includes(h.toLowerCase())));
check(missing.length === 0, 'history shows coin, quantity, price, time and type', headers.join(', '));
const rowText = await text('section[aria-label*="activity"] tbody tr');
check(rowText.includes('BTC') && /Buy/i.test(rowText), 'the trade appears in history', rowText.replace(/\s+/g, ' ').slice(0, 70));
await shot('04-history');

// ───────────────────────────── limit + cancel ─────────────────────────────
section('Limit order and cancellation');
await page.locator('button:has-text("LIMIT")').click();
await page.waitForTimeout(600);
const inputs = page.locator('input[inputmode=decimal]');
await inputs.nth(0).fill('30000');   // price, far below market so it rests
await inputs.nth(1).fill('0.1');     // quantity
await page.waitForTimeout(700);
await page.locator('form button[type=submit]').click();
await page.waitForTimeout(4000);
const limitMsg = await text('[role=status]');
check(/placed|working/i.test(limitMsg), 'limit order is accepted and rests', limitMsg.slice(0, 60));

await page.locator('button:has-text("Open orders")').click();
await page.waitForTimeout(1500);
const openRow = await text('section[aria-label*="activity"] tbody tr');
check(/Limit/i.test(openRow), 'open order is listed', openRow.replace(/\s+/g, ' ').slice(0, 70));

// Reserved funds must be visible to the user.
const walletAfterLimit = await text('section[aria-label=Wallet]');
check(/reserved|held/i.test(walletAfterLimit), 'reserved funds are shown in the wallet');

const limitRowsBefore = await page.locator('section[aria-label*="activity"] tbody tr', { hasText: 'Limit' }).count();
await page.locator('section[aria-label*="activity"] tbody tr', { hasText: 'Limit' })
  .first().locator('button:has-text("Cancel")').click();
await page.waitForTimeout(4000);
const limitRowsAfter = await page.locator('section[aria-label*="activity"] tbody tr', { hasText: 'Limit' }).count();
check(limitRowsAfter < limitRowsBefore, 'cancelling removes the open order',
  `limit orders ${limitRowsBefore} → ${limitRowsAfter}`);
await shot('05-after-cancel');

// ───────────────────────────── stop-loss ─────────────────────────────
section('Stop-loss order');
await page.locator('button:has-text("Sell")').first().click();
await page.waitForTimeout(500);
await page.locator('button:has-text("STOP")').click();
await page.waitForTimeout(600);

const btcPrice = num(await text('section[aria-label=Markets] button:first-child .num'));
// Above market for a sell stop — must be refused as an immediate trigger.
await inputs.nth(0).fill(String(Math.round(btcPrice * 1.05)));
await inputs.nth(1).fill('0.05');
await page.waitForTimeout(900);
const stopWarn = await text('[role=alert]');
check(/below|immediately/i.test(stopWarn), 'stop above market is rejected before submit', stopWarn.slice(0, 70));

// Valid stop below market.
await inputs.nth(0).fill(String(Math.round(btcPrice * 0.9)));
await page.waitForTimeout(900);
await page.locator('form button[type=submit]').click();
await page.waitForTimeout(4000);
const stopMsg = await text('[role=status]');
check(/placed|working/i.test(stopMsg), 'valid stop-loss is accepted', stopMsg.slice(0, 60));
await shot('06-stop-placed');

// Clean up: cancel everything this run left resting.
await page.locator('button:has-text("Open orders")').click();
await page.waitForTimeout(1200);
let guard = 20;
while ((await page.locator('button:has-text("Cancel")').count()) > 0 && guard-- > 0) {
  await page.locator('button:has-text("Cancel")').first().click();
  await page.waitForTimeout(1200);
}
const leftover = await page.locator('button:has-text("Cancel")').count();
check(leftover === 0, 'all resting orders can be cancelled', `${leftover} left`);

// ───────────────────────────── leaderboard ─────────────────────────────
section('Leaderboard');
await page.locator('a:has-text("Leaderboard")').click();
await page.waitForTimeout(4000);
const lbRows = await page.locator('table tbody tr').count();
check(lbRows >= 1, 'leaderboard lists traders', `${lbRows} rows`);
const lbText = await text('table tbody tr');
check(/\d/.test(lbText), 'leaderboard shows portfolio values');
const youMarker = await page.locator('text=you').count();
check(youMarker > 0, "the signed-in user's own row is marked");
await shot('07-leaderboard');

// ───────────────────────────── responsive ─────────────────────────────
section('Responsive layout');
for (const [label, w, h] of [['mobile', 390, 844], ['tablet', 820, 1180], ['laptop', 1280, 800]]) {
  const c = await browser.newContext({ viewport: { width: w, height: h } });
  const p = await c.newPage();
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.fill('input[type=email]', 'demo@bitshift.app');
  await p.fill('input[type=password]', 'demotrader2024');
  await p.click('button[type=submit]');
  await p.waitForTimeout(6000);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, `${label} (${w}px) has no horizontal overflow`, `overflow ${overflow}px`);
  await p.screenshot({ path: `${SHOTS}/08-${label}.png` });
  await c.close();
}

// ───────────────────────────── accessibility ─────────────────────────────
section('Accessibility basics');
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
const noNameInputs = await page.evaluate(() =>
  [...document.querySelectorAll('input')].filter((i) => {
    const labelled = i.closest('label') || i.getAttribute('aria-label') || i.getAttribute('aria-labelledby');
    return !labelled;
  }).length
);
check(noNameInputs === 0, 'every input has an accessible name', `${noNameInputs} unlabelled`);

await page.keyboard.press('Tab');
const focusVisible = await page.evaluate(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  return getComputedStyle(el).outlineStyle !== 'none' || getComputedStyle(el).boxShadow !== 'none';
});
check(focusVisible, 'keyboard focus is visible');

// ───────────────────────────── console health ─────────────────────────────
section('Console');
check(consoleErrors.length === 0, 'no unexpected network or page errors', consoleErrors.slice(0, 3).join(' | ') || 'clean');

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${'═'.repeat(60)}`);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('\nFAILURES:');
  failed.forEach((f) => console.log(`  · ${f.name}${f.detail ? ` — ${f.detail}` : ''}`));
}
process.exit(failed.length ? 1 : 0);
