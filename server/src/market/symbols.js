/**
 * The markets we support. Everything quotes in USDT, which keeps wallet
 * accounting to a single cash asset.
 *
 * `qtyDecimals` / `priceDecimals` mirror Binance's LOT_SIZE and PRICE_FILTER
 * closely enough for a simulator. They're hardcoded rather than pulled from
 * /exchangeInfo at boot so the app still starts if Binance is unreachable.
 */
export const QUOTE_ASSET = 'USDT';

export const MARKETS = [
  { symbol: 'BTCUSDT', base: 'BTC', name: 'Bitcoin', qtyDecimals: 6, priceDecimals: 2 },
  { symbol: 'ETHUSDT', base: 'ETH', name: 'Ethereum', qtyDecimals: 5, priceDecimals: 2 },
  { symbol: 'SOLUSDT', base: 'SOL', name: 'Solana', qtyDecimals: 3, priceDecimals: 2 },
  { symbol: 'BNBUSDT', base: 'BNB', name: 'BNB', qtyDecimals: 3, priceDecimals: 2 },
  { symbol: 'XRPUSDT', base: 'XRP', name: 'XRP', qtyDecimals: 1, priceDecimals: 4 },
  { symbol: 'ADAUSDT', base: 'ADA', name: 'Cardano', qtyDecimals: 1, priceDecimals: 4 },
  { symbol: 'DOGEUSDT', base: 'DOGE', name: 'Dogecoin', qtyDecimals: 0, priceDecimals: 5 },
  { symbol: 'AVAXUSDT', base: 'AVAX', name: 'Avalanche', qtyDecimals: 2, priceDecimals: 3 },
];

const bySymbol = new Map(MARKETS.map((m) => [m.symbol, m]));

export const SYMBOLS = MARKETS.map((m) => m.symbol);

export const getMarket = (symbol) => bySymbol.get(String(symbol || '').toUpperCase());

export const isSupported = (symbol) => bySymbol.has(String(symbol || '').toUpperCase());

/** Assets a wallet can ever hold: USDT plus every base coin. */
export const ALL_ASSETS = [QUOTE_ASSET, ...MARKETS.map((m) => m.base)];

/** Taker fee, as a fraction. Binance spot default is 0.1%. */
export const FEE_RATE = 0.001;
