// Load a market-scoped slice of the database into an engine ExchangeState, and write back what changed.
import {
  emptyState,
  Exchange,
  posKey,
  type ExchangeState,
  type MarketStatus,
  type Order,
  type Outcome,
  type Resolution,
} from '@/engine';
import { randomUUID } from 'crypto';
import { prisma, type Tx } from './db';

const parseIds = (s: string): string[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

export async function loadSnapshot(tx: Tx, marketId: string | null, userIds: string[]): Promise<ExchangeState> {
  const s = emptyState();
  const ids = new Set(userIds);
  if (marketId) {
    const m = await tx.market.findUniqueOrThrow({ where: { id: marketId } });
    s.markets.set(m.id, {
      id: m.id,
      status: m.status as MarketStatus,
      collateral: m.collateral,
      closeAt: m.closeAt.getTime(),
      feeBps: m.feeBps,
      insiderSensitive: m.insiderSensitive,
      restrictedUserIds: parseIds(m.restrictedUserIds),
      lastPrice: m.lastPrice,
      resolution: (m.resolution as Resolution | null) ?? null,
    });
    const orders = await tx.order.findMany({ where: { marketId, status: 'OPEN' } });
    for (const o of orders) {
      s.orders.set(o.id, {
        ...o,
        outcome: o.outcome as Outcome,
        side: o.side as Order['side'],
        type: o.type as Order['type'],
        status: 'OPEN',
        createdAt: o.createdAt.getTime(),
      });
      ids.add(o.userId);
    }
    const positions = await tx.position.findMany({ where: { marketId } });
    for (const p of positions) {
      s.positions.set(posKey(p.userId, p.marketId, p.outcome as Outcome), {
        userId: p.userId,
        marketId: p.marketId,
        outcome: p.outcome as Outcome,
        shares: p.shares,
        lockedShares: p.lockedShares,
        costBasis: p.costBasis,
        realizedPnl: p.realizedPnl,
      });
      ids.add(p.userId);
    }
  }
  const users = await tx.user.findMany({ where: { id: { in: [...ids] } } });
  for (const u of users) s.accounts.set(u.id, { id: u.id, available: u.available, locked: u.locked, banned: u.isBanned });
  const sys = await tx.systemAccount.findMany();
  s.system.platform = sys.find((x) => x.id === 'platform:fees')?.balance ?? 0;
  s.system.issuance = sys.find((x) => x.id === 'system:issuance')?.balance ?? 0;
  const agg = await tx.order.aggregate({ _max: { seq: true } });
  s.nextSeq = (agg._max.seq ?? 0) + 1;
  return s;
}

export async function persist(tx: Tx, s: ExchangeState) {
  for (const id of s.dirty.accounts) {
    const a = s.accounts.get(id)!;
    await tx.user.update({ where: { id }, data: { available: a.available, locked: a.locked } });
  }
  for (const id of s.dirty.markets) {
    const m = s.markets.get(id)!;
    await tx.market.update({
      where: { id },
      data: { collateral: m.collateral, status: m.status, lastPrice: m.lastPrice, resolution: m.resolution },
    });
  }
  for (const key of s.dirty.positions) {
    const p = s.positions.get(key)!;
    const data = { shares: p.shares, lockedShares: p.lockedShares, costBasis: p.costBasis, realizedPnl: p.realizedPnl };
    await tx.position.upsert({
      where: { userId_marketId_outcome: { userId: p.userId, marketId: p.marketId, outcome: p.outcome } },
      create: { userId: p.userId, marketId: p.marketId, outcome: p.outcome, ...data },
      update: data,
    });
  }
  for (const id of s.dirty.orders) {
    const o = s.orders.get(id)!;
    const data = { remaining: o.remaining, lockedFunds: o.lockedFunds, status: o.status, qty: o.qty };
    await tx.order.upsert({
      where: { id },
      create: {
        id: o.id,
        seq: o.seq,
        userId: o.userId,
        marketId: o.marketId,
        outcome: o.outcome,
        side: o.side,
        type: o.type,
        price: o.price,
        createdAt: new Date(o.createdAt),
        ...data,
      },
      update: data,
    });
  }
  if (s.ledger.length)
    await tx.ledgerEntry.createMany({ data: s.ledger.map((e) => ({ ...e, createdAt: new Date(e.createdAt) })) });
  if (s.trades.length)
    await tx.trade.createMany({ data: s.trades.map((t) => ({ ...t, createdAt: new Date(t.createdAt) })) });
  if (s.pnlEvents.length)
    await tx.pnlEvent.createMany({ data: s.pnlEvents.map((e) => ({ ...e, createdAt: new Date(e.createdAt) })) });
  if (s.dirty.system) {
    for (const [id, balance] of [
      ['platform:fees', s.system.platform],
      ['system:issuance', s.system.issuance],
    ] as const)
      await tx.systemAccount.upsert({ where: { id }, create: { id, balance }, update: { balance } });
  }
}

// One exchange operation at a time in this process (SQLite demo): no lost updates between snapshots.
const g = globalThis as unknown as { __cmLock?: Promise<unknown> };
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__cmLock ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  g.__cmLock = next.catch(() => undefined);
  return next;
}

/** Run one engine operation atomically: load → mutate in memory → persist, inside a DB transaction. */
export function withExchange<T>(
  marketId: string | null,
  userIds: string[],
  fn: (ex: Exchange, tx: Tx) => T | Promise<T>,
  opts: { now?: () => number } = {},
): Promise<T> {
  return serialize(() =>
    prisma.$transaction(
      async (tx) => {
        const state = await loadSnapshot(tx, marketId, userIds);
        const ex = new Exchange(state, { id: randomUUID, now: opts.now });
        const out = await fn(ex, tx);
        await persist(tx, state);
        return out;
      },
      { timeout: 30_000, maxWait: 30_000 },
    ),
  );
}
