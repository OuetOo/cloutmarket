import type { Market } from '@prisma/client';
import { saveMarketAction } from '@/app/actions';
import { ActionForm, Submit } from './Forms';

const CATEGORIES = ['YouTube', 'TikTok', 'Streamers', 'Esports', 'Creators', 'Viral'];

export function MarketForm({ market, restrictedUsernames = '' }: { market?: Market; restrictedUsernames?: string }) {
  return (
    <ActionForm action={saveMarketAction} className="card grid gap-3 p-5 md:grid-cols-2">
      {market && <input type="hidden" name="id" value={market.id} />}
      <label className="md:col-span-2">
        <span className="label">Question (YES/NO)</span>
        <input name="question" className="input" defaultValue={market?.question} required />
      </label>
      <label className="md:col-span-2">
        <span className="label">Description</span>
        <textarea name="description" className="input" rows={2} defaultValue={market?.description} />
      </label>
      <label className="md:col-span-2">
        <span className="label">Exact resolution rules</span>
        <textarea name="rules" className="input" rows={4} defaultValue={market?.rules} required />
      </label>
      <label>
        <span className="label">Resolution source URL</span>
        <input name="sourceUrl" type="url" className="input" defaultValue={market?.sourceUrl} required />
      </label>
      <label>
        <span className="label">Category</span>
        <select name="category" className="input" defaultValue={market?.category ?? 'YouTube'}>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">Close date (UTC)</span>
        <input name="closeAt" type="datetime-local" className="input" defaultValue={market?.closeAt.toISOString().slice(0, 16)} required />
      </label>
      <label>
        <span className="label">Taker fee (bps, 100 = 1% at 50¢)</span>
        <input name="feeBps" type="number" min={0} max={1000} className="input" defaultValue={market?.feeBps ?? 100} />
      </label>
      <label>
        <span className="label">Resolution source type</span>
        <select name="sourceType" className="input" defaultValue={market?.sourceType ?? 'manual'}>
          <option value="manual">manual</option>
          <option value="youtube_subscribers">youtube_subscribers (stub)</option>
        </select>
      </label>
      <label>
        <span className="label">Source config (JSON)</span>
        <input name="sourceConfig" className="input font-mono" defaultValue={market?.sourceConfig ?? '{}'} placeholder='{"channelId":"UC…","threshold":1000000}' />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="insiderSensitive" defaultChecked={market?.insiderSensitive} />
        Insider-sensitive (subject/creator accounts below can’t trade)
      </label>
      <label>
        <span className="label">Restricted usernames (comma-separated)</span>
        <input name="restrictedUsernames" className="input" defaultValue={restrictedUsernames} />
      </label>
      <div className="md:col-span-2">
        <Submit>{market ? 'Save changes' : 'Create market'}</Submit>
      </div>
    </ActionForm>
  );
}
