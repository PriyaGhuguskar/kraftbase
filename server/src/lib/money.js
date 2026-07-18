import Decimal from 'decimal.js';

// Crypto quantities go to 8dp, and we never want scientific notation leaking
// into JSON or the DB.
Decimal.set({ precision: 40, toExpNeg: -30, toExpPos: 40, rounding: Decimal.ROUND_DOWN });

export { Decimal };

export const D = (v) => new Decimal(v ?? 0);

export const ZERO = new Decimal(0);

/** Prisma Decimal -> string, safe for JSON. */
export const str = (v) => D(v).toFixed();

/**
 * Truncate (never round up) to an asset's step size. Rounding up could hand a
 * user a fraction of a coin they didn't pay for.
 */
export function floorTo(value, decimals) {
  return D(value).toDecimalPlaces(decimals, Decimal.ROUND_DOWN);
}

export const isPositive = (v) => D(v).gt(0);

export const gte = (a, b) => D(a).gte(D(b));
