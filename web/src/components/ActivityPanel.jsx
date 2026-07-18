import { useState } from 'react';
import { api } from '../lib/api.js';
import { baseOf, dateTime, money, price as fmtPrice, qty as fmtQty } from '../lib/format.js';

/**
 * Open orders and trade history, side by side in one panel.
 *
 * They're tabs rather than two panels because they answer the same question at
 * different times — "what am I doing" and "what did I do".
 */
export default function ActivityPanel({ openOrders, trades, onChange }) {
  const [tab, setTab] = useState('open');
  const [canceling, setCanceling] = useState(null);

  const cancel = async (id) => {
    setCanceling(id);
    try {
      await api.orders.cancel(id);
      onChange?.();
    } catch {
      // The list refresh below will show the true state either way.
      onChange?.();
    } finally {
      setCanceling(null);
    }
  };

  return (
    <section className="panel flex h-full flex-col" aria-label="Your activity">
      <header className="flex border-b border-line">
        <Tab id="open" active={tab} onClick={setTab}>
          Open orders
          {openOrders.length > 0 && (
            <span className="num ml-1.5 bg-ember px-1.5 py-px text-2xs text-ink">{openOrders.length}</span>
          )}
        </Tab>
        <Tab id="history" active={tab} onClick={setTab}>
          Transaction history
        </Tab>
      </header>

      <div className="flex-1 overflow-auto">
        {tab === 'open' ? (
          openOrders.length === 0 ? (
            <Empty>No open orders. Limit and stop orders you place will wait here until they trigger.</Empty>
          ) : (
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-line">
                  {['Market', 'Side', 'Type', 'Quantity', 'Trigger', 'Placed', ''].map((h) => (
                    <th key={h} scope="col" className="eyebrow px-3 py-2 font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {openOrders.map((o) => (
                  <tr key={o.id} className="border-b border-line/50 hover:bg-raised/40">
                    <td className="px-3 py-2 text-xs font-semibold">{baseOf(o.symbol)}</td>
                    <td className={`px-3 py-2 text-xs ${o.side === 'BUY' ? 'text-up' : 'text-down'}`}>
                      {o.side === 'BUY' ? 'Buy' : 'Sell'}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted">{label(o.type)}</td>
                    <td className="num px-3 py-2 text-xs">{fmtQty(o.quantity)}</td>
                    <td className="num px-3 py-2 text-xs">{fmtPrice(o.price ?? o.stopPrice)}</td>
                    <td className="num px-3 py-2 text-2xs text-muted">{dateTime(o.createdAt)}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => cancel(o.id)}
                        disabled={canceling === o.id}
                        className="border border-line px-2 py-1 text-2xs text-muted transition-colors
                                   hover:border-down hover:text-down disabled:opacity-40"
                      >
                        {canceling === o.id ? 'Canceling…' : 'Cancel'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : trades.length === 0 ? (
          <Empty>No trades yet. Your filled orders will appear here with the price and time.</Empty>
        ) : (
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-line">
                {['Coin', 'Type', 'Quantity', 'Price', 'Total', 'Fee', 'Time'].map((h) => (
                  <th key={h} scope="col" className="eyebrow px-3 py-2 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => (
                <tr key={t.id} className="border-b border-line/50 hover:bg-raised/40">
                  <td className="px-3 py-2 text-xs font-semibold">{baseOf(t.symbol)}</td>
                  <td className={`px-3 py-2 text-xs ${t.side === 'BUY' ? 'text-up' : 'text-down'}`}>
                    {t.side === 'BUY' ? 'Buy' : 'Sell'}
                  </td>
                  <td className="num px-3 py-2 text-xs">{fmtQty(t.quantity)}</td>
                  <td className="num px-3 py-2 text-xs">{fmtPrice(t.price)}</td>
                  <td className="num px-3 py-2 text-xs">{money(t.quoteAmount)}</td>
                  <td className="num px-3 py-2 text-2xs text-muted">{money(t.fee, 4)}</td>
                  <td className="num px-3 py-2 text-2xs text-muted">{dateTime(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function Tab({ id, active, onClick, children }) {
  const selected = id === active;
  return (
    <button
      type="button"
      onClick={() => onClick(id)}
      aria-pressed={selected}
      className={`flex items-center border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
        selected ? 'border-b-ember text-text' : 'border-b-transparent text-muted hover:text-text'
      }`}
    >
      {children}
    </button>
  );
}

const Empty = ({ children }) => (
  <p className="px-4 py-10 text-center text-xs text-muted">{children}</p>
);

const label = (type) =>
  ({ MARKET: 'Market', LIMIT: 'Limit', STOP_LOSS: 'Stop-loss' })[type] ?? type;
