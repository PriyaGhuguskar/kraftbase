import { D, ZERO } from '../lib/money.js';
import { tradeError } from '../lib/errors.js';
import { ALL_ASSETS, QUOTE_ASSET } from '../market/symbols.js';

/**
 * Balance mutations. Every function here takes a transaction client and assumes
 * the caller has already taken row locks via lockBalances().
 */

const min = (a, b) => (a.lt(b) ? a : b);

/**
 * Lock this user's rows for the given assets, FOR UPDATE.
 *
 * Assets are sorted first: two concurrent orders touching {BTC, USDT} will
 * always grab them in the same order, so they queue instead of deadlocking.
 * Without this, a BUY (locks USDT then BTC) racing a SELL (BTC then USDT)
 * deadlocks under load.
 */
export async function lockBalances(tx, userId, assets) {
  const wanted = [...new Set(assets)].sort();
  await ensureRows(tx, userId, wanted);
  // No ::uuid cast — Prisma stores String ids as `text`, so casting the
  // parameter would make this a text = uuid comparison and error out.
  await tx.$queryRaw`
    SELECT id FROM balances
    WHERE "userId" = ${userId} AND asset = ANY(${wanted}::text[])
    ORDER BY asset
    FOR UPDATE
  `;
}

/** Balance rows are created lazily, so make sure they exist before locking. */
async function ensureRows(tx, userId, assets) {
  for (const asset of assets) {
    await tx.balance.upsert({
      where: { userId_asset: { userId, asset } },
      create: { userId, asset, free: 0, locked: 0 },
      update: {},
    });
  }
}

export async function getBalance(tx, userId, asset) {
  const row = await tx.balance.findUnique({ where: { userId_asset: { userId, asset } } });
  return {
    asset,
    free: D(row?.free ?? 0),
    locked: D(row?.locked ?? 0),
  };
}

async function write(tx, userId, asset, { free, locked }) {
  // Guard rail: if the arithmetic above ever goes wrong we want a loud failure
  // inside the transaction, not a silently negative wallet.
  if (free.lt(0) || locked.lt(0)) {
    throw new Error(`balance invariant violated for ${userId}/${asset}: free=${free} locked=${locked}`);
  }
  await tx.balance.update({
    where: { userId_asset: { userId, asset } },
    data: { free: free.toFixed(), locked: locked.toFixed() },
  });
}

export async function credit(tx, userId, asset, amount) {
  const b = await getBalance(tx, userId, asset);
  await write(tx, userId, asset, { free: b.free.plus(D(amount)), locked: b.locked });
}

export async function debit(tx, userId, asset, amount) {
  const b = await getBalance(tx, userId, asset);
  const amt = D(amount);
  if (b.free.lt(amt)) {
    throw tradeError(`Insufficient ${asset}: need ${amt.toFixed()}, have ${b.free.toFixed()}`);
  }
  await write(tx, userId, asset, { free: b.free.minus(amt), locked: b.locked });
}

/** free -> locked. Used when an order opens. */
export async function reserve(tx, userId, asset, amount) {
  const b = await getBalance(tx, userId, asset);
  const amt = D(amount);
  if (b.free.lt(amt)) {
    throw tradeError(`Insufficient ${asset}: need ${amt.toFixed()}, have ${b.free.toFixed()}`);
  }
  await write(tx, userId, asset, { free: b.free.minus(amt), locked: b.locked.plus(amt) });
}

/** locked -> free. Used when an order is canceled, or partially refunded. */
export async function release(tx, userId, asset, amount) {
  const b = await getBalance(tx, userId, asset);
  const amt = D(amount);
  // Clamp rather than throw: releasing slightly more than is locked would mean
  // a rounding bug elsewhere, and stranding funds is worse than absorbing it.
  const take = min(amt, b.locked);
  await write(tx, userId, asset, { free: b.free.plus(take), locked: b.locked.minus(take) });
}

/** Spend from locked (an order filling), removing the funds entirely. */
export async function spendLocked(tx, userId, asset, amount) {
  const b = await getBalance(tx, userId, asset);
  const amt = D(amount);
  const take = min(amt, b.locked);
  await write(tx, userId, asset, { free: b.free, locked: b.locked.minus(take) });
}

export async function listBalances(client, userId) {
  const rows = await client.balance.findMany({ where: { userId }, orderBy: { asset: 'asc' } });
  const byAsset = new Map(rows.map((r) => [r.asset, r]));
  return ALL_ASSETS.map((asset) => {
    const r = byAsset.get(asset);
    return {
      asset,
      free: D(r?.free ?? 0),
      locked: D(r?.locked ?? 0),
      total: D(r?.free ?? 0).plus(D(r?.locked ?? 0)),
    };
  }).filter((b) => b.total.gt(0) || b.asset === QUOTE_ASSET);
}

export { ZERO };
