// Read models for the pages (no writes here).
import { aggregateBook, midPrice, type Book } from '@/engine';
import { prisma } from './db';

const DAY = 24 * 3600 * 1000;

export async function bookFor(marketId: string): Promise<Book> {
  const orders = await prisma.order.findMany({
    where: { marketId, status: 'OPEN' },
    select: { outcome: true, side: true, price: true, remaining: true },
  });
  return aggregateBook(orders.map((o) => ({ ...o, outcome: o.outcome as 'YES' | 'NO', side: o.side as 'BUY' | 'SELL' })));
}

/** YES probability in cents: book mid if two-sided, else last trade, else 50. */
export function yesPrice(book: Book, last: number | null) {
  return midPrice(book, last) ?? 50;
}

/** Points notional of a trade, from the taker's side. */
const notional = (t: { price: number; qty: number; takerOutcome: string }) =>
  t.qty * (t.takerOutcome === 'YES' ? t.price : 100 - t.price) * 10;

/** Last trade price of each market as of `before` (for 24h change). */
async function pricesBefore(before: Date) {
  const rows = await prisma.trade.findMany({
    where: { createdAt: { lt: before } },
    orderBy: { createdAt: 'desc' },
    distinct: ['marketId'],
    select: { marketId: true, price: true },
  });
  return new Map(rows.map((r) => [r.marketId, r.price]));
}

export type SortKey = 'trending' | 'closing' | 'new' | 'likely' | 'contested';

export async function listMarkets(filter: { category?: string; q?: string; status?: string; sort?: string }) {
  const markets = await prisma.market.findMany({ orderBy: { closeAt: 'asc' } });
  const since = new Date(Date.now() - DAY);
  const [trades, open, prev, traders24h] = await Promise.all([
    prisma.trade.findMany({
      where: { createdAt: { gte: since } },
      select: { marketId: true, price: true, qty: true, takerOutcome: true, takerUserId: true, makerUserId: true },
    }),
    prisma.order.findMany({
      where: { status: 'OPEN' },
      select: { marketId: true, outcome: true, side: true, price: true, remaining: true },
    }),
    pricesBefore(since),
    prisma.user.count({ where: { isBot: false } }),
  ]);
  const q = filter.q?.trim().toLowerCase();
  const rows = markets
    .filter((m) => !filter.category || filter.category === 'All' || m.category === filter.category)
    .filter((m) => !q || `${m.question} ${m.description} ${m.category}`.toLowerCase().includes(q))
    .filter((m) => {
      if (filter.status === 'resolved') return m.status === 'RESOLVED' || m.status === 'CANCELLED';
      if (filter.status === 'all') return true;
      return m.status !== 'RESOLVED' && m.status !== 'CANCELLED';
    })
    .map((m) => {
      const book = aggregateBook(
        open.filter((o) => o.marketId === m.id).map((o) => ({ ...o, outcome: o.outcome as 'YES' | 'NO', side: o.side as 'BUY' | 'SELL' })),
      );
      const vol = trades.filter((t) => t.marketId === m.id).reduce((a, t) => a + notional(t), 0);
      const yes = m.status === 'RESOLVED' ? (m.resolution === 'YES' ? 100 : 0) : yesPrice(book, m.lastPrice);
      const base = prev.get(m.id);
      const change24h = base === undefined || m.status === 'RESOLVED' || m.status === 'CANCELLED' ? null : yes - base;
      return { ...m, yes, vol24h: vol, change24h };
    });
  const sort = (filter.sort ?? 'trending') as SortKey;
  const cmp: Record<SortKey, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
    trending: (a, b) => b.vol24h - a.vol24h || Math.abs(b.change24h ?? 0) - Math.abs(a.change24h ?? 0),
    closing: (a, b) => a.closeAt.getTime() - b.closeAt.getTime(),
    new: (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    likely: (a, b) => b.yes - a.yes,
    contested: (a, b) => Math.abs(a.yes - 50) - Math.abs(b.yes - 50),
  };
  rows.sort(cmp[sort] ?? cmp.trending);
  const categories = ['All', ...Array.from(new Set(markets.map((m) => m.category))).sort()];
  const stats = {
    active: markets.filter((m) => m.status === 'OPEN').length,
    vol24h: trades.reduce((a, t) => a + notional(t), 0),
    trades24h: trades.length,
    traders: traders24h,
  };
  return { rows, categories, stats };
}

