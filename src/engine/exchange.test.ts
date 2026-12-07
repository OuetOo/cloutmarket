import { beforeEach, describe, expect, it } from 'vitest';
import {
  aggregateBook,
  emptyState,
  EngineError,
  Exchange,
  feeCap,
  ledgerBalances,
  points,
  posKey,
  previewOrder,
  takerFee,
  type Market,
  type Outcome,
  type Side,
} from './index';

const P = 1000; // mp per point
let ex: Exchange;
let clock: number;
let ids: number;

function mkMarket(id: string, extra: Partial<Market> = {}): Market {
  return {
    id,
    status: 'OPEN',
    collateral: 0,
    closeAt: Date.UTC(2030, 0, 1),
    feeBps: 100,
    insiderSensitive: false,
    restrictedUserIds: [],
    lastPrice: null,
    resolution: null,
    ...extra,
  };
}

function setup(feeBps = 100) {
  const s = emptyState();
  clock = Date.UTC(2026, 11, 7);
  ids = 0;
  ex = new Exchange(s, { now: () => clock++, id: () => `x${++ids}` });
  for (const u of ['alice', 'bob', 'carol', 'dave']) {
    s.accounts.set(u, { id: u, available: 0, locked: 0 });
    ex.grant(u, points(1000), 'signup');
  }
  s.markets.set('m', mkMarket('m', { feeBps }));
}

const limit = (userId: string, side: Side, outcome: Outcome, price: number, qty: number) =>
  ex.placeOrder({ userId, marketId: 'm', side, outcome, type: 'LIMIT', price, qty });
const market = (userId: string, side: Side, outcome: Outcome, qty: number) =>
  ex.placeOrder({ userId, marketId: 'm', side, outcome, type: 'MARKET', qty });
const pos = (u: string, o: Outcome) => ex.s.positions.get(posKey(u, 'm', o));
const acct = (u: string) => ex.s.accounts.get(u)!;

function expectInvariants() {
  expect(ex.checkInvariants()).toEqual([]);
  // the ledger replays to the stored balances
  const lb = ledgerBalances(ex.s);
  for (const a of ex.s.accounts.values()) {
    expect(lb.get(`user:${a.id}:available`) ?? 0).toBe(a.available);
    expect(lb.get(`user:${a.id}:locked`) ?? 0).toBe(a.locked);
  }
  expect(lb.get('platform:fees') ?? 0).toBe(ex.s.system.platform);
  expect(lb.get('system:issuance') ?? 0).toBe(ex.s.system.issuance);
}

describe('fees', () => {
  it('scales with p(1-p): 1% of notional at 50¢, small near the edges', () => {
    expect(takerFee(100, 100, 50)).toBe(500); // 100 sh × 0.50 = 50 pts notional → 0.5 pts
    expect(takerFee(100, 100, 90)).toBe(180); // 2 × 1% × 100 × .9 × .1 = 0.18 pts
    expect(takerFee(100, 100, 10)).toBe(180); // symmetric
    expect(takerFee(100, 100, 1)).toBe(20); // 2 × .01 × 100 × .01 × .99 = 0.0198 → ceil
    expect(takerFee(0, 100, 50)).toBe(0);
    expect(takerFee(100, 1, 50)).toBe(5);
  });
  it('fee cap bounds every fill at or better than the limit', () => {
    for (let lim = 1; lim <= 99; lim++)
      for (let p = 1; p <= lim; p++) expect(takerFee(100, 7, p)).toBeLessThanOrEqual(feeCap(100, 7, lim));
  });
});

