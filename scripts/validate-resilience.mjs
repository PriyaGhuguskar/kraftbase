/**
 * Failure-mode checks: what happens when the socket drops, the client
 * disappears mid-subscription, or the server restarts under a live session.
 *
 *   node scripts/validate-resilience.mjs
 */
import WebSocket from 'ws';

const API = 'http://localhost:4000';
const results = [];
const check = (ok, name, detail = '') => {
  results.push({ ok, name, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const section = (t) => console.log(`\n── ${t} ──`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = async () => {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@bitshift.app', password: 'demotrader2024' }),
  });
  return (await res.json()).data.accessToken;
};

const status = async () => (await (await fetch(`${API}/api/market/status`)).json()).data;

const token = await login();

// ───────────────────── subscription refcounting ─────────────────────
section('Subscription lifecycle');

const before = await status();

// Open three clients on three different symbols.
const clients = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => {
  const ws = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'subscribe', symbol, channels: ['depth'] })));
  return ws;
});
await sleep(6000);

const during = await status();
check(during.streams > before.streams, 'subscribing opens upstream streams', `${before.streams} → ${during.streams}`);
check(during.books >= 3, 'a local order book is tracked per watched symbol', `${during.books} books`);

// Two clients on the SAME symbol should cost one subscription, not two.
const dupes = [1, 2].map(() => {
  const ws = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'subscribe', symbol: 'BTCUSDT', channels: ['depth'] })));
  return ws;
});
await sleep(5000);
const shared = await status();
check(shared.streams === during.streams, 'extra viewers of a symbol share one upstream stream', `still ${shared.streams}`);

// Closing the duplicates must not drop the stream the original still needs.
dupes.forEach((ws) => ws.close());
await sleep(4000);
const afterDupes = await status();
check(afterDupes.streams === during.streams, 'a leaving viewer does not cut off the others', `${afterDupes.streams} streams`);

// Closing everything must release every stream — this is the leak check.
clients.forEach((ws) => ws.close());
await sleep(5000);
const after = await status();
check(after.streams === before.streams, 'all streams released when the last client leaves', `${before.streams} → ${after.streams}`);
check(after.books === 0, 'order books are torn down with their subscribers', `${after.books} books`);

// ───────────────────── abrupt disconnect ─────────────────────
section('Abrupt disconnect');

const rude = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
await new Promise((r) => rude.on('open', r));
rude.send(JSON.stringify({ type: 'subscribe', symbol: 'ADAUSDT', channels: ['depth'] }));
await sleep(4000);
// terminate() kills the socket without a close handshake, like a dropped phone.
rude.terminate();
await sleep(5000);
const afterRude = await status();
check(afterRude.streams === before.streams, 'a hard-killed client still releases its streams', `${afterRude.streams} streams`);

// ───────────────────── reconnect after server restart ─────────────────────
section('Server restart under a live session');

const beforeRestart = await fetch(`${API}/api/wallet`, { headers: { Authorization: `Bearer ${token}` } });
check(beforeRestart.status === 200, 'session works before restart');

console.log('     (restarting the API…)');
const { execSync, spawn } = await import('node:child_process');
try {
  execSync("pkill -f 'node --env-file=../.env src/index.js'", { stdio: 'ignore' });
} catch { /* no match is fine */ }
await sleep(2000);

const down = await fetch(`${API}/health`).catch(() => null);
check(down === null, 'API is genuinely down mid-test');

spawn('node', ['--env-file=../.env', 'src/index.js'], {
  cwd: new URL('../server', import.meta.url).pathname,
  detached: true,
  stdio: 'ignore',
}).unref();

// Wait for it to come back.
let up = false;
for (let i = 0; i < 30 && !up; i++) {
  await sleep(1000);
  up = await fetch(`${API}/health`).then((r) => r.ok).catch(() => false);
}
check(up, 'API comes back up');

await sleep(8000);
const feed = await status();
check(feed.connected, 'Binance feed reconnects automatically after restart');

// The old access token is a JWT, so it must survive a restart — no session
// store to lose.
const afterRestart = await fetch(`${API}/api/wallet`, { headers: { Authorization: `Bearer ${token}` } });
check(afterRestart.status === 200, 'existing access token still works after restart', `got ${afterRestart.status}`);

// Data must have survived too.
const wallet = await afterRestart.json();
check(Number(wallet.data.portfolioValue) > 0, 'balances survive a restart', wallet.data.portfolioValue);

const trades = await (await fetch(`${API}/api/trades`, { headers: { Authorization: `Bearer ${token}` } })).json();
check(Array.isArray(trades.data), 'trade history survives a restart', `${trades.data.length} trades`);

// ───────────────────── client reconnect ─────────────────────
section('Client reconnect');

const rc = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
const got = { snapshot: 0, ticker: 0 };
rc.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.type in got) got[m.type]++;
});
await new Promise((r) => rc.on('open', r));
await sleep(7000);
check(got.snapshot === 1, 'a new client receives an immediate snapshot', `${got.snapshot}`);
check(got.ticker > 0, 'a new client receives live ticks', `${got.ticker} ticks`);
rc.close();

// ───────────────────── malformed input over the socket ─────────────────────
section('Socket robustness');

const junk = new WebSocket(`ws://localhost:4000/ws?token=${token}`);
await new Promise((r) => junk.on('open', r));
const errors = [];
junk.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.type === 'error') errors.push(m.data.message);
});

junk.send('this is not json');
junk.send(JSON.stringify({ type: 'nonsense' }));
junk.send(JSON.stringify({ type: 'subscribe', symbol: 'FAKECOIN' }));
junk.send(JSON.stringify({ type: 'subscribe', symbol: 'BTCUSDT', channels: ['kline'], interval: '99y' }));
await sleep(3000);

check(errors.length >= 3, 'malformed socket messages get error replies, not a crash', `${errors.length} handled`);
check(junk.readyState === WebSocket.OPEN, 'socket stays open after bad input');
const alive = await fetch(`${API}/health`).then((r) => r.ok);
check(alive, 'server survives malformed socket traffic');
junk.close();

// An unauthenticated socket should still get public data, but no account feed.
const anon = new WebSocket('ws://localhost:4000/ws');
const anonMsgs = [];
anon.on('message', (raw) => anonMsgs.push(JSON.parse(raw).type));
await new Promise((r) => anon.on('open', r));
await sleep(5000);
check(anonMsgs.includes('ticker'), 'anonymous clients receive public market data');
const snap = anonMsgs.filter((t) => t === 'snapshot').length;
check(snap === 1, 'anonymous client gets a snapshot');
anon.close();

console.log(`\n${'═'.repeat(60)}`);
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('\nFAILURES:');
  failed.forEach((f) => console.log(`  · ${f.name}${f.detail ? ` — ${f.detail}` : ''}`));
}
process.exit(failed.length ? 1 : 0);
