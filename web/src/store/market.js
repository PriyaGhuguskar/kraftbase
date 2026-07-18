import { create } from 'zustand';
import { getAccessToken } from '../lib/api.js';

/**
 * Owns the single WebSocket to our server and the live market state.
 *
 * The socket is deliberately outside React: it must survive re-renders and
 * route changes, and only one should ever exist. Components read slices of the
 * store; the socket writes into it.
 */

let socket = null;
let reconnectTimer = null;
let attempts = 0;
let intentionalClose = false;

// Subscriptions are tracked here so they can be replayed after a reconnect —
// the server forgets everything when the socket drops.
const subscriptions = new Map(); // symbol -> { channels:Set, interval }

const send = (msg) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
};

export const useMarket = create((set, get) => ({
  connected: false,
  feedConnected: false,
  tickers: {}, // symbol -> ticker
  ticks: {}, // symbol -> 'up' | 'down', last movement direction, drives the flash
  book: null,
  candles: [], // live candle stream for the active symbol
  activeSymbol: 'BTCUSDT',
  interval: '1m',
  // Account events pushed from the engine; the UI turns these into toasts.
  lastOrder: null,
  lastTrade: null,

  connect() {
    if (socket && socket.readyState <= WebSocket.OPEN) return;
    intentionalClose = false;

    const token = getAccessToken();
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    socket = new WebSocket(url);

    socket.onopen = () => {
      attempts = 0;
      set({ connected: true });
      // Replay whatever the UI was watching before the drop.
      for (const [symbol, sub] of subscriptions) {
        send({ type: 'subscribe', symbol, channels: [...sub.channels], interval: sub.interval });
      }
    };

    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      get().handle(msg);
    };

    socket.onclose = () => {
      set({ connected: false });
      if (intentionalClose) return;
      attempts += 1;
      const delay = Math.min(10_000, 500 * 2 ** Math.min(attempts, 5));
      reconnectTimer = setTimeout(() => get().connect(), delay);
    };

    socket.onerror = () => socket?.close();
  },

  handle(msg) {
    const { type, data } = msg;

    switch (type) {
      case 'snapshot': {
        const tickers = {};
        for (const t of data.tickers) tickers[t.symbol] = t;
        set({ tickers, feedConnected: data.feed?.connected ?? false });
        break;
      }

      case 'ticker': {
        const prev = get().tickers[data.symbol];
        const direction =
          prev && Number(data.lastPrice) !== Number(prev.lastPrice)
            ? Number(data.lastPrice) > Number(prev.lastPrice)
              ? 'up'
              : 'down'
            : get().ticks[data.symbol];

        set((s) => ({
          tickers: { ...s.tickers, [data.symbol]: data },
          ticks: { ...s.ticks, [data.symbol]: direction },
        }));
        break;
      }

      case 'depth':
        if (data.symbol === get().activeSymbol) set({ book: data });
        break;

      case 'kline': {
        if (data.symbol !== get().activeSymbol || data.interval !== get().interval) break;
        const c = data.candle;
        set((s) => {
          const candles = [...s.candles];
          const last = candles[candles.length - 1];
          // A candle updates in place until it closes, then a new one starts.
          if (last && last.time === c.openTime / 1000) candles[candles.length - 1] = toCandle(c);
          else candles.push(toCandle(c));
          return { candles };
        });
        break;
      }

      case 'order_update':
        set({ lastOrder: { ...data, at: Date.now() } });
        break;

      case 'trade':
        set({ lastTrade: { ...data, at: Date.now() } });
        break;

      case 'feed_status':
        set({ feedConnected: data.connected });
        break;

      default:
        break;
    }
  },

  subscribe(symbol, channels = ['depth', 'kline'], interval = '1m') {
    subscriptions.set(symbol, { channels: new Set(channels), interval });
    send({ type: 'subscribe', symbol, channels, interval });
  },

  unsubscribe(symbol, channels = ['depth', 'kline'], interval = '1m') {
    subscriptions.delete(symbol);
    send({ type: 'unsubscribe', symbol, channels, interval });
  },

  /** Switch the focused market: drop the old streams, pick up the new ones. */
  setActiveSymbol(symbol) {
    const { activeSymbol, interval } = get();
    if (symbol === activeSymbol) return;
    get().unsubscribe(activeSymbol, ['depth', 'kline'], interval);
    set({ activeSymbol: symbol, book: null, candles: [] });
    get().subscribe(symbol, ['depth', 'kline'], interval);
  },

  setInterval(next) {
    const { activeSymbol, interval } = get();
    if (next === interval) return;
    get().unsubscribe(activeSymbol, ['kline'], interval);
    set({ interval: next, candles: [] });
    get().subscribe(activeSymbol, ['depth', 'kline'], next);
  },

  setCandles: (candles) => set({ candles }),

  /** Reconnect with the new identity after sign-in/out so account events route. */
  reauthenticate() {
    intentionalClose = true;
    clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
    get().connect();
  },

  disconnect() {
    intentionalClose = true;
    clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
    subscriptions.clear();
    set({ connected: false });
  },
}));

const toCandle = (c) => ({
  time: c.openTime / 1000,
  open: Number(c.open),
  high: Number(c.high),
  low: Number(c.low),
  close: Number(c.close),
});
