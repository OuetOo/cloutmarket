import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from './db';

const COOKIE = 'cm_session';
const TTL_MS = 30 * 24 * 3600 * 1000;
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export async function createSession(userId: string) {
  await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const token = randomBytes(32).toString('hex');
  await prisma.session.create({ data: { id: hashToken(token), userId, expiresAt: new Date(Date.now() + TTL_MS) } });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: TTL_MS / 1000,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: hashToken(token) } });
  jar.delete(COOKIE);
}

export async function currentUser() {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const s = await prisma.session.findUnique({ where: { id: hashToken(token) }, include: { user: true } });
  if (!s || s.expiresAt.getTime() < Date.now()) return null;
  return s.user;
}

/** Only same-site relative paths are allowed as post-login targets (no open redirects). */
export const safeNext = (next: string | null | undefined) => (next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : '/');

export async function requireUser(next?: string) {
  const u = await currentUser();
  if (!u) redirect(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  return u;
}

// Simple in-memory throttle for password guessing: 8 failures per username or IP per 15 minutes.
const FAIL_WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 8;
const g = globalThis as unknown as { __cmFails?: Map<string, number[]> };
const fails = (g.__cmFails ??= new Map<string, number[]>());
const recent = (key: string) => (fails.get(key) ?? []).filter((t) => t > Date.now() - FAIL_WINDOW_MS);
export function isThrottled(keys: string[]) {
  return keys.some((k) => recent(k).length >= MAX_FAILS);
}
export function recordFailure(keys: string[]) {
  for (const k of keys) fails.set(k, [...recent(k), Date.now()]);
}
export function clearFailures(keys: string[]) {
  for (const k of keys) fails.delete(k);
}

export async function requireAdmin() {
  const u = await requireUser('/admin');
  if (!u.isAdmin) redirect('/');
  return u;
}
