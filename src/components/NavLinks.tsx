'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function NavLinks({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname();
  const links: Array<[string, string]> = [
    ['/', 'Markets'],
    ['/portfolio', 'Portfolio'],
    ['/leaderboard', 'Leaderboard'],
    ['/wallet', 'Wallet'],
  ];
  if (isAdmin) links.push(['/admin', 'Admin']);
  return (
    <>
      {links.map(([href, label]) => {
        const active = href === '/' ? path === '/' || path.startsWith('/market/') : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-md px-2.5 py-1.5 whitespace-nowrap ${
              active ? 'bg-white/10 text-white' : href === '/admin' ? 'text-amber-300 hover:bg-white/5' : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            {label}
          </Link>
        );
      })}
    </>
  );
}
