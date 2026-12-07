import { notFound } from 'next/navigation';
import { cancelOrderAction } from '@/app/actions';
import { currentUser } from '@/server/auth';
import { marketPage } from '@/server/queries';
import { cents, dateTime, pts, shortDate, signedPts, statusLabel, pnlClass } from '@/components/fmt';
import { OrderBook } from '@/components/OrderBook';
import { PriceChart } from '@/components/PriceChart';
import { TradePanel } from '@/components/TradePanel';
import { DisputeForm, MergePairsForm, Submit } from '@/components/Forms';
import { AutoRefresh } from '@/components/AutoRefresh';
import Link from 'next/link';
import type { Metadata } from 'next';
import { prisma } from '@/server/db';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const m = await prisma.market.findUnique({ where: { slug: (await params).slug }, select: { question: true, description: true } });
  return m ? { title: `${m.question} · CloutMarket`, description: m.description } : {};
}

const KIND: Record<string, string> = { MINT: 'mint', MERGE: 'merge', TRANSFER_YES: 'transfer', TRANSFER_NO: 'transfer' };

export default async function MarketPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await currentUser();
  const d = await marketPage(slug, user?.id ?? null);
  if (!d) notFound();
  const m = d.market;
  const restricted: string[] = JSON.parse(m.restrictedUserIds || '[]');
  const isInsider = !!user && m.insiderSensitive && restricted.includes(user.id);
  const closed = m.closeAt.getTime() <= Date.now();
  const tradable = m.status === 'OPEN' && !closed && !isInsider && !user?.isBanned;
  const blockedReason = isInsider
    ? 'You are the subject/creator of this insider-sensitive market and cannot trade it.'
    : user?.isBanned
      ? 'Your account is banned.'
      : m.status !== 'OPEN'
        ? `Trading is ${statusLabel[m.status].toLowerCase()}.`
        : closed
          ? 'This market has passed its close date.'
          : null;
  const pos = (o: 'YES' | 'NO') => d.positions.find((p) => p.outcome === o);
  const free = (o: 'YES' | 'NO') => (pos(o) ? pos(o)!.shares - pos(o)!.lockedShares : 0);
  const final = m.status === 'RESOLVED' || m.status === 'CANCELLED';
  const windowOpen = m.status === 'PROPOSED' && m.disputeEndsAt && m.disputeEndsAt.getTime() > Date.now();

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px] lg:items-start">
      <div className="min-w-0 space-y-4 lg:col-start-1">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded bg-white/5 px-1.5 py-0.5">{m.category}</span>
            {m.isSample && <span className="rounded bg-amber-400/10 px-1.5 py-0.5 text-amber-300">SAMPLE</span>}
            {m.insiderSensitive && <span className="rounded bg-fuchsia-400/10 px-1.5 py-0.5 text-fuchsia-300">Insider-sensitive</span>}
            <span className="rounded bg-sky-400/10 px-1.5 py-0.5 text-sky-300">{statusLabel[m.status]}</span>
          </div>
          <h1 className="text-xl font-bold sm:text-2xl">{m.question}</h1>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <b className={`text-3xl tabular ${final ? 'text-sky-300' : d.yes >= 50 ? 'text-yes' : 'text-no'}`}>
              {final && m.resolution ? m.resolution : `${d.yes}%`}
            </b>
            {!final && <span className="text-sm text-slate-400">chance YES</span>}
            {!final && d.change24h !== null && d.change24h !== 0 && (
              <span className={`text-sm tabular ${d.change24h > 0 ? 'text-yes' : 'text-no'}`}>
                {d.change24h > 0 ? '▲' : '▼'} {Math.abs(d.change24h)} pts 24h
              </span>
            )}
            <span className="ml-auto">
              <AutoRefresh />
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {[
              ['Last trade', cents(m.lastPrice)],
              ['24h volume', `${pts(d.vol24h, 0)} pts`],
              ['Total volume', `${pts(d.volume, 0)} pts · ${d.traders} traders`],
              ['Closes', dateTime(m.closeAt)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-panel px-3 py-2">
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd className="tabular truncate text-slate-200">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        {m.status === 'PROPOSED' && (
          <div className="card border-sky-400/40 p-4 text-sm">
            <p>
              Admin proposed <b>{m.proposedResolution}</b>.{' '}
              {windowOpen ? `Dispute window open until ${dateTime(m.disputeEndsAt!)}.` : 'Dispute window ended — awaiting final confirmation.'}{' '}
              {d.disputes} flag{d.disputes === 1 ? '' : 's'} so far.
            </p>
            {windowOpen && user && !d.myDispute && (
              <div className="mt-3">
                <DisputeForm marketId={m.id} />
              </div>
            )}
            {d.myDispute && <p className="mt-2 text-slate-400">You flagged this resolution.</p>}
          </div>
        )}
        {final && (
          <div className="card border-emerald-400/40 p-4 text-sm">
            {m.status === 'RESOLVED'
              ? `Resolved ${m.resolution}. Winning shares paid 1.00 pt each; losing shares 0.`
              : 'Market cancelled. Holders were refunded their cost basis.'}{' '}
            {m.resolvedAt && <span className="text-slate-400">({dateTime(m.resolvedAt)})</span>}
          </div>
        )}

      </div>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
        <TradePanel
          marketId={m.id}
          feeBps={m.feeBps}
          tradable={tradable}
          blockedReason={blockedReason}
          loggedIn={!!user}
          available={user?.available ?? 0}
          freeShares={{ YES: free('YES'), NO: free('NO') }}
          book={d.book}
        />
        {user && (
          <div className="card space-y-3 p-4 text-sm">
            <h2 className="font-semibold">Your position</h2>
            {d.positions.filter((p) => p.shares > 0 || p.realizedPnl !== 0).length === 0 && <p className="text-slate-500">None yet.</p>}
            {d.positions
              .filter((p) => p.shares > 0 || p.realizedPnl !== 0)
              .map((p) => {
                const mark = p.outcome === 'YES' ? d.yes : 100 - d.yes;
                const value = p.shares * mark * 10;
                return (
                  <div key={p.id} className="tabular">
                    <div className="flex justify-between">
                      <b className={p.outcome === 'YES' ? 'text-yes' : 'text-no'}>
                        {p.shares} {p.outcome}
                      </b>
                      <span>avg {p.shares ? (p.costBasis / p.shares / 10).toFixed(1) : '—'}¢</span>
                    </div>
                    {p.shares > 0 && (
                      <div className="flex justify-between text-slate-400">
                        <span>Value {pts(value)}</span>
                        <span className={pnlClass(value - p.costBasis)}>{signedPts(value - p.costBasis)} unrealized</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-400">
                      <span>{p.lockedShares ? `${p.lockedShares} offered` : ''}</span>
                      <span className={pnlClass(p.realizedPnl)}>{signedPts(p.realizedPnl)} realized</span>
                    </div>
                  </div>
                );
              })}
            {!final && Math.min(free('YES'), free('NO')) > 0 && <MergePairsForm marketId={m.id} max={Math.min(free('YES'), free('NO'))} />}
            {d.orders.length > 0 && <h3 className="pt-1 font-semibold">Open orders</h3>}
            {d.orders.map((o) => (
              <form key={o.id} action={cancelOrderAction} className="flex items-center justify-between tabular">
                <input type="hidden" name="orderId" value={o.id} />
                <span>
                  {o.side === 'BUY' ? 'Buy' : 'Sell'} <b className={o.outcome === 'YES' ? 'text-yes' : 'text-no'}>{o.outcome}</b> {o.remaining}/{o.qty} @ {o.price}¢
                </span>
                <Submit className="text-xs text-slate-400 hover:text-no">Cancel</Submit>
              </form>
            ))}
          </div>
        )}
      </aside>

      <div className="min-w-0 space-y-5 lg:col-start-1">
        <section className="card p-3">
          <PriceChart series={d.series} current={d.yes} now={d.now} />
        </section>

        <div className="grid gap-5 md:grid-cols-2">
          <section className="card py-3">
            <h2 className="mb-2 px-3 font-semibold">Order book</h2>
            <OrderBook book={d.book} />
          </section>
          <section className="card py-3">
            <h2 className="mb-2 px-3 font-semibold">Recent trades</h2>
            <div className="max-h-80 overflow-y-auto text-sm">
              {d.trades.length === 0 && <p className="px-3 text-slate-500">No trades yet.</p>}
              {d.trades.map((t) => (
                <div key={t.id} className="grid grid-cols-[auto_1fr_auto] gap-2 px-3 py-1 tabular">
                  <span className={t.takerOutcome === 'YES' ? 'text-yes' : 'text-no'}>
                    {t.takerSide === 'BUY' ? 'Buy' : 'Sell'} {t.takerOutcome}
                  </span>
                  <span className="truncate text-slate-400">
                    {t.qty} @ {t.takerOutcome === 'YES' ? t.price : 100 - t.price}¢ <span className="text-slate-600">· {KIND[t.kind]}</span>
                  </span>
                  <span className="text-xs text-slate-500">{dateTime(t.createdAt)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="card space-y-3 p-4 text-sm">
          <h2 className="font-semibold">About & resolution rules</h2>
          <p className="text-slate-300">{m.description}</p>
          <div className="rounded-lg bg-ink p-3 text-slate-300">
            <span className="label">Rules</span>
            {m.rules}
          </div>
          <p>
            <span className="text-slate-400">Resolution source: </span>
            <a href={m.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-indigo-300 underline">
              {m.sourceUrl}
            </a>{' '}
            <span className="text-slate-500">({m.sourceType})</span>
          </p>
          <p className="text-slate-500">
            Opened {shortDate(m.createdAt)} · Fee {m.feeBps} bps · Collateral {pts(m.collateral, 0)} pts ({m.collateral / 1000} YES+NO pairs outstanding)
          </p>
        </section>

        {d.related.length > 0 && (
          <section>
            <h2 className="mb-2 font-semibold">More in {m.category}</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {d.related.map((r) => (
                <Link key={r.slug} href={`/market/${r.slug}`} className="card flex items-center gap-3 p-3 text-sm hover:border-indigo-400/60">
                  <span className="flex-1 leading-snug">{r.question}</span>
                  <b className={`tabular ${r.yes >= 50 ? 'text-yes' : 'text-no'}`}>{r.yes}%</b>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
