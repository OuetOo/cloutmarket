import { leaderboard } from '@/server/queries';
import { pnlClass, signedPts } from '@/components/fmt';

export default async function LeaderboardPage() {
  const { allTime, week } = await leaderboard();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Leaderboard</h1>
      <p className="text-sm text-slate-400">
        Profit counts trading only (fees included), never free points. All-time = realized + unrealized at current prices. This week = profit realized in the last 7 days.
      </p>
      <div className="grid gap-5 md:grid-cols-2">
        <Board title="All-time profit" rows={allTime.map((r) => ({ ...r, value: r.total, sub: `${signedPts(r.realized)} realized` }))} />
        <Board title="This week" rows={week.map((r) => ({ ...r, value: r.week, sub: '' }))} />
      </div>
    </div>
  );
}

function Board({ title, rows }: { title: string; rows: Array<{ id: string; username: string; isBanned: boolean; value: number; sub: string }> }) {
  return (
    <section className="card p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <ol className="space-y-1.5 text-sm tabular">
        {rows.slice(0, 20).map((r, i) => (
          <li key={r.id} className="flex items-center gap-3">
            <span className={`w-6 text-right ${i < 3 ? 'font-bold text-amber-300' : 'text-slate-500'}`}>{i + 1}</span>
            <span className="flex-1">
              @{r.username} {r.isBanned && <span className="text-xs text-no">banned</span>}
              {r.sub && <span className="ml-2 text-xs text-slate-500">{r.sub}</span>}
            </span>
            <span className={`font-semibold ${pnlClass(r.value)}`}>{signedPts(r.value)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
