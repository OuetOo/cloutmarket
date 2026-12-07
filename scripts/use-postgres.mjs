// Switches the Prisma schema from SQLite (local dev) to PostgreSQL (production hosts such as Render/Railway).
// Prisma can't read the provider from an env var, so the deploy build rewrites this one line.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../prisma/schema.prisma', import.meta.url);
const src = readFileSync(file, 'utf8');
const out = src.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"');
if (out === src && !src.includes('provider = "postgresql"')) throw new Error('could not find the sqlite provider line');
writeFileSync(file, out);
console.log('[use-postgres] prisma/schema.prisma now targets PostgreSQL');
