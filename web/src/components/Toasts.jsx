import { useEffect, useState } from 'react';
import { useMarket } from '../store/market.js';
import { baseOf, price as fmtPrice, qty as fmtQty } from '../lib/format.js';

const LIFETIME_MS = 6000;

/**
 * Notifies on order execution. These come from the server's account feed, not
 * from the response to the user's own click — so a limit order that fills
 * twenty minutes later still surfaces, which is the whole point.
 */
export default function Toasts() {
  const lastTrade = useMarket((s) => s.lastTrade);
  const lastOrder = useMarket((s) => s.lastOrder);
  const [items, setItems] = useState([]);

  useEffect(() => {
    if (!lastTrade) return;
    push({
      id: `t-${lastTrade.id}`,
      tone: lastTrade.side === 'BUY' ? 'up' : 'down',
      title: `${lastTrade.side === 'BUY' ? 'Bought' : 'Sold'} ${fmtQty(lastTrade.quantity)} ${baseOf(lastTrade.symbol)}`,
      body: `at ${fmtPrice(lastTrade.price)} USDT`,
    });
  }, [lastTrade]);

  useEffect(() => {
    // Fills already announce themselves via the trade event above; this covers
    // the states a trade never produces.
    if (!lastOrder || lastOrder.status === 'FILLED') return;
    const copy = {
      NEW: { tone: 'ember', title: 'Order working', body: 'It will fill when the market reaches your price.' },
      CANCELED: { tone: 'muted', title: 'Order canceled', body: 'Reserved funds are back in your balance.' },
      REJECTED: { tone: 'down', title: 'Order rejected', body: lastOrder.rejectReason ?? 'The order could not be filled.' },
    }[lastOrder.status];
    if (copy) push({ id: `o-${lastOrder.id}-${lastOrder.status}`, ...copy });
  }, [lastOrder]);

  function push(toast) {
    setItems((cur) => (cur.some((i) => i.id === toast.id) ? cur : [...cur, toast]));
    setTimeout(() => setItems((cur) => cur.filter((i) => i.id !== toast.id)), LIFETIME_MS);
  }

  const border = {
    up: 'border-l-up',
    down: 'border-l-down',
    ember: 'border-l-ember',
    muted: 'border-l-muted',
  };

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
    >
      {items.map((t) => (
        <article
          key={t.id}
          className={`pointer-events-auto border border-line ${border[t.tone]} border-l-2 bg-raised px-3 py-2.5 shadow-lg`}
        >
          <p className="text-xs font-semibold">{t.title}</p>
          <p className="num mt-0.5 text-2xs text-muted">{t.body}</p>
        </article>
      ))}
    </div>
  );
}
