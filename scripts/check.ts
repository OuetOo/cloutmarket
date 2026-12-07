// Prints the database-wide conservation check: `npx tsx scripts/check.ts`
import { checkSystemInvariants } from '../src/server/service';
checkSystemInvariants().then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); });
