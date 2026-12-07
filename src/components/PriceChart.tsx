'use client';

import { useMemo, useRef, useState } from 'react';

type Pt = { t: number; p: number };
const RANGES = [
  ['1D', 24 * 3600e3],
  ['1W', 7 * 24 * 3600e3],
  ['1M', 30 * 24 * 3600e3],
  ['All', Infinity],
] as const;

/** Step chart of the YES price with range tabs and a hover crosshair. */
export function PriceChart({ series, current, now }: { series: Pt[]; current: number; now: number }) {
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('All');
  const [hover, setHover] = useState<Pt | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 640;
  const H = 220;
  const PAD = { l: 34, r: 10, t: 12, b: 22 };

  const pts = useMemo(() => {
    const span = RANGES.find((r) => r[0] === range)![1];
    const from = span === Infinity ? -Infinity : now - span;
    const inRange = series.filter((s) => s.t >= from);
    const before = [...series].reverse().find((s) => s.t < from);
    const out: Pt[] = [];
    if (before) out.push({ t: from, p: before.p });
    out.push(...inRange);
    if (out.length) out.push({ t: now, p: current });
    return out;
  }, [series, current, range, now]);

  const tabs = (
    <div className="flex gap-1 text-xs">
      {RANGES.map(([r]) => (
        <button
          key={r}
          onClick={() => setRange(r)}
          className={`rounded-md px-2 py-1 font-semibold ${range === r ? 'bg-white/10 text-white' : 'text-slate-500 hover:text-white'}`}
        >
          {r}
        </button>
      ))}
    </div>
  );

  if (pts.length < 2)
    return (
      <div>
        <div className="flex justify-end">{tabs}</div>
        <div className="flex h-[200px] items-center justify-center text-sm text-slate-500">No trades in this range yet.</div>
      </div>
    );

  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t;
  const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (p: number) => PAD.t + (1 - p / 100) * (H - PAD.t - PAD.b);
  let d = `M${x(pts[0].t)},${y(pts[0].p)}`;
  for (let i = 1; i < pts.length; i++) d += ` H${x(pts[i].t)} V${y(pts[i].p)}`;
  const area = `${d} V${y(0)} H${x(pts[0].t)} Z`;
  const first = pts[0].p;
  const change = current - first;
  const fmtShort = (t: number) =>
    t1 - t0 < 2 * 24 * 3600e3
      ? new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
      : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const t = t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (t1 - t0);
    let cur = pts[0];
    for (const p of pts) if (p.t <= t) cur = p;
    setHover({ t: Math.min(Math.max(t, t0), t1), p: cur.p });
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="text-sm tabular">
          {hover ? (
            <>
              <b className="text-white">{hover.p}%</b>{' '}
              <span className="text-slate-500">{new Date(hover.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            </>
          ) : (
            <>
              <b className="text-white">{current}%</b>{' '}
              <span className={change > 0 ? 'text-yes' : change < 0 ? 'text-no' : 'text-slate-500'}>
                {change > 0 ? '▲' : change < 0 ? '▼' : ''} {Math.abs(change)} pts {range === 'All' ? 'all time' : `past ${range}`}
              </span>
            </>
          )}
        </div>
        {tabs}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label="YES price history"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="cm-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((p) => (
          <g key={p}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(p)} y2={y(p)} stroke="#1f2937" strokeDasharray={p === 50 ? '4 4' : undefined} />
            <text x={PAD.l - 6} y={y(p) + 4} textAnchor="end" fontSize="10" fill="#64748b">
              {p}%
            </text>
          </g>
        ))}
        <path d={area} fill="url(#cm-area)" />
        <path d={d} fill="none" stroke="#818cf8" strokeWidth="2" />
        {hover ? (
          <g>
            <line x1={x(hover.t)} x2={x(hover.t)} y1={PAD.t} y2={H - PAD.b} stroke="#94a3b8" strokeDasharray="3 3" />
            <circle cx={x(hover.t)} cy={y(hover.p)} r="4.5" fill="#818cf8" stroke="#0b0f17" strokeWidth="2" />
          </g>
        ) : (
          <circle cx={x(t1)} cy={y(current)} r="4" fill="#818cf8" />
        )}
        <text x={PAD.l} y={H - 4} fontSize="10" fill="#64748b" suppressHydrationWarning>
          {fmtShort(t0)}
        </text>
        <text x={W - PAD.r} y={H - 4} fontSize="10" fill="#64748b" textAnchor="end" suppressHydrationWarning>
          {fmtShort(t1)}
        </text>
      </svg>
    </div>
  );
}
