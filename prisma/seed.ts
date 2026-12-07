// Seeds SAMPLE data: demo users, 15 internet-culture markets and ~10 days of simulated trading
// produced by the real matching engine (so charts, books and the ledger are consistent).
//   npx tsx prisma/seed.ts            → seed (fails if data exists; use npm run db:reset)
//   npx tsx prisma/seed.ts --if-empty → no-op when users already exist (used by `npm run dev`)
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { emptyState, EngineError, Exchange, MP_PER_POINT, posKey, type Market, type Outcome } from '../src/engine';
import { persist } from '../src/server/snapshot';

const prisma = new PrismaClient();
const DAY = 24 * 3600 * 1000;
const NOW = Date.now();

type SeedMarket = {
  slug: string;
  question: string;
  description: string;
  rules: string;
  sourceUrl: string;
  category: string;
  closeAt: string;
  start: number; // starting YES price (cents)
  sourceType?: string;
  sourceConfig?: Record<string, unknown>;
  insiderFor?: string; // username that may not trade it
  final?: 'RESOLVED_YES' | 'RESOLVED_NO' | 'PROPOSED_NO';
};

const MARKETS: SeedMarket[] = [
  {
    slug: 'mrbeast-500m-subs-mid-2027',
    question: "Will MrBeast's main YouTube channel reach 500M subscribers before July 1, 2027?",
    description: 'Tracks the subscriber count of the main "MrBeast" YouTube channel.',
    rules:
      'Resolves YES if the channel\'s public subscriber count shown on YouTube is 500,000,000 or more at any time before 2027-07-01 00:00 UTC. Rounded counts shown by YouTube are accepted. Otherwise resolves NO.',
    sourceUrl: 'https://www.youtube.com/@MrBeast',
    category: 'YouTube',
    closeAt: '2027-07-01T00:00:00Z',
    start: 58,
    sourceType: 'youtube_subscribers',
    sourceConfig: { channelId: 'UCX6OQ3DkcsbYNE6H8uQQuVA', threshold: 500_000_000 },
  },
  {
    slug: 'pewdiepie-upload-q1-2027',
    question: 'Will PewDiePie upload a new long-form video to his main channel before April 1, 2027?',
    description: 'Long-form = a regular upload over 3 minutes, not a Short or a livestream VOD.',
    rules:
      'Resolves YES if a new public video longer than 3:00 appears on the "PewDiePie" YouTube channel between market creation and 2027-04-01 00:00 UTC. Shorts, premieres that are later removed, and community posts do not count.',
    sourceUrl: 'https://www.youtube.com/@PewDiePie/videos',
    category: 'YouTube',
    closeAt: '2027-04-01T00:00:00Z',
    start: 71,
  },
  {
    slug: 'tiktok-1b-views-2027',
    question: 'Will any TikTok posted in 2027 pass 1 billion views before the end of 2027?',
    description: 'A single TikTok video, posted on or after 2027-01-01.',
    rules:
      'Resolves YES if a reputable outlet or the view counter on TikTok shows a single video first posted in 2027 at 1,000,000,000+ views before 2028-01-01 00:00 UTC. Otherwise NO.',
    sourceUrl: 'https://www.tiktok.com/',
    category: 'TikTok',
    closeAt: '2027-12-31T23:59:00Z',
    start: 22,
  },
  {
    slug: 'tiktok-us-app-store-mid-2027',
    question: 'Will TikTok be downloadable from the US Apple App Store on June 30, 2027?',
    description: 'Checks availability, not ownership structure.',
    rules:
      'Resolves YES if the TikTok app (or its official successor app operated for US users) can be installed from the US App Store on 2027-06-30. Resolves NO if it is unavailable for the whole day.',
    sourceUrl: 'https://apps.apple.com/us/app/tiktok/id835599320',
    category: 'TikTok',
    closeAt: '2027-06-30T00:00:00Z',
    start: 84,
  },
  {
    slug: 'twitch-1m-concurrent-2027',
    question: 'Will any single Twitch channel exceed 1,000,000 concurrent viewers in 2027?',
    description: 'Peak concurrent viewers on one channel, co-streams not combined.',
    rules:
      'Resolves YES if TwitchTracker or StreamsCharts records a peak of more than 1,000,000 concurrent viewers on a single Twitch channel between 2027-01-01 and 2027-12-31 (UTC). Otherwise NO.',
    sourceUrl: 'https://twitchtracker.com/statistics',
    category: 'Streamers',
    closeAt: '2027-12-31T23:59:00Z',
    start: 35,
  },
  {
    slug: 'kick-100m-streamer-deal-2027',
    question: 'Will a streaming platform deal worth a reported $100M+ be signed with a single streamer in 2027?',
    description: 'Exclusivity or content deals with one creator (Twitch, Kick, YouTube, etc.).',
    rules:
      'Resolves YES if at least two major outlets report a deal of $100,000,000 or more between a streaming platform and one individual streamer, announced in 2027. Otherwise NO.',
    sourceUrl: 'https://www.theverge.com/',
    category: 'Streamers',
    closeAt: '2027-12-31T23:59:00Z',
    start: 27,
  },
  {
    slug: 'lck-worlds-2027',
    question: 'Will an LCK (Korea) team win the League of Legends 2027 World Championship?',
    description: 'Riot Games\' annual Worlds tournament.',
    rules: 'Resolves YES if the 2027 Worlds champion is a team competing in the LCK in 2027. NO for any other region. CANCELLED if Worlds 2027 is not held.',
    sourceUrl: 'https://lolesports.com/',
    category: 'Esports',
    closeAt: '2027-11-01T00:00:00Z',
    start: 63,
  },
  {
    slug: 'ti-2027-prize-pool-5m',
    question: 'Will The International 2027 (Dota 2) have a total prize pool above $5M?',
    description: 'Total pool including Valve\'s base contribution.',
    rules: 'Resolves YES if the official total prize pool reported on Liquipedia exceeds $5,000,000 USD when the event ends. CANCELLED if TI 2027 is not held.',
    sourceUrl: 'https://liquipedia.net/dota2/The_International',
    category: 'Esports',
    closeAt: '2027-09-15T00:00:00Z',
    start: 31,
  },
  {
    slug: 'sm64-120-star-wr-2027',
    question: 'Will a new Super Mario 64 120-star world record be verified on speedrun.com in 2027?',
    description: 'Any new #1 time in the 120 Star category.',
    rules: 'Resolves YES if speedrun.com\'s Super Mario 64 "120 Star" leaderboard shows a new verified #1 run dated 2027. Otherwise NO.',
    sourceUrl: 'https://www.speedrun.com/sm64',
    category: 'Esports',
    closeAt: '2027-12-31T23:59:00Z',
    start: 44,
  },
  {
    slug: 'spotify-wrapped-before-dec3-2027',
    question: 'Will Spotify Wrapped 2027 launch before December 3, 2027?',
    description: 'The yearly personalized recap that floods every timeline.',
    rules: 'Resolves YES if Spotify Wrapped 2027 is available to users in the US before 2027-12-03 00:00 UTC (per Spotify Newsroom or the app). Otherwise NO.',
    sourceUrl: 'https://newsroom.spotify.com/',
    category: 'Viral',
    closeAt: '2027-12-03T00:00:00Z',
    start: 66,
  },
  {
    slug: 'oxford-woty-2027-internet-slang',
    question: "Will Oxford's Word of the Year 2027 be internet slang?",
    description: 'Think "rizz" or "brain rot".',
    rules:
      'Resolves YES if the Oxford Word of the Year 2027 is a term whose Oxford announcement describes it as originating from, or popularized by, social media / online culture. Otherwise NO.',
    sourceUrl: 'https://languages.oup.com/word-of-the-year/',
    category: 'Viral',
    closeAt: '2027-12-15T00:00:00Z',
    start: 55,
  },
  {
    slug: 'dave-creates-100k-subs',
    question: 'Will @dave_creates (demo creator) reach 100k YouTube subscribers by March 31, 2027?',
    description: 'SAMPLE insider-sensitive market: the demo user "dave" is the subject and cannot trade it.',
    rules: 'Resolves YES if the (fictional) channel @dave_creates shows 100,000+ subscribers before 2027-03-31 00:00 UTC.',
    sourceUrl: 'https://www.youtube.com/',
    category: 'Creators',
    closeAt: '2027-03-31T00:00:00Z',
    start: 40,
    insiderFor: 'dave',
  },
  {
    slug: 'creator-boxing-ppv-2027',
    question: 'Will a creator-vs-creator boxing event sell over 1M pay-per-view buys in 2027?',
    description: 'Both headliners must be primarily known as YouTubers, streamers or TikTokers.',
    rules: 'Resolves YES if a promoter or two major outlets report 1,000,000+ PPV buys for a 2027 event headlined by two internet creators. Otherwise NO.',
    sourceUrl: 'https://www.espn.com/boxing/',
    category: 'Creators',
    closeAt: '2027-12-31T23:59:00Z',
    start: 18,
  },
  {
    slug: 'year-recap-video-10m-week-2026',
    question: 'Will the most-viewed 2026 year-in-review video on YouTube top 10M views in its first week?',
    description: 'SAMPLE already-resolved market (shows payout history).',
    rules: 'Resolved by the admin from the video view counter seven days after upload.',
    sourceUrl: 'https://www.youtube.com/',
    category: 'YouTube',
    closeAt: new Date(NOW - 5 * DAY).toISOString(),
    start: 48,
    final: 'RESOLVED_YES',
  },
  {
    slug: 'twitch-sub-price-change-2026',
    question: 'Will Twitch announce a change to the US Tier 1 sub price before December 6, 2026?',
    description: 'SAMPLE market in its dispute window: the admin proposed NO.',
    rules: 'Resolves YES if Twitch officially announces a new US Tier 1 subscription price before 2026-12-06 00:00 UTC.',
    sourceUrl: 'https://blog.twitch.tv/',
    category: 'Streamers',
    closeAt: new Date(NOW - 1 * DAY).toISOString(),
    start: 30,
    final: 'PROPOSED_NO',
  },
];

