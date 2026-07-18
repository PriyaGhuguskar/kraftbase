import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { __setPriceForTest, __resetForTest } from '../src/market/priceCache.js';

export const app = createApp();

/** Wipe between tests. Order matters: children before parents. */
export async function resetDb() {
  await prisma.trade.deleteMany();
  await prisma.order.deleteMany();
  await prisma.balance.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
}

/**
 * Pin prices so tests are deterministic. Without this the engine would refuse
 * every order (no live feed in tests) and assertions would drift with the
 * real market.
 */
export function pinPrices(prices = { BTCUSDT: '60000', ETHUSDT: '3000' }) {
  __resetForTest();
  for (const [symbol, price] of Object.entries(prices)) __setPriceForTest(symbol, price);
}

let seq = 0;

/** Register a user and return an authenticated request helper. */
export async function signUp(overrides = {}) {
  const user = {
    email: `trader${++seq}-${Date.now()}@test.dev`,
    password: 'correcthorse99',
    displayName: `Trader ${seq}`,
    ...overrides,
  };

  const res = await request(app).post('/api/auth/register').send(user).expect(201);
  const token = res.body.data.accessToken;

  return {
    user: res.body.data.user,
    token,
    credentials: user,
    cookie: res.headers['set-cookie'],
    get: (path) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path, body) => request(app).post(path).set('Authorization', `Bearer ${token}`).send(body),
    del: (path) => request(app).delete(path).set('Authorization', `Bearer ${token}`),
  };
}

export const balanceOf = async (userId, asset) =>
  prisma.balance.findUnique({ where: { userId_asset: { userId, asset } } });
