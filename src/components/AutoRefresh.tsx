'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Re-fetches the server components every `seconds` while the tab is visible, so books and prices stay live. */
export function AutoRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => {
      // don't refresh while the user is typing in a form
      const a = document.activeElement;
      if (document.visibilityState === 'visible' && !(a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement)) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [on, seconds, router]);
  return (
    <button
      onClick={() => setOn((v) => !v)}
      className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-white"
      title="Auto-refresh prices and the order book"
    >
      <span className={`h-2 w-2 rounded-full ${on ? 'animate-pulse bg-emerald-400' : 'bg-slate-600'}`} />
      {on ? 'Live' : 'Paused'}
    </button>
  );
}
