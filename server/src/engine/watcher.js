import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { feed } from '../market/binanceFeed.js';
import { fillRestingOrder, shouldTrigger } from './orderEngine.js';

const log = logger.child({ mod: 'watcher' });

/**
 * Watches the ticker feed and fills resting limit/stop orders when the market
 * reaches them.
 *
 * Ticks arrive ~1/s per symbol and the DB round-trip is slower than that, so
 * an `inFlight` guard keeps a slow fill from being started twice by the next
 * tick. fillRestingOrder() re-checks status under a row lock anyway — this is
 * just to avoid the wasted work.
 */
class OrderWatcher {
  constructor() {
    this.inFlight = new Set();
    this.started = false;
  }

  start() {
    if (this.started) return;
    this.started = true;
    feed.on('ticker', (t) => {
      this.onPrice(t.symbol, t.lastPrice).catch((err) =>
        log.error({ err: err.message, symbol: t.symbol }, 'watcher tick failed')
      );
    });
    log.info('order watcher started');
  }

  async onPrice(symbol, price) {
    if (!price) return;

    const open = await prisma.order.findMany({
      where: { symbol, status: 'NEW', type: { in: ['LIMIT', 'STOP_LOSS'] } },
      orderBy: { createdAt: 'asc' }, // oldest resting order gets filled first
    });
    if (open.length === 0) return;

    for (const order of open) {
      if (this.inFlight.has(order.id)) continue;
      if (!shouldTrigger(order, price)) continue;

      this.inFlight.add(order.id);
      try {
        const filled = await fillRestingOrder(order.id, price);
        if (filled) log.info({ orderId: order.id, symbol, price }, 'triggered');
      } catch (err) {
        // A fill can legitimately fail — e.g. the user spent the reserved funds
        // via another path. Mark it rejected so it stops being retried forever.
        log.warn({ orderId: order.id, err: err.message }, 'fill failed, rejecting order');
        await prisma.order
          .update({
            where: { id: order.id },
            data: { status: 'REJECTED', rejectReason: err.message.slice(0, 200) },
          })
          .catch(() => {});
      } finally {
        this.inFlight.delete(order.id);
      }
    }
  }
}

export const watcher = new OrderWatcher();
