import { Router } from 'express';
import { ok } from '../../lib/response.js';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { D, ZERO } from '../../lib/money.js';
import { getLastPrice } from '../../market/priceCache.js';
import { MARKETS, QUOTE_ASSET } from '../../market/symbols.js';
import { requireAuth } from '../../middleware/auth.js';

const router = Router();

const symbolForAsset = new Map(MARKETS.map((m) => [m.base, m.symbol]));

// Every entry is marked to the live price, so this changes on every tick.
// Recomputing per request would mean a full table scan each time; 10s of
// staleness is invisible on a leaderboard and keeps the query off the hot path.
let cache = { at: 0, rows: [] };
const TTL_MS = 10_000;

function valueOf(balances) {
  let total = ZERO;
  for (const b of balances) {
    const amount = D(b.free).plus(D(b.locked));
    if (amount.lte(0)) continue;

    if (b.asset === QUOTE_ASSET) {
      total = total.plus(amount);
      continue;
    }
    const price = getLastPrice(symbolForAsset.get(b.asset));
    if (price) total = total.plus(amount.times(price));
    // An asset with no live price is skipped rather than counted at zero —
    // undercounting someone's net worth is worse than briefly omitting it.
  }
  return total;
}

async function computeLeaderboard() {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      displayName: true,
      createdAt: true,
      balances: { select: { asset: true, free: true, locked: true } },
      _count: { select: { trades: true } },
    },
  });

  const start = D(env.SIGNUP_BONUS_USDT);

  return users
    .map((u) => {
      const value = valueOf(u.balances);
      const pnl = value.minus(start);
      return {
        userId: u.id,
        displayName: u.displayName,
        portfolioValue: value.toFixed(2),
        pnl: pnl.toFixed(2),
        pnlPercent: start.gt(0) ? pnl.div(start).times(100).toFixed(2) : '0.00',
        trades: u._count.trades,
      };
    })
    .sort((a, b) => Number(b.portfolioValue) - Number(a.portfolioValue))
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Top traders by portfolio value, plus the caller's own rank. */
router.get('/', requireAuth, async (req, res, next) => {
  try {
    if (Date.now() - cache.at > TTL_MS) {
      cache = { at: Date.now(), rows: await computeLeaderboard() };
    }

    const top = cache.rows.slice(0, 20);
    const me = cache.rows.find((r) => r.userId === req.user.id) ?? null;

    return ok(res, {
      top,
      me,
      startingBalance: D(env.SIGNUP_BONUS_USDT).toFixed(2),
      updatedAt: new Date(cache.at).toISOString(),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
