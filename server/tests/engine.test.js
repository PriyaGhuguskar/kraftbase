import { describe, expect, it } from 'vitest';
import { shouldTrigger } from '../src/engine/orderEngine.js';
import { D, floorTo } from '../src/lib/money.js';
import { getMarket, FEE_RATE } from '../src/market/symbols.js';

describe('shouldTrigger', () => {
  const limit = (side, price) => ({ type: 'LIMIT', side, price });
  const stop = (side, stopPrice) => ({ type: 'STOP_LOSS', side, stopPrice });

  it('fills a limit buy once the market falls to the bid', () => {
    expect(shouldTrigger(limit('BUY', '100'), '101')).toBe(false);
    expect(shouldTrigger(limit('BUY', '100'), '100')).toBe(true);
    expect(shouldTrigger(limit('BUY', '100'), '99')).toBe(true);
  });

  it('fills a limit sell once the market rises to the ask', () => {
    expect(shouldTrigger(limit('SELL', '100'), '99')).toBe(false);
    expect(shouldTrigger(limit('SELL', '100'), '100')).toBe(true);
    expect(shouldTrigger(limit('SELL', '100'), '101')).toBe(true);
  });

  it('fires a stop-loss sell when the market drops through the stop', () => {
    expect(shouldTrigger(stop('SELL', '90'), '91')).toBe(false);
    expect(shouldTrigger(stop('SELL', '90'), '90')).toBe(true);
    expect(shouldTrigger(stop('SELL', '90'), '89')).toBe(true);
  });

  it('fires a stop buy when the market breaks up through the stop', () => {
    expect(shouldTrigger(stop('BUY', '110'), '109')).toBe(false);
    expect(shouldTrigger(stop('BUY', '110'), '110')).toBe(true);
    expect(shouldTrigger(stop('BUY', '110'), '111')).toBe(true);
  });

  it('never triggers a market order — it has already executed', () => {
    expect(shouldTrigger({ type: 'MARKET', side: 'BUY' }, '100')).toBe(false);
  });

  it('compares numerically, not lexically', () => {
    // '9' > '100' as strings; the engine must not fall for that.
    expect(shouldTrigger(limit('BUY', '100'), '9')).toBe(true);
    expect(shouldTrigger(limit('SELL', '9'), '100')).toBe(true);
  });
});

describe('money', () => {
  it('keeps precision that floating point would destroy', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in float arithmetic.
    expect(D('0.1').plus(D('0.2')).toFixed()).toBe('0.3');
  });

  it('survives a quantity with satoshi-level precision', () => {
    const total = D('0.00000001').times(D('63000.12345678'));
    expect(total.toFixed(8)).toBe('0.00063000');
  });

  it('truncates quantity to the market step instead of rounding up', () => {
    // Rounding up would hand out coins the user did not pay for.
    expect(floorTo('0.1234567891', 6).toFixed()).toBe('0.123456');
    expect(floorTo('0.9999999', 6).toFixed()).toBe('0.999999');
  });

  it('computes the fee at the advertised rate', () => {
    const gross = D('1000');
    expect(gross.times(FEE_RATE).toFixed(2)).toBe('1.00');
  });

  it('does not emit scientific notation for very small amounts', () => {
    // A price like 1e-7 in JSON would break every downstream Decimal parse.
    expect(D('0.0000001').toFixed()).toBe('0.0000001');
    expect(D('0.0000001').toFixed()).not.toContain('e');
  });
});

describe('market catalogue', () => {
  it('resolves symbols case-insensitively', () => {
    expect(getMarket('btcusdt')?.base).toBe('BTC');
    expect(getMarket('BTCUSDT')?.base).toBe('BTC');
  });

  it('returns undefined for a market we do not list', () => {
    expect(getMarket('LUNAUSDT')).toBeUndefined();
    expect(getMarket('')).toBeUndefined();
    expect(getMarket(null)).toBeUndefined();
  });
});
