# Bitshift

A crypto trading simulator that runs on live Binance market data. Prices, order
books and candles are real and streaming; the money is not. You get 100,000
simulated USDT and can trade eight markets with market, limit and stop-loss
orders.

Built as a fullstack take-home. The interesting parts are the Binance WebSocket
relay and the order engine — see [Architecture](#architecture).

---

## Try it

**Hosted:** _add your deployment URL here_

**Demo account**

```
demo@bitshift.app
demotrader2024
```

Or register a new account — you'll be credited 100,000 USDT immediately.

---

## Running it locally

You need Node 20+ and Docker (for Postgres).

```bash
git clone <your-repo-url> bitshift
cd bitshift
npm install

# Start Postgres (published on 55432 so it won't clash with an existing one)
docker compose up -d

# Configure. Generate the two JWT secrets with: openssl rand -hex 32
cp .env.example .env
$EDITOR .env

npm run db:migrate      # create the schema
npm run db:seed         # create the demo account

npm run dev             # API on :4000, web on :5173
```

Open http://localhost:5173.

If you don't have Docker, point `DATABASE_URL` at any Postgres 14+ instance.

### Tests

```bash
npm test
```

The test database is created and migrated automatically before the suite runs.
It is a separate database from your development one, because the first thing
the integration tests do is truncate every table.

50 tests. Unit tests cover the trigger rules and decimal arithmetic; integration
tests run against a real Postgres and cover auth, the order lifecycle, fund
reservation, and user isolation.

---

## Architecture

```
Binance  ──ws──▶  BinanceFeed ──▶ price cache ──▶ order engine
                       │                              │
                       │                              ▼
                       │                          Postgres
                       ▼                              │
                  WS gateway  ◀───── engine events ───┘
                       │
                       ▼
                   browsers
```

**One upstream connection, fanned out.** The server holds a single WebSocket to
Binance for the whole process. Five hundred people watching BTC cost one
subscription, not five hundred. Ticker streams for all markets stay on
permanently (they drive the dashboard and price the fills); depth and kline
streams are reference-counted — subscribed when the first client opens a symbol,
dropped when the last one leaves.

**The browser never talks to Binance directly.** Everything is relayed. That
keeps subscriptions under our control, keeps clients off Binance's per-IP rate
limit, and — most importantly — means the server owns the price that orders
execute at. A client can't tell us what a fill was worth.

**Order books are maintained, not polled.** The `@depth` diff stream is combined
with a REST snapshot following Binance's documented sequencing rules (buffer
diffs, fetch snapshot, drop stale events, verify `U <= lastUpdateId+1 <= u`, then
require each event to continue from the last). A detected gap triggers a resync.
The simpler `@depth20` partial-book stream doesn't carry a symbol on the raw
`/ws` endpoint, so with several books open you can't tell frames apart — hence
the harder path. See [`orderBook.js`](server/src/market/orderBook.js).

**Money is never a float.** Balances and prices are Postgres `DECIMAL(38,18)`
and `decimal.js` end to end. Quantities truncate toward zero at the market's
step size — rounding up would hand out coins nobody paid for.

**Funds are reserved, not just checked.** Opening a limit or stop order moves
the required amount from `free` to `locked` in the same transaction that creates
the order, so it can't be spent twice. Cancelling releases exactly what was
reserved; filling below the limit price refunds the difference. Every balance
mutation takes `SELECT … FOR UPDATE` row locks, acquired in sorted asset order
so a concurrent buy and sell can't deadlock against each other.

**Resting orders fill idempotently.** The watcher listens to the ticker feed and
triggers limit/stop orders when the market reaches them. Because ticks arrive
faster than a database round-trip, the fill re-checks the order's status under a
row lock before touching money — a second attempt is a no-op rather than a
double charge. There's a test for exactly this.

### Layout

```
server/src/
  market/        Binance feed, local order book, price cache, symbol catalogue
  engine/        order engine, balance mutations, resting-order watcher
  modules/       auth, wallet, orders, trades, market, leaderboard (routes + services)
  middleware/    auth, validation, rate limiting, error handling
  ws/            client-facing WebSocket gateway
web/src/
  store/         auth and market state (the market store owns the socket)
  components/    ticker tape, order book, chart, trade ticket, wallet, activity
  pages/         auth, dashboard, leaderboard
```

---

## API

All responses use one envelope:

```json
{ "success": true, "data": {}, "error": null }
```

Errors carry a code and a message written for the person reading it:

```json
{ "success": false, "data": null,
  "error": { "code": "TRADE_REJECTED", "message": "Insufficient USDT: need 63967.88, have 100.00" } }
```

Authenticate with `Authorization: Bearer <accessToken>`. Access tokens last 15
minutes; the refresh token is an httpOnly cookie, rotated on every use.

