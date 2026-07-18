import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { LocalOrderBook } from './orderBook.js';
import { setBook, setTicker } from './priceCache.js';
import { SYMBOLS } from './symbols.js';

const log = logger.child({ mod: 'binance' });

/**
 * Single upstream connection to Binance, shared by every connected client. One
 * socket for the whole process — not one per user — so 500 people watching BTC
 * cost us exactly one subscription.
 *
 * Two classes of stream:
 *  - ticker streams for every market, always on. They drive the dashboard and
 *    are the price source the order engine fills against.
 *  - depth/kline streams, refcounted: subscribed when the first client opens a
 *    symbol, dropped when the last one navigates away.
 */
class BinanceFeed extends EventEmitter {
  constructor() {
    super();
    this.ws = null;
    this.connected = false;
    this.reqId = 1;
    this.attempts = 0;
    this.refs = new Map(); // stream name -> interested client count
    this.books = new Map(); // symbol -> LocalOrderBook
    this.reconnectTimer = null;
    this.closing = false;
  }

  get baseStreams() {
    return SYMBOLS.map((s) => `${s.toLowerCase()}@ticker`);
  }

  get desiredStreams() {
    return [...new Set([...this.baseStreams, ...this.refs.keys()])];
  }

  start() {
    this.closing = false;
    this.connect();
  }

  connect() {
    clearTimeout(this.reconnectTimer);
    log.info({ url: env.BINANCE_WS_URL }, 'connecting to binance');

    const ws = new WebSocket(env.BINANCE_WS_URL);
    this.ws = ws;

    ws.on('open', () => {
      this.connected = true;
      this.attempts = 0;
      log.info({ streams: this.desiredStreams.length }, 'binance stream open');
      // Binance remembers nothing across connections, so re-subscribe to the
      // full desired set and resync every book we were tracking.
      this.send({ method: 'SUBSCRIBE', params: this.desiredStreams, id: this.nextId() });
      for (const book of this.books.values()) {
        book.markStale();
        book.sync();
      }
      this.emit('status', { connected: true });
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        log.warn('unparseable frame from binance');
        return;
      }
      this.handle(msg);
    });

    ws.on('error', (err) => {
      // A 'close' always follows, which is where reconnect is handled.
      log.warn({ err: err.message }, 'binance socket error');
    });

    ws.on('close', (code) => {
      this.connected = false;
      this.emit('status', { connected: false });
      if (this.closing) return;
      // Binance force-closes every connection at 24h. That's routine, and it
      // takes the same backoff path as any other drop.
      this.scheduleReconnect(code);
    });
  }

  scheduleReconnect(code) {
    this.attempts += 1;
    const backoff = Math.min(30_000, 500 * 2 ** Math.min(this.attempts, 6));
    const jitter = Math.floor(Math.random() * 500); // don't stampede on redeploy
    const delay = backoff + jitter;
    log.warn({ code, attempt: this.attempts, delay }, 'binance closed, reconnecting');
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  nextId() {
    return this.reqId++;
  }

  send(payload) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  handle(msg) {
    if (msg.result !== undefined) return; // SUBSCRIBE/UNSUBSCRIBE ack

    switch (msg.e) {
      case '24hrTicker':
        return this.onTicker(msg);
      case 'depthUpdate':
        return this.onDepth(msg);
      case 'kline':
        return this.onKline(msg);
      default:
        return undefined;
    }
  }

  onTicker(m) {
    const t = {
      lastPrice: m.c,
      priceChange: m.p,
      priceChangePercent: m.P,
      high: m.h,
      low: m.l,
      volume: m.v,
      quoteVolume: m.q,
      openPrice: m.o,
      eventTime: m.E,
    };
    setTicker(m.s, t);
    this.emit('ticker', { symbol: m.s, ...t });
  }

  onDepth(m) {
    const book = this.books.get(m.s);
    if (!book) return; // last watcher left between the frame and now
    if (!book.apply(m)) {
      if (!book.ready) book.sync();
      return;
    }
    const snap = book.snapshot();
    setBook(m.s, snap);
    this.emit('depth', snap);
  }

  onKline(m) {
    const k = m.k;
    this.emit('kline', {
      symbol: m.s,
      interval: k.i,
      candle: {
        openTime: k.t,
        open: k.o,
        high: k.h,
        low: k.l,
        close: k.c,
        volume: k.v,
        closed: k.x,
      },
    });
  }

  /** Refcounted subscribe. Returns the stream name to hand back to release(). */
  acquire(stream) {
    const n = (this.refs.get(stream) ?? 0) + 1;
    this.refs.set(stream, n);
    if (n === 1) {
      log.debug({ stream }, 'subscribe');
      this.send({ method: 'SUBSCRIBE', params: [stream], id: this.nextId() });

      const depth = stream.match(/^(\w+)@depth/);
      if (depth) {
        const symbol = depth[1].toUpperCase();
        const book = new LocalOrderBook(symbol);
        this.books.set(symbol, book);
        // Snapshot only after the stream is live, so no events fall in the gap.
        book.sync();
      }
    }
    return stream;
  }

  release(stream) {
    const n = (this.refs.get(stream) ?? 0) - 1;
    if (n > 0) {
      this.refs.set(stream, n);
      return;
    }
    this.refs.delete(stream);
    log.debug({ stream }, 'unsubscribe');
    this.send({ method: 'UNSUBSCRIBE', params: [stream], id: this.nextId() });

    const depth = stream.match(/^(\w+)@depth/);
    if (depth) this.books.delete(depth[1].toUpperCase());
  }

  bookFor(symbol) {
    return this.books.get(symbol)?.snapshot() ?? null;
  }

  status() {
    return {
      connected: this.connected,
      streams: this.desiredStreams.length,
      books: this.books.size,
      reconnectAttempts: this.attempts,
    };
  }

  stop() {
    this.closing = true;
    clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.books.clear();
  }
}

export const feed = new BinanceFeed();

export const streamNames = {
  ticker: (symbol) => `${symbol.toLowerCase()}@ticker`,
  depth: (symbol) => `${symbol.toLowerCase()}@depth@100ms`,
  kline: (symbol, interval) => `${symbol.toLowerCase()}@kline_${interval}`,
};
