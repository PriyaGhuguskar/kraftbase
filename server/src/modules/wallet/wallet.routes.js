import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { ok } from '../../lib/response.js';
import { prisma } from '../../lib/prisma.js';
import { listBalances } from '../../engine/balances.js';
import { D, ZERO } from '../../lib/money.js';
import { getLastPrice } from '../../market/priceCache.js';
import { QUOTE_ASSET, MARKETS } from '../../market/symbols.js';

const router = Router();

const marketForAsset = (asset) => MARKETS.find((m) => m.base === asset);

/**
 * Wallet with every holding marked to the live market price, so the client
 * doesn't have to stitch balances and tickers together itself.
 */
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const balances = await listBalances(prisma, req.user.id);

    let portfolioValue = ZERO;
    const holdings = balances.map((b) => {
      const isQuote = b.asset === QUOTE_ASSET;
      const market = marketForAsset(b.asset);
      const price = isQuote ? D(1) : getLastPrice(market?.symbol);
      const value = price ? b.total.times(price) : null;

      if (value) portfolioValue = portfolioValue.plus(value);

      return {
        asset: b.asset,
        name: isQuote ? 'Tether USD' : market?.name ?? b.asset,
        symbol: market?.symbol ?? null,
        free: b.free.toFixed(),
        locked: b.locked.toFixed(),
        total: b.total.toFixed(),
        price: price ? price.toFixed() : null,
        value: value ? value.toFixed(2) : null,
      };
    });

    const cash = balances.find((b) => b.asset === QUOTE_ASSET);

    return ok(res, {
      portfolioValue: portfolioValue.toFixed(2),
      cash: (cash?.free ?? ZERO).toFixed(),
      cashLocked: (cash?.locked ?? ZERO).toFixed(),
      holdings,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
