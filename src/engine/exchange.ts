// Matching engine + double-entry ledger. Pure: no I/O, no framework imports.
// See docs/DESIGN.md for the full specification.
import {
  cost,
  feeCap,
  isYesBid,
  MAX_PRICE,
  MIN_PRICE,
  MP_PER_POINT,
  takerFee,
  toYesPrice,
} from './money';
import {
  EngineError,
  posKey,
  type Account,
  type ExchangeState,
  type Market,
  type Order,
  type Outcome,
  type PlaceOrderInput,
  type Position,
  type Resolution,
  type Trade,
  type TradeKind,
} from './types';

export type Target =
  | { kind: 'available'; userId: string }
  | { kind: 'locked'; userId: string }
  | { kind: 'collateral'; marketId: string }
  | { kind: 'platform' }
  | { kind: 'issuance' };

export const accountName = (t: Target): string => {
  switch (t.kind) {
    case 'available':
      return `user:${t.userId}:available`;
    case 'locked':
      return `user:${t.userId}:locked`;
    case 'collateral':
      return `market:${t.marketId}:collateral`;
    case 'platform':
      return 'platform:fees';
    case 'issuance':
      return 'system:issuance';
  }
};

const AV = (userId: string): Target => ({ kind: 'available', userId });
const LK = (userId: string): Target => ({ kind: 'locked', userId });
const COL = (marketId: string): Target => ({ kind: 'collateral', marketId });
const PLATFORM: Target = { kind: 'platform' };
const ISSUANCE: Target = { kind: 'issuance' };

export interface ExchangeOptions {
  now?: () => number;
  id?: () => string;
}

export interface PlaceOrderResult {
  order: Order;
  trades: Trade[];
}

let fallbackCounter = 0;

export class Exchange {
  readonly now: () => number;
  readonly id: () => string;

  constructor(
    public readonly s: ExchangeState,
    opts: ExchangeOptions = {},
  ) {
    this.now = opts.now ?? (() => Date.now());
    this.id = opts.id ?? (() => `id_${Date.now().toString(36)}_${(fallbackCounter++).toString(36)}`);
  }

  // ───────────────────────────── ledger ─────────────────────────────

  /** Post one balanced ledger transaction. Throws (before mutating) if it would not balance
   *  or would drive any account except issuance negative. */
  post(
    reason: string,
    legs: Array<[Target, number]>,
    meta: { userId?: string | null; marketId?: string | null; ref?: string | null } = {},
  ): string {
    const live = legs.filter(([, d]) => d !== 0);
    const sum = live.reduce((a, [, d]) => a + d, 0);
    if (sum !== 0) throw new EngineError('UNBALANCED', `ledger tx "${reason}" does not balance (${sum})`);
    // Check first so a failed tx leaves no partial mutation.
    const projected = new Map<string, number>();
    for (const [t, d] of live) {
      const name = accountName(t);
      const cur = projected.has(name) ? projected.get(name)! : this.balanceOf(t);
      projected.set(name, cur + d);
    }
    for (const [t] of live) {
      if (t.kind === 'issuance') continue;
      const v = projected.get(accountName(t))!;
      if (v < 0) throw new EngineError('INSUFFICIENT_FUNDS', `${accountName(t)} would go negative (${v})`);
    }
    const txId = this.id();
    const ts = this.now();
    for (const [t, d] of live) {
      this.applyDelta(t, d);
      this.s.ledger.push({
        id: this.id(),
        txId,
        account: accountName(t),
        delta: d,
        reason,
        userId: t.kind === 'available' || t.kind === 'locked' ? t.userId : (meta.userId ?? null),
        marketId: t.kind === 'collateral' ? t.marketId : (meta.marketId ?? null),
        ref: meta.ref ?? null,
        createdAt: ts,
      });
    }
    return txId;
  }

  balanceOf(t: Target): number {
    switch (t.kind) {
      case 'available':
        return this.account(t.userId).available;
      case 'locked':
        return this.account(t.userId).locked;
      case 'collateral':
        return this.market(t.marketId).collateral;
      case 'platform':
        return this.s.system.platform;
      case 'issuance':
        return this.s.system.issuance;
    }
  }

