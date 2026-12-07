import Link from 'next/link';
import { signupAction } from '@/app/actions';
import { ActionForm, Submit } from '@/components/Forms';

export default function SignupPage() {
  return (
    <div className="mx-auto max-w-sm space-y-4 pt-6">
      <h1 className="text-2xl font-bold">Create an account</h1>
      <ActionForm action={signupAction} className="card space-y-3 p-5">
        <label className="block">
          <span className="label">Username</span>
          <input name="username" className="input" placeholder="lowercase, 3–20 chars" autoComplete="username" required />
        </label>
        <label className="block">
          <span className="label">Display name</span>
          <input name="displayName" className="input" placeholder="optional" />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input name="password" type="password" className="input" minLength={8} autoComplete="new-password" required />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="adult" className="mt-1" required />
          <span>I confirm I am 18 or older and understand points are play money with no cash value.</span>
        </label>
        <Submit className="btn-primary w-full">Sign up · get 1,000 points</Submit>
      </ActionForm>
      <p className="text-sm text-slate-400">
        Already have an account? <Link href="/login" className="text-indigo-300">Log in</Link>
      </p>
    </div>
  );
}
