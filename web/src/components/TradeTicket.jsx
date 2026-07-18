import { useEffect, useMemo, useState } from 'react';
import { useMarket } from '../store/market.js';
import { api } from '../lib/api.js';
import { baseOf, money, price as fmtPrice, qty as fmtQty } from '../lib/format.js';

const TYPES = [
  { id: 'MARKET', label: 'Market' },
  { id: 'LIMIT', label: 'Limit' },
  { id: 'STOP_LOSS', label: 'Stop' },
];

const PERCENTAGES = [25, 50, 75, 100];

/**
 * Buy/sell ticket.
 *
 * Validation runs client-side for instant feedback, but the server is the
 * authority — it re-validates everything and owns the fill price. This form
 * never decides what a trade costs.
 */
export default function TradeTicket({ wallet, markets, onDone, presetPrice }) {
  const symbol = useMarket((s) => s.activeSymbol);
  const ticker = useMarket((s) => s.tickers[symbol]);

  const [side, setSide] = useState('BUY');
  const [type, setType] = useState('MARKET');
  const [quantity, setQuantity] = useState('');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopPrice, setStopPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const market = markets.find((m) => m.symbol === symbol);
  const base = baseOf(symbol);
  const last = Number(ticker?.lastPrice ?? 0);

  const freeUsdt = Number(wallet?.holdings.find((h) => h.asset === 'USDT')?.free ?? 0);
  const freeBase = Number(wallet?.holdings.find((h) => h.asset === base)?.free ?? 0);

  // Clicking a level in the order book drops that price into the form.
  useEffect(() => {
    if (!presetPrice) return;
    if (type === 'LIMIT') setLimitPrice(String(presetPrice));
    if (type === 'STOP_LOSS') setStopPrice(String(presetPrice));
  }, [presetPrice, type]);

  // A market order's cost isn't knowable until it fills; show the estimate at
  // the current price and label it as such.
  const effectivePrice = type === 'LIMIT' ? Number(limitPrice) || 0 : last;
  const estimate = useMemo(() => {
    const q = Number(quantity) || 0;
    const gross = q * effectivePrice;
    const fee = gross * 0.001;
    return { gross, fee, total: side === 'BUY' ? gross + fee : gross - fee };
  }, [quantity, effectivePrice, side]);

  const maxQty =
    side === 'BUY'
      ? effectivePrice > 0
        ? freeUsdt / (effectivePrice * 1.001) // leave room for the fee
        : 0
      : freeBase;

  const applyPercent = (pct) => {
    const q = (maxQty * pct) / 100;
    setQuantity(q > 0 ? trimTo(q, market?.qtyDecimals ?? 6) : '');
  };

  const validationError = useMemo(() => {
    const q = Number(quantity);
    if (!quantity) return null;
    if (!Number.isFinite(q) || q <= 0) return 'Enter a quantity greater than zero';
    if (type === 'LIMIT' && limitPrice && Number(limitPrice) <= 0) return 'Enter a price greater than zero';
    if (type === 'STOP_LOSS' && stopPrice && Number(stopPrice) <= 0) return 'Enter a stop price greater than zero';

    if (side === 'BUY' && estimate.total > freeUsdt) {
      return `Not enough USDT — this costs ${money(estimate.total)}, you have ${money(freeUsdt)}`;
    }
    if (side === 'SELL' && q > freeBase) {
      return `Not enough ${base} — you have ${fmtQty(freeBase)}`;
    }
    // Mirror the server's guard so the user finds out before submitting.
    if (type === 'STOP_LOSS' && stopPrice && last > 0) {
      const s = Number(stopPrice);
      if (side === 'SELL' && s >= last) return `Stop must be below ${fmtPrice(last)} or it fires instantly`;
      if (side === 'BUY' && s <= last) return `Stop must be above ${fmtPrice(last)} or it fires instantly`;
    }
    return null;
  }, [quantity, limitPrice, stopPrice, side, type, estimate, freeUsdt, freeBase, base, last]);

  const missingField =
    !quantity ||
    (type === 'LIMIT' && !limitPrice) ||
    (type === 'STOP_LOSS' && !stopPrice);

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setDone(null);

    if (validationError) return setError(validationError);

    setBusy(true);
    try {
      const order = await api.orders.place({
        symbol,
        side,
        type,
        quantity,
        ...(type === 'LIMIT' ? { price: limitPrice } : {}),
        ...(type === 'STOP_LOSS' ? { stopPrice } : {}),
      });

      setDone(
        order.status === 'FILLED'
          ? `Filled ${fmtQty(order.filledQty)} ${base} at ${fmtPrice(order.avgPrice)}`
          : `${TYPES.find((t) => t.id === type).label} order placed — working until it triggers`
      );
      setQuantity('');
      onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flex flex-col" aria-label="Place an order">
      <div className="grid grid-cols-2 gap-px border-b border-line bg-line">
        {['BUY', 'SELL'].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSide(s)}
            aria-pressed={side === s}
            className={`py-2.5 text-sm font-bold tracking-wide transition-colors ${
              side === s
                ? s === 'BUY'
                  ? 'bg-up/15 text-up'
                  : 'bg-down/15 text-down'
                : 'bg-surface text-muted hover:text-text'
            }`}
          >
            {s === 'BUY' ? 'Buy' : 'Sell'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex flex-col gap-3 p-3">
        <div className="flex gap-px" role="group" aria-label="Order type">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              aria-pressed={type === t.id}
              className={`flex-1 py-1.5 text-2xs uppercase tracking-wider transition-colors ${
                type === t.id ? 'bg-raised text-text' : 'bg-transparent text-muted hover:text-text'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {type === 'LIMIT' && (
          <Field
            label="Limit price"
            suffix="USDT"
            value={limitPrice}
            onChange={setLimitPrice}
            placeholder={last ? fmtPrice(last) : '0.00'}
          />
        )}

        {type === 'STOP_LOSS' && (
          <Field
            label="Stop price"
            suffix="USDT"
            value={stopPrice}
            onChange={setStopPrice}
            placeholder={last ? fmtPrice(last) : '0.00'}
            hint={
              side === 'SELL'
                ? 'Sells if the price falls to this level'
                : 'Buys if the price rises to this level'
            }
          />
        )}

        <Field label="Quantity" suffix={base} value={quantity} onChange={setQuantity} placeholder="0.00" />

        <div className="flex gap-px">
          {PERCENTAGES.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => applyPercent(p)}
              disabled={maxQty <= 0}
              className="num flex-1 border border-line py-1 text-2xs text-muted transition-colors
                         hover:border-ember hover:text-ember disabled:opacity-30"
            >
              {p}%
            </button>
          ))}
        </div>

        <dl className="flex flex-col gap-1 border-t border-line pt-3 text-2xs">
          <Row
            label="Available"
            value={
              side === 'BUY' ? `${money(freeUsdt)} USDT` : `${fmtQty(freeBase)} ${base}`
            }
          />
          <Row label="Fee (0.1%)" value={`${money(estimate.fee, 4)} USDT`} />
          <Row
            label={side === 'BUY' ? 'Total cost' : 'You receive'}
            value={`${money(estimate.total)} USDT`}
            strong
            hint={type === 'MARKET' ? 'estimated' : undefined}
          />
        </dl>

        {(error || validationError) && (
          <p role="alert" className="border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">
            {error || validationError}
          </p>
        )}

        {done && (
          <p role="status" className="border border-up/40 bg-up/10 px-3 py-2 text-xs text-up">
            {done}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || missingField || Boolean(validationError)}
          className={`btn ${side === 'BUY' ? 'btn-buy' : 'btn-sell'}`}
        >
          {busy ? 'Placing…' : `${side === 'BUY' ? 'Buy' : 'Sell'} ${base}`}
        </button>
      </form>
    </section>
  );
}

function Field({ label, suffix, value, onChange, placeholder, hint }) {
  return (
    <label className="block">
      <span className="eyebrow mb-1 block">{label}</span>
      <span className="relative block">
        <input
          // Not type="number": it lets the browser mangle precision and shows
          // spinners nobody wants on a price field.
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '' || /^\d*\.?\d*$/.test(v)) onChange(v);
          }}
          className="field num pr-16"
        />
        <span className="num pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-2xs text-muted">
          {suffix}
        </span>
      </span>
      {hint && <span className="mt-1 block text-2xs text-muted">{hint}</span>}
    </label>
  );
}

function Row({ label, value, strong, hint }) {
  return (
    <div className="flex items-baseline justify-between">
      <dt className="text-muted">
        {label}
        {hint && <span className="ml-1 opacity-60">({hint})</span>}
      </dt>
      <dd className={`num ${strong ? 'text-sm font-semibold text-text' : 'text-muted'}`}>{value}</dd>
    </div>
  );
}

/** Truncate toward zero so we never suggest more than the user can afford. */
function trimTo(value, decimals) {
  const factor = 10 ** decimals;
  return String(Math.floor(value * factor) / factor);
}