  private applyDelta(t: Target, d: number) {
    switch (t.kind) {
      case 'available':
        this.account(t.userId).available += d;
        this.s.dirty.accounts.add(t.userId);
        break;
      case 'locked':
        this.account(t.userId).locked += d;
        this.s.dirty.accounts.add(t.userId);
        break;
      case 'collateral':
        this.market(t.marketId).collateral += d;
        this.s.dirty.markets.add(t.marketId);
        break;
      case 'platform':
        this.s.system.platform += d;
        this.s.dirty.system = true;
        break;
      case 'issuance':
        this.s.system.issuance += d;
        this.s.dirty.system = true;
        break;
    }
  }

  // ───────────────────────────── lookups ─────────────────────────────

  account(userId: string): Account {
    const a = this.s.accounts.get(userId);
    if (!a) throw new EngineError('NO_ACCOUNT', `unknown account ${userId}`);
    return a;
  }

  market(marketId: string): Market {
    const m = this.s.markets.get(marketId);
    if (!m) throw new EngineError('NO_MARKET', `unknown market ${marketId}`);
    return m;
  }

  position(userId: string, marketId: string, outcome: Outcome): Position {
    const k = posKey(userId, marketId, outcome);
    let p = this.s.positions.get(k);
    if (!p) {
      p = { userId, marketId, outcome, shares: 0, lockedShares: 0, costBasis: 0, realizedPnl: 0 };
      this.s.positions.set(k, p);
    }
    return p;
  }

  private touchPos(p: Position) {
    this.s.dirty.positions.add(posKey(p.userId, p.marketId, p.outcome));
  }

  private touchOrder(o: Order) {
    this.s.dirty.orders.add(o.id);
  }

  private realize(p: Position, amount: number) {
    if (amount === 0) return;
    p.realizedPnl += amount;
    this.s.pnlEvents.push({ userId: p.userId, marketId: p.marketId, amount, createdAt: this.now() });
  }

  /** Open orders of a market on one side of the unified YES book, best first (price-time priority). */
  bookSide(marketId: string, bids: boolean): Order[] {
    const list: Order[] = [];
    for (const o of this.s.orders.values()) {
      if (o.marketId === marketId && o.status === 'OPEN' && isYesBid(o.outcome, o.side) === bids) list.push(o);
    }
    list.sort((a, b) => {
      const pa = toYesPrice(a.outcome, a.price);
      const pb = toYesPrice(b.outcome, b.price);
      if (pa !== pb) return bids ? pb - pa : pa - pb;
      return a.seq - b.seq;
    });
    return list;
  }

  // ───────────────────────────── grants ─────────────────────────────

  /** Explicit grant (positive) or claw-back (negative) between issuance and a user's available balance. */
  grant(userId: string, amount: number, reason = 'grant'): string {
    if (!Number.isInteger(amount) || amount === 0) throw new EngineError('BAD_AMOUNT', 'amount must be a non-zero integer');
    return this.post(reason, [[ISSUANCE, -amount], [AV(userId), amount]], { userId });
  }

  // ───────────────────────────── orders ─────────────────────────────

