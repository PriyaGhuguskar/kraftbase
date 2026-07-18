/**
 * Display formatting. Everything arrives from the API as a string to preserve
 * precision, so we only convert to Number at the very last moment, for display.
 */

export function money(value, decimals = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Prices need more decimals when the coin is cheap — $0.4821 not $0.48. */
export function price(value, symbol) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const decimals = n >= 1000 ? 2 : n >= 1 ? 3 : n >= 0.01 ? 5 : 7;
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Trim trailing zeros: 0.50000000 BTC reads as 0.5. */
export function qty(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

export function percent(value, { sign = true } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${sign && n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function compact(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
}

export function time(iso) {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function dateTime(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? `Today ${time(iso)}`
    : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time(iso)}`;
}

export const dirClass = (v) => (Number(v) > 0 ? 'text-up' : Number(v) < 0 ? 'text-down' : 'text-muted');

export const baseOf = (symbol) => String(symbol ?? '').replace(/USDT$/, '');
