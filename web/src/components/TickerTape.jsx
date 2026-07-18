import { useMarket } from '../store/market.js';
import { baseOf, percent, price } from '../lib/format.js';

/**
 * The tape. Ticker tape is where public price display began, and it's the most
 * characteristic object in this subject's world — so it opens the page.
 *
 * The row is duplicated and the track translated by -50%, which makes the loop
 * seamless without measuring anything. aria-hidden on the clone so screen
 * readers hear each price once; the whole strip is decorative-but-live, and the
 * market list below carries the same data in an accessible table.
 */
export default function TickerTape() {
  const tickers = useMarket((s) => s.tickers);
  const rows = Object.values(tickers);

  if (rows.length === 0) {
    return <div className="h-9 border-b border-line bg-surface" aria-hidden="true" />;
  }

  const Item = ({ t }) => {
    const change = Number(t.priceChangePercent);
    return (
      <span className="inline-flex items-baseline gap-2 px-5">
        <span className="text-xs font-semibold tracking-wide">{baseOf(t.symbol)}</span>
        <span className="num text-xs text-text/90">{price(t.lastPrice)}</span>
        <span className={`num text-2xs ${change > 0 ? 'text-up' : change < 0 ? 'text-down' : 'text-muted'}`}>
          {percent(change)}
        </span>
      </span>
    );
  };

  return (
    <div className="relative h-9 overflow-hidden border-b border-line bg-surface">
      <div className="flex h-full w-max animate-tape items-center whitespace-nowrap will-change-transform">
        {rows.map((t) => (
          <Item key={t.symbol} t={t} />
        ))}
        <span aria-hidden="true" className="contents">
          {rows.map((t) => (
            <Item key={`dup-${t.symbol}`} t={t} />
          ))}
        </span>
      </div>
      {/* Fade the tape into the page edges so it reads as continuous. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-surface to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-surface to-transparent" />
    </div>
  );
}
