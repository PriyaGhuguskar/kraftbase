import { useMarket } from '../store/market.js';
import { money, qty as fmtQty } from '../lib/format.js';

const START = 100000;

/** Wallet balance and holdings, marked to live prices. */
export default function WalletPanel({ wallet }) {
  const tickers = useMarket((s) => s.tickers);

  if (!wallet) {
    return <section className="panel h-full animate-pulse2" aria-busy="true" />;
  }

  // Recompute portfolio value from live tickers rather than showing the value
  // the API returned — that snapshot is stale the moment it arrives.
  const liveValue = wallet.holdings.reduce((sum, h) => {
    if (h.asset === 'USDT') return sum + Number(h.total);
    const p = Number(tickers[h.symbol]?.lastPrice ?? h.price ?? 0);
    return sum + Number(h.total) * p;
  }, 0);

  const pnl = liveValue - START;
  const pnlPct = (pnl / START) * 100;
  const coins = wallet.holdings.filter((h) => h.asset !== 'USDT' && Number(h.total) > 0);

  return (
    <section className="panel flex h-full flex-col" aria-label="Wallet">
      <header className="border-b border-line px-3 py-2.5">
        <h2 className="eyebrow">Portfolio</h2>
      </header>

      <div className="border-b border-line px-3 py-3">
        <p className="num text-2xl font-semibold leading-none">
          {money(liveValue)}
          <span className="ml-1.5 text-xs font-normal text-muted">USDT</span>
        </p>
        <p className={`num mt-1.5 text-xs ${pnl > 0 ? 'text-up' : pnl < 0 ? 'text-down' : 'text-muted'}`}>
          {pnl >= 0 ? '+' : ''}
          {money(pnl)} ({pnl >= 0 ? '+' : ''}
          {pnlPct.toFixed(2)}%) all time
        </p>
      </div>

      <div className="border-b border-line px-3 py-2.5">
        <div className="flex items-baseline justify-between">
          <span className="eyebrow">Cash</span>
          <span className="num text-sm">{money(wallet.cash)}</span>
        </div>
        {Number(wallet.cashLocked) > 0 && (
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xs text-muted">Reserved by open orders</span>
            <span className="num text-2xs text-ember">{money(wallet.cashLocked)}</span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {coins.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted">
            No coins yet. Place your first buy to start a position.
          </p>
        ) : (
          coins.map((h) => {
            const p = Number(tickers[h.symbol]?.lastPrice ?? h.price ?? 0);
            return (
              <div
                key={h.asset}
                className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-line/60 px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{h.asset}</span>
                  <span className="num block text-2xs text-muted">
                    {fmtQty(h.total)}
                    {Number(h.locked) > 0 && (
                      <span className="ml-1 text-ember">({fmtQty(h.locked)} held)</span>
                    )}
                  </span>
                </span>
                <span className="num text-right text-sm">{money(Number(h.total) * p)}</span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