export async function marketPage(slug: string, userId: string | null) {
  const m = await prisma.market.findUnique({ where: { slug } });
  if (!m) return null;
  const [book, trades, series, myPositions, myOrders, disputes, myDispute] = await Promise.all([
    bookFor(m.id),
    prisma.trade.findMany({ where: { marketId: m.id }, orderBy: { createdAt: 'desc' }, take: 25 }),
    prisma.trade.findMany({
      where: { marketId: m.id },
      orderBy: { createdAt: 'asc' },
      select: { price: true, createdAt: true, qty: true, takerOutcome: true, takerUserId: true, makerUserId: true },
    }),
    userId ? prisma.position.findMany({ where: { marketId: m.id, userId } }) : Promise.resolve([]),
    userId ? prisma.order.findMany({ where: { marketId: m.id, userId, status: 'OPEN' }, orderBy: { createdAt: 'desc' } }) : Promise.resolve([]),
    prisma.dispute.count({ where: { marketId: m.id } }),
    userId ? prisma.dispute.findUnique({ where: { marketId_userId: { marketId: m.id, userId } } }) : Promise.resolve(null),
  ]);
  const cutoff = Date.now() - DAY;
  const vol24h = series.filter((t) => t.createdAt.getTime() > cutoff).reduce((a, t) => a + notional(t), 0);
  const volume = series.reduce((a, t) => a + notional(t), 0);
  const traders = new Set(series.flatMap((t) => [t.takerUserId, t.makerUserId])).size;
  const yes = yesPrice(book, m.lastPrice);
  const base = [...series].reverse().find((t) => t.createdAt.getTime() <= cutoff)?.price;
  const related = (
    await prisma.market.findMany({
      where: { category: m.category, id: { not: m.id }, status: { in: ['OPEN', 'PAUSED', 'CLOSED', 'PROPOSED'] } },
      take: 4,
      orderBy: { closeAt: 'asc' },
    })
  ).map((r) => ({ slug: r.slug, question: r.question, yes: r.lastPrice ?? 50 }));
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(trades.flatMap((t) => [t.takerUserId, t.makerUserId]))] } },
    select: { id: true, username: true },
  });
  const name = (id: string) => users.find((u) => u.id === id)?.username ?? '?';
  return {
    market: m,
    book,
    yes,
    now: Date.now(),
    change24h: base === undefined ? null : yes - base,
    trades: trades.map((t) => ({ ...t, taker: name(t.takerUserId), maker: name(t.makerUserId) })),
    series: series.map((p) => ({ t: p.createdAt.getTime(), p: p.price })),
    vol24h,
    volume,
    traders,
    related,
    positions: myPositions,
    orders: myOrders,
    disputes,
    myDispute,
  };
}

export async function portfolio(userId: string) {
  const [positions, orders] = await Promise.all([
    prisma.position.findMany({ where: { userId }, include: { market: true } }),
    prisma.order.findMany({ where: { userId, status: 'OPEN' }, include: { market: true }, orderBy: { createdAt: 'desc' } }),
  ]);
  const books = new Map<string, Book>();
  for (const id of new Set(positions.filter((p) => p.shares > 0).map((p) => p.marketId))) books.set(id, await bookFor(id));
  const open = positions
    .filter((p) => p.shares > 0)
    .map((p) => {
      const yes = yesPrice(books.get(p.marketId)!, p.market.lastPrice);
      const mark = p.outcome === 'YES' ? yes : 100 - yes;
      const value = p.shares * mark * 10;
      return { ...p, mark, value, avg: p.costBasis / p.shares / 10, unrealized: value - p.costBasis };
    });
  const history = positions
    .filter((p) => p.market.status === 'RESOLVED' || p.market.status === 'CANCELLED')
    .filter((p) => p.realizedPnl !== 0 || p.shares === 0);
  const realizedOpenMarkets = positions
    .filter((p) => p.market.status !== 'RESOLVED' && p.market.status !== 'CANCELLED')
    .reduce((a, p) => a + p.realizedPnl, 0);
  return { open, orders, history, realizedOpenMarkets };
}