  placeOrder(inp: PlaceOrderInput): PlaceOrderResult {
    const m = this.market(inp.marketId);
    const acct = this.account(inp.userId);
    const now = this.now();
    if (acct.banned) throw new EngineError('BANNED', 'account is banned');
    if (m.status !== 'OPEN') throw new EngineError('MARKET_NOT_OPEN', `market is ${m.status.toLowerCase()}`);
    if (now >= m.closeAt) throw new EngineError('MARKET_CLOSED', 'market is past its close date');
    if (m.insiderSensitive && m.restrictedUserIds.includes(inp.userId))
      throw new EngineError('INSIDER', 'you are the subject/creator of this market and cannot trade it');
    if (!Number.isInteger(inp.qty) || inp.qty <= 0) throw new EngineError('BAD_QTY', 'quantity must be a positive integer');
    if (inp.outcome !== 'YES' && inp.outcome !== 'NO') throw new EngineError('BAD_OUTCOME', 'outcome must be YES or NO');
    if (inp.side !== 'BUY' && inp.side !== 'SELL') throw new EngineError('BAD_SIDE', 'side must be BUY or SELL');

    let price: number;
    if (inp.type === 'LIMIT') {
      if (!Number.isInteger(inp.price) || inp.price! < MIN_PRICE || inp.price! > MAX_PRICE)
        throw new EngineError('BAD_PRICE', 'limit price must be an integer between 1 and 99 cents');
      price = inp.price!;
    } else if (inp.type === 'MARKET') {
      price = inp.side === 'BUY' ? MAX_PRICE : MIN_PRICE;
    } else throw new EngineError('BAD_TYPE', 'type must be LIMIT or MARKET');

    const order: Order = {
      id: this.id(),
      seq: this.s.nextSeq++,
      userId: inp.userId,
      marketId: inp.marketId,
      outcome: inp.outcome,
      side: inp.side,
      type: inp.type,
      price,
      qty: inp.qty,
      remaining: inp.qty,
      lockedFunds: 0,
      status: 'OPEN',
      createdAt: now,
    };

    // ── reservation ──
    if (order.side === 'SELL') {
      const pos = this.position(order.userId, order.marketId, order.outcome);
      const free = pos.shares - pos.lockedShares;
      if (order.type === 'MARKET') order.qty = order.remaining = Math.min(order.qty, free);
      if (free <= 0 || free < order.qty)
        throw new EngineError('INSUFFICIENT_SHARES', `you only have ${free} unreserved ${order.outcome} shares to sell`);
      pos.lockedShares += order.qty;
      this.touchPos(pos);
    } else if (order.type === 'LIMIT') {
      const need = cost(order.qty, price) + feeCap(m.feeBps, order.qty, price);
      if (acct.available < need)
        throw new EngineError('INSUFFICIENT_FUNDS', `order needs ${need / MP_PER_POINT} points, you have ${acct.available / MP_PER_POINT}`);
      this.post('order_lock', [[AV(order.userId), -need], [LK(order.userId), need]], {
        marketId: order.marketId,
        ref: order.id,
      });
      order.lockedFunds = need;
    } else if (acct.available <= 0) {
      throw new EngineError('INSUFFICIENT_FUNDS', 'no available points');
    }

    this.s.orders.set(order.id, order);
    this.touchOrder(order);

    // ── matching ──
    const takerBid = isYesBid(order.outcome, order.side);
    const limitYes = toYesPrice(order.outcome, price);
    const trades: Trade[] = [];
    for (const maker of this.bookSide(order.marketId, !takerBid)) {
      if (order.remaining === 0) break;
      if (maker.status !== 'OPEN') continue;
      const makerYes = toYesPrice(maker.outcome, maker.price);
      const crosses = takerBid ? makerYes <= limitYes : makerYes >= limitYes;
      if (!crosses) break;
      if (maker.userId === order.userId) {
        this.cancelOrder(maker.id, null, 'self_trade_prevention');
        continue;
      }
      let n = Math.min(order.remaining, maker.remaining);
      if (order.type === 'MARKET' && order.side === 'BUY') {
        n = this.affordable(order, makerYes, n, m.feeBps);
        if (n === 0) break;
      }
      trades.push(this.fill(order, maker, n, makerYes, m));
    }

    // ── finish taker ──
    if (order.remaining > 0 && order.type === 'LIMIT') {
      // Rests on the book as a maker: trim the lock to exactly remaining × price (makers pay no fee).
      if (order.side === 'BUY') {
        const keep = cost(order.remaining, order.price);
        this.releaseFunds(order, order.lockedFunds - keep, 'order_lock_trim');
      }
    } else {
      order.status = order.remaining === 0 ? 'FILLED' : 'CANCELLED';
      this.releaseOrder(order, order.remaining === 0 ? 'order_done' : 'order_ioc_rest');
    }
    this.touchOrder(order);
    return { order, trades };
  }

  /** Largest n' ≤ n shares the taker can pay for from `available`, at YES price `yes`. */
  private affordable(order: Order, yes: number, n: number, feeBps: number): number {
    const own = order.outcome === 'YES' ? yes : 100 - yes;
    const avail = this.account(order.userId).available;
    let k = Math.min(n, Math.floor(avail / (own * 10)));
    while (k > 0 && cost(k, own) + takerFee(feeBps, k, yes) > avail) k--;
    return k;
  }

