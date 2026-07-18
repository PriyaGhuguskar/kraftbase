/**
 * Adversarial API checks: tries to break auth, read other users' data, and
 * cheat the order engine.
 *
 *   node scripts/validate-security.mjs
 */
const API = 'http://localhost:4000/api';

const results = [];
const check = (ok, name, detail = '') => {
  results.push({ ok, name, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const section = (t) => console.log(`\n── ${t} ──`);

const call = async (path, { method = 'GET', token, body, cookie } = {}) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json, headers: res.headers };
};

const uniq = Date.now().toString().slice(-8);
const mk = (n) => ({ email: `sec${n}${uniq}@test.dev`, password: 'securepass123', displayName: `Sec ${n}` });

// Two separate users to test isolation between them.
const aReg = await call('/auth/register', { method: 'POST', body: mk('a') });
const bReg = await call('/auth/register', { method: 'POST', body: mk('b') });
const A = { token: aReg.body.data.accessToken, id: aReg.body.data.user.id, cookie: aReg.headers.get('set-cookie') };
const B = { token: bReg.body.data.accessToken, id: bReg.body.data.user.id };

// ───────────────────────── authentication ─────────────────────────
section('Authentication');

const noAuth = await call('/wallet');
check(noAuth.status === 401, 'wallet requires authentication', `got ${noAuth.status}`);

for (const [label, token] of [
  ['garbage token', 'not-a-jwt'],
  ['malformed jwt', 'aaa.bbb.ccc'],
  // Correct structure, signed with the wrong key.
  ['wrong signature', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhdHRhY2tlciJ9.bad'],
  ['empty', ''],
]) {
  const r = await call('/wallet', { token });
  check(r.status === 401, `rejects ${label}`, `got ${r.status}`);
}

// The "none" algorithm attack: unsigned token claiming to be another user.
const noneToken = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: A.id })).toString('base64url')}.`;
const noneRes = await call('/wallet', { token: noneToken });
check(noneRes.status === 401, 'rejects an unsigned "alg: none" token', `got ${noneRes.status}`);

// ───────────────────────── user isolation ─────────────────────────
section('User isolation');

await call('/orders', { method: 'POST', token: A.token, body: { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.1' } });
const aOrders = await call('/orders', { token: A.token });
const orderId = aOrders.body.data[0]?.id;

const bSeesA = await call('/orders', { token: B.token });
check(bSeesA.body.data.length === 0, "user B cannot see user A's orders", `${bSeesA.body.data.length} visible`);

const bTrades = await call('/trades', { token: B.token });
check(bTrades.body.data.length === 0, "user B cannot see user A's trades", `${bTrades.body.data.length} visible`);

const bCancelsA = await call(`/orders/${orderId}`, { method: 'DELETE', token: B.token });
check(bCancelsA.status === 404, "user B cannot cancel user A's order", `got ${bCancelsA.status}`);

const bWallet = await call('/wallet', { token: B.token });
check(Number(bWallet.body.data.cash) === 100000, "user A's trade did not touch user B's balance", bWallet.body.data.cash);

// ───────────────────────── input tampering ─────────────────────────
section('Input tampering');

const tamper = [
  ['negative quantity', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '-5' }],
  ['zero quantity', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0' }],
  ['non-numeric quantity', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: 'abc' }],
  ['scientific notation', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1e10' }],
  ['unknown symbol', { symbol: 'HACKUSDT', side: 'BUY', type: 'MARKET', quantity: '1' }],
  ['unknown side', { symbol: 'BTCUSDT', side: 'STEAL', type: 'MARKET', quantity: '1' }],
  ['unknown type', { symbol: 'BTCUSDT', side: 'BUY', type: 'FREE', quantity: '1' }],
  ['negative limit price', { symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', quantity: '1', price: '-100' }],
  ['limit with no price', { symbol: 'BTCUSDT', side: 'BUY', type: 'LIMIT', quantity: '1' }],
  ['stop with no stopPrice', { symbol: 'BTCUSDT', side: 'SELL', type: 'STOP_LOSS', quantity: '1' }],
  ['sql in symbol', { symbol: "BTCUSDT'; DROP TABLE users;--", side: 'BUY', type: 'MARKET', quantity: '1' }],
  ['xss in symbol', { symbol: '<script>alert(1)</script>', side: 'BUY', type: 'MARKET', quantity: '1' }],
];

for (const [label, body] of tamper) {
  const r = await call('/orders', { method: 'POST', token: B.token, body });
  check(r.status >= 400 && r.status < 500, `rejects ${label}`, `got ${r.status}`);
}

// The database must still be intact after the injection attempts.
const stillAlive = await call('/wallet', { token: B.token });
check(stillAlive.status === 200, 'database survives injection attempts');

// A client must not be able to dictate the price it trades at.
const priceOverride = await call('/orders', {
  method: 'POST',
  token: B.token,
  body: { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.01', price: '1' },
});
const fillPrice = Number(priceOverride.body?.data?.avgPrice ?? 0);
check(fillPrice > 1000, 'client cannot dictate the market fill price', `filled at ${fillPrice}`);

// Injected balance fields must be ignored.
const before = Number((await call('/wallet', { token: B.token })).body.data.cash);
await call('/orders', {
  method: 'POST', token: B.token,
  body: { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.001', free: '999999999', userId: A.id },
});
const after = Number((await call('/wallet', { token: B.token })).body.data.cash);
check(after < before, 'injected balance and userId fields are ignored', `${before} → ${after}`);

// ───────────────────────── overdraft ─────────────────────────
section('Cannot spend what you do not have');

const overdraft = await call('/orders', {
  method: 'POST', token: B.token,
  body: { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1000' },
});
check(overdraft.status === 422, 'cannot overdraw cash', `got ${overdraft.status}`);

const phantomSell = await call('/orders', {
  method: 'POST', token: B.token,
  body: { symbol: 'ETHUSDT', side: 'SELL', type: 'MARKET', quantity: '50' },
});
check(phantomSell.status === 422, 'cannot sell coins you do not hold', `got ${phantomSell.status}`);

// Race: fire concurrent buys that individually fit but collectively don't.
const racer = await call('/auth/register', { method: 'POST', body: mk('race') });
const R = racer.body.data.accessToken;
const price = Number((await call('/market/ticker/BTCUSDT')).body.data.lastPrice);
const qty = (60000 / price).toFixed(6); // ~60% of the 100k balance each

const race = await Promise.all(
  Array.from({ length: 4 }, () =>
    call('/orders', { method: 'POST', token: R, body: { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: qty } })
  )
);
const accepted = race.filter((r) => r.status === 201).length;
const racerWallet = await call('/wallet', { token: R });
const cash = Number(racerWallet.body.data.cash);
check(accepted <= 1, 'concurrent overlapping buys cannot both succeed', `${accepted}/4 accepted`);
check(cash >= 0, 'balance never goes negative under concurrency', String(cash));

// ───────────────────────── session handling ─────────────────────────
section('Session handling');

const refreshed = await call('/auth/refresh', { method: 'POST', cookie: A.cookie });
check(refreshed.status === 200, 'refresh cookie yields a new access token');

const replay = await call('/auth/refresh', { method: 'POST', cookie: A.cookie });
check(replay.status === 401, 'a used refresh token cannot be replayed', `got ${replay.status}`);

const forgedCookie = await call('/auth/refresh', { method: 'POST', cookie: 'bs_refresh=made-up-value' });
check(forgedCookie.status === 401, 'forged refresh cookie is rejected');

// ───────────────────────── information leakage ─────────────────────────
section('Information leakage');

const meRes = await call('/auth/me', { token: B.token });
const meStr = JSON.stringify(meRes.body);
check(!meStr.includes('passwordHash') && !meStr.includes('$2a$'), 'password hash is never returned');

const unknownUser = await call('/auth/login', { method: 'POST', body: { email: 'nobody@nowhere.dev', password: 'whatever123' } });
const knownUser = await call('/auth/login', { method: 'POST', body: { email: mk('b').email, password: 'wrongpassword' } });
check(
  unknownUser.body.error.message === knownUser.body.error.message,
  'login does not reveal whether an email is registered',
  unknownUser.body.error.message
);

const notFound = await call('/orders/00000000-0000-0000-0000-000000000000', { method: 'DELETE', token: B.token });
check(notFound.status === 404 && !JSON.stringify(notFound.body).includes('prisma'), 'errors do not leak internals');

// ───────────────────────── rate limiting ─────────────────────────
section('Rate limiting');

const burst = await Promise.all(
  Array.from({ length: 14 }, () =>
    call('/auth/login', { method: 'POST', body: { email: `burst${uniq}@test.dev`, password: 'wrongpassword1' } })
  )
);
const limited = burst.filter((r) => r.status === 429).length;
check(limited > 0, 'repeated failed logins are rate limited', `${limited}/14 blocked`);

// ───────────────────────── security headers ─────────────────────────
section('Response headers');

const head = await fetch('http://localhost:4000/health');
check(head.headers.get('x-content-type-options') === 'nosniff', 'sets X-Content-Type-Options');
check(Boolean(head.headers.get('strict-transport-security')), 'sets HSTS');
check(!head.headers.get('x-powered-by'), 'does not advertise the framework');

const cookieHeader = aReg.headers.get('set-cookie') ?? '';
check(/HttpOnly/i.test(cookieHeader), 'refresh cookie is HttpOnly');
check(/SameSite/i.test(cookieHeader), 'refresh cookie sets SameSite');

console.log(`\n${'═'.repeat(60)}`);
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('\nFAILURES:');
  failed.forEach((f) => console.log(`  · ${f.name}${f.detail ? ` — ${f.detail}` : ''}`));
}
process.exit(failed.length ? 1 : 0);
