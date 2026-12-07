import { PrismaClient } from '@prisma/client';

// One client (one connection pool) per process — also across Next.js bundles (instrumentation, routes, actions),
// which matters on small hosted Postgres plans with low connection limits.
const g = globalThis as unknown as { __prisma?: PrismaClient };
export const prisma = (g.__prisma ??= new PrismaClient());

export type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;
