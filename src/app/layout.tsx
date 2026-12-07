import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';
import { logoutAction } from './actions';
import { currentUser } from '@/server/auth';
import { pts } from '@/components/fmt';
import { NavLinks } from '@/components/NavLinks';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'CloutMarket — play-money prediction markets',
  description: 'Predict creators, streamers, esports and viral trends with virtual points. No cash value.',
};
export const viewport: Viewport = { themeColor: '#0b0f17', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="en">
      <body className="min-h-screen">
        <div className="bg-amber-400/10 px-4 py-1.5 text-center text-xs text-amber-200">
          🎮 Play money only — points have <b>no cash value</b> and cannot be bought, sold or withdrawn. Demo with SAMPLE data. 18+.
        </div>
        <header className="sticky top-0 z-20 border-b border-line bg-ink/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
            <Link href="/" className="text-lg font-black tracking-tight">
              <span className="text-indigo-400">Clout</span>Market
            </Link>
            <nav className="order-3 flex w-full gap-1 overflow-x-auto text-sm sm:order-none sm:w-auto">
              <NavLinks isAdmin={!!user?.isAdmin} />
            </nav>
            <div className="ml-auto flex items-center gap-3 text-sm">
              {user ? (
                <>
                  <Link href="/wallet" className="tabular rounded-lg border border-line px-2.5 py-1.5 font-semibold text-emerald-300">
                    {pts(user.available, 0)} pts
                  </Link>
                  <span className="hidden text-slate-400 sm:inline">@{user.username}</span>
                  <form action={logoutAction}>
                    <button className="text-slate-400 hover:text-white">Log out</button>
                  </form>
                </>
              ) : (
                <>
                  <Link href="/login" className="text-slate-300 hover:text-white">
                    Log in
                  </Link>
                  <Link href="/signup" className="btn-primary">
                    Sign up
                  </Link>
                </>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 pb-10 text-xs text-slate-500">
          CloutMarket is a demo. Virtual points only, no real money, no prizes. Not affiliated with any creator or platform mentioned.
        </footer>
      </body>
    </html>
  );
}