describe('matching', () => {
  beforeEach(() => setup());

  it('MINT: buy YES vs buy NO creates a complete pair, each side pays its price', () => {
    limit('alice', 'BUY', 'NO', 40, 10); // rests as a YES ask at 60
    const { trades } = limit('bob', 'BUY', 'YES', 60, 10);
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ kind: 'MINT', price: 60, qty: 10, makerUserId: 'alice', takerUserId: 'bob' });
    expect(pos('bob', 'YES')).toMatchObject({ shares: 10, costBasis: 6 * P });
    expect(pos('alice', 'NO')).toMatchObject({ shares: 10, costBasis: 4 * P });
    expect(ex.s.markets.get('m')!.collateral).toBe(10 * P);
    const fee = takerFee(100, 10, 60);
    expect(trades[0].fee).toBe(fee);
    expect(acct('bob').available).toBe(1000 * P - 6 * P - fee);
    expect(acct('alice').available).toBe(1000 * P - 4 * P); // maker: no fee
    expect(acct('alice').locked).toBe(0);
    expect(ex.s.system.platform).toBe(fee);
    expectInvariants();
  });

  it('MINT also matches when the NO bid is better than needed (taker gets maker price)', () => {
    limit('alice', 'BUY', 'YES', 55, 5); // bid 55
    const { trades } = limit('bob', 'BUY', 'NO', 50, 5); // ask at 50 ≤ 55 → crosses at maker 55
    expect(trades[0]).toMatchObject({ kind: 'MINT', price: 55 });
    expect(pos('bob', 'NO')!.costBasis).toBe(5 * 45 * 10); // pays 45, better than his 50
    expect(acct('bob').locked).toBe(0);
    expectInvariants();
  });

  it('TRANSFER_YES: buy YES vs sell YES moves existing shares', () => {
    limit('alice', 'BUY', 'NO', 40, 10);
    limit('bob', 'BUY', 'YES', 60, 10); // bob owns 10 YES
    limit('bob', 'SELL', 'YES', 70, 4); // ask 70
    expect(pos('bob', 'YES')!.lockedShares).toBe(4);
    const { trades } = limit('carol', 'BUY', 'YES', 75, 4);
    expect(trades[0]).toMatchObject({ kind: 'TRANSFER_YES', price: 70, qty: 4 });
    expect(pos('carol', 'YES')).toMatchObject({ shares: 4, costBasis: 4 * 700 });
    expect(pos('bob', 'YES')).toMatchObject({ shares: 6, lockedShares: 0, costBasis: 6 * 600 });
    expect(pos('bob', 'YES')!.realizedPnl).toBe(4 * 700 - 4 * 600 - takerFee(100, 10, 60));
    expect(ex.s.markets.get('m')!.collateral).toBe(10 * P); // no new pairs
    expectInvariants();
  });

  it('MERGE: sell YES vs sell NO burns the pair and pays both from collateral', () => {
    limit('alice', 'BUY', 'NO', 40, 10);
    limit('bob', 'BUY', 'YES', 60, 10);
    limit('bob', 'SELL', 'YES', 65, 10); // YES ask 65
    const before = acct('alice').available;
    const { trades } = limit('alice', 'SELL', 'NO', 35, 10); // SELL NO 35 = YES bid 65 → crosses
    expect(trades[0]).toMatchObject({ kind: 'MERGE', price: 65, qty: 10 });
    expect(ex.s.markets.get('m')!.collateral).toBe(0);
    expect(pos('alice', 'NO')!.shares).toBe(0);
    expect(pos('bob', 'YES')!.shares).toBe(0);
    const fee = takerFee(100, 10, 65);
    expect(acct('alice').available).toBe(before + 10 * 350 - fee);
    expectInvariants();
  });

  it('TRANSFER_NO: sell NO vs buy NO', () => {
    limit('alice', 'BUY', 'NO', 40, 10);
    limit('bob', 'BUY', 'YES', 60, 10);
    limit('alice', 'SELL', 'NO', 45, 10); // YES bid at 55
    const { trades } = market('carol', 'BUY', 'NO', 10); // YES ask, hits bid 55 → NO at 45
    expect(trades[0]).toMatchObject({ kind: 'TRANSFER_NO', price: 55, qty: 10 });
    expect(pos('carol', 'NO')).toMatchObject({ shares: 10, costBasis: 4500 });
    expectInvariants();
  });

  it('partial fills: taker sweeps levels, remainder rests and its lock is trimmed', () => {
    limit('alice', 'BUY', 'NO', 45, 3); // ask 55 ×3
    limit('carol', 'BUY', 'NO', 42, 4); // ask 58 ×4
    const { order, trades } = limit('bob', 'BUY', 'YES', 58, 10);
    expect(trades.map((t) => [t.price, t.qty])).toEqual([
      [55, 3],
      [58, 4],
    ]);
    expect(order).toMatchObject({ status: 'OPEN', remaining: 3 });
    expect(order.lockedFunds).toBe(3 * 580);
    expect(acct('bob').locked).toBe(3 * 580);
    const book = aggregateBook([...ex.s.orders.values()].filter((o) => o.status === 'OPEN'));
    expect(book).toEqual({ bids: [{ price: 58, qty: 3 }], asks: [] });
    // a maker partial fill
    limit('dave', 'BUY', 'NO', 42, 1); // YES ask 58 crosses bob's resting bid
    expect(ex.s.orders.get(order.id)).toMatchObject({ remaining: 2, lockedFunds: 2 * 580 });
    expectInvariants();
  });

  it('price-time priority: better price first, then earlier order', () => {
    const a1 = limit('alice', 'BUY', 'NO', 40, 5).order; // ask 60, first
    const c1 = limit('carol', 'BUY', 'NO', 40, 5).order; // ask 60, second
    const d1 = limit('dave', 'BUY', 'NO', 42, 5).order; // ask 58, best price
    const { trades } = limit('bob', 'BUY', 'YES', 60, 12);
    expect(trades.map((t) => t.makerOrderId)).toEqual([d1.id, a1.id, c1.id]);
    expect(trades.map((t) => t.qty)).toEqual([5, 5, 2]);
    expect(ex.s.orders.get(c1.id)!.remaining).toBe(3);
    expectInvariants();
  });

  it('non-crossing limit orders rest without trading', () => {
    limit('alice', 'BUY', 'YES', 40, 5);
    const { trades } = limit('bob', 'BUY', 'NO', 55, 5); // ask at 45 > bid 40
    expect(trades).toHaveLength(0);
    expect(acct('bob').locked).toBe(5 * 550);
    expectInvariants();
  });

  it('market orders fill what they can and cancel the rest', () => {
    limit('alice', 'BUY', 'NO', 30, 4); // ask 70 ×4
    const { order, trades } = market('bob', 'BUY', 'YES', 10);
    expect(trades).toHaveLength(1);
    expect(order).toMatchObject({ status: 'CANCELLED', remaining: 6 });
    expect(acct('bob').locked).toBe(0);
    expect(pos('bob', 'YES')!.shares).toBe(4);
    expectInvariants();
  });

  it('market buy stops at what the user can afford', () => {
    ex.s.accounts.set('poor', { id: 'poor', available: 0, locked: 0 });
    ex.grant('poor', 2 * P, 'signup');
    limit('alice', 'BUY', 'NO', 50, 100);
    const { trades } = market('poor', 'BUY', 'YES', 100);
    expect(trades[0].qty).toBe(3); // 3 × 0.50 + fee ≤ 2 pts, 4 × 0.50 + fee > 2
    expect(acct('poor').available).toBeGreaterThanOrEqual(0);
    expectInvariants();
  });

  it('cannot sell shares you do not own or have already offered', () => {
    expect(() => limit('bob', 'SELL', 'YES', 50, 1)).toThrow(EngineError);
    limit('alice', 'BUY', 'NO', 40, 10);
    limit('bob', 'BUY', 'YES', 60, 10);
    limit('bob', 'SELL', 'YES', 90, 8);
    expect(() => limit('bob', 'SELL', 'YES', 91, 3)).toThrow(/only have 2/);
    expectInvariants();
  });

  it('rejects orders without enough points and leaves state untouched', () => {
    const before = acct('bob').available;
    expect(() => limit('bob', 'BUY', 'YES', 99, 2000)).toThrow(/needs/);
    expect(acct('bob').available).toBe(before);
    expectInvariants();
  });

  it('self-trade prevention cancels the resting order of the same user', () => {
    const own = limit('alice', 'BUY', 'NO', 40, 5).order; // ask 60
    const { trades } = limit('alice', 'BUY', 'YES', 60, 5);
    expect(trades).toHaveLength(0);
    expect(ex.s.orders.get(own.id)!.status).toBe('CANCELLED');
    expectInvariants();
  });

  it('validates price ticks, quantity, market state and insider restriction', () => {
    expect(() => limit('bob', 'BUY', 'YES', 0, 1)).toThrow(/price/);
    expect(() => limit('bob', 'BUY', 'YES', 100, 1)).toThrow(/price/);
    expect(() => limit('bob', 'BUY', 'YES', 50.5, 1)).toThrow(/price/);
    expect(() => limit('bob', 'BUY', 'YES', 50, 0)).toThrow(/quantity/);
    ex.s.markets.get('m')!.status = 'PAUSED';
    expect(() => limit('bob', 'BUY', 'YES', 50, 1)).toThrow(/paused/);
    ex.s.markets.get('m')!.status = 'OPEN';
    ex.s.markets.get('m')!.insiderSensitive = true;
    ex.s.markets.get('m')!.restrictedUserIds = ['dave'];
    expect(() => limit('dave', 'BUY', 'YES', 50, 1)).toThrow(/cannot trade/);
    expect(() => limit('bob', 'BUY', 'YES', 50, 1)).not.toThrow();
    ex.s.markets.get('m')!.closeAt = clock - 1;
    expect(() => limit('bob', 'BUY', 'YES', 50, 1)).toThrow(/close date/);
  });
});

