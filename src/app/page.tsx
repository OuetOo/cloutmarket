import Link from 'next/link';
import { listMarkets } from '@/server/queries';
import { AutoRefresh } from '@/components/AutoRefresh';
import { pts, shortDate, statusLabel } from '@/components/fmt';

const SORTS = [
  ['trending', 'Trending'],
  ['closing', 'Closing soon'],
  ['new', 'Newest'],
  ['contested', 'Toss-ups'],
  ['likely', 'Most likely'],
] as const;

type SP = { category?: string; q?: string; status?: string; sort?: string };

export default async function Home({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { rows, categories, stats } = await listMarkets(sp);
  const href = (patch: Partial<SP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v && v !== 'All' && !(k === 'sort' && v === 'trending')) p.set(k, v);
    const s = p.toString();
    return s ? `/?${s}` : '/';
  };
  const cat = sp.category ?? 'All';
  const sort = sp.sort ?? 'trending';
  return (
    <div className="space-y-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-line bg-gradient-to-br from-indigo-500/15 via-panel to-ink p-5 sm:flex-row sm:items-end">
        <div className="flex-1">
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Call the internet before it happens.</h1>
          <p className="mt-1 max-w-xl text-sm text-slate-400">
            Trade YES/NO shares on creators, YouTube & TikTok milestones, streamers, esports and viral trends. Price = the crowd’s probability. Play
            money only.
          </p>
        </div>
        <dl className="grid grid-cols-3 gap-3 text-center sm:text-right">
          {[
            ['Open markets', String(stats.active)],
            ['24h volume', `${pts(stats.vol24h, 0)}`],
            ['24h trades', String(stats.trades24h)],
          ].map(([k, v]) => (
            <div key={k}>
              <dd className="tabular text-xl font-bold text-white">{v}</dd>
              <dt className="text-xs text-slate-500">{k}</dt>
            </div>
          ))}
        </dl>
      </section>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0">
          {categories.map((c) => (
            <Link
              key={c}
              href={href({ category: c })}
              className={`rounded-full border px-3 py-1 text-sm whitespace-nowrap ${c === cat ? 'border-indigo-400 bg-indigo-500/20 text-white' : 'border-line text-slate-400 hover:text-white'}`}
            >
              {c}
            </Link>
          ))}
        </div>
        <form className="flex gap-2 lg:ml-auto" action="/">
          {sp.category && <input type="hidden" name="category" value={sp.category} />}
          {sp.sort && <input type="hidden" name="sort" value={sp.sort} />}
          <select name="status" defaultValue={sp.status ?? ''} className="input w-auto">
            <option value="">Active</option>
            <option value="resolved">Resolved</option>
            <option value="all">All</option>
          </select>
          <input name="q" defaultValue={sp.q} placeholder="Search markets…" className="input min-w-0 lg:w-56" />
          <button className="btn-ghost">Go</button>
        </form>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto text-sm">
        {SORTS.map(([k, label]) => (
          <Link
            key={k}
            href={href({ sort: k })}
            className={`rounded-md px-2.5 py-1 whitespace-nowrap ${sort === k ? 'bg-white/10 font-semibold text-white' : 'text-slate-500 hover:text-white'}`}
          >
            {label}
          </Link>
        ))}
        <span className="ml-auto pl-3">
          <AutoRefresh seconds={20} />
        </span>
      </div>

      {rows.length === 0 && (
        <div className="card p-8 text-center text-slate-400">
          No markets match. <Link href="/" className="text-indigo-300">Clear filters</Link>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((m) => {
          const final = m.status === 'RESOLVED' || m.status === 'CANCELLED';
          return (
            <Link key={m.id} href={`/market/${m.slug}`} className="card group flex flex-col gap-3 p-4 transition hover:-translate-y-0.5 hover:border-indigo-400/60">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="rounded bg-white/5 px-1.5 py-0.5 text-slate-300">{m.category}</span>
                {m.isSample && <span className="rounded bg-amber-400/10 px-1.5 py-0.5 text-amber-300">SAMPLE</span>}
                {m.insiderSensitive && <span className="rounded bg-fuchsia-400/10 px-1.5 py-0.5 text-fuchsia-300">Insider-sensitive</span>}
                {m.status !== 'OPEN' && <span className="rounded bg-sky-400/10 px-1.5 py-0.5 text-sky-300">{statusLabel[m.status]}</span>}
              </div>
              <h2 className="leading-snug font-semibold group-hover:text-white">{m.question}</h2>
              <div className="mt-auto">
                <div className="mb-1 flex items-end justify-between">
                  {final ? (
                    <span className="text-2xl font-bold text-sky-300">{m.resolution}</span>
                  ) : (
                    <span className={`tabular text-2xl font-bold ${m.yes >= 50 ? 'text-yes' : 'text-no'}`}>
                      {m.yes}%
                      {m.change24h !== null && m.change24h !== 0 && (
                        <span className={`ml-2 text-xs font-semibold ${m.change24h > 0 ? 'text-yes' : 'text-no'}`}>
                          {m.change24h > 0 ? '▲' : '▼'}
                          {Math.abs(m.change24h)}
                        </span>
                      )}
                    </span>
                  )}
                  <span className="text-xs text-slate-500">{final ? 'final' : 'chance YES'}</span>
                </div>
                {!final && (
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-no/50">
                    <div className="h-full bg-yes" style={{ width: `${m.yes}%` }} />
                  </div>
                )}
                <div className="mt-2 flex justify-between text-xs text-slate-500">
                  <span className="tabular">{pts(m.vol24h, 0)} pts 24h vol</span>
                  <span>{final ? 'Closed' : 'Closes'} {shortDate(m.closeAt)}</span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
