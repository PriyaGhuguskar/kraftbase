import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { ok } from '../../lib/response.js';
import { badRequest, AppError } from '../../lib/errors.js';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { feed } from '../../market/binanceFeed.js';
import { getAllTickers, getTicker } from '../../market/priceCache.js';
import { MARKETS, SYMBOLS, getMarket, FEE_RATE } from '../../market/symbols.js';

const router = Router();
const log = logger.child({ mod: 'market' });

/** Static catalogue — what's tradeable and at what precision. */
router.get('/markets', (_req, res) =>
  ok(res, { markets: MARKETS, feeRate: FEE_RATE })
);

/** Live tickers for every market. The WS feed is the realtime path; this is
 *  the initial paint so the dashboard isn't empty on first load. */
router.get('/tickers', (_req, res) => ok(res, getAllTickers()));

router.get('/ticker/:symbol', (req, res, next) => {
  const market = getMarket(req.params.symbol);
  if (!market) return next(badRequest(`Unsupported market: ${req.params.symbol}`));

  const ticker = getTicker(market.symbol);
  if (!ticker) return next(new AppError(503, 'FEED_WARMING', 'Price feed is still warming up'));
  return ok(res, ticker);
});

/** Current book snapshot. Only populated while someone is subscribed. */
router.get('/depth/:symbol', (req, res, next) => {
  const market = getMarket(req.params.symbol);
  if (!market) return next(badRequest(`Unsupported market: ${req.params.symbol}`));
  return ok(res, feed.bookFor(market.symbol) ?? { symbol: market.symbol, bids: [], asks: [], ready: false });
});

const klineSchema = z.object({
  interval: z.enum(['1m', '5m', '15m', '1h', '4h', '1d']).default('1m'),
  limit: z.coerce.number().int().min(10).max(1000).default(200),
});

/**
 * Historical candles for the chart, proxied from Binance REST.
 *
 * Proxied rather than called from the browser for two reasons: it keeps the
 * client off Binance's rate limit (which is per-IP and would be shared by every
 * user behind a NAT), and the short cache means N users on the same symbol cost
 * one upstream call instead of N.
 */
const klineCache = new Map(); // `${symbol}:${interval}` -> { at, data }
const KLINE_TTL_MS = 5_000;

router.get('/klines/:symbol', validate(klineSchema, 'query'), async (req, res, next) => {
  const market = getMarket(req.params.symbol);
  if (!market) return next(badRequest(`Unsupported market: ${req.params.symbol}`));

  const { interval, limit } = req.validatedQuery;
  const key = `${market.symbol}:${interval}:${limit}`;
  const hit = klineCache.get(key);
  if (hit && Date.now() - hit.at < KLINE_TTL_MS) return ok(res, hit.data);

  try {
    const url = `${env.BINANCE_REST_URL}/api/v3/klines?symbol=${market.symbol}&interval=${interval}&limit=${limit}`;
    const upstream = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!upstream.ok) throw new Error(`binance klines ${upstream.status}`);

    const raw = await upstream.json();
    const data = raw.map(([openTime, open, high, low, close, volume, closeTime]) => ({
      openTime,
      open,
      high,
      low,
      close,
      volume,
      closeTime,
    }));

    klineCache.set(key, { at: Date.now(), data });
    return ok(res, data);
  } catch (err) {
    log.warn({ err: err.message, symbol: market.symbol }, 'kline fetch failed');
    // Stale beats blank: if we ever had candles, serve them rather than error.
    if (hit) return ok(res, hit.data);
    return next(new AppError(502, 'UPSTREAM', 'Could not load chart data'));
  }
});

router.get('/status', (_req, res) =>
  ok(res, { ...feed.status(), symbols: SYMBOLS.length })
);

export default router;
