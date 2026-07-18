import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { balanceOf, pinPrices, resetDb, signUp } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { fillRestingOrder } from '../src/engine/orderEngine.js';
import { __setPriceForTest } from '../src/market/priceCache.js';

const BTC_PRICE = 60_000;

beforeEach(async () => {
  await resetDb();
  pinPrices({ BTCUSDT: String(BTC_PRICE), ETHUSDT: '3000' });
});

afterAll(() => prisma.$disconnect());

describe('market orders', () => {
  it('buys, debiting cash plus fee and crediting the coin', async () => {
    const trader = await signUp();

    const res = await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.5' })
      .expect(201);

    expect(res.body.data.status).toBe('FILLED');
    expect(Number(res.body.data.avgPrice)).toBe(BTC_PRICE);

    const gross = 0.5 * BTC_PRICE; // 30,000
    const fee = gross * 0.001; // 30
    const usdt = await balanceOf(trader.user.id, 'USDT');
    const btc = await balanceOf(trader.user.id, 'BTC');

    expect(Number(usdt.free)).toBeCloseTo(100_000 - gross - fee, 6);
    expect(Number(btc.free)).toBe(0.5);
  });

  it('sells, crediting proceeds net of fee', async () => {
    const trader = await signUp();
    await trader.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' });

    const before = Number((await balanceOf(trader.user.id, 'USDT')).free);
    await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'SELL', type: 'MARKET', quantity: '0.4' })
      .expect(201);

    const gross = 0.4 * BTC_PRICE;
    const after = Number((await balanceOf(trader.user.id, 'USDT')).free);
    expect(after - before).toBeCloseTo(gross - gross * 0.001, 6);

    const btc = await balanceOf(trader.user.id, 'BTC');
    expect(Number(btc.free)).toBeCloseTo(0.6, 8);
  });

  it('writes a trade record with the numbers the history screen needs', async () => {
    const trader = await signUp();
    await trader.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.25' });

    const res = await trader.get('/api/trades').expect(200);
    const [trade] = res.body.data;

    expect(trade.symbol).toBe('BTCUSDT');
    expect(trade.side).toBe('BUY');
    expect(Number(trade.quantity)).toBe(0.25);
    expect(Number(trade.price)).toBe(BTC_PRICE);
    expect(Number(trade.quoteAmount)).toBe(0.25 * BTC_PRICE);
    expect(trade.feeAsset).toBe('USDT');
    expect(trade.createdAt).toBeTruthy();
  });
});

describe('rejections', () => {
  it('refuses to spend more cash than the user has', async () => {
    const trader = await signUp();
    const res = await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '100' })
      .expect(422);

    expect(res.body.error.code).toBe('TRADE_REJECTED');

    // The failed order must not have moved anything.
    const usdt = await balanceOf(trader.user.id, 'USDT');
    expect(Number(usdt.free)).toBe(100_000);
    expect(await prisma.trade.count()).toBe(0);
  });

  it('refuses to sell coins the user does not hold', async () => {
    const trader = await signUp();
    await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'SELL', type: 'MARKET', quantity: '1' })
      .expect(422);
  });

  it('rejects an unlisted market', async () => {
    const trader = await signUp();
    await trader
      .post('/api/orders', { symbol: 'FAKEUSDT', side: 'BUY', type: 'MARKET', quantity: '1' })
      .expect(400);
  });

  it('rejects zero and negative quantities', async () => {
    const trader = await signUp();
    for (const quantity of ['0', '-1']) {
      await trader
        .post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity })
        .expect(400);
    }
  });

  it('rejects a quantity below the market step size', async () => {
    const trader = await signUp();
    // BTC steps at 6dp, so this truncates to zero.
    const res = await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.0000001' })
      .expect(422);

    expect(res.body.error.message).toMatch(/too small/i);
  });

  it('rejects a stop that would fire the moment it is placed', async () => {
    const trader = await signUp();
    await trader.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' });

    const res = await trader
      .post('/api/orders', {
        symbol: 'BTCUSDT',
        side: 'SELL',
        type: 'STOP_LOSS',
        quantity: '0.1',
        stopPrice: String(BTC_PRICE + 5000), // above market: would trigger at once
      })
      .expect(422);

    expect(res.body.error.message).toMatch(/trigger immediately/i);
  });
});

