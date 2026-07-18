import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useMarket } from '../store/market.js';
import { baseOf, compact, money, percent } from '../lib/format.js';
import MarketList from '../components/MarketList.jsx';
import OrderBook from '../components/OrderBook.jsx';
import PriceChart from '../components/PriceChart.jsx';
import TradeTicket from '../components/TradeTicket.jsx';
import WalletPanel from '../components/WalletPanel.jsx';
import ActivityPanel from '../components/ActivityPanel.jsx';
import LivePrice from '../components/LivePrice.jsx';

export default function Dashboard() {
  const symbol = useMarket((s) => s.activeSymbol);
  const ticker = useMarket((s) => s.tickers[symbol]);
  const subscribe = useMarket((s) => s.subscribe);
  const lastTrade = useMarket((s) => s.lastTrade);
  const lastOrder = useMarket((s) => s.lastOrder);

  const [markets, setMarkets] = useState([]);
  const [wallet, setWallet] = useState(null);
  const [openOrders, setOpenOrders] = useState([]);
  const [trades, setTrades] = useState([]);
  const [pickedPrice, setPickedPrice] = useState(null);

  const refreshAccount = useCallback(async () => {
    const [w, o, t] = await Promise.all([
      api.wallet.get(),
      api.orders.open(),
      api.trades.list('?limit=50'),
    ]);
    setWallet(w);
    setOpenOrders(o);
    setTrades(t.data);
  }, []);

  useEffect(() => {
    api.market.markets().then((m) => setMarkets(m.markets));
    refreshAccount();
  }, [refreshAccount]);

  // Subscribe to the focused market's streams on mount. Switching symbols is
  // handled inside the store, which swaps the subscription atomically.
  useEffect(() => {
    subscribe(symbol, ['depth', 'kline'], '1m');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Any fill or order state change from the server means our numbers are stale.
  useEffect(() => {
    if (lastTrade || lastOrder) refreshAccount();
  }, [lastTrade, lastOrder, refreshAccount]);

  const change = Number(ticker?.priceChangePercent ?? 0);

  return (
    <div className="mx-auto flex max-w-[1800px] flex-col gap-3 p-3">
      {/* Focused market header — the one number the whole screen is about. */}
      <header className="panel flex flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3">
        <div>
          <p className="eyebrow">{symbol}</p>
          <p className="flex items-baseline gap-2">
            <LivePrice value={ticker?.lastPrice} className="text-2xl font-semibold" />
            <span className={`num text-sm ${change > 0 ? 'text-up' : change < 0 ? 'text-down' : 'text-muted'}`}>
              {ticker ? percent(change) : '—'}
            </span>
          </p>
        </div>

        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <Stat label="24h high" value={ticker?.high} />
          <Stat label="24h low" value={ticker?.low} />
          <Stat label="24h volume" value={ticker ? `${compact(ticker.volume)} ${baseOf(symbol)}` : null} raw />
          <Stat label="24h turnover" value={ticker ? `${compact(ticker.quoteVolume)} USDT` : null} raw />
        </dl>
      </header>

      {/* Terminal layout: markets to scan, chart to read, book to time the
          entry, ticket to act. Left to right in the order you actually use it.
          Collapses to a single column on narrow screens. */}
      <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-[240px_minmax(0,1fr)_260px_300px]">
        <div className="h-[360px] xl:h-auto">
          <MarketList markets={markets} />
        </div>

        <div className="flex h-[420px] flex-col gap-3 xl:h-auto">
          <PriceChart />
        </div>

        <div className="h-[480px] xl:h-auto">
          <OrderBook onPickPrice={setPickedPrice} />
        </div>

        {/* Ticket and wallet stack together: you check the balance and place
            the order in the same glance, so they share a column. */}
        <div className="flex flex-col gap-3">
          <TradeTicket
            wallet={wallet}
            markets={markets}
            presetPrice={pickedPrice}
            onDone={refreshAccount}
          />
          <div className="min-h-[240px] flex-1">
            <WalletPanel wallet={wallet} />
          </div>
        </div>
      </div>

      <div className="h-[320px]">
        <ActivityPanel openOrders={openOrders} trades={trades} onChange={refreshAccount} />
      </div>
    </div>
  );
}

function Stat({ label, value, raw }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="num text-sm">{value == null ? '—' : raw ? value : money(value)}</dd>
    </div>
  );
}
