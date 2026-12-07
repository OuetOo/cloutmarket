// Pure helpers for displaying the unified order book and previewing an order before it is sent.
import { cost, isYesBid, MAX_PRICE, MIN_PRICE, takerFee, toYesPrice } from './money';
import type { Order, OrderType, Outcome, Side } from './types';

export interface Level {
  price: number; // YES cents
  qty: number;
}

export interface Book {
  bids: Level[]; // best (highest) first
  asks: Level[]; // best (lowest) first
}

type BookOrder = Pick<Order, 'outcome' | 'side' | 'price' | 'remaining'>;

/** Aggregate open orders into one YES book (BUY NO @q shows as an ask at 100−q, SELL NO @q as a bid at 100−q). */
export function aggregateBook(orders: BookOrder[]): Book {
  const bids = new Map<number, number>();
  const asks = new Map<number, number>();
  for (const o of orders) {
    if (o.remaining <= 0) continue;
    const p = toYesPrice(o.outcome, o.price);
    const m = isYesBid(o.outcome, o.side) ? bids : asks;
    m.set(p, (m.get(p) ?? 0) + o.remaining);
  }
  return {
    bids: [...bids].map(([price, qty]) => ({ price, qty })).sort((a, b) => b.price - a.price),
    asks: [...asks].map(([price, qty]) => ({ price, qty })).sort((a, b) => a.price - b.price),
  };
}

export function midPrice(book: Book, last: number | null): number | null {
  const b = book.bids[0]?.price;
  const a = book.asks[0]?.price;
  if (b !== undefined && a !== undefined) return Math.round((a + b) / 2);
  return last ?? b ?? a ?? null;
}

export interface Preview {
  filled: number; // shares that would execute immediately
  avgPrice: number | null; // own-outcome cents, volume weighted
  gross: number; // mp paid (buy) or received (sell) for the immediate part
  fee: number; // mp taker fee for the immediate part
  resting: number; // shares that would rest on the book (limit only)
  restingCost: number; // mp reserved for the resting part (buy only)
  total: number; // buy: gross + fee + restingCost ; sell: gross − fee
  maxPayout: number; // mp if the outcome wins (buy) — all shares incl. resting
}

/** Simulate an order against an aggregated book (ignores self-trade prevention). */
export function previewOrder(
  book: Book,
  o: { outcome: Outcome; side: Side; type: OrderType; price?: number; qty: number },
  feeBps: number,
): Preview {
  const bidTaker = isYesBid(o.outcome, o.side);
  const levels = bidTaker ? book.asks : book.bids;
  const limit = o.type === 'LIMIT' ? (o.price ?? 0) : o.side === 'BUY' ? MAX_PRICE : MIN_PRICE;
  let left = Math.max(0, Math.floor(o.qty));
  let filled = 0;
  let gross = 0;
  let fee = 0;
  for (const lv of levels) {
    if (left === 0) break;
    const own = o.outcome === 'YES' ? lv.price : 100 - lv.price;
    const crosses = o.side === 'BUY' ? own <= limit : own >= limit;
    if (!crosses) break;
    const n = Math.min(left, lv.qty);
    filled += n;
    gross += cost(n, own);
    fee += takerFee(feeBps, n, lv.price);
    left -= n;
  }
  const resting = o.type === 'LIMIT' ? left : 0;
  const restingCost = o.side === 'BUY' ? cost(resting, limit) : 0;
  return {
    filled,
    avgPrice: filled ? gross / filled / 10 : null,
    gross,
    fee,
    resting,
    restingCost,
    total: o.side === 'BUY' ? gross + fee + restingCost : gross - fee,
    maxPayout: o.side === 'BUY' ? (filled + resting) * 1000 : 0,
  };
}

export { toYesPrice };