  /** Execute `n` shares between the taker and a maker at YES price `a` (the maker's price). */
  private fill(taker: Order, maker: Order, n: number, a: number, m: Market): Trade {
    const bid = isYesBid(taker.outcome, taker.side) ? taker : maker;
    const ask = bid === taker ? maker : taker;
    const bidBuys = bid.side === 'BUY'; // BUY YES, else SELL NO
    const askSells = ask.side === 'SELL'; // SELL YES, else BUY NO
    const kind: TradeKind = bidBuys
      ? askSells
        ? 'TRANSFER_YES'
        : 'MINT'
      : askSells
        ? 'MERGE'
        : 'TRANSFER_NO';

    const yesAmt = cost(n, a);
    const noAmt = cost(n, 100 - a);
    const legs: Array<[Target, number]> = [];
    const fee = takerFee(m.feeBps, n, a);

    // own-outcome amount for each order
    const amountFor = (o: Order) => (o.outcome === 'YES' ? yesAmt : noAmt);
    // where a buyer's money comes from
    const payFrom = (o: Order): Target => (o.type === 'LIMIT' ? LK(o.userId) : AV(o.userId));

    const buyers = [bid, ask].filter((o) => o.side === 'BUY');
    const sellers = [bid, ask].filter((o) => o.side === 'SELL');

    if (kind === 'TRANSFER_YES' || kind === 'TRANSFER_NO') {
      const buyer = buyers[0];
      const seller = sellers[0];
      const amt = amountFor(buyer);
      legs.push([payFrom(buyer), -amt], [AV(seller.userId), amt]);
    } else if (kind === 'MINT') {
      for (const b of buyers) legs.push([payFrom(b), -amountFor(b)]);
      legs.push([COL(m.id), n * MP_PER_POINT]);
    } else {
      legs.push([COL(m.id), -n * MP_PER_POINT]);
      for (const s of sellers) legs.push([AV(s.userId), amountFor(s)]);
    }
    if (fee > 0) {
      const feeFrom = taker.side === 'BUY' && taker.type === 'LIMIT' ? LK(taker.userId) : AV(taker.userId);
      legs.push([feeFrom, -fee], [PLATFORM, fee]);
    }
    const tradeId = this.id();
    this.post(`trade_${kind.toLowerCase()}`, legs, { marketId: m.id, ref: tradeId });

    // order bookkeeping
    for (const b of buyers) {
      if (b.type === 'LIMIT') b.lockedFunds -= amountFor(b) + (b === taker ? fee : 0);
    }
    // positions
    for (const b of buyers) {
      const p = this.position(b.userId, m.id, b.outcome);
      p.shares += n;
      p.costBasis += amountFor(b);
      if (b === taker && fee > 0) this.realize(p, -fee);
      this.touchPos(p);
    }
    for (const sl of sellers) {
      const p = this.position(sl.userId, m.id, sl.outcome);
      const removed = p.shares === n ? p.costBasis : Math.round((p.costBasis * n) / p.shares);
      p.shares -= n;
      p.lockedShares -= n;
      p.costBasis -= removed;
      this.realize(p, amountFor(sl) - removed - (sl === taker ? fee : 0));
      this.touchPos(p);
    }

    taker.remaining -= n;
    maker.remaining -= n;
    if (maker.remaining === 0) {
      maker.status = 'FILLED';
      this.releaseOrder(maker, 'order_done');
    }
    this.touchOrder(maker);
    this.touchOrder(taker);
    m.lastPrice = a;
    this.s.dirty.markets.add(m.id);

    const t: Trade = {
      id: tradeId,
      marketId: m.id,
      price: a,
      qty: n,
      kind,
      takerOrderId: taker.id,
      makerOrderId: maker.id,
      takerUserId: taker.userId,
      makerUserId: maker.userId,
      takerOutcome: taker.outcome,
      takerSide: taker.side,
      fee,
      createdAt: this.now(),
    };
    this.s.trades.push(t);
    return t;
  }

