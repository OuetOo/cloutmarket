export const pts = (mp: number, digits = 2) =>
  (mp / 1000).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const signedPts = (mp: number) => `${mp > 0 ? '+' : mp < 0 ? '−' : ''}${pts(Math.abs(mp))}`;

export const cents = (c: number | null | undefined) => (c == null ? '—' : `${Math.round(c * 10) / 10}¢`);

export const shortDate = (d: Date | number) =>
  new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const dateTime = (d: Date | number) =>
  new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export const statusLabel: Record<string, string> = {
  OPEN: 'Open',
  PAUSED: 'Paused',
  CLOSED: 'Closed',
  PROPOSED: 'Resolution proposed',
  RESOLVED: 'Resolved',
  CANCELLED: 'Cancelled',
};

export const pnlClass = (mp: number) => (mp > 0 ? 'text-yes' : mp < 0 ? 'text-no' : 'text-slate-400');
