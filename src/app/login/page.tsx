import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginAction } from '@/app/actions';
import { currentUser, safeNext } from '@/server/auth';
import { ActionForm, Submit } from '@/components/Forms';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (await currentUser()) redirect(next);
  return (
    <div className="mx-auto max-w-sm space-y-4 pt-6">
      <h1 className="text-2xl font-bold">Log in</h1>
      <ActionForm action={loginAction} className="card space-y-3 p-5">
        <input type="hidden" name="next" value={next} />
        <label className="block">
          <span className="label">Username</span>
          <input name="username" className="input" autoComplete="username" autoFocus required />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input name="password" type="password" className="input" autoComplete="current-password" required />
        </label>
        <Submit className="btn-primary w-full">Log in</Submit>
      </ActionForm>
      <p className="text-sm text-slate-400">
        No account? <Link href="/signup" className="text-indigo-300">Sign up</Link> and get 1,000 play points.
      </p>
      <p className="rounded-lg bg-white/5 p-3 text-xs text-slate-400">
        SAMPLE accounts: <code>alice</code>, <code>bob</code>, <code>carol</code>, <code>dave</code>, <code>erin</code>, <code>frank</code> (password{' '}
        <code>demo1234</code>)
        {process.env.NODE_ENV !== 'production' && (
          <>
            , admin: <code>admin</code> / <code>admin1234</code>
          </>
        )}
        .
      </p>
    </div>
  );
}
