// Simple market-maker bot: keeps two bids and two asks around the last price in every open market.
// Turn off with MM_BOT=off in .env, or from the admin page (Setting "bot_enabled").
import { MP_PER_POINT, toYesPrice } from '@/engine';
import { prisma } from './db';
import { withExchange } from './snapshot';
import { sweepExpired } from './service';

export const BOT_USERNAME = 'mm-bot';
const LADDER = [
  { offset: 1, qty: 25 },
  { offset: 3, qty: 40 },
];
const TOPUP_BELOW = 2_000 * MP_PER_POINT;
const TOPUP_AMOUNT = 10_000 * MP_PER_POINT;

export async function botEnabled() {
  if (process.env.MM_BOT === 'off') return false;
  const s = await prisma.setting.findUnique({ where: { key: 'bot_enabled' } });
  return s?.value !== 'false';
}

/** Desired YES-book quotes for a given center price. */
export function desiredQuotes(center: number) {
  const c = Math.min(96, Math.max(4, center));
  const out: Array<{ outcome: 'YES' | 'NO'; price: number; qty: number }> = [];
  for (const { offset, qty } of LADDER) {
    const bid = c - offset;
    const ask = c + offset;
    if (bid >= 1) out.push({ outcome: 'YES', price: bid, qty }); // BUY YES = YES bid
    if (ask <= 99) out.push({ outcome: 'NO', price: 100 - ask, qty }); // BUY NO = YES ask
  }
  return out;
}

export async function runBotOnce(): Promise<{ markets: number; requoted: number }> {
  const bot = await prisma.user.findUnique({ where: { username: BOT_USERNAME } });
  if (!bot || bot.isBanned) return { markets: 0, requoted: 0 };
  if (bot.available < TOPUP_BELOW) await withExchange(null, [bot.id], (ex) => ex.grant(bot.id, TOPUP_AMOUNT, 'bot_topup'));

  const markets = await prisma.market.findMany({ where: { status: 'OPEN', closeAt: { gt: new Date() } } });
  let requoted = 0;
  for (const m of markets) {
    const mine = await prisma.order.findMany({ where: { marketId: m.id, userId: bot.id, status: 'OPEN' } });
    const want = desiredQuotes(m.lastPrice ?? 50);
    const same =
      mine.length === want.length &&
      want.every((w) =>
        mine.some((o) => o.side === 'BUY' && o.outcome === w.outcome && o.price === w.price && o.remaining * 2 >= w.qty),
      );
    if (same) continue;
    requoted++;
    await withExchange(m.id, [bot.id], (ex) => {
      for (const o of mine) if (ex.s.orders.get(o.id)?.status === 'OPEN') ex.cancelOrder(o.id, bot.id, 'bot_requote');
      for (const w of want) {
        try {
          ex.placeOrder({ userId: bot.id, marketId: m.id, outcome: w.outcome, side: 'BUY', type: 'LIMIT', price: w.price, qty: w.qty });
        } catch {
          // not enough points etc. — skip this quote
        }
      }
    });
  }
  return { markets: markets.length, requoted };
}

export async function backgroundTick() {
  await sweepExpired();
  if (await botEnabled()) await runBotOnce();
}

export { toYesPrice };
