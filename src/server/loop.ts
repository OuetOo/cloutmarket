// Background loop: close expired markets + run the market-maker bot. Started from instrumentation.ts.
import { backgroundTick } from './bot';

export function startLoop() {
  const g = globalThis as unknown as { __cmLoop?: boolean };
  if (g.__cmLoop) return;
  g.__cmLoop = true;
  const intervalMs = Number(process.env.BOT_INTERVAL_SECONDS ?? 20) * 1000;
  const tick = () =>
    backgroundTick().catch((e) => console.error('[cloutmarket] background tick failed:', e instanceof Error ? e.message : e));
  setTimeout(tick, 3000);
  setInterval(tick, intervalMs);
}
