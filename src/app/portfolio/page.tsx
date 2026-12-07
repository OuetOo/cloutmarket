import Link from 'next/link';
import { cancelOrderAction } from '@/app/actions';
import { requireUser } from '@/server/auth';
import { fills, portfolio } from '@/server/queries';
import { dateTime, pnlClass, pts, signedPts, statusLabel } from '@/components/fmt';
import { Submit } from '@/components/Forms';

export default async function PortfolioPage() {
  const user = await requireUser('/portfolio');
  const [d, myFills] = await Promise.all([portfolio(user.id), fills(user.id)]);
  const value = d.open.reduce((a, p) => a + p.value, 0);
  const unrealized = d.open.reduce((a, p) => a + p.unrealized, 0);
  const realized = d.history.reduce((a, p) => a + p.realizedPnl, 0) + d.realizedOpenMarkets;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Portfolio</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat k="Available" v={`${pts(user.available)} pts`} />
        <Stat k="Locked in orders" v={`${pts(user.locked)} pts`} />
        <Stat k="Positions value" v={`${pts(value)} pts`} />
        <Stat k="Unrealized / realized P&L" v={`${signedPts(unrealized)} / ${signedPts(realized)}`} />
      </div>

      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Open positions</h2>
        <table className="w-full min-w-[640px] text-sm tabular">
          <thead className="text-left text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-2">Market</th>
              <th>Side</th>
              <th className="text-right">Shares</th>
              <th className="text-right">Avg</th>
              <th className="text-right">Mark</th>
              <th className="text-right">Value</th>
              <th className="px-4 text-right">Unrealized</th>
            </tr>
          </thead>
          <tbody>
            {d.open.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-3 text-slate-500">
                  No open positions. <Link href="/" className="text-indigo-300">Find a market →</Link>
                </td>
              </tr>
            )}
            {d.open.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="max-w-xs truncate px-4 py-2">
                  <Link href={`/market/${p.market.slug}`} className="hover:text-white">{p.market.question}</Link>
                  {p.market.status !== 'OPEN' && <span className="ml-2 text-xs text-sky-300">{statusLabel[p.market.status]}</span>}
                </td>
                <td className={p.outcome === 'YES' ? 'text-yes' : 'text-no'}>{p.outcome}</td>
                <td className="text-right">{p.shares}</td>
                <td className="text-right">{p.avg.toFixed(1)}¢</td>
                <td className="text-right">{p.mark}¢</td>
                <td className="text-right">{pts(p.value)}</td>
                <td className={`px-4 text-right ${pnlClass(p.unrealized)}`}>{signedPts(p.unrealized)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Open orders</h2>
        <table className="w-full min-w-[560px] text-sm tabular">
          <tbody>
            {d.orders.length === 0 && (
              <tr>
                <td className="px-4 py-3 text-slate-500">No open orders.</td>
              </tr>
            )}
            {d.orders.map((o) => (
              <tr key={o.id} className="border-t border-line">
                <td className="max-w-xs truncate px-4 py-2">
                  <Link href={`/market/${o.market.slug}`}>{o.market.question}</Link>
                </td>
                <td>
                  {o.side === 'BUY' ? 'Buy' : 'Sell'} <span className={o.outcome === 'YES' ? 'text-yes' : 'text-no'}>{o.outcome}</span>
                </td>
                <td className="text-right">
                  {o.remaining}/{o.qty} @ {o.price}¢
                </td>
                <td className="text-right text-slate-400">{o.side === 'BUY' ? `${pts(o.lockedFunds)} locked` : `${o.remaining} sh offered`}</td>
                <td className="px-4 text-right">
                  <form action={cancelOrderAction}>
                    <input type="hidden" name="orderId" value={o.id} />
                    <Submit className="text-xs text-slate-400 hover:text-no">Cancel</Submit>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Resolved markets</h2>
        <table className="w-full min-w-[560px] text-sm tabular">
          <tbody>
            {d.history.length === 0 && (
              <tr>
                <td className="px-4 py-3 text-slate-500">Nothing resolved yet.</td>
              </tr>
            )}
            {d.history.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="max-w-xs truncate px-4 py-2">
                  <Link href={`/market/${p.market.slug}`}>{p.market.question}</Link>
                </td>
                <td className={p.outcome === 'YES' ? 'text-yes' : 'text-no'}>held {p.outcome}</td>
                <td>{p.market.status === 'CANCELLED' ? 'Cancelled (refunded)' : `Resolved ${p.market.resolution}`}</td>
                <td className={`px-4 text-right ${pnlClass(p.realizedPnl)}`}>{signedPts(p.realizedPnl)} pts</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Trade history</h2>
        <table className="w-full min-w-[640px] text-sm tabular">
          <thead className="text-left text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-2">Time</th>
              <th>Market</th>
              <th>Trade</th>
              <th className="text-right">Shares @ price</th>
              <th className="px-4 text-right">Fee</th>
            </tr>
          </thead>
          <tbody>
            {myFills.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-3 text-slate-500">No trades yet.</td>
              </tr>
            )}
            {myFills.map((f) => (
              <tr key={f.id} className="border-t border-line">
                <td className="px-4 py-1.5 whitespace-nowrap text-slate-400">{dateTime(f.createdAt)}</td>
                <td className="max-w-xs truncate pr-4">
                  <Link href={`/market/${f.market.slug}`}>{f.market.question}</Link>
                </td>
                <td>
                  {f.side === 'BUY' ? 'Buy' : 'Sell'} <span className={f.outcome === 'YES' ? 'text-yes' : 'text-no'}>{f.outcome}</span>{' '}
                  <span className="text-xs text-slate-500">{f.role}</span>
                </td>
                <td className="text-right">
                  {f.qty} @ {f.ownPrice}¢
                </td>
                <td className="px-4 text-right text-slate-400">{f.myFee ? pts(f.myFee, 3) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="card p-3">
      <div className="text-xs text-slate-500">{k}</div>
      <div className="tabular mt-1 font-semibold">{v}</div>
    </div>
  );
}