### Auth

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account, credited with the starting balance |
| `POST` | `/api/auth/login` | Sign in |
| `POST` | `/api/auth/refresh` | Exchange the refresh cookie for a new access token |
| `POST` | `/api/auth/logout` | Revoke the refresh token |
| `GET` | `/api/auth/me` | Current user |

### Market data

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/market/markets` | Tradeable symbols, precision, fee rate |
| `GET` | `/api/market/tickers` | Latest ticker for every market |
| `GET` | `/api/market/ticker/:symbol` | One ticker |
| `GET` | `/api/market/depth/:symbol` | Current order book snapshot |
| `GET` | `/api/market/klines/:symbol?interval=1m&limit=200` | Historical candles |
| `GET` | `/api/market/status` | Upstream feed health |

### Trading

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/orders` | Place an order |
| `GET` | `/api/orders?status=&symbol=&page=&limit=` | Order history, paginated |
| `GET` | `/api/orders/open` | Working orders |
| `DELETE` | `/api/orders/:id` | Cancel, releasing reserved funds |
| `GET` | `/api/trades?symbol=&side=&page=&limit=` | Transaction history |
| `GET` | `/api/trades/stats` | Volume and fees paid |
| `GET` | `/api/wallet` | Balances and holdings, marked to live prices |
| `GET` | `/api/leaderboard` | Standings by portfolio value |

Placing an order:

```bash
curl -X POST http://localhost:4000/api/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"symbol":"BTCUSDT","side":"BUY","type":"MARKET","quantity":"0.5"}'
```

`quantity`, `price` and `stopPrice` are strings — a JSON number would already
have lost precision by the time it arrived.

| Type | Required fields | Behaviour |
| --- | --- | --- |
| `MARKET` | `quantity` | Fills immediately at the current feed price |
| `LIMIT` | `quantity`, `price` | Rests until the market reaches the price; fills at the limit |
| `STOP_LOSS` | `quantity`, `stopPrice` | Rests until the stop is breached, then fills at market |

A stop that would trigger the instant it's placed is rejected rather than
silently converted into a market order.

### WebSocket

Connect to `/ws?token=<accessToken>`. The token is optional — without it you get
public market data but no account events.

```js
ws.send(JSON.stringify({
  type: 'subscribe', symbol: 'BTCUSDT', channels: ['depth', 'kline'], interval: '1m',
}));
```

Server → client messages: `snapshot`, `ticker`, `depth`, `kline`, `order_update`,
`trade`, `feed_status`, `subscribed`, `unsubscribed`, `error`. Account events
(`order_update`, `trade`) only go to the sockets belonging to that user, across
all their open tabs.

---

## Security

- Passwords hashed with bcrypt (cost 12). Login timing is constant whether or
  not the email exists.
- Access tokens are short-lived and held in memory only — never `localStorage`,
  so an XSS can't read one. Refresh tokens are httpOnly cookies, stored as
  SHA-256 hashes and rotated on every use, so a stolen token dies on first
  replay.
- All input validated with zod at the boundary; every query parameterised
  through Prisma.
- Rate limits: 10 attempts per 15 min on auth (keyed by IP **and** email), 60
  orders/min, 300 requests/min overall.
- Secrets come from the environment and the server refuses to boot without
  them. Error responses never leak internals in production.

## Deployment

The Dockerfile builds the SPA and serves it from the API process, so the whole
app is one container and the refresh cookie stays same-origin.

```bash
docker build -t bitshift .
docker run -p 4000:4000 --env-file .env bitshift
```

`render.yaml` is a Render blueprint that provisions the service and a Postgres
instance, generates the JWT secrets, and health-checks `/health`. Migrations run
at container start.

## Trade-offs and limitations

Worth being explicit about what this is and isn't:

- **Fills ignore book depth.** An order executes at the last traded price
  regardless of size, so a 1,000 BTC market order fills at the same price as a
  0.001 one. Walking the book would be more faithful; it wasn't necessary to
  demonstrate the engine.
- **Orders fill all-or-nothing.** No partial fills — the schema carries
  `filledQty` and `avgPrice` so adding them wouldn't require a migration.
- **Fees are always charged in USDT.** Binance takes the fee in whichever asset
  you receive. Charging in the quote asset keeps the wallet to one cash unit.
- **The price cache is in-process.** Running more than one instance means each
  has its own feed and its own watcher, and the same resting order could be
  filled by two of them. Redis for the cache and a single leader for the watcher
  is the fix; at one instance this is fine.
- **`/api/market/klines` proxies Binance** with a 5-second cache. Under real
  load that wants to be longer-lived and stored.

## Licence and attribution

Market data from [Binance](https://www.binance.com). Charts by
[TradingView Lightweight Charts](https://www.tradingview.com/). See
[NOTICE](NOTICE).

Bitshift is a simulator and is not affiliated with Binance. No order is ever
routed to a real venue and no real funds are involved.