describe('cancel / unlock', () => {
  beforeEach(() => setup());

  it('cancelling a buy releases exactly the locked points', () => {
    const { order } = limit('bob', 'BUY', 'YES', 30, 10);
    expect(acct('bob')).toMatchObject({ available: 1000 * P - 3000, locked: 3000 });
    ex.cancelOrder(order.id, 'bob');
    expect(acct('bob')).toMatchObject({ available: 1000 * P, locked: 0 });
    expect(ex.s.orders.get(order.id)).toMatchObject({ status: 'CANCELLED', lockedFunds: 0 });
    expectInvariants();
  });

  it('cancelling a sell releases the shares; others cannot cancel', () => {
    limit('alice', 'BUY', 'NO', 40, 10);
    limit('bob', 'BUY', 'YES', 60, 10);
    const { order } = limit('bob', 'SELL', 'YES', 80, 6);
    expect(() => ex.cancelOrder(order.id, 'carol')).toThrow(/not your order/);
    ex.cancelOrder(order.id, 'bob');
    expect(pos('bob', 'YES')!.lockedShares).toBe(0);
    expectInvariants();
  });

  it('closing a market cancels every open order', () => {
    limit('bob', 'BUY', 'YES', 30, 10);
    limit('carol', 'BUY', 'NO', 30, 10);
    ex.closeMarket('m');
    expect(ex.s.markets.get('m')!.status).toBe('CLOSED');
    expect([...ex.s.orders.values()].every((o) => o.status === 'CANCELLED')).toBe(true);
    expect(acct('bob').locked + acct('carol').locked).toBe(0);
    expect(() => limit('bob', 'BUY', 'YES', 30, 1)).toThrow(/closed/);
    expectInvariants();
  });
});

