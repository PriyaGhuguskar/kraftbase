import { useMarket } from '../store/market.js';
import { baseOf, compact, percent } from '../lib/format.js';
import LivePrice from './LivePrice.jsx';

/** Every tradeable market with its live price. Selecting one focuses it. */
export default function MarketList({ markets }) {
  const tickers = useMarket((s) => s.tickers);
  const active = useMarket((s) => s.activeSymbol);
  const setActive = useMarket((s) => s.setActiveSymbol);

  return (
    <section className="panel flex h-full flex-col" aria-label="Markets">
      <header className="flex items-center justify-between border-b border-line px-3 py-2.5">
        <h2 className="eyebrow">Markets</h2>
        <span className="eyebrow">24h</span>
      </header>

      <div className="flex-1 overflow-y-auto">
        {markets.map((m) => {
          const t = tickers[m.symbol];
          const change = Number(t?.priceChangePercent ?? 0);
          const selected = m.symbol === active;

          return (
            <button
              key={m.symbol}
              type="button"
              onClick={() => setActive(m.symbol)}
              aria-current={selected ? 'true' : undefined}
              className={`grid w-full grid-cols-[1fr_auto] items-center gap-2 border-l-2 px-3 py-2.5 text-left
                transition-colors ${
                  selected
                    ? 'border-l-ember bg-raised'
                    : 'border-l-transparent hover:border-l-line hover:bg-raised/50'
                }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{baseOf(m.symbol)}</span>
                <span className="block truncate text-2xs text-muted">
                  {t ? `Vol ${compact(t.quoteVolume)}` : m.name}
                </span>
              </span>

              <span className="text-right">
                <LivePrice value={t?.lastPrice} className="block text-sm" />
                <span
                  className={`num block text-2xs ${
                    change > 0 ? 'text-up' : change < 0 ? 'text-down' : 'text-muted'
                  }`}
                >
                  {t ? percent(change) : '—'}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
