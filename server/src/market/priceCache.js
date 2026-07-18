import { D } from '../lib/money.js';
import { SYMBOLS } from './symbols.js';

/**
 * Last known state per symbol, kept in memory. This is the price source the
 * order engine trades against, so it must only ever be written from the
 * Binance feed — never from anything a user controls.
 */
const tickers = new Map();
const books = new Map();

export function setTicker(symbol, t) {
  tickers.set(symbol, { ...t, symbol, receivedAt: Date.now() });
}

export function setBook(symbol, book) {
  books.set(symbol, { ...book, symbol, receivedAt: Date.now() });
}

export const getTicker = (symbol) => tickers.get(symbol) ?? null;

export const getBook = (symbol) => books.get(symbol) ?? null;

export const getAllTickers = () => SYMBOLS.map((s) => tickers.get(s)).filter(Boolean);

/**
 * Price the engine fills at. Returns a Decimal, or null if we've never heard
 * from Binance for this symbol — callers must treat null as "market unavailable"
 * and refuse the order rather than guessing.
 */
export function getLastPrice(symbol) {
  const t = tickers.get(symbol);
  if (!t || t.lastPrice == null) return null;
  const p = D(t.lastPrice);
  return p.gt(0) ? p : null;
}

/** How stale the feed is, in ms. Used by the healthcheck. */
export function feedAgeMs(symbol) {
  const t = tickers.get(symbol);
  return t ? Date.now() - t.receivedAt : Infinity;
}

export function snapshot() {
  return { tickers: getAllTickers(), symbols: SYMBOLS };
}

// Test seam: unit tests drive the engine without a live socket.
export function __setPriceForTest(symbol, price) {
  setTicker(symbol, { lastPrice: String(price) });
}

export function __resetForTest() {
  tickers.clear();
  books.clear();
}
