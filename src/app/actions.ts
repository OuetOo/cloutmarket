'use server';

import { EngineError, MP_PER_POINT, type OrderType, type Outcome, type Resolution, type Side } from '@/engine';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  clearFailures,
  createSession,
  currentUser,
  destroySession,
  hashPassword,
  isThrottled,
  recordFailure,
  requireAdmin,
  requireUser,
  safeNext,
  verifyPassword,
} from '@/server/auth';
import { headers } from 'next/headers';
import { prisma } from '@/server/db';
import { runBotOnce } from '@/server/bot';
import { sourceFor } from '@/server/resolution';
import * as svc from '@/server/service';

export type ActionResult = { ok: boolean; error?: string; message?: string };

const fail = (e: unknown): ActionResult => {
  if (e instanceof EngineError) return { ok: false, error: e.message };
  console.error(e);
  return { ok: false, error: e instanceof Error ? e.message : 'something went wrong' };
};
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

// ───────────── auth ─────────────

async function clientIp() {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'local').trim();
}

export async function loginAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const username = str(f, 'username').toLowerCase();
  const keys = [`u:${username}`, `ip:${await clientIp()}`];
  if (isThrottled(keys)) return { ok: false, error: 'too many failed attempts — try again in 15 minutes' };
  const u = await prisma.user.findUnique({ where: { username } });
  if (!u || u.isBot || !(await verifyPassword(str(f, 'password'), u.passwordHash))) {
    recordFailure(keys);
    return { ok: false, error: 'wrong username or password' };
  }
  if (u.isBanned) return { ok: false, error: 'this account is banned' };
  clearFailures(keys);
  await createSession(u.id);
  redirect(safeNext(str(f, 'next')));
}

export async function signupAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const username = str(f, 'username').toLowerCase();
  const password = str(f, 'password');
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return { ok: false, error: 'username: 3–20 lowercase letters, digits or _' };
  if (password.length < 8) return { ok: false, error: 'password must be at least 8 characters' };
  if (f.get('adult') !== 'on') return { ok: false, error: 'you must confirm you are 18 or older' };
  const ipKey = [`signup:${await clientIp()}`];
  if (isThrottled(ipKey)) return { ok: false, error: 'too many sign-ups from this network — try again later' };
  if (await prisma.user.findUnique({ where: { username } })) return { ok: false, error: 'username taken' };
  recordFailure(ipKey); // counts sign-ups per IP (max 8 / 15 min)
  const u = await prisma.user.create({
    data: { username, displayName: str(f, 'displayName') || username, passwordHash: await hashPassword(password), ageConfirmedAt: new Date() },
  });
  await svc.grant(u.id, svc.SIGNUP_BONUS, 'signup_bonus');
  await createSession(u.id);
  redirect('/');
}

export async function logoutAction() {
  await destroySession();
  redirect('/');
}

// ───────────── trading ─────────────

export async function placeOrderAction(input: {
  marketId: string;
  outcome: Outcome;
  side: Side;
  type: OrderType;
  price?: number;
  qty: number;
}): Promise<ActionResult> {
  const u = await currentUser();
  if (!u) return { ok: false, error: 'log in to trade' };
  try {
    const { order, trades } = await svc.placeOrder({ ...input, userId: u.id });
    const filled = order.qty - order.remaining;
    revalidatePath('/', 'layout');
    const verb = input.side === 'BUY' ? 'Bought' : 'Sold';
    let message = filled ? `${verb} ${filled} ${input.outcome} in ${trades.length} fill${trades.length === 1 ? '' : 's'}.` : 'No immediate fill.';
    if (order.status === 'OPEN') message += ` ${order.remaining} resting on the book.`;
    else if (order.status === 'CANCELLED' && order.remaining) message += ` ${order.remaining} unfilled (cancelled).`;
    return { ok: true, message };
  } catch (e) {
    return fail(e);
  }
}

export async function cancelOrderAction(f: FormData) {
  const u = await requireUser();
  try {
    await svc.cancelOrder(str(f, 'orderId'), u.isAdmin && f.get('asAdmin') ? null : u.id);
  } catch (e) {
    console.error(e);
  }
  revalidatePath('/', 'layout');
}

export async function claimDailyAction(): Promise<ActionResult> {
  const u = await requireUser();
  try {
    await svc.claimDaily(u.id);
    revalidatePath('/', 'layout');
    return { ok: true, message: 'Claimed 100 points.' };
  } catch (e) {
    return fail(e);
  }
}

export async function flagDisputeAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const u = await currentUser();
  if (!u) return { ok: false, error: 'log in to flag' };
  try {
    await svc.flagDispute(str(f, 'marketId'), u.id, str(f, 'reason') || 'no reason given');
    revalidatePath('/', 'layout');
    return { ok: true, message: 'Thanks — the admin will review your flag before finalizing.' };
  } catch (e) {
    return fail(e);
  }
}

// ───────────── admin ─────────────

