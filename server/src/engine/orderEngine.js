import { EventEmitter } from 'node:events';
import { prisma } from '../lib/prisma.js';
import { D, floorTo, ZERO } from '../lib/money.js';
import { tradeError, notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getLastPrice } from '../market/priceCache.js';
import { FEE_RATE, QUOTE_ASSET, getMarket } from '../market/symbols.js';
import { credit, debit, getBalance, lockBalances, release, reserve, spendLocked } from './balances.js';

const log = logger.child({ mod: 'engine' });

/** Emits 'order' and 'trade' so the WS gateway can push updates to the owner. */
export const engineEvents = new EventEmitter();

const feeOn = (quoteAmount) => D(quoteAmount).times(FEE_RATE);

/**
 * What an order needs to have set aside while it sits open.
 *  BUY  — the quote cost at the limit price, plus fee. If it later fills
 *         cheaper, the difference is released back.
 *  SELL — the coins themselves.
 */
function reservationFor({ side, quantity, price }) {
  if (side === 'BUY') {
    const cost = D(quantity).times(D(price));
    return { asset: QUOTE_ASSET, amount: cost.plus(feeOn(cost)) };
  }
  return { asset: null, amount: D(quantity) }; // asset filled in by caller (base)
}

function validate({ symbol, side, type, quantity, price, stopPrice }) {
  const market = getMarket(symbol);
  if (!market) throw tradeError(`Unsupported market: ${symbol}`);

  const qty = floorTo(quantity, market.qtyDecimals);
  if (qty.lte(0)) {
    throw tradeError(
      `Quantity too small for ${market.symbol} — minimum step is ${10 ** -market.qtyDecimals}`
    );
  }

  let limitPrice = null;
  if (type === 'LIMIT') {
    if (price == null) throw tradeError('Limit orders need a price');
    limitPrice = floorTo(price, market.priceDecimals);
    if (limitPrice.lte(0)) throw tradeError('Price must be greater than zero');
  }

  let stop = null;
  if (type === 'STOP_LOSS') {
    if (stopPrice == null) throw tradeError('Stop orders need a stop price');
    stop = floorTo(stopPrice, market.priceDecimals);
    if (stop.lte(0)) throw tradeError('Stop price must be greater than zero');
  }

  return { market, qty, limitPrice, stop };
}

/**
 * Would a resting order trigger at this price?
 *  LIMIT BUY   — market fell to/below my bid
 *  LIMIT SELL  — market rose to/above my ask
 *  STOP BUY    — market rose through the stop (breakout entry)
 *  STOP SELL   — market fell through the stop (the classic stop-loss)
 */
export function shouldTrigger(order, marketPrice) {
  const p = D(marketPrice);
  if (order.type === 'LIMIT') {
    return order.side === 'BUY' ? p.lte(D(order.price)) : p.gte(D(order.price));
  }
  if (order.type === 'STOP_LOSS') {
    return order.side === 'SELL' ? p.lte(D(order.stopPrice)) : p.gte(D(order.stopPrice));
  }
  return false;
}

export async function placeOrder(userId, input) {
  const { market, qty, limitPrice, stop } = validate(input);
  const { side, type } = input;

  const marketPrice = getLastPrice(market.symbol);
  if (!marketPrice) {
    // No live price means no honest fill price. Refuse rather than invent one.
    throw tradeError(`No live price for ${market.symbol} yet — try again in a moment`);
  }

  if (type === 'MARKET') {
    return executeMarketOrder({ userId, market, side, qty, marketPrice });
  }

  // Reject orders that would fire the instant they're placed. Binance does the
  // same: a stop-loss sell above the market (or a stop-buy below it) is nearly
  // always a typo, and silently converting it to a market order is a nasty
  // surprise when real money is on the line.
  if (type === 'STOP_LOSS' && shouldTrigger({ type, side, stopPrice: stop }, marketPrice)) {
    const dir = side === 'SELL' ? 'below' : 'above';
    throw tradeError(
      `Stop price would trigger immediately — set it ${dir} the current price of ${marketPrice.toFixed()}`
    );
  }

  return openRestingOrder({ userId, market, side, type, qty, limitPrice, stop });
}

async function executeMarketOrder({ userId, market, side, qty, marketPrice }) {
  const order = await prisma.$transaction(async (tx) => {
    await lockBalances(tx, userId, [market.base, QUOTE_ASSET]);

    const created = await tx.order.create({
      data: {
        userId,
        symbol: market.symbol,
        side,
        type: 'MARKET',
        status: 'NEW',
        quantity: qty.toFixed(),
      },
    });

    return settleFill(tx, { order: created, market, price: marketPrice, qty, fromLocked: false });
  });

  emit(order);
  return order;
}

