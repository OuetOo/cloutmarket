// High-level operations. Everything that moves points goes through the engine via withExchange().
import { EngineError, MP_PER_POINT, type Outcome, type PlaceOrderInput, type Resolution } from '@/engine';
import { prisma } from './db';
import { withExchange } from './snapshot';

export const SIGNUP_BONUS = 1000 * MP_PER_POINT;
export const DAILY_CLAIM = 100 * MP_PER_POINT;
export const CLAIM_INTERVAL_MS = 24 * 3600 * 1000;
export const disputeWindowMs = () => Number(process.env.DISPUTE_WINDOW_MINUTES ?? 60) * 60_000;

export function placeOrder(input: PlaceOrderInput) {
  return withExchange(input.marketId, [input.userId], (ex) => ex.placeOrder(input));
}

export async function cancelOrder(orderId: string, userId: string | null) {
  const o = await prisma.order.findUnique({ where: { id: orderId } });
  if (!o) throw new EngineError('NO_ORDER', 'order not found');
  return withExchange(o.marketId, [], (ex) => ex.cancelOrder(orderId, userId));
}

export function grant(userId: string, amount: number, reason: string) {
  return withExchange(null, [userId], (ex) => ex.grant(userId, amount, reason));
}

export async function claimDaily(userId: string) {
  return withExchange(null, [userId], async (ex, tx) => {
    const u = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const next = (u.lastClaimAt?.getTime() ?? 0) + CLAIM_INTERVAL_MS;
    if (Date.now() < next) throw new EngineError('TOO_SOON', 'already claimed in the last 24 hours');
    ex.grant(userId, DAILY_CLAIM, 'daily_claim');
    await tx.user.update({ where: { id: userId }, data: { lastClaimAt: new Date() } });
  });
}

export function closeMarket(marketId: string) {
  return withExchange(marketId, [], (ex) => ex.closeMarket(marketId));
}

export function setPaused(marketId: string, paused: boolean) {
  return withExchange(marketId, [], (ex) => {
    const m = ex.market(marketId);
    if (paused && m.status !== 'OPEN') throw new EngineError('STATE', 'only an open market can be paused');
    if (!paused && m.status !== 'PAUSED') throw new EngineError('STATE', 'market is not paused');
    ex.setStatus(marketId, paused ? 'PAUSED' : 'OPEN');
  });
}

/** Admin proposes an outcome; trading is closed and a dispute window starts. */
export function proposeResolution(marketId: string, outcome: Resolution) {
  return withExchange(marketId, [], async (ex, tx) => {
    const m = ex.market(marketId);
    if (m.status === 'RESOLVED' || m.status === 'CANCELLED') throw new EngineError('FINAL', 'market already finalized');
    ex.closeMarket(marketId);
    ex.setStatus(marketId, 'PROPOSED');
    const now = Date.now();
    await tx.dispute.deleteMany({ where: { marketId } }); // a new proposal starts a fresh window
    await tx.market.update({
      where: { id: marketId },
      data: { proposedResolution: outcome, proposedAt: new Date(now), disputeEndsAt: new Date(now + disputeWindowMs()) },
    });
  });
}

export function finalizeResolution(marketId: string, opts: { force?: boolean } = {}) {
  return withExchange(marketId, [], async (ex, tx) => {
    const row = await tx.market.findUniqueOrThrow({ where: { id: marketId } });
    if (row.status !== 'PROPOSED' || !row.proposedResolution) throw new EngineError('STATE', 'propose a resolution first');
    if (!opts.force && row.disputeEndsAt && row.disputeEndsAt.getTime() > Date.now())
      throw new EngineError('WINDOW', 'the dispute window is still open');
    ex.finalize(marketId, row.proposedResolution as Resolution);
    await tx.market.update({ where: { id: marketId }, data: { resolvedAt: new Date() } });
  });
}

