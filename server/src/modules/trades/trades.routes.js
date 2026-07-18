import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ok, paginated } from '../../lib/response.js';
import { prisma } from '../../lib/prisma.js';
import { D, ZERO } from '../../lib/money.js';
import { SYMBOLS } from '../../market/symbols.js';

const router = Router();

const listSchema = z.object({
  symbol: z.enum(SYMBOLS).optional(),
  side: z.enum(['BUY', 'SELL']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** Transaction history: coin, quantity, price, time, type. */
router.get('/', requireAuth, validate(listSchema, 'query'), async (req, res, next) => {
  try {
    const { symbol, side, page, limit } = req.validatedQuery;
    const where = { userId: req.user.id, ...(symbol && { symbol }), ...(side && { side }) };

    const [rows, total] = await Promise.all([
      prisma.trade.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.trade.count({ where }),
    ]);

    return paginated(res, rows.map(serialize), { total, page, limit });
  } catch (err) {
    return next(err);
  }
});

/** Headline numbers for the dashboard. */
router.get('/stats', requireAuth, async (req, res, next) => {
  try {
    const trades = await prisma.trade.findMany({ where: { userId: req.user.id } });

    let volume = ZERO;
    let fees = ZERO;
    for (const t of trades) {
      volume = volume.plus(D(t.quoteAmount));
      fees = fees.plus(D(t.fee));
    }

    return ok(res, {
      tradeCount: trades.length,
      totalVolume: volume.toFixed(2),
      totalFees: fees.toFixed(4),
    });
  } catch (err) {
    return next(err);
  }
});

function serialize(t) {
  return {
    id: t.id,
    orderId: t.orderId,
    symbol: t.symbol,
    side: t.side,
    quantity: String(t.quantity),
    price: String(t.price),
    quoteAmount: String(t.quoteAmount),
    fee: String(t.fee),
    feeAsset: t.feeAsset,
    createdAt: t.createdAt,
  };
}

export { serialize as serializeTrade };
export default router;
