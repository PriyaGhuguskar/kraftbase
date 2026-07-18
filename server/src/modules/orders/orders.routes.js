import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { orderLimiter } from '../../middleware/rateLimit.js';
import { created, ok, paginated } from '../../lib/response.js';
import { prisma } from '../../lib/prisma.js';
import { cancelOrder, placeOrder } from '../../engine/orderEngine.js';
import { SYMBOLS } from '../../market/symbols.js';

const router = Router();

// Quantities and prices arrive as strings to survive Decimal precision — a
// float would already have lost digits before it reached us.
const decimalString = (label) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d+(\.\d+)?$/.test(v), `${label} must be a positive number`)
    .refine((v) => Number(v) > 0, `${label} must be greater than zero`);

const placeSchema = z
  .object({
    symbol: z.enum(SYMBOLS),
    side: z.enum(['BUY', 'SELL']),
    type: z.enum(['MARKET', 'LIMIT', 'STOP_LOSS']),
    quantity: decimalString('Quantity'),
    price: decimalString('Price').optional(),
    stopPrice: decimalString('Stop price').optional(),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'LIMIT' && !v.price) {
      ctx.addIssue({ code: 'custom', path: ['price'], message: 'Limit orders need a price' });
    }
    if (v.type === 'STOP_LOSS' && !v.stopPrice) {
      ctx.addIssue({ code: 'custom', path: ['stopPrice'], message: 'Stop orders need a stop price' });
    }
  });

const listSchema = z.object({
  status: z.enum(['NEW', 'FILLED', 'CANCELED', 'REJECTED']).optional(),
  symbol: z.enum(SYMBOLS).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.post('/', requireAuth, orderLimiter, validate(placeSchema), async (req, res, next) => {
  try {
    const order = await placeOrder(req.user.id, req.body);
    return created(res, serialize(order));
  } catch (err) {
    return next(err);
  }
});

router.get('/', requireAuth, validate(listSchema, 'query'), async (req, res, next) => {
  try {
    const { status, symbol, page, limit } = req.validatedQuery;
    const where = { userId: req.user.id, ...(status && { status }), ...(symbol && { symbol }) };

    const [rows, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);

    return paginated(res, rows.map(serialize), { total, page, limit });
  } catch (err) {
    return next(err);
  }
});

/** Open orders — what the client polls/streams to render the working list. */
router.get('/open', requireAuth, async (req, res, next) => {
  try {
    const rows = await prisma.order.findMany({
      where: { userId: req.user.id, status: 'NEW' },
      orderBy: { createdAt: 'desc' },
    });
    return ok(res, rows.map(serialize));
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const order = await cancelOrder(req.user.id, req.params.id);
    return ok(res, serialize(order));
  } catch (err) {
    return next(err);
  }
});

/** Prisma hands back Decimal objects; the wire format is strings. */
function serialize(o) {
  return {
    id: o.id,
    symbol: o.symbol,
    side: o.side,
    type: o.type,
    status: o.status,
    quantity: String(o.quantity),
    price: o.price != null ? String(o.price) : null,
    stopPrice: o.stopPrice != null ? String(o.stopPrice) : null,
    filledQty: String(o.filledQty),
    avgPrice: o.avgPrice != null ? String(o.avgPrice) : null,
    rejectReason: o.rejectReason ?? null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

export { serialize as serializeOrder };
export default router;
