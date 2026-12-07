// Run the market-maker bot outside the web server: `npm run bot` (loops) or `npm run bot -- --once`.
import { backgroundTick } from '../src/server/bot';

const once = process.argv.includes('--once');
const intervalMs = Number(process.env.BOT_INTERVAL_SECONDS ?? 20) * 1000;

async function main() {
  do {
    await backgroundTick();
    console.log(`[bot] tick ${new Date().toISOString()}`);
    if (!once) await new Promise((r) => setTimeout(r, intervalMs));
  } while (!once);
}
main().then(() => process.exit(0), (e) => (console.error(e), process.exit(1)));
