import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

const log = logger.child({ mod: 'book' });

/**
 * A local order book kept in sync with Binance's diff-depth stream.
 *
 * This follows Binance's documented "manage a local order book correctly"
 * procedure. The partial-book stream (@depth20) would be far less code, but on
 * the raw /ws endpoint its frames don't carry a symbol, so with several books
 * open at once there's no way to tell the frames apart. The diff stream tags
 * every event with `s`, at the cost of having to do the snapshot dance:
 *
 *   1. start buffering diff events
 *   2. GET /api/v3/depth for a snapshot
 *   3. discard buffered events fully older than the snapshot (u <= lastUpdateId)
 *   4. the first event applied must straddle the snapshot: U <= lastUpdateId+1 <= u
 *   5. from then on every event must start where the last one ended (U == prev_u + 1),
 *      otherwise we've missed one and have to resync from a fresh snapshot.
 */
export class LocalOrderBook {
  constructor(symbol, depth = 20) {
    this.symbol = symbol;
    this.depth = depth;
    this.bids = new Map(); // price string -> qty string
    this.asks = new Map();
    this.lastUpdateId = 0;
    this.buffer = [];
    this.ready = false;
    this.syncing = false;
    this.generation = 0; // bumped on resync so late snapshots can be ignored
  }

  /** Feed a raw depthUpdate event in. Returns true if the book changed. */
  apply(evt) {
    if (!this.ready) {
      this.buffer.push(evt);
      return false;
    }

    if (evt.u <= this.lastUpdateId) return false; // stale, already covered

    if (evt.U > this.lastUpdateId + 1) {
      log.warn(
        { symbol: this.symbol, expected: this.lastUpdateId + 1, got: evt.U },
        'depth gap, resyncing'
      );
      this.markStale();
      this.buffer.push(evt);
      return false;
    }

    this.merge(evt.b, this.bids);
    this.merge(evt.a, this.asks);
    this.lastUpdateId = evt.u;
    return true;
  }

  merge(levels = [], side) {
    for (const [price, qty] of levels) {
      // Binance sends qty "0" to mean "this level is gone", not "zero size".
      if (Number(qty) === 0) side.delete(price);
      else side.set(price, qty);
    }
  }

  markStale() {
    this.ready = false;
    this.lastUpdateId = 0;
    this.bids.clear();
    this.asks.clear();
    this.generation += 1;
  }

  async sync() {
    if (this.syncing) return;
    this.syncing = true;
    const gen = this.generation;

    try {
      const url = `${env.BINANCE_REST_URL}/api/v3/depth?symbol=${this.symbol}&limit=1000`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`depth snapshot ${res.status}`);
      const snap = await res.json();

      // A resync may have been triggered while this request was in flight.
      if (gen !== this.generation) return;

      this.bids = new Map(snap.bids);
      this.asks = new Map(snap.asks);
      this.lastUpdateId = snap.lastUpdateId;

      // Replay what arrived while we were fetching, dropping anything the
      // snapshot already accounts for.
      const pending = this.buffer.filter((e) => e.u > snap.lastUpdateId);
      this.buffer = [];
      this.ready = true;

      for (const evt of pending) {
        // The event that straddles the snapshot is the only valid entry point.
        if (evt.U > snap.lastUpdateId + 1 && evt.u > snap.lastUpdateId + 1) {
          const applied = this.apply(evt);
          if (!applied && !this.ready) break; // gap detected, sync() will run again
          continue;
        }
        this.apply(evt);
      }

      log.info({ symbol: this.symbol, lastUpdateId: this.lastUpdateId }, 'book synced');
    } catch (err) {
      log.warn({ symbol: this.symbol, err: err.message }, 'book sync failed');
      this.markStale();
    } finally {
      this.syncing = false;
    }
  }

  /** Top N levels, sorted, as plain JSON for the client. */
  snapshot() {
    const sortSide = (map, dir) =>
      [...map.entries()]
        .map(([price, qty]) => ({ price, qty }))
        .filter((l) => Number(l.qty) > 0)
        .sort((a, b) => (dir === 'desc' ? Number(b.price) - Number(a.price) : Number(a.price) - Number(b.price)))
        .slice(0, this.depth);

    return {
      symbol: this.symbol,
      bids: sortSide(this.bids, 'desc'),
      asks: sortSide(this.asks, 'asc'),
      lastUpdateId: this.lastUpdateId,
      ready: this.ready,
    };
  }
}
