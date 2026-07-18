import { WebSocketServer } from 'ws';
import { logger } from '../lib/logger.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import { feed, streamNames } from '../market/binanceFeed.js';
import { getAllTickers } from '../market/priceCache.js';
import { engineEvents } from '../engine/orderEngine.js';
import { serializeOrder } from '../modules/orders/orders.routes.js';
import { serializeTrade } from '../modules/trades/trades.routes.js';
import { isSupported, getMarket } from '../market/symbols.js';

const log = logger.child({ mod: 'ws' });

const KLINE_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'];
const HEARTBEAT_MS = 30_000;

/**
 * The browser-facing socket. Clients never talk to Binance directly — they talk
 * to us, and we multiplex one upstream connection out to all of them.
 *
 * Two kinds of message flow down:
 *  - market data (tickers/depth/klines), public, same for everyone
 *  - account events (order/trade/balance), private, only to that user's sockets
 */
class Gateway {
  constructor() {
    this.wss = null;
    this.clients = new Set();
    this.byUser = new Map(); // userId -> Set<client>
  }

  attach(server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));

    // Tickers fan out to everyone; the dashboard shows all markets at once.
    feed.on('ticker', (t) => this.broadcast('ticker', t, (c) => c.wantsTicker));
    feed.on('depth', (d) => this.broadcast('depth', d, (c) => c.symbols.has(d.symbol)));
    feed.on('kline', (k) =>
      this.broadcast('kline', k, (c) => c.klines.has(`${k.symbol}:${k.interval}`))
    );
    feed.on('status', (s) => this.broadcast('feed_status', s, () => true));

    engineEvents.on('order', ({ userId, order }) =>
      this.toUser(userId, 'order_update', serializeOrder(order))
    );
    engineEvents.on('trade', ({ userId, trade }) =>
      this.toUser(userId, 'trade', serializeTrade(trade))
    );

    this.heartbeat = setInterval(() => this.ping(), HEARTBEAT_MS);
    log.info('ws gateway attached at /ws');
  }

  onConnection(ws, req) {
    const client = {
      ws,
      userId: null,
      symbols: new Set(), // depth subscriptions
      klines: new Set(), // `${symbol}:${interval}`
      streams: new Set(), // upstream stream names we hold a ref on
      wantsTicker: true,
      alive: true,
    };
    this.clients.add(client);

    // The token can ride in the query string: browsers can't set headers on a
    // WebSocket handshake. It's TLS-encrypted in transit, and it's a 15-minute
    // access token, not the refresh cookie.
    const token = new URL(req.url, 'http://x').searchParams.get('token');
    if (token) {
      try {
        const payload = verifyAccessToken(token);
        client.userId = payload.sub;
        this.addUser(payload.sub, client);
      } catch {
        // Anonymous is fine — they just get public market data, no account feed.
        this.send(client, 'error', { message: 'Invalid token; continuing unauthenticated' });
      }
    }

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (raw) => this.onMessage(client, raw));
    ws.on('close', () => this.cleanup(client));
    ws.on('error', () => this.cleanup(client));

    // Send a snapshot immediately so the UI paints without waiting for a tick.
    this.send(client, 'snapshot', {
      tickers: getAllTickers(),
      authenticated: Boolean(client.userId),
      feed: feed.status(),
    });
  }

  onMessage(client, raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return this.send(client, 'error', { message: 'Malformed message' });
    }

    switch (msg.type) {
      case 'subscribe':
        return this.subscribe(client, msg);
      case 'unsubscribe':
        return this.unsubscribe(client, msg);
      case 'ping':
        return this.send(client, 'pong', { t: Date.now() });
      default:
        return this.send(client, 'error', { message: `Unknown message type: ${msg.type}` });
    }
  }

  /**
   * A client says which symbol it's looking at; we acquire the matching upstream
   * streams. Refcounted in the feed, so the Nth viewer of BTC is free.
   */
  subscribe(client, { symbol, channels = ['depth'], interval = '1m' }) {
    if (!isSupported(symbol)) {
      return this.send(client, 'error', { message: `Unsupported market: ${symbol}` });
    }
    const sym = getMarket(symbol).symbol;

    if (channels.includes('depth') && !client.symbols.has(sym)) {
      client.symbols.add(sym);
      this.hold(client, streamNames.depth(sym));
      // Give them whatever book we already have rather than an empty panel.
      const book = feed.bookFor(sym);
      if (book) this.send(client, 'depth', book);
    }

    if (channels.includes('kline')) {
      if (!KLINE_INTERVALS.includes(interval)) {
        return this.send(client, 'error', { message: `Unsupported interval: ${interval}` });
      }
      const key = `${sym}:${interval}`;
      if (!client.klines.has(key)) {
        client.klines.add(key);
        this.hold(client, streamNames.kline(sym, interval));
      }
    }

    return this.send(client, 'subscribed', { symbol: sym, channels, interval });
  }

  unsubscribe(client, { symbol, channels = ['depth', 'kline'], interval = '1m' }) {
    if (!isSupported(symbol)) return;
    const sym = getMarket(symbol).symbol;

    if (channels.includes('depth') && client.symbols.delete(sym)) {
      this.drop(client, streamNames.depth(sym));
    }
    if (channels.includes('kline') && client.klines.delete(`${sym}:${interval}`)) {
      this.drop(client, streamNames.kline(sym, interval));
    }
    return this.send(client, 'unsubscribed', { symbol: sym, channels });
  }

  hold(client, stream) {
    client.streams.add(stream);
    feed.acquire(stream);
  }

  drop(client, stream) {
    if (client.streams.delete(stream)) feed.release(stream);
  }

  addUser(userId, client) {
    if (!this.byUser.has(userId)) this.byUser.set(userId, new Set());
    this.byUser.get(userId).add(client);
  }

  cleanup(client) {
    if (!this.clients.delete(client)) return; // already cleaned up

    // Release every upstream ref this client held, or the feed leaks
    // subscriptions for symbols nobody is watching any more.
    for (const stream of client.streams) feed.release(stream);
    client.streams.clear();

    if (client.userId) {
      const set = this.byUser.get(client.userId);
      set?.delete(client);
      if (set?.size === 0) this.byUser.delete(client.userId);
    }
  }

  send(client, type, data) {
    if (client.ws.readyState !== client.ws.OPEN) return;
    client.ws.send(JSON.stringify({ type, data, t: Date.now() }));
  }

  broadcast(type, data, predicate) {
    const frame = JSON.stringify({ type, data, t: Date.now() });
    for (const client of this.clients) {
      if (!predicate(client)) continue;
      if (client.ws.readyState !== client.ws.OPEN) continue;
      client.ws.send(frame);
    }
  }

  /** Push to every socket this user has open (two tabs, phone + laptop, ...). */
  toUser(userId, type, data) {
    const set = this.byUser.get(userId);
    if (!set) return;
    for (const client of set) this.send(client, type, data);
  }

  /** Drop sockets that stopped answering, so refs don't leak on dead clients. */
  ping() {
    for (const client of this.clients) {
      if (!client.alive) {
        client.ws.terminate();
        this.cleanup(client);
        continue;
      }
      client.alive = false;
      client.ws.ping();
    }
  }

  close() {
    clearInterval(this.heartbeat);
    this.wss?.close();
  }
}

export const gateway = new Gateway();
