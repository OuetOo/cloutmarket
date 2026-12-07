'use client';

import { feeCap, previewOrder, type Book, type OrderType, type Outcome, type Side } from '@/engine';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { placeOrderAction } from '@/app/actions';
import { pts } from './fmt';

interface Props {
  marketId: string;
  feeBps: number;
  tradable: boolean;
  blockedReason: string | null;
  loggedIn: boolean;
  available: number; // mp
  freeShares: { YES: number; NO: number };
  book: Book;
}

export function TradePanel(p: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [side, setSide] = useState<Side>('BUY');
  const [outcome, setOutcome] = useState<Outcome>('YES');
  const [type, setType] = useState<OrderType>('MARKET');
  const [qty, setQty] = useState('10');
  const [price, setPrice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Best executable own-outcome prices.
  const bestBuy = { YES: p.book.asks[0]?.price ?? null, NO: p.book.bids[0] ? 100 - p.book.bids[0].price : null };
  const bestSell = { YES: p.book.bids[0]?.price ?? null, NO: p.book.asks[0] ? 100 - p.book.asks[0].price : null };
  const quote = side === 'BUY' ? bestBuy : bestSell;

  const q = Math.max(0, Math.floor(Number(qty) || 0));
  const lp = Math.floor(Number(price) || 0);
  const priceOk = type === 'MARKET' || (lp >= 1 && lp <= 99);
  const pv = useMemo(
    () => previewOrder(p.book, { outcome, side, type, price: lp, qty: q }, p.feeBps),
    [p.book, outcome, side, type, lp, q, p.feeBps],
  );

  // Largest size the user can do right now (binary search over the preview).
  const maxQty = useMemo(() => {
    if (side === 'SELL') return p.freeShares[outcome];
    if (type === 'MARKET') {
      const depth = (outcome === 'YES' ? p.book.asks : p.book.bids).reduce((a, l) => a + l.qty, 0);
      let lo = 0;
      let hi = depth;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const t = previewOrder(p.book, { outcome, side, type, qty: mid }, p.feeBps).total;
        if (t <= p.available) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    }
    if (!(lp >= 1 && lp <= 99)) return 0;
    return Math.floor(p.available / (lp * 10 + feeCap(p.feeBps, 1, lp)));
  }, [side, type, outcome, lp, p.book, p.available, p.feeBps, p.freeShares]);
  const best = quote[outcome];
  const impact = pv.avgPrice !== null && best !== null ? Math.abs(pv.avgPrice - best) : 0;

  let problem: string | null = null;
  if (!p.loggedIn) problem = 'login';
  else if (!p.tradable) problem = p.blockedReason ?? 'Trading is closed.';
  else if (q <= 0) problem = 'Enter a number of shares.';
  else if (!priceOk) problem = 'Limit price must be 1–99¢.';
  else if (side === 'SELL' && q > p.freeShares[outcome]) problem = `You have ${p.freeShares[outcome]} ${outcome} shares to sell.`;
  else if (side === 'BUY' && type === 'LIMIT' && pv.total > p.available) problem = 'Not enough points for this order.';
  else if (type === 'MARKET' && pv.filled === 0) problem = 'Nothing on the book to fill against — use a limit order.';

  const submit = () =>
    start(async () => {
      const r = await placeOrderAction({ marketId: p.marketId, outcome, side, type, price: type === 'LIMIT' ? lp : undefined, qty: q });
      setResult({ ok: r.ok, text: r.ok ? (r.message ?? 'Done') : (r.error ?? 'Failed') });
      setConfirming(false);
      if (r.ok) router.refresh();
    });

  const tab = (s: Side) => (
    <button
      key={s}
      onClick={() => (setSide(s), setConfirming(false), setResult(null))}
      className={`flex-1 border-b-2 py-2 text-sm font-semibold ${side === s ? 'border-indigo-400 text-white' : 'border-transparent text-slate-500'}`}
    >
      {s === 'BUY' ? 'Buy' : 'Sell'}
    </button>
  );

  return (
    <div className="card p-4">
      <div className="mb-3 flex">{(['BUY', 'SELL'] as const).map(tab)}</div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        {(['YES', 'NO'] as const).map((o) => (
          <button
            key={o}
            onClick={() => (setOutcome(o), setConfirming(false))}
            className={`rounded-lg border px-3 py-2.5 text-sm font-bold ${
              outcome === o
                ? o === 'YES'
                  ? 'border-yes bg-yes/20 text-yes'
                  : 'border-no bg-no/20 text-no'
                : 'border-line text-slate-400 hover:text-white'
            }`}
          >
            {side === 'BUY' ? 'Buy' : 'Sell'} {o} {quote[o] !== null ? <span className="tabular">{quote[o]}¢</span> : ''}
          </button>
        ))}
      </div>
      <div className="mb-3 flex gap-1 rounded-lg bg-ink p-1 text-xs">
        {(['MARKET', 'LIMIT'] as const).map((t) => (
          <button
            key={t}
            onClick={() => (setType(t), setConfirming(false), t === 'LIMIT' && !price && setPrice(String(quote[outcome] ?? 50)))}
            className={`flex-1 rounded-md py-1.5 font-semibold ${type === t ? 'bg-panel text-white' : 'text-slate-500'}`}
          >
            {t === 'MARKET' ? 'Market' : 'Limit'}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className={type === 'MARKET' ? 'col-span-2' : ''}>
          <span className="label">Shares</span>
          <input className="input tabular" inputMode="numeric" value={qty} onChange={(e) => (setQty(e.target.value), setConfirming(false))} />
        </label>
        {type === 'LIMIT' && (
          <label>
            <span className="label">Limit price (¢)</span>
            <input className="input tabular" inputMode="numeric" value={price} onChange={(e) => (setPrice(e.target.value), setConfirming(false))} />
          </label>
        )}
      </div>
      <div className="mt-2 flex gap-1.5">
        {[10, 50, 100].map((n) => (
          <button
            key={n}
            onClick={() => (setQty(String(q + n)), setConfirming(false))}
            className="flex-1 rounded-md border border-line py-1 text-xs text-slate-400 hover:text-white"
          >
            +{n}
          </button>
        ))}
        <button
          onClick={() => (setQty(String(maxQty)), setConfirming(false))}
          disabled={!p.loggedIn || maxQty <= 0}
          className="flex-1 rounded-md border border-line py-1 text-xs text-slate-400 hover:text-white disabled:opacity-40"
        >
          Max{p.loggedIn ? ` ${maxQty}` : ''}
        </button>
      </div>
      {side === 'SELL' && <p className="mt-1 text-xs text-slate-500">You hold {p.freeShares[outcome]} unreserved {outcome} shares.</p>}

      <dl className="mt-4 space-y-1.5 text-sm tabular">
        <Line k="Fills now" v={`${pv.filled} sh${pv.avgPrice !== null ? ` @ avg ${pv.avgPrice.toFixed(1)}¢` : ''}`} />
        {type === 'LIMIT' && pv.resting > 0 && <Line k="Rests on book" v={`${pv.resting} sh @ ${lp}¢ (no fee)`} />}
        {type === 'MARKET' && q > pv.filled && <Line k="Unfilled (cancelled)" v={`${q - pv.filled} sh`} />}
        {impact >= 1 && <Line k="Price impact" v={`${impact.toFixed(1)}¢ vs best`} cls={impact >= 5 ? 'text-amber-300' : ''} />}
        <Line k="Taker fee" v={`${pts(pv.fee, 3)} pts`} />
        {side === 'BUY' ? (
          <>
            <Line k="Total cost" v={`${pts(pv.total)} pts`} strong />
            <Line k={`Payout if ${outcome}`} v={`${pts(pv.maxPayout)} pts`} cls="text-yes" />
            <Line
              k="Profit if right"
              v={`${pts(pv.maxPayout - pv.total)} pts${pv.total > 0 ? ` (+${Math.round(((pv.maxPayout - pv.total) / pv.total) * 100)}%)` : ''}`}
              cls="text-yes"
            />
          </>
        ) : (
          <Line k="You receive (now)" v={`${pts(pv.total)} pts`} strong />
        )}
      </dl>

      <div className="mt-4">
        {problem === 'login' ? (
          <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="btn-primary w-full">
            Log in to trade
          </Link>
        ) : problem ? (
          <p className="rounded-lg bg-white/5 px-3 py-2 text-center text-sm text-slate-400">{problem}</p>
        ) : !confirming ? (
          <button className={`${outcome === 'YES' ? 'btn-yes' : 'btn-no'} w-full`} onClick={() => setConfirming(true)}>
            Review order
          </button>
        ) : (
          <div className="space-y-2">
            <p className="text-center text-sm">
              {side === 'BUY' ? 'Buy' : 'Sell'} <b>{q}</b> {outcome} {type === 'LIMIT' ? `at ≤ ${lp}¢` : 'at market'} —{' '}
              {side === 'BUY' ? `up to ${pts(pv.total)} pts` : `~${pts(pv.total)} pts`}. Confirm?
            </p>
            <div className="flex gap-2">
              <button className="btn-ghost flex-1" onClick={() => setConfirming(false)} disabled={pending}>
                Back
              </button>
              <button className={`${outcome === 'YES' ? 'btn-yes' : 'btn-no'} flex-1`} onClick={submit} disabled={pending}>
                {pending ? 'Placing…' : 'Confirm'}
              </button>
            </div>
          </div>
        )}
        {result && <p className={`mt-2 text-center text-sm ${result.ok ? 'text-yes' : 'text-no'}`}>{result.text}</p>}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Available: {pts(p.available)} pts · Each winning share pays 1.00 pt · Fee {p.feeBps / 100}% at 50¢, less near 0/100.
      </p>
    </div>
  );
}

function Line({ k, v, strong, cls }: { k: string; v: string; strong?: boolean; cls?: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-400">{k}</dt>
      <dd className={`${strong ? 'font-bold text-white' : ''} ${cls ?? ''}`}>{v}</dd>
    </div>
  );
}