describe('resolution', () => {
  beforeEach(() => {
    setup();
    limit('alice', 'BUY', 'NO', 40, 10); // alice: 10 NO @40
    limit('bob', 'BUY', 'YES', 60, 10); // bob: 10 YES @60
    limit('bob', 'SELL', 'YES', 80, 4);
    limit('carol', 'BUY', 'YES', 80, 4); // carol: 4 YES @80, bob keeps 6
    limit('dave', 'BUY', 'YES', 10, 5); // resting order, cancelled at finalization
  });

  it('YES: winning shares redeem 1.00, losing shares 0, collateral drains to 0', () => {
    const bob0 = acct('bob').available;
    const carol0 = acct('carol').available;
    const alice0 = acct('alice').available;
    ex.closeMarket('m');
    ex.finalize('m', 'YES');
    expect(acct('bob').available).toBe(bob0 + 6 * P);
    expect(acct('carol').available).toBe(carol0 + 4 * P);
    expect(acct('alice').available).toBe(alice0);
    expect(ex.s.markets.get('m')).toMatchObject({ collateral: 0, status: 'RESOLVED', resolution: 'YES' });
    expect(pos('carol', 'YES')!.realizedPnl).toBe(4 * P - 4 * 800 - takerFee(100, 4, 80));
    expect(pos('alice', 'NO')!.realizedPnl).toBe(-4 * P);
    expect(acct('dave').locked).toBe(0);
    expectInvariants();
  });

  it('NO: NO holders get 1.00 per share', () => {
    const alice0 = acct('alice').available;
    ex.finalize('m', 'NO');
    expect(acct('alice').available).toBe(alice0 + 10 * P);
    expect(() => ex.finalize('m', 'YES')).toThrow(/already finalized/);
    expectInvariants();
  });

  it('CANCELLED: holders are refunded their cost basis; the gap is an explicit issuance tx', () => {
    const a0 = acct('alice').available;
    const b0 = acct('bob').available;
    const c0 = acct('carol').available;
    const issued0 = ex.s.system.issuance;
    ex.finalize('m', 'CANCELLED');
    expect(acct('alice').available).toBe(a0 + 4 * P); // 10 NO @ .40
    expect(acct('bob').available).toBe(b0 + 6 * 600); // 6 YES @ .60 still held
    expect(acct('carol').available).toBe(c0 + 4 * 800); // 4 YES @ .80
    // basis 4.0 + 3.6 + 3.2 = 10.8 vs collateral 10.0 → 0.8 subsidy from issuance
    expect(ex.s.system.issuance).toBe(issued0 - 800);
    expect(ex.s.ledger.some((e) => e.reason === 'cancel_subsidy')).toBe(true);
    expect(ex.s.markets.get('m')).toMatchObject({ collateral: 0, status: 'CANCELLED' });
    expectInvariants();
  });
});