describe('resting orders and fund reservation', () => {
  it('moves cash from free to locked when a limit buy opens', async () => {
    const trader = await signUp();
    const res = await trader
      .post('/api/orders', {
        symbol: 'BTCUSDT',
        side: 'BUY',
        type: 'LIMIT',
        quantity: '1',
        price: '30000',
      })
      .expect(201);

    expect(res.body.data.status).toBe('NEW');

    const usdt = await balanceOf(trader.user.id, 'USDT');
    const reserved = 30_000 * 1.001; // cost plus fee
    expect(Number(usdt.locked)).toBeCloseTo(reserved, 6);
    expect(Number(usdt.free)).toBeCloseTo(100_000 - reserved, 6);
  });

  it('locks the coins when a limit sell opens', async () => {
    const trader = await signUp();
    await trader.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' });

    await trader
      .post('/api/orders', {
        symbol: 'BTCUSDT',
        side: 'SELL',
        type: 'LIMIT',
        quantity: '0.5',
        price: '70000',
      })
      .expect(201);

    const btc = await balanceOf(trader.user.id, 'BTC');
    expect(Number(btc.locked)).toBe(0.5);
    expect(Number(btc.free)).toBe(0.5);
  });

  it('cannot spend cash that is reserved by an open order', async () => {
    const trader = await signUp();
    // Reserve almost everything.
    await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1.6',
      price: '60000',
    });

    // Only ~4k free now, so a 1 BTC market buy must fail.
    await trader
      .post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' })
      .expect(422);
  });

  it('returns the reservation when the order is canceled', async () => {
    const trader = await signUp();
    const res = await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '30000',
    });

    await trader.del(`/api/orders/${res.body.data.id}`).expect(200);

    const usdt = await balanceOf(trader.user.id, 'USDT');
    expect(Number(usdt.locked)).toBe(0);
    expect(Number(usdt.free)).toBeCloseTo(100_000, 6);
  });

  it('will not cancel an order twice', async () => {
    const trader = await signUp();
    const res = await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '30000',
    });

    await trader.del(`/api/orders/${res.body.data.id}`).expect(200);
    await trader.del(`/api/orders/${res.body.data.id}`).expect(422);
  });

  it("will not cancel someone else's order", async () => {
    const alice = await signUp();
    const mallory = await signUp();

    const res = await alice.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '30000',
    });

    await mallory.del(`/api/orders/${res.body.data.id}`).expect(404);

    // And Alice's funds are untouched.
    const usdt = await balanceOf(alice.user.id, 'USDT');
    expect(Number(usdt.locked)).toBeGreaterThan(0);
  });
});

describe('filling a resting order', () => {
  it('fills a limit buy at the limit price and refunds the over-reservation', async () => {
    const trader = await signUp();
    const res = await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '50000',
    });

    // Market falls to the bid.
    __setPriceForTest('BTCUSDT', '49000');
    const filled = await fillRestingOrder(res.body.data.id, '49000');

    // A limit order fills at its limit — the trader never does worse than asked.
    expect(Number(filled.avgPrice)).toBe(50_000);

    const usdt = await balanceOf(trader.user.id, 'USDT');
    const btc = await balanceOf(trader.user.id, 'BTC');
    expect(Number(btc.free)).toBe(1);
    expect(Number(usdt.locked)).toBe(0); // nothing stranded
    expect(Number(usdt.free)).toBeCloseTo(100_000 - 50_000 - 50, 6);
  });

  it('is idempotent — a second fill attempt does nothing', async () => {
    const trader = await signUp();
    const res = await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '50000',
    });

    await fillRestingOrder(res.body.data.id, '50000');
    const second = await fillRestingOrder(res.body.data.id, '50000');

    // Without the status re-check under lock, this would double-charge.
    expect(second).toBeNull();
    expect(await prisma.trade.count()).toBe(1);

    const btc = await balanceOf(trader.user.id, 'BTC');
    expect(Number(btc.free)).toBe(1);
  });

  it('does not fill an order that was already canceled', async () => {
    const trader = await signUp();
    const res = await trader.post('/api/orders', {
      symbol: 'BTCUSDT',
      side: 'BUY',
      type: 'LIMIT',
      quantity: '1',
      price: '50000',
    });

    await trader.del(`/api/orders/${res.body.data.id}`);
    expect(await fillRestingOrder(res.body.data.id, '50000')).toBeNull();
    expect(await prisma.trade.count()).toBe(0);
  });
});

describe('wallet', () => {
  it('values holdings at the live price', async () => {
    const trader = await signUp();
    await trader.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' });

    const res = await trader.get('/api/wallet').expect(200);
    const btc = res.body.data.holdings.find((h) => h.asset === 'BTC');

    expect(Number(btc.total)).toBe(1);
    expect(Number(btc.value)).toBeCloseTo(BTC_PRICE, 2);

    // Cash + coin ≈ starting balance, less the fee paid.
    expect(Number(res.body.data.portfolioValue)).toBeCloseTo(100_000 - 60, 0);
  });

  it('starts a new account with cash and nothing else', async () => {
    const trader = await signUp();
    const res = await trader.get('/api/wallet').expect(200);

    expect(Number(res.body.data.cash)).toBe(100_000);
    expect(res.body.data.holdings.filter((h) => h.asset !== 'USDT')).toHaveLength(0);
  });
});

describe('isolation between users', () => {
  it('shows each trader only their own orders and trades', async () => {
    const alice = await signUp();
    const bob = await signUp();

    await alice.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '0.5' });

    expect((await bob.get('/api/trades')).body.data).toHaveLength(0);
    expect((await alice.get('/api/trades')).body.data).toHaveLength(1);
  });

  it('keeps balances separate', async () => {
    const alice = await signUp();
    const bob = await signUp();

    await alice.post('/api/orders', { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', quantity: '1' });

    const bobWallet = await bob.get('/api/wallet');
    expect(Number(bobWallet.body.data.cash)).toBe(100_000);
  });
});
