import type { Book } from '@/engine';

// Unified YES book. A "Buy NO at q" order is shown as a YES ask at 100−q (and is equivalent to it).
export function OrderBook({ book, rows = 8 }: { book: Book; rows?: number }) {
  const asks = book.asks.slice(0, rows);
  const bids = book.bids.slice(0, rows);
  let cum = 0;
  const askRows = asks.map((l) => ({ ...l, cum: (cum += l.qty) })).reverse();
  cum = 0;
  const bidRows = bids.map((l) => ({ ...l, cum: (cum += l.qty) }));
  const max = Math.max(1, askRows[0]?.cum ?? 0, bidRows[bidRows.length - 1]?.cum ?? 0);
  const spread = asks[0] && bids[0] ? asks[0].price - bids[0].price : null;
  const Row = ({ l, side }: { l: { price: number; qty: number; cum: number }; side: 'ask' | 'bid' }) => (
    <div className="relative grid grid-cols-3 px-3 py-0.5 text-sm tabular">
      <div
        className={`absolute inset-y-0 right-0 ${side === 'ask' ? 'bg-no/15' : 'bg-yes/15'}`}
        style={{ width: `${(l.cum / max) * 100}%` }}
      />
      <span className={`relative ${side === 'ask' ? 'text-no' : 'text-yes'}`}>{l.price}¢</span>
      <span className="relative text-right">{l.qty}</span>
      <span className="relative text-right text-slate-500">{l.cum}</span>
    </div>
  );
  return (
    <div>
      <div className="grid grid-cols-3 px-3 pb-1 text-xs text-slate-500 uppercase">
        <span>YES price</span>
        <span className="text-right">Shares</span>
        <span className="text-right">Total</span>
      </div>
      {askRows.length === 0 && <div className="px-3 py-1 text-xs text-slate-600">no asks</div>}
      {askRows.map((l) => (
        <Row key={`a${l.price}`} l={l} side="ask" />
      ))}
      <div className="my-1 flex flex-wrap justify-between gap-x-3 border-y border-line px-3 py-1 text-xs text-slate-400">
        <span>Spread {spread === null ? '—' : `${spread}¢`}</span>
        <span className="text-slate-500">asks = sell YES / buy NO · bids = buy YES / sell NO</span>
      </div>
      {bidRows.map((l) => (
        <Row key={`b${l.price}`} l={l} side="bid" />
      ))}
      {bidRows.length === 0 && <div className="px-3 py-1 text-xs text-slate-600">no bids</div>}
    </div>
  );
}