describe('merge own pairs', () => {
  beforeEach(() => setup());

  it('burns complete pairs held by one user for 1.00 each', () => {
    limit('alice', 'BUY', 'NO', 40, 10); // alice 10 NO @40
    limit('bob', 'BUY', 'YES', 60, 10); // bob 10 YES @60
    limit('bob', 'SELL', 'YES', 55, 6);
    limit('alice', 'BUY', 'YES', 55, 6); // alice buys 6 YES @55 → holds 6 YES + 10 NO
    const before = acct('alice').available;
    expect(ex.mergePairs('alice', 'm', 6)).toBe(6 * P);
    expect(acct('alice').available).toBe(before + 6 * P);
    expect(pos('alice', 'YES')!.shares).toBe(0);
    expect(pos('alice', 'NO')).toMatchObject({ shares: 4, costBasis: 4 * 400 });
    // proceeds 6.00 − basis (6×0.55 + 6×0.40), minus the taker fee alice paid when buying YES
    expect(pos('alice', 'YES')!.realizedPnl).toBe(6 * P - 6 * 550 - 6 * 400 - takerFee(100, 6, 55));
    expect(ex.s.markets.get('m')!.collateral).toBe(4 * P);
    expect(() => ex.mergePairs('alice', 'm', 1)).toThrow(/at most 0/);
    expectInvariants();
  });

  it('does not merge shares that are offered in sell orders', () => {
    limit('alice', 'BUY', 'NO', 40, 5);
    limit('bob', 'BUY', 'YES', 60, 5);
    limit('bob', 'SELL', 'YES', 50, 5);
    limit('alice', 'BUY', 'YES', 50, 5);
    limit('alice', 'SELL', 'NO', 90, 3);
    expect(() => ex.mergePairs('alice', 'm', 3)).toThrow(/at most 2/);
    ex.mergePairs('alice', 'm', 2);
    expectInvariants();
  });
});

describe('ledger invariant', () => {
  it('holds across a long random sequence of orders, cancels and a final resolution', () => {
    setup();
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const users = ['alice', 'bob', 'carol', 'dave'];
    let ok = 0;
    for (let i = 0; i < 600; i++) {
      const u = users[Math.floor(rnd() * 4)];
      const r = rnd();
      try {
        if (r < 0.1) {
          const open = [...ex.s.orders.values()].filter((o) => o.status === 'OPEN' && o.userId === u);
          if (open.length) ex.cancelOrder(open[0].id, u);
        } else {
          const outcome: Outcome = rnd() < 0.5 ? 'YES' : 'NO';
          const p = pos(u, outcome);
          const side: Side = p && p.shares - p.lockedShares > 0 && rnd() < 0.4 ? 'SELL' : 'BUY';
          const qty = 1 + Math.floor(rnd() * (side === 'SELL' ? p!.shares - p!.lockedShares : 20));
          const type = rnd() < 0.2 ? 'MARKET' : 'LIMIT';
          ex.placeOrder({ userId: u, marketId: 'm', outcome, side, type, price: 1 + Math.floor(rnd() * 99), qty });
        }
        ok++;
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
      }
      if (i % 50 === 0) expectInvariants();
    }
    expect(ok).toBeGreaterThan(400);
    expect(ex.s.trades.length).toBeGreaterThan(50);
    const kinds = new Set(ex.s.trades.map((t) => t.kind));
    expect(kinds).toEqual(new Set(['MINT', 'MERGE', 'TRANSFER_YES', 'TRANSFER_NO']));
    expectInvariants();
    ex.finalize('m', 'YES');
    expectInvariants();
    // total points = everything ever granted
    const total = [...ex.s.accounts.values()].reduce((a, x) => a + x.available + x.locked, 0) + ex.s.system.platform;
    expect(total).toBe(4000 * P);
  });

  it('rejects an unbalanced transaction without mutating anything', () => {
    setup();
    expect(() => ex.post('bad', [[{ kind: 'platform' }, 5]])).toThrow(/does not balance/);
    expectInvariants();
  });
});

describe('preview', () => {
  it('matches what the engine actually does', () => {
    setup();
    limit('alice', 'BUY', 'NO', 45, 3);
    limit('carol', 'BUY', 'NO', 42, 4);
    const book = aggregateBook([...ex.s.orders.values()].filter((o) => o.status === 'OPEN'));
    const pv = previewOrder(book, { outcome: 'YES', side: 'BUY', type: 'LIMIT', price: 58, qty: 10 }, 100);
    const bob0 = acct('bob').available;
    const { trades } = limit('bob', 'BUY', 'YES', 58, 10);
    expect(pv.filled).toBe(7);
    expect(pv.resting).toBe(3);
    expect(pv.fee).toBe(trades.reduce((a, t) => a + t.fee, 0));
    expect(bob0 - acct('bob').available).toBe(pv.total);
    expect(pv.maxPayout).toBe(10 * P);
  });
});