/** Profit = realized P&L (incl. fees) + unrealized P&L at mark. Weekly = realized P&L events in the last 7 days. */
export async function leaderboard() {
  const users = await prisma.user.findMany({ where: { isBot: false, isAdmin: false }, select: { id: true, username: true, displayName: true, isBanned: true } });
  const positions = await prisma.position.findMany({ include: { market: { select: { lastPrice: true, status: true } } } });
  const books = new Map<string, Book>();
  for (const id of new Set(positions.filter((p) => p.shares > 0).map((p) => p.marketId))) books.set(id, await bookFor(id));
  const weekly = await prisma.pnlEvent.groupBy({
    by: ['userId'],
    where: { createdAt: { gte: new Date(Date.now() - 7 * DAY) } },
    _sum: { amount: true },
  });
  const rows = users.map((u) => {
    let realized = 0;
    let unrealized = 0;
    for (const p of positions.filter((x) => x.userId === u.id)) {
      realized += p.realizedPnl;
      if (p.shares > 0) {
        const yes = yesPrice(books.get(p.marketId)!, p.market.lastPrice);
        const mark = p.outcome === 'YES' ? yes : 100 - yes;
        unrealized += p.shares * mark * 10 - p.costBasis;
      }
    }
    return { ...u, realized, unrealized, total: realized + unrealized, week: weekly.find((w) => w.userId === u.id)?._sum.amount ?? 0 };
  });
  return {
    allTime: [...rows].sort((a, b) => b.total - a.total),
    week: [...rows].sort((a, b) => b.week - a.week),
  };
}

/** The user's ledger, one row per transaction (net change to available and reserved points). */
export async function wallet(userId: string, page = 1, perPage = 40) {
  const where = { userId, account: { startsWith: 'user:' } };
  const txs = await prisma.ledgerEntry.findMany({
    where,
    distinct: ['txId'],
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * perPage,
    take: perPage + 1,
    select: { txId: true },
  });
  const hasMore = txs.length > perPage;
  const ids = txs.slice(0, perPage).map((t) => t.txId);
  const entries = await prisma.ledgerEntry.findMany({ where: { ...where, txId: { in: ids } } });
  const marketIds = [...new Set(entries.map((l) => l.marketId).filter(Boolean))] as string[];
  const markets = await prisma.market.findMany({ where: { id: { in: marketIds } }, select: { id: true, slug: true, question: true } });
  const rows = ids.map((txId) => {
    const es = entries.filter((e) => e.txId === txId);
    const first = es[0];
    return {
      txId,
      reason: first.reason,
      createdAt: first.createdAt,
      available: es.filter((e) => e.account.endsWith(':available')).reduce((a, e) => a + e.delta, 0),
      reserved: es.filter((e) => e.account.endsWith(':locked')).reduce((a, e) => a + e.delta, 0),
      market: markets.find((m) => m.id === first.marketId) ?? null,
    };
  });
  return { rows, hasMore };
}

/** Fills the user took part in, from their own point of view. */
export async function fills(userId: string, take = 50) {
  const trades = await prisma.trade.findMany({
    where: { OR: [{ takerUserId: userId }, { makerUserId: userId }] },
    orderBy: { createdAt: 'desc' },
    take,
    include: { market: { select: { slug: true, question: true } } },
  });
  const makerOrders = await prisma.order.findMany({
    where: { id: { in: trades.filter((t) => t.makerUserId === userId).map((t) => t.makerOrderId) } },
    select: { id: true, outcome: true, side: true },
  });
  return trades.map((t) => {
    const taker = t.takerUserId === userId;
    const mo = makerOrders.find((o) => o.id === t.makerOrderId);
    const outcome = taker ? t.takerOutcome : (mo?.outcome ?? '?');
    const side = taker ? t.takerSide : (mo?.side ?? '?');
    const price = outcome === 'NO' ? 100 - t.price : t.price;
    return { ...t, role: taker ? 'taker' : 'maker', outcome, side, ownPrice: price, myFee: taker ? t.fee : 0 };
  });
}