async function marketData(f: FormData) {
  const restricted = str(f, 'restrictedUsernames')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const users = restricted.length ? await prisma.user.findMany({ where: { username: { in: restricted } }, select: { id: true } }) : [];
  const rawClose = str(f, 'closeAt');
  const closeAt = new Date(/(Z|[+-]\d\d:\d\d)$/.test(rawClose) ? rawClose : `${rawClose}Z`); // form value is UTC
  if (Number.isNaN(closeAt.getTime())) throw new EngineError('BAD_DATE', 'invalid close date');
  const sourceConfig = str(f, 'sourceConfig') || '{}';
  JSON.parse(sourceConfig); // validate
  const feeBps = Number(str(f, 'feeBps') || 100);
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 1000) throw new EngineError('BAD_FEE', 'fee must be 0–1000 bps');
  return {
    question: str(f, 'question'),
    description: str(f, 'description'),
    rules: str(f, 'rules'),
    sourceUrl: str(f, 'sourceUrl'),
    sourceType: str(f, 'sourceType') || 'manual',
    sourceConfig,
    category: str(f, 'category') || 'Viral',
    closeAt,
    feeBps,
    insiderSensitive: f.get('insiderSensitive') === 'on',
    restrictedUserIds: JSON.stringify(users.map((u) => u.id)),
  };
}

export async function saveMarketAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  await requireAdmin();
  try {
    const data = await marketData(f);
    if (!data.question || !data.rules) return { ok: false, error: 'question and rules are required' };
    const id = str(f, 'id');
    if (id) {
      // a fee change only affects future trades
      await prisma.market.update({ where: { id }, data });
    } else {
      const base = data.question.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      let slug = base || 'market';
      for (let i = 2; await prisma.market.findUnique({ where: { slug } }); i++) slug = `${base}-${i}`;
      await prisma.market.create({ data: { ...data, slug } });
    }
    revalidatePath('/', 'layout');
  } catch (e) {
    return fail(e);
  }
  redirect('/admin');
}

export async function adminMarketAction(f: FormData) {
  await requireAdmin();
  const id = str(f, 'id');
  const op = str(f, 'op');
  let res: ActionResult = { ok: true };
  try {
    if (op === 'pause') await svc.setPaused(id, true);
    else if (op === 'resume') await svc.setPaused(id, false);
    else if (op === 'close') await svc.closeMarket(id);
    else if (op === 'propose') await svc.proposeResolution(id, str(f, 'outcome') as Resolution);
    else if (op === 'finalize') await svc.finalizeResolution(id, { force: f.get('force') === 'on' });
  } catch (e) {
    res = fail(e);
  }
  revalidatePath('/', 'layout');
  redirect(`/admin/markets/${id}${res.ok ? '' : `?error=${encodeURIComponent(res.error ?? '')}`}`);
}

export async function checkSourceAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  await requireAdmin();
  try {
    const m = await prisma.market.findUniqueOrThrow({ where: { id: str(f, 'id') } });
    const r = await sourceFor(m.sourceType).check(m);
    return { ok: true, message: `${r.suggestedOutcome ? `Suggested: ${r.suggestedOutcome}. ` : 'No suggestion. '}${r.evidence}` };
  } catch (e) {
    return fail(e);
  }
}

export async function adminUserAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = str(f, 'id');
  try {
    const op = str(f, 'op');
    if (op === 'adjust') {
      const pts = Number(str(f, 'points'));
      if (!Number.isFinite(pts) || pts === 0) return { ok: false, error: 'enter a non-zero amount' };
      await svc.grant(id, Math.round(pts * MP_PER_POINT), `admin_adjust:${admin.username}`);
    } else if (op === 'ban' || op === 'unban') {
      if (id === admin.id) return { ok: false, error: 'you cannot ban yourself' };
      await prisma.user.update({ where: { id }, data: { isBanned: op === 'ban' } });
      if (op === 'ban') {
        await prisma.session.deleteMany({ where: { userId: id } });
        for (const o of await prisma.order.findMany({ where: { userId: id, status: 'OPEN' } })) await svc.cancelOrder(o.id, null);
      }
    }
    revalidatePath('/', 'layout');
    return { ok: true, message: 'done' };
  } catch (e) {
    return fail(e);
  }
}

export async function botAction(f: FormData) {
  await requireAdmin();
  const op = str(f, 'op');
  if (op === 'run') await runBotOnce();
  else await prisma.setting.upsert({ where: { key: 'bot_enabled' }, create: { key: 'bot_enabled', value: op === 'on' ? 'true' : 'false' }, update: { value: op === 'on' ? 'true' : 'false' } });
  revalidatePath('/', 'layout');
}

export async function mergePairsAction(_: ActionResult | null, f: FormData): Promise<ActionResult> {
  const u = await currentUser();
  if (!u) return { ok: false, error: 'log in first' };
  try {
    const n = Math.floor(Number(str(f, 'qty')));
    const payout = await svc.mergePairs(u.id, str(f, 'marketId'), n);
    revalidatePath('/', 'layout');
    return { ok: true, message: `Merged ${n} pair${n === 1 ? '' : 's'} → +${payout / MP_PER_POINT} pts` };
  } catch (e) {
    return fail(e);
  }
}