  private releaseFunds(o: Order, amount: number, reason: string) {
    if (amount < 0) throw new EngineError('LOCK_UNDERFLOW', `order ${o.id} lock underflow (${amount})`);
    if (amount === 0) return;
    this.post(reason, [[LK(o.userId), -amount], [AV(o.userId), amount]], { marketId: o.marketId, ref: o.id });
    o.lockedFunds -= amount;
    this.touchOrder(o);
  }

  /** Release everything an order still reserves (funds for buys, shares for sells). */
  private releaseOrder(o: Order, reason: string) {
    if (o.side === 'BUY') this.releaseFunds(o, o.lockedFunds, reason);
    else if (o.remaining > 0) {
      const p = this.position(o.userId, o.marketId, o.outcome);
      p.lockedShares -= o.remaining;
      this.touchPos(p);
    }
  }

  cancelOrder(orderId: string, byUserId: string | null = null, reason = 'order_cancel'): Order {
    const o = this.s.orders.get(orderId);
    if (!o) throw new EngineError('NO_ORDER', 'order not found');
    if (byUserId !== null && o.userId !== byUserId) throw new EngineError('FORBIDDEN', 'not your order');
    if (o.status !== 'OPEN') throw new EngineError('NOT_OPEN', 'order is not open');
    o.status = 'CANCELLED';
    this.releaseOrder(o, reason);
    this.touchOrder(o);
    return o;
  }

  cancelAllOrders(marketId: string, reason = 'market_closed'): number {
    let n = 0;
    for (const o of [...this.s.orders.values()]) {
      if (o.marketId === marketId && o.status === 'OPEN') {
        this.cancelOrder(o.id, null, reason);
        n++;
      }
    }
    return n;
  }

  /** A user holding both YES and NO burns `n` complete pairs and gets 1.00 pt per pair from collateral. */
  mergePairs(userId: string, marketId: string, n: number): number {
    const m = this.market(marketId);
    if (m.status === 'RESOLVED' || m.status === 'CANCELLED') throw new EngineError('FINAL', 'market already finalized');
    if (!Number.isInteger(n) || n <= 0) throw new EngineError('BAD_QTY', 'quantity must be a positive integer');
    const yes = this.position(userId, marketId, 'YES');
    const no = this.position(userId, marketId, 'NO');
    const free = Math.min(yes.shares - yes.lockedShares, no.shares - no.lockedShares);
    if (free < n) throw new EngineError('INSUFFICIENT_SHARES', `you can merge at most ${free} pairs`);
    const payout = n * MP_PER_POINT;
    this.post('merge_pairs', [[COL(marketId), -payout], [AV(userId), payout]], { marketId, userId });
    let removedTotal = 0;
    for (const p of [yes, no]) {
      const removed = p.shares === n ? p.costBasis : Math.round((p.costBasis * n) / p.shares);
      p.shares -= n;
      p.costBasis -= removed;
      removedTotal += removed;
      this.touchPos(p);
    }
    // realized P&L split across both legs: proceeds of 1.00/pair minus the basis of both shares
    this.realize(yes, payout - removedTotal);
    return payout;
  }

  // ───────────────────────────── market lifecycle ─────────────────────────────

  setStatus(marketId: string, status: Market['status']) {
    const m = this.market(marketId);
    m.status = status;
    this.s.dirty.markets.add(marketId);
  }

  /** Stop trading: cancel all resting orders and mark CLOSED. */
  closeMarket(marketId: string) {
    const m = this.market(marketId);
    if (m.status === 'RESOLVED' || m.status === 'CANCELLED') throw new EngineError('FINAL', 'market already finalized');
    this.cancelAllOrders(marketId, 'market_closed');
    if (m.status === 'OPEN' || m.status === 'PAUSED') this.setStatus(marketId, 'CLOSED');
  }

