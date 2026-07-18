import { useMemo } from 'react';
import { useMarket } from '../store/market.js';
import { price as fmtPrice, qty as fmtQty } from '../lib/format.js';

const ROWS = 12;

/**
 * Market depth. The bars behind each row are cumulative volume, not per-level
 * size — that's what tells you where the wall actually is, which is the whole
 * reason to look at a book.
 */
export default function OrderBook({ onPickPrice }) {
  const book = useMarket((s) => s.book);
  const symbol = useMarket((s) => s.activeSymbol);
  const ticker = useMarket((s) => s.tickers[symbol]);

  const { bids, asks, max } = useMemo(() => {
    if (!book) return { bids: [], asks: [], max: 0 };

    const cumulate = (levels) => {
      let running = 0;
      return levels.slice(0, ROWS).map((l) => {
        running += Number(l.qty);
        return { ...l, total: running };
      });
    };

    const b = cumulate(book.bids);
    const a = cumulate(book.asks);
    // Both sides share one scale, so a heavy bid side visibly outweighs the ask
    // side instead of each being normalised to its own maximum.
    return { bids: b, asks: a, max: Math.max(b.at(-1)?.total ?? 0, a.at(-1)?.total ?? 0) };
  }, [book]);

  const spread =
    asks[0] && bids[0] ? Number(asks[0].price) - Number(bids[0].price) : null;
  const spreadPct = spread && bids[0] ? (spread / Number(bids[0].price)) * 100 : null;

  const Row = ({ level, side }) => {
    const pct = max > 0 ? (level.total / max) * 100 : 0;
    return (
      <button
        type="button"
        onClick={() => onPickPrice?.(level.price)}
        title={`Use ${fmtPrice(level.price)} in the order form`}
        className="relative grid w-full grid-cols-[1fr_auto] items-center px-3 py-[3px] text-left hover:bg-raised/60"
      >
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 right-0 ${side === 'bid' ? 'bg-up/10' : 'bg-down/10'}`}
          style={{ width: `${pct}%` }}
        />
        <span className={`num relative text-xs ${side === 'bid' ? 'text-up' : 'text-down'}`}>
          {fmtPrice(level.price)}
        </span>
        <span className="num relative text-xs text-muted">{fmtQty(level.qty)}</span>
      </button>
    );
  };

  if (!book?.ready) {
    return (
      <section className="panel flex h-full flex-col">
        <Header />
        <div className="flex flex-1 items-center justify-center px-4 py-10 text-center">
          <p className="text-xs text-muted">
            <span className="mr-2 inline-block h-1.5 w-1.5 animate-pulse2 rounded-full bg-ember align-middle" />
            Loading the book…
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel flex h-full flex-col" aria-label={`Order book for ${symbol}`}>
      <Header />

      <div className="grid grid-cols-[1fr_auto] px-3 pb-1 pt-2">
        <span className="eyebrow">Price</span>
        <span className="eyebrow">Size</span>
      </div>

      {/* Asks read downward toward the spread, so the best ask sits next to it. */}
      <div className="flex flex-col-reverse">
        {asks.map((l) => (
          <Row key={`a-${l.price}`} level={l} side="ask" />
        ))}
      </div>

      <div className="my-1 flex items-baseline justify-between border-y border-line bg-raised/40 px-3 py-2">
        <span className="num text-sm font-semibold text-text">
          {ticker ? fmtPrice(ticker.lastPrice) : '—'}
        </span>
        <span className="num text-2xs text-muted">
          {spread != null ? `${fmtPrice(spread)} · ${spreadPct.toFixed(3)}%` : '—'}
        </span>
      </div>

      <div>
        {bids.map((l) => (
          <Row key={`b-${l.price}`} level={l} side="bid" />
        ))}
      </div>
    </section>
  );
}

function Header() {
  return (
    <header className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5">
      <h2 className="eyebrow">Order book</h2>
      {/* The per-row title attribute already explains the click target; this
          just hints that the rows are interactive at all. */}
      <span className="eyebrow whitespace-nowrap normal-case tracking-normal opacity-70">
        Click to fill
      </span>
    </header>
  );
}