const DEMO_USERS = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'];

async function main() {
  const ifEmpty = process.argv.includes('--if-empty');
  if ((await prisma.user.count()) > 0) {
    if (ifEmpty) return console.log('[seed] database already has data — skipping');
    throw new Error('database is not empty; run `npm run db:reset`');
  }
  console.log('[seed] creating SAMPLE data…');

  // users (balances start at 0; points come from explicit ledger grants below)
  const demoHash = await bcrypt.hash('demo1234', 10);
  // Never ship a known admin password on a public deployment.
  const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER || !!process.env.RAILWAY_ENVIRONMENT;
  let adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    adminPassword = isProd ? randomBytes(12).toString('base64url') : 'admin1234';
    if (isProd) console.log(`[seed] ADMIN_PASSWORD not set — generated admin password: ${adminPassword} (shown once; set ADMIN_PASSWORD to choose your own)`);
  }
  const adminHash = await bcrypt.hash(adminPassword, 10);
  const users: Record<string, string> = {};
  for (const u of [...DEMO_USERS, 'admin', 'mm-bot']) {
    const row = await prisma.user.create({
      data: {
        username: u,
        displayName: u === 'mm-bot' ? 'Market Maker Bot' : u[0].toUpperCase() + u.slice(1),
        passwordHash: u === 'admin' ? adminHash : u === 'mm-bot' ? '!' : demoHash,
        isAdmin: u === 'admin',
        isBot: u === 'mm-bot',
        isSample: true,
        ageConfirmedAt: new Date(),
        createdAt: new Date(NOW - 12 * DAY),
      },
    });
    users[u] = row.id;
  }

  const marketIds: Record<string, string> = {};
  for (const m of MARKETS) {
    const row = await prisma.market.create({
      data: {
        slug: m.slug,
        question: m.question,
        description: m.description,
        rules: m.rules,
        sourceUrl: m.sourceUrl,
        sourceType: m.sourceType ?? 'manual',
        sourceConfig: JSON.stringify(m.sourceConfig ?? {}),
        category: m.category,
        closeAt: new Date(m.closeAt),
        insiderSensitive: !!m.insiderFor,
        restrictedUserIds: JSON.stringify(m.insiderFor ? [users[m.insiderFor]] : []),
        isSample: true,
        createdAt: new Date(NOW - 11 * DAY),
      },
    });
    marketIds[m.slug] = row.id;
  }

  // run the real engine over an in-memory state with a simulated clock
  const s = emptyState();
  let clock = NOW - 11 * DAY;
  const ex = new Exchange(s, { now: () => clock, id: randomUUID });
  for (const id of Object.values(users)) s.accounts.set(id, { id, available: 0, locked: 0 });
  for (const u of DEMO_USERS) ex.grant(users[u], 1000 * MP_PER_POINT, 'signup_bonus');
  ex.grant(users.admin, 1000 * MP_PER_POINT, 'signup_bonus');
  ex.grant(users['mm-bot'], 20_000 * MP_PER_POINT, 'bot_funding');

  let seed = 20261207;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

  for (const m of MARKETS) {
    const id = marketIds[m.slug];
    const market: Market = {
      id,
      status: 'OPEN',
      collateral: 0,
      closeAt: new Date(m.closeAt).getTime(),
      feeBps: 100,
      insiderSensitive: !!m.insiderFor,
      restrictedUserIds: m.insiderFor ? [users[m.insiderFor]] : [],
      lastPrice: null,
      resolution: null,
    };
    s.markets.set(id, market);
    const traders = DEMO_USERS.filter((u) => u !== m.insiderFor).map((u) => users[u]);
    const end = Math.min(NOW - 60_000, market.closeAt - DAY);
    const start = end - 10 * DAY;
    const steps = 22 + Math.floor(rnd() * 14);
    let p = m.start;
    for (let i = 0; i < steps; i++) {
      clock = start + Math.floor(((i + rnd()) / steps) * (end - start));
      p = Math.min(95, Math.max(5, p + Math.round((rnd() - 0.5) * 8) + (m.final === 'RESOLVED_YES' ? 1 : 0)));
      const maker = pick(traders);
      const taker = pick(traders.filter((t) => t !== maker));
      const k = 2 + Math.floor(rnd() * 14);
      const holds = (u: string, o: Outcome) => {
        const ps = s.positions.get(posKey(u, id, o));
        return ps ? ps.shares - ps.lockedShares : 0;
      };
      const r = rnd();
      try {
        let made;
        if (r < 0.2 && holds(taker, 'YES') >= k) {
          made = ex.placeOrder({ userId: maker, marketId: id, outcome: 'YES', side: 'BUY', type: 'LIMIT', price: p, qty: k });
          ex.placeOrder({ userId: taker, marketId: id, outcome: 'YES', side: 'SELL', type: 'LIMIT', price: p, qty: k }); // transfer
        } else if (r < 0.3 && holds(maker, 'YES') >= k && holds(taker, 'NO') >= k) {
          made = ex.placeOrder({ userId: maker, marketId: id, outcome: 'YES', side: 'SELL', type: 'LIMIT', price: p, qty: k });
          ex.placeOrder({ userId: taker, marketId: id, outcome: 'NO', side: 'SELL', type: 'LIMIT', price: 100 - p, qty: k }); // merge
        } else if (r < 0.65) {
          made = ex.placeOrder({ userId: maker, marketId: id, outcome: 'NO', side: 'BUY', type: 'LIMIT', price: 100 - p, qty: k });
          ex.placeOrder({ userId: taker, marketId: id, outcome: 'YES', side: 'BUY', type: 'MARKET', qty: k }); // mint
        } else {
          made = ex.placeOrder({ userId: maker, marketId: id, outcome: 'YES', side: 'BUY', type: 'LIMIT', price: p, qty: k });
          ex.placeOrder({ userId: taker, marketId: id, outcome: 'NO', side: 'BUY', type: 'LIMIT', price: 100 - p, qty: k }); // mint
        }
        if (made.order.status === 'OPEN') ex.cancelOrder(made.order.id, null, 'seed_cleanup');
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
      }
    }
    // a few resting user orders so the book is not only the bot
    if (!m.final) {
      clock = NOW - 3600_000;
      const lp = market.lastPrice ?? m.start;
      for (const [o, price] of [
        ['YES', lp - 5],
        ['NO', 100 - (lp + 6)],
      ] as const) {
        if (price < 1 || price > 99) continue;
        try {
          ex.placeOrder({ userId: pick(traders), marketId: id, outcome: o, side: 'BUY', type: 'LIMIT', price, qty: 5 + Math.floor(rnd() * 20) });
        } catch {
          /* ignore */
        }
      }
    }
    if (m.final) {
      clock = market.closeAt;
      ex.closeMarket(id);
      if (m.final === 'RESOLVED_YES') ex.finalize(id, 'YES');
      else ex.setStatus(id, 'PROPOSED');
    }
  }

  const problems = ex.checkInvariants();
  if (problems.length) throw new Error('invariant failure in seed:\n' + problems.join('\n'));

  await prisma.$transaction(
    async (tx) => {
      await persist(tx, s);
      const yr = MARKETS.find((m) => m.final === 'RESOLVED_YES')!;
      await tx.market.update({
        where: { id: marketIds[yr.slug] },
        data: { proposedResolution: 'YES', proposedAt: new Date(NOW - 4 * DAY), disputeEndsAt: new Date(NOW - 4 * DAY + 3600_000), resolvedAt: new Date(NOW - 4 * DAY + 3600_000) },
      });
      const pr = MARKETS.find((m) => m.final === 'PROPOSED_NO')!;
      await tx.market.update({
        where: { id: marketIds[pr.slug] },
        data: { proposedResolution: 'NO', proposedAt: new Date(NOW), disputeEndsAt: new Date(NOW + 60 * 60_000) },
      });
      await tx.setting.upsert({ where: { key: 'bot_enabled' }, create: { key: 'bot_enabled', value: 'true' }, update: {} });
    },
    { timeout: 60_000 },
  );
  console.log(`[seed] ${MARKETS.length} markets, ${s.trades.length} trades, ${s.ledger.length} ledger entries. Invariants OK.`);
  console.log(`[seed] logins: alice/bob/carol/dave/erin/frank → demo1234, admin → ${process.env.ADMIN_PASSWORD || isProd ? '(see above / ADMIN_PASSWORD)' : 'admin1234'}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