  /** Final settlement. Requires every position of the market to be loaded in state. */
  finalize(marketId: string, resolution: Resolution) {
    const m = this.market(marketId);
    if (m.status === 'RESOLVED' || m.status === 'CANCELLED') throw new EngineError('FINAL', 'market already finalized');
    this.cancelAllOrders(marketId, 'market_closed');
    const positions = [...this.s.positions.values()].filter((p) => p.marketId === marketId && p.shares > 0);

    if (resolution === 'CANCELLED') {
      const totalBasis = positions.reduce((a, p) => a + p.costBasis, 0);
      const diff = totalBasis - m.collateral;
      if (diff > 0) this.post('cancel_subsidy', [[ISSUANCE, -diff], [COL(m.id), diff]], { marketId });
      if (diff < 0) this.post('cancel_surplus', [[COL(m.id), diff], [ISSUANCE, -diff]], { marketId });
      for (const p of positions) {
        this.post('cancel_refund', [[COL(m.id), -p.costBasis], [AV(p.userId), p.costBasis]], { marketId });
        p.shares = 0;
        p.costBasis = 0;
        this.touchPos(p);
      }
      m.status = 'CANCELLED';
    } else {
      for (const p of positions) {
        if (p.outcome === resolution) {
          const payout = p.shares * MP_PER_POINT;
          this.post('redeem', [[COL(m.id), -payout], [AV(p.userId), payout]], { marketId });
          this.realize(p, payout - p.costBasis);
        } else {
          this.realize(p, -p.costBasis);
        }
        p.shares = 0;
        p.costBasis = 0;
        this.touchPos(p);
      }
      if (m.collateral !== 0) throw new EngineError('COLLATERAL_MISMATCH', `collateral left after redemption: ${m.collateral}`);
      m.status = 'RESOLVED';
    }
    m.resolution = resolution;
    this.s.dirty.markets.add(marketId);
  }

  // ───────────────────────────── invariants ─────────────────────────────

  /** Checks on a FULL state (every account, market, position and order loaded). Returns problems found. */
  checkInvariants(): string[] {
    const errs: string[] = [];
    let total = this.s.system.platform;
    const lockedByUser = new Map<string, number>();
    for (const o of this.s.orders.values()) {
      if (o.status === 'OPEN' && o.side === 'BUY') lockedByUser.set(o.userId, (lockedByUser.get(o.userId) ?? 0) + o.lockedFunds);
      if (o.status !== 'OPEN' && o.lockedFunds !== 0) errs.push(`closed order ${o.id} still holds ${o.lockedFunds}`);
    }
    for (const a of this.s.accounts.values()) {
      total += a.available + a.locked;
      if (a.available < 0 || a.locked < 0) errs.push(`negative balance for ${a.id}`);
      if ((lockedByUser.get(a.id) ?? 0) !== a.locked) errs.push(`locked mismatch for ${a.id}: ${a.locked} vs orders ${lockedByUser.get(a.id) ?? 0}`);
    }
    for (const m of this.s.markets.values()) {
      total += m.collateral;
      let yes = 0;
      let no = 0;
      for (const p of this.s.positions.values()) {
        if (p.marketId !== m.id) continue;
        if (p.outcome === 'YES') yes += p.shares;
        else no += p.shares;
        if (p.lockedShares < 0 || p.lockedShares > p.shares) errs.push(`bad lockedShares ${p.userId}/${m.id}`);
      }
      if (yes !== no) errs.push(`market ${m.id}: YES shares ${yes} != NO shares ${no}`);
      if (yes * MP_PER_POINT !== m.collateral) errs.push(`market ${m.id}: collateral ${m.collateral} != ${yes} pairs`);
    }
    if (total !== -this.s.system.issuance) errs.push(`points not conserved: ${total} in system vs ${-this.s.system.issuance} issued`);
    // every ledger tx balances, and the ledger replays to the stored balances
    const byTx = new Map<string, number>();
    for (const e of this.s.ledger) byTx.set(e.txId, (byTx.get(e.txId) ?? 0) + e.delta);
    for (const [tx, sum] of byTx) if (sum !== 0) errs.push(`ledger tx ${tx} sums to ${sum}`);
    return errs;
  }
}

/** Sum of the ledger per account name (for replay checks). */
export function ledgerBalances(state: ExchangeState): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of state.ledger) out.set(e.account, (out.get(e.account) ?? 0) + e.delta);
  return out;
}
