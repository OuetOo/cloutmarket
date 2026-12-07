'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { claimDailyAction, flagDisputeAction, mergePairsAction, type ActionResult } from '@/app/actions';

export function Submit({ children, className = 'btn-primary' }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending}>
      {pending ? '…' : children}
    </button>
  );
}

export function Msg({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  return <p className={`text-sm ${state.ok ? 'text-yes' : 'text-no'}`}>{state.ok ? state.message : state.error}</p>;
}

/** Generic form bound to a (prevState, formData) server action. */
export function ActionForm({
  action,
  children,
  className,
}: {
  action: (s: ActionResult | null, f: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      <Msg state={state} />
    </form>
  );
}

export function ClaimButton({ canClaim, nextAt }: { canClaim: boolean; nextAt: number | null }) {
  const [state, formAction] = useActionState(async () => claimDailyAction(), null);
  return (
    <form action={formAction} className="space-y-2">
      <Submit className="btn-yes">{canClaim ? 'Claim 100 free points' : 'Claimed today'}</Submit>
      {!canClaim && nextAt && !state && (
        <p className="text-xs text-slate-500" suppressHydrationWarning>Next claim after {new Date(nextAt).toLocaleString('en-US')}</p>
      )}
      <Msg state={state} />
    </form>
  );
}

export function DisputeForm({ marketId }: { marketId: string }) {
  return (
    <ActionForm action={flagDisputeAction} className="space-y-2">
      <input type="hidden" name="marketId" value={marketId} />
      <textarea name="reason" className="input" rows={2} placeholder="Why is the proposed outcome wrong? Link evidence." />
      <Submit className="btn-ghost">Flag this resolution</Submit>
    </ActionForm>
  );
}

export function MergePairsForm({ marketId, max }: { marketId: string; max: number }) {
  return (
    <ActionForm action={mergePairsAction} className="space-y-2 rounded-lg bg-ink p-3">
      <p className="text-xs text-slate-400">
        You hold both sides. Merging 1 YES + 1 NO returns 1.00 pt per pair right away, whatever the outcome.
      </p>
      <input type="hidden" name="marketId" value={marketId} />
      <div className="flex gap-2">
        <input name="qty" type="number" min={1} max={max} defaultValue={max} className="input w-24 tabular" />
        <Submit className="btn-ghost flex-1">Merge pairs (max {max})</Submit>
      </div>
    </ActionForm>
  );
}