export async function flagDispute(marketId: string, userId: string, reason: string) {
  const m = await prisma.market.findUniqueOrThrow({ where: { id: marketId } });
  if (m.status !== 'PROPOSED' || !m.disputeEndsAt || m.disputeEndsAt.getTime() < Date.now())
    throw new EngineError('WINDOW', 'no dispute window is open for this market');
  await prisma.dispute.upsert({
    where: { marketId_userId: { marketId, userId } },
    create: { marketId, userId, reason: reason.slice(0, 500) },
    update: { reason: reason.slice(0, 500) },
  });
}

/** Close markets whose close date has passed. */
export async function sweepExpired() {
  const due = await prisma.market.findMany({
    where: { status: { in: ['OPEN', 'PAUSED'] }, closeAt: { lte: new Date() } },
    select: { id: true },
  });
  for (const m of due) await closeMarket(m.id);
  return due.length;
}

/** Database-wide conservation check (see docs/DESIGN.md §3). */
export async function checkSystemInvariants() {
  const [users, markets, sys, ledger, openBuys, positions] = await Promise.all([
    prisma.user.aggregate({ _sum: { available: true, locked: true } }),
    prisma.market.findMany({ select: { id: true, question: true, collateral: true, status: true } }),
    prisma.systemAccount.findMany(),
    prisma.ledgerEntry.groupBy({ by: ['account'], _sum: { delta: true } }),
    prisma.order.groupBy({ by: ['userId'], where: { status: 'OPEN', side: 'BUY' }, _sum: { lockedFunds: true } }),
    prisma.position.groupBy({ by: ['marketId', 'outcome'], _sum: { shares: true } }),
  ]);
  const platform = sys.find((s) => s.id === 'platform:fees')?.balance ?? 0;
  const issuance = sys.find((s) => s.id === 'system:issuance')?.balance ?? 0;
  const collateral = markets.reduce((a, m) => a + m.collateral, 0);
  const available = users._sum.available ?? 0;
  const locked = users._sum.locked ?? 0;
  const total = available + locked + platform + collateral;
  const errors: string[] = [];
  if (total !== -issuance) errors.push(`total ${total} ≠ issued ${-issuance}`);
  const ledgerSum = ledger.reduce((a, l) => a + (l._sum.delta ?? 0), 0);
  if (ledgerSum !== 0) errors.push(`ledger does not sum to zero (${ledgerSum})`);
  const lb = new Map(ledger.map((l) => [l.account, l._sum.delta ?? 0]));
  if ((lb.get('platform:fees') ?? 0) !== platform) errors.push('platform balance ≠ ledger');
  if ((lb.get('system:issuance') ?? 0) !== issuance) errors.push('issuance balance ≠ ledger');
  for (const m of markets) {
    if ((lb.get(`market:${m.id}:collateral`) ?? 0) !== m.collateral) errors.push(`collateral ≠ ledger for ${m.question}`);
    const yes = positions.find((p) => p.marketId === m.id && p.outcome === 'YES')?._sum.shares ?? 0;
    const no = positions.find((p) => p.marketId === m.id && p.outcome === 'NO')?._sum.shares ?? 0;
    if (yes !== no || yes * MP_PER_POINT !== m.collateral)
      errors.push(`${m.question}: YES ${yes} / NO ${no} / collateral ${m.collateral}`);
  }
  const lockedUsers = await prisma.user.findMany({ where: { locked: { not: 0 } }, select: { id: true, username: true, locked: true } });
  for (const u of lockedUsers) {
    const o = openBuys.find((x) => x.userId === u.id)?._sum.lockedFunds ?? 0;
    if (o !== u.locked) errors.push(`${u.username}: locked ${u.locked} ≠ open orders ${o}`);
  }
  for (const o of openBuys) {
    if (!lockedUsers.some((u) => u.id === o.userId) && (o._sum.lockedFunds ?? 0) !== 0) errors.push(`orders hold funds for unlocked user ${o.userId}`);
  }
  return { ok: errors.length === 0, errors, available, locked, platform, collateral, issued: -issuance, total };
}

export const outcomeOf = (s: string): Outcome => (s === 'NO' ? 'NO' : 'YES');

export function mergePairs(userId: string, marketId: string, n: number) {
  return withExchange(marketId, [userId], (ex) => ex.mergePairs(userId, marketId, n));
}