async function openRestingOrder({ userId, market, side, type, qty, limitPrice, stop }) {
  // A stop order reserves against its trigger price; a limit against its limit.
  const refPrice = type === 'LIMIT' ? limitPrice : stop;

  const res =
    side === 'BUY'
      ? reservationFor({ side, quantity: qty, price: refPrice })
      : { asset: market.base, amount: qty };
  const reservedAsset = side === 'BUY' ? QUOTE_ASSET : market.base;

  const order = await prisma.$transaction(async (tx) => {
    await lockBalances(tx, userId, [market.base, QUOTE_ASSET]);
    await reserve(tx, userId, reservedAsset, res.amount);

    return tx.order.create({
      data: {
        userId,
        symbol: market.symbol,
        side,
        type,
        status: 'NEW',
        quantity: qty.toFixed(),
        price: limitPrice ? limitPrice.toFixed() : null,
        stopPrice: stop ? stop.toFixed() : null,
        reservedAsset,
        reservedAmount: res.amount.toFixed(),
      },
    });
  });

  log.info({ orderId: order.id, symbol: market.symbol, side, type }, 'order opened');
  emit(order);
  return order;
}

/**
 * Move the money for a fill and close the order out. Must run inside a
 * transaction that already holds locks on both assets.
 *
 * Fees are charged in USDT on both sides. Real Binance takes the fee in
 * whichever asset you receive; charging it in the quote asset keeps the wallet
 * to one cash unit and is documented as a simplification in the README.
 */
async function settleFill(tx, { order, market, price, qty, fromLocked }) {
  const quote = qty.times(price);
  const fee = feeOn(quote);

  if (order.side === 'BUY') {
    const owed = quote.plus(fee);
    if (fromLocked) {
      const reserved = D(order.reservedAmount ?? 0);
      await spendLocked(tx, order.userId, QUOTE_ASSET, owed);
      // Filled below the limit? Hand back what we over-reserved.
      const refund = reserved.minus(owed);
      if (refund.gt(0)) await release(tx, order.userId, QUOTE_ASSET, refund);
    } else {
      await debit(tx, order.userId, QUOTE_ASSET, owed);
    }
    await credit(tx, order.userId, market.base, qty);
  } else {
    if (fromLocked) await spendLocked(tx, order.userId, market.base, qty);
    else await debit(tx, order.userId, market.base, qty);

    const proceeds = quote.minus(fee);
    await credit(tx, order.userId, QUOTE_ASSET, proceeds.gt(0) ? proceeds : ZERO);
  }

  const trade = await tx.trade.create({
    data: {
      orderId: order.id,
      userId: order.userId,
      symbol: market.symbol,
      side: order.side,
      quantity: qty.toFixed(),
      price: price.toFixed(),
      quoteAmount: quote.toFixed(),
      fee: fee.toFixed(),
      feeAsset: QUOTE_ASSET,
    },
  });

  const updated = await tx.order.update({
    where: { id: order.id },
    data: {
      status: 'FILLED',
      filledQty: qty.toFixed(),
      avgPrice: price.toFixed(),
      reservedAmount: null,
      reservedAsset: null,
    },
    include: { trades: true },
  });

  engineEvents.emit('trade', { userId: order.userId, trade });
  return updated;
}

/** Fill a resting order that the watcher has decided should trigger. */
export async function fillRestingOrder(orderId, price) {
  return prisma.$transaction(async (tx) => {
    // Re-read under lock: the order may have been canceled or already filled
    // by a concurrent tick between the watcher's read and now.
    const rows = await tx.$queryRaw`
      SELECT id FROM orders WHERE id = ${orderId} AND status = 'NEW' FOR UPDATE
    `;
    if (rows.length === 0) return null;

    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order || order.status !== 'NEW') return null;

    const mkt = getMarket(order.symbol);
    await lockBalances(tx, order.userId, [mkt.base, QUOTE_ASSET]);

    // Limit orders fill at their limit (you never do worse than you asked);
    // stops become market orders and fill at whatever the market is now.
    const fillPrice = order.type === 'LIMIT' ? D(order.price) : D(price);

    const filled = await settleFill(tx, {
      order,
      market: mkt,
      price: fillPrice,
      qty: D(order.quantity),
      fromLocked: true,
    });
    log.info({ orderId, price: fillPrice.toFixed() }, 'resting order filled');
    return filled;
  });
}

export async function cancelOrder(userId, orderId) {
  const order = await prisma.$transaction(async (tx) => {
    const existing = await tx.order.findFirst({ where: { id: orderId, userId } });
    if (!existing) throw notFound('Order not found');
    if (existing.status !== 'NEW') {
      throw tradeError(`Order is already ${existing.status.toLowerCase()}`);
    }

    const mkt = getMarket(existing.symbol);
    await lockBalances(tx, userId, [mkt.base, QUOTE_ASSET]);

    if (existing.reservedAsset && existing.reservedAmount) {
      await release(tx, userId, existing.reservedAsset, D(existing.reservedAmount));
    }

    return tx.order.update({
      where: { id: orderId },
      data: { status: 'CANCELED', reservedAmount: null, reservedAsset: null },
    });
  });

  log.info({ orderId }, 'order canceled');
  emit(order);
  return order;
}

function emit(order) {
  engineEvents.emit('order', { userId: order.userId, order });
}

export const __test = { validate, reservationFor, feeOn };
