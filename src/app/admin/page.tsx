import Link from 'next/link';
import { adminUserAction, botAction } from '@/app/actions';
import { requireAdmin } from '@/server/auth';
import { botEnabled } from '@/server/bot';
import { prisma } from '@/server/db';
import { checkSystemInvariants } from '@/server/service';
import { ActionForm, Submit } from '@/components/Forms';
import { pts, shortDate, statusLabel } from '@/components/fmt';

export default async function AdminPage() {
  await requireAdmin();
  const [inv, markets, users, bot, disputes] = await Promise.all([
    checkSystemInvariants(),
    prisma.market.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.user.findMany({ orderBy: { createdAt: 'asc' } }),
    botEnabled(),
    prisma.dispute.groupBy({ by: ['marketId'], _count: true }),
  ]);
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Admin</h1>
        <Link href="/admin/markets/new" className="btn-primary">
          + New market
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className={`card p-4 text-sm ${inv.ok ? 'border-emerald-500/40' : 'border-rose-500/60'}`}>
          <h2 className="mb-2 font-semibold">Ledger invariant {inv.ok ? '✅' : '❌'}</h2>
          <p className="tabular text-slate-300">
            available {pts(inv.available)} + locked {pts(inv.locked)} + fees {pts(inv.platform)} + collateral {pts(inv.collateral)} ={' '}
            <b>{pts(inv.total)}</b> · issued <b>{pts(inv.issued)}</b>
          </p>
          {inv.errors.map((e) => (
            <p key={e} className="text-no">
              {e}
            </p>
          ))}
        </section>
        <section className="card p-4 text-sm">
          <h2 className="mb-2 font-semibold">Market-maker bot: {bot ? 'ON' : 'OFF'}</h2>
          <p className="mb-3 text-slate-400">Quotes 2 bids + 2 asks around the last price in every open market, every ~20 s. MM_BOT=off in .env disables it entirely.</p>
          <div className="flex gap-2">
            <form action={botAction}>
              <input type="hidden" name="op" value={bot ? 'off' : 'on'} />
              <Submit className="btn-ghost">{bot ? 'Turn off' : 'Turn on'}</Submit>
            </form>
            <form action={botAction}>
              <input type="hidden" name="op" value="run" />
              <Submit className="btn-ghost">Run once now</Submit>
            </form>
          </div>
        </section>
      </div>

      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Markets</h2>
        <table className="w-full min-w-[720px] text-sm">
          <tbody>
            {markets.map((m) => {
              const flags = disputes.find((d) => d.marketId === m.id)?._count ?? 0;
              return (
                <tr key={m.id} className="border-t border-line">
                  <td className="max-w-md truncate px-4 py-2">
                    <Link href={`/admin/markets/${m.id}`} className="hover:text-white">
                      {m.question}
                    </Link>
                  </td>
                  <td className="text-sky-300">{statusLabel[m.status]}</td>
                  <td className="text-slate-400">{shortDate(m.closeAt)}</td>
                  <td>{flags ? <span className="text-amber-300">{flags} flag(s)</span> : ''}</td>
                  <td className="tabular px-4 text-right text-slate-400">{pts(m.collateral, 0)} col.</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="p-4 pb-2 font-semibold">Users</h2>
        <table className="w-full min-w-[760px] text-sm tabular">
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-line align-top">
                <td className="px-4 py-2">
                  @{u.username} {u.isAdmin && <span className="text-xs text-amber-300">admin</span>} {u.isBot && <span className="text-xs text-sky-300">bot</span>}{' '}
                  {u.isBanned && <span className="text-xs text-no">banned</span>}
                </td>
                <td className="text-right">{pts(u.available)}</td>
                <td className="text-right text-slate-500">{pts(u.locked)} locked</td>
                <td className="px-4 py-2">
                  <ActionForm action={adminUserAction} className="flex items-center gap-2">
                    <input type="hidden" name="id" value={u.id} />
                    <input type="hidden" name="op" value="adjust" />
                    <input name="points" className="input w-24" placeholder="± pts" />
                    <Submit className="btn-ghost">Adjust</Submit>
                  </ActionForm>
                </td>
                <td className="pr-4 py-2">
                  {!u.isAdmin && (
                    <ActionForm action={adminUserAction}>
                      <input type="hidden" name="id" value={u.id} />
                      <input type="hidden" name="op" value={u.isBanned ? 'unban' : 'ban'} />
                      <Submit className="btn-ghost">{u.isBanned ? 'Unban' : 'Ban'}</Submit>
                    </ActionForm>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
