import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-5xl font-black text-indigo-400">404</p>
      <h1 className="mt-2 text-xl font-bold">This market doesn’t exist (yet)</h1>
      <p className="mt-1 text-sm text-slate-400">It may have been renamed, or the link is wrong.</p>
      <Link href="/" className="btn-primary mt-6">
        Browse markets
      </Link>
    </div>
  );
}
