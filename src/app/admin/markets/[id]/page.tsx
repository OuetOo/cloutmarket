import Link from 'next/link';
import { notFound } from 'next/navigation';
import { adminMarketAction, checkSourceAction } from '@/app/actions';
import { requireAdmin } from '@/server/auth';
import { prisma } from '@/server/db';
import { sourceFor } from '@/server/resolution';
import { ActionForm, Submit } from '@/components/Forms';
import { MarketForm } from '@/components/MarketForm';
import { dateTime, pts, statusLabel } from '@/components/fmt';

export default async function AdminMarketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const { error } = await searchParams;
  const m = await prisma.market.findUnique({ where: { id } });
  if (!m) notFound();
  const restrictedIds: string[] = JSON.parse(m.restrictedUserIds || '[]');
  const [restricted, disputes] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: restrictedIds } }, select: { username: true } }),
    prisma.dispute.findMany({ where: { marketId: id }, include: { user: { select: { username: true } } }, orderBy: { createdAt: 'desc' } }),
  ]);
  const final = m.status === 'RESOLVED' || m.status === 'CANCELLED';
  const windowOpen = m.status === 'PROPOSED' && !!m.disputeEndsAt && m.disputeEndsAt.getTime() > Date.now();
  const Op = ({ op, label, extra, cls = 'btn-ghost' }: { op: string; label: string; extra?: React.ReactNode; cls?: string }) => (
    <form action={adminMarketAction} className="flex items-center gap-2">
      <input type="hidden" name="id" value={m.id} />
      <input type="hidden" name="op" value={op} />
      {extra}
      <Submit className={cls}>{label}</Submit>
    </form>
  );
  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm text-slate-400 hover:text-white">
        ← Admin
      </Link>
      <div>
        <h1 className="text-xl font-bold">{m.question}</h1>
        <p className="text-sm text-slate-400">
          {statusLabel[m.status]} · collateral {pts(m.collateral)} pts · <Link href={`/market/${m.slug}`} className="text-indigo-300">public page</Link>
        </p>
      </div>
      {error && <p className="rounded-lg bg-rose-500/10 p-3 text-sm text-no">{error}</p>}

      <section className="card space-y-4 p-4 text-sm">
        <h2 className="font-semibold">Lifecycle</h2>
        {!final && (
          <div className="flex flex-wrap gap-2">
            {m.status === 'OPEN' && <Op op="pause" label="Pause trading" />}
            {m.status === 'PAUSED' && <Op op="resume" label="Resume trading" />}
            {(m.status === 'OPEN' || m.status === 'PAUSED') && <Op op="close" label="Close now (cancel all orders)" />}
          </div>
        )}
        {!final && (
          <div className="space-y-2">
            <p className="text-slate-400">
              Propose an outcome: trading closes and a dispute window ({process.env.DISPUTE_WINDOW_MINUTES ?? 60} min) opens. Re-proposing restarts the window.
            </p>
            <Op
              op="propose"
              label="Propose"
              extra={
                <select name="outcome" className="input w-auto" defaultValue={m.proposedResolution ?? 'YES'}>
                  <option value="YES">YES</option>
                  <option value="NO">NO</option>
                  <option value="CANCELLED">CANCELLED (refund at cost basis)</option>
                </select>
              }
            />
          </div>
        )}
        {m.status === 'PROPOSED' && (
          <div className="space-y-2 rounded-lg bg-ink p-3">
            <p>
              Proposed <b>{m.proposedResolution}</b> at {dateTime(m.proposedAt!)}. Window {windowOpen ? 'open until' : 'closed at'} {dateTime(m.disputeEndsAt!)}.
            </p>
            <Op
              op="finalize"
              label={`Finalize ${m.proposedResolution} & pay out`}
              cls="btn-primary"
              extra={
                windowOpen ? (
                  <label className="flex items-center gap-1 text-xs text-amber-300">
                    <input type="checkbox" name="force" /> override open window
                  </label>
                ) : null
              }
            />
          </div>
        )}
        {final && <p>Finalized: {m.resolution} {m.resolvedAt && `at ${dateTime(m.resolvedAt)}`}.</p>}
      </section>

      <section className="card space-y-2 p-4 text-sm">
        <h2 className="font-semibold">Disputes ({disputes.length})</h2>
        {disputes.length === 0 && <p className="text-slate-500">No flags.</p>}
        {disputes.map((d) => (
          <p key={d.id}>
            <b>@{d.user.username}</b> <span className="text-slate-500">{dateTime(d.createdAt)}</span> — {d.reason}
          </p>
        ))}
      </section>

      <section className="card space-y-2 p-4 text-sm">
        <h2 className="font-semibold">Resolution source: {sourceFor(m.sourceType).label}</h2>
        <ActionForm action={checkSourceAction} className="space-y-2">
          <input type="hidden" name="id" value={m.id} />
          <Submit className="btn-ghost">Check source</Submit>
        </ActionForm>
      </section>

      <h2 className="pt-2 text-lg font-semibold">Edit</h2>
      <MarketForm market={m} restrictedUsernames={restricted.map((u) => u.username).join(', ')} />
    </div>
  );
}
