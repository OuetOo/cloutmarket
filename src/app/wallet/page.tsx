import Link from 'next/link';
import { requireUser } from '@/server/auth';
import { wallet } from '@/server/queries';
import { CLAIM_INTERVAL_MS } from '@/server/service';
import { dateTime, pts, signedPts, pnlClass } from '@/components/fmt';
import { ClaimButton } from '@/components/Forms';

const REASONS: Record<string, string> = {
  signup_bonus: 'Sign-up bonus',
  daily_claim: 'Daily free points',
  order_lock: 'Order placed (points reserved)',
  order_lock_trim: 'Unused reservation released',
  order_cancel: 'Order cancelled (released)',
  order_done: 'Order done (released)',
  order_ioc_rest: 'Market order rest released',
  market_closed: 'Market closed (released)',
  self_trade_prevention: 'Self-trade prevented (released)',
  trade_mint: 'Trade (mint)',
  trade_merge: 'Trade (merge)',
  trade_transfer_yes: 'Trade (YES transfer)',
  trade_transfer_no: 'Trade (NO transfer)',
  redeem: 'Winning shares redeemed',
  merge_pairs: 'Merged YES+NO pairs',
  bot_requote: 'Bot re-quote (released)',
  cancel_subsidy: 'Cancellation subsidy',
  cancel_refund: 'Cancelled market refund',
};

export default async function WalletPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await requireUser('/wallet');
  const page = Math.max(1, Number((await searchParams).page) || 1);
  const { rows, hasMore } = await wallet(user.id, page);
  const next = user.lastClaimAt ? user.lastClaimAt.getTime() + CLAIM_INTERVAL_MS : 0;
  const canClaim = Date.now() >= next;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{user.displayName}</h1>
        <p className="text-sm text-slate-400">@{user.username} · member since {user.createdAt.toLocaleDateString('en-US')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <div className="text-xs text-slate-500">Available</div>
          <div className="tabular text-2xl font-bold text-emerald-300">{pts(user.available)}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-slate-500">Reserved by open buy orders</div>
          <div className="tabular text-2xl font-bold">{pts(user.locked)}</div>
        </div>
        <div className="card p-4">
          <ClaimButton canClaim={canClaim} nextAt={canClaim ? null : next} />
        </div>
      </div>
      <p className="text-xs text-slate-500">Points are play money with no cash value. They can’t be purchased, transferred or withdrawn.</p>
      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Ledger</h2>
        <p className="px-4 pb-2 text-xs text-slate-500">
          One row per double-entry transaction. “Available” is spendable; “Reserved” is held by your open buy orders.
        </p>
        <table className="w-full min-w-[640px] text-sm tabular">
          <thead className="text-left text-xs text-slate-500 uppercase">
            <tr>
              <th className="px-4 py-2">Time</th>
              <th>What</th>
              <th className="text-right">Available</th>
              <th className="px-4 text-right">Reserved</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.txId} className="border-t border-line">
                <td className="px-4 py-1.5 whitespace-nowrap text-slate-400">{dateTime(e.createdAt)}</td>
                <td className="max-w-sm truncate">
                  {REASONS[e.reason] ?? e.reason.replace(/_/g, ' ')}
                  {e.market && (
                    <Link href={`/market/${e.market.slug}`} className="ml-2 text-xs text-slate-500 hover:text-white">
                      {e.market.question}
                    </Link>
                  )}
                </td>
                <td className={`text-right ${pnlClass(e.available)}`}>{e.available ? signedPts(e.available) : ''}</td>
                <td className="px-4 text-right text-slate-400">{e.reserved ? signedPts(e.reserved) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-between p-4 text-sm">
          {page > 1 ? <Link href={`/wallet?page=${page - 1}`} className="text-indigo-300">← Newer</Link> : <span />}
          {hasMore && <Link href={`/wallet?page=${page + 1}`} className="text-indigo-300">Older →</Link>}
        </div>
      </section>
    </div>
  );
}
