// Integer money helpers. 1 point = 1000 millipoints (mp). Prices are cents (1..99).
import type { Outcome, Side } from './types';

export const MP_PER_POINT = 1000;
export const MP_PER_CENT = 10;
export const MIN_PRICE = 1;
export const MAX_PRICE = 99;
export const DEFAULT_FEE_BPS = 100;
// fee(mp) = ceil(feeBps * shares * p * (100 - p) / FEE_DIVISOR)
// = 2 * rate * shares * p * (1-p) points  →  exactly `rate` of notional at 50¢.
export const FEE_DIVISOR = 50_000;

export const points = (n: number) => Math.round(n * MP_PER_POINT);
export const cost = (shares: number, priceCents: number) => shares * priceCents * MP_PER_CENT;

/** Taker fee in mp for `shares` traded at YES price `p` (symmetric in p ↔ 100-p). */
export function takerFee(feeBps: number, shares: number, p: number): number {
  if (feeBps <= 0 || shares <= 0) return 0;
  return Math.ceil((feeBps * shares * p * (100 - p)) / FEE_DIVISOR);
}

/** Upper bound of the fee for buying `shares` at an own-outcome price no worse than `limit`. */
export function feeCap(feeBps: number, shares: number, limit: number): number {
  const worstPP = limit >= 50 ? 2500 : limit * (100 - limit);
  return shares * Math.ceil((feeBps * worstPP) / FEE_DIVISOR);
}

/** Is this order a bid on the unified YES book? */
export const isYesBid = (outcome: Outcome, side: Side) =>
  (side === 'BUY' && outcome === 'YES') || (side === 'SELL' && outcome === 'NO');

/** Convert an own-outcome price to the YES-book price. */
export const toYesPrice = (outcome: Outcome, price: number) => (outcome === 'YES' ? price : 100 - price);

export function formatPoints(mp: number, digits = 2): string {
  const v = mp / MP_PER_POINT;
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
