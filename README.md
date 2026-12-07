# CloutMarket

A working demo of a **play-money** prediction market (Polymarket-style central limit order book) about internet culture:
creators, YouTube/TikTok milestones, streamers, esports and viral trends.

> 🎮 Points are virtual, have **no cash value**, and cannot be bought, sold, transferred or withdrawn. All seeded data is marked **SAMPLE**.

## Run it

```bash
npm install
npm run dev        # → http://localhost:3100
```

`npm run dev` creates the SQLite database (`prisma/dev.db`) and seeds it on first run. Requires Node 20+.

| Account | Password | |
|---|---|---|
| `alice`, `bob`, `carol`, `dave`, `erin`, `frank` | `demo1234` | demo traders, 1,000 pts each (`dave` is the subject of the insider-sensitive market) |
| `admin` | `admin1234` | admin panel at `/admin` |

Other commands:

| Command | What |
|---|---|
| `npm test` | Vitest unit tests for the matching engine and ledger |
| `npm run typecheck` | TypeScript check |
| `npm run db:reset` | wipe and re-seed the database |
| `npm run bot` | run the market-maker bot as a separate process (`-- --once` for one pass) |
| `npx tsx scripts/check.ts` | print the database-wide ledger conservation check |

Environment (`.env`): `DATABASE_URL`, `DISPUTE_WINDOW_MINUTES` (default 60), `MM_BOT=off` to disable the bot,
`BOT_INTERVAL_SECONDS` (default 20), `YOUTUBE_API_KEY` (optional, enables the YouTube resolution-source stub).
To move to Postgres, change `provider` in `prisma/schema.prisma` and `DATABASE_URL`.

## Architecture

```
src/engine/        pure TypeScript, no framework imports — matching engine, ledger, book helpers (+ Vitest tests)
src/server/        Prisma access: load a market snapshot → run one engine op → persist the diff, in one DB transaction
                   auth (username + password, session cookie), queries, market-maker bot, resolution sources
src/app/           Next.js App Router pages + server actions
prisma/            schema + seed (the seed drives the real engine with a simulated clock)
docs/DESIGN.md     data model and engine specification
```

Every write goes through `withExchange()` (`src/server/snapshot.ts`): it takes a process-wide lock, opens a Prisma
transaction, loads the market (open orders, positions and the accounts involved) into an in-memory `ExchangeState`,
runs the engine, and writes back only dirty rows plus the new ledger entries, trades and P&L events. If the engine throws,
nothing is written. A background loop (`src/instrumentation.ts`) closes expired markets and runs the bot.

## How matching, minting and merging work

**Units.** Prices are integer cents 1–99 (tick 0.01 point). Money is integer *millipoints* (1 pt = 1,000 mp), so there is
no floating point anywhere in the money path. A winning share redeems for 1.00 pt; a losing share for 0.
Price = implied probability.

**One book.** Every order is mapped onto a single YES book:

| Order | Shows as | at YES price |
|---|---|---|
| Buy YES @ p | bid | p |
| Sell NO @ q | bid | 100 − q |
| Sell YES @ p | ask | p |
| Buy NO @ q | ask | 100 − q |

Bids are sorted high→low and asks low→high, ties broken by arrival (`seq`) — **price-time priority**. An incoming order
matches while it crosses; each fill executes at the **resting (maker) order's price**.

**Three kinds of match** (plus the NO mirror of the first):

1. **Buy YES vs Sell YES → transfer.** Buyer pays `p` per share to the seller, YES shares change hands.
2. **Buy YES @ p vs Buy NO @ ≥ 1−p → mint.** Nobody owns shares yet, so a new YES+NO pair is created:
   the YES buyer pays `p`, the NO buyer pays `1−p`, and the market's collateral account receives exactly 1.00 pt per pair.
3. **Sell YES vs Sell NO → merge.** Both sides own shares; a pair is burned, 1.00 pt leaves collateral,
   the YES seller gets `p`, the NO seller `1−p`.

(Buy NO vs Sell NO is a NO transfer.) A user who holds both YES and NO in one market can also **merge their own pairs**
directly (button in the position box): each pair is burned and pays 1.00 pt from collateral immediately. Because pairs are only ever created or destroyed whole, for every market
`Σ YES shares = Σ NO shares = collateral / 1.00` — and the collateral always covers the payout.

**Orders.** Limit buys reserve `qty × price` plus a fee cap (available → locked); once the order rests the lock is trimmed to
exactly `remaining × price`. Sells lock shares, and you can only sell shares you hold. Market orders are immediate-or-cancel
(the unfilled rest is cancelled) and market buys stop at what you can afford. Cancelling releases the lock. If you would
match your own resting order, that resting order is cancelled (self-trade prevention).

**Fees.** Takers pay `fee = 2 × rate × shares × p × (1 − p)` (default rate 1% → exactly 1% of notional at 50¢, ~0 near 1¢/99¢).
Makers pay nothing. Fees go to the `platform:fees` account. Configurable per market (`feeBps`).

**Ledger.** Every balance change is a balanced double-entry transaction over the accounts
`user:<id>:available`, `user:<id>:locked`, `market:<id>:collateral`, `platform:fees` and `system:issuance`.
Invariant (unit-tested, and shown live on `/admin`):

```
Σ available + Σ locked + platform fees + Σ collateral  ==  total ever granted  (= −system:issuance)
```

Only explicit grants touch issuance: sign-up bonus, daily claim (100 pts / 24 h), admin balance adjustments, bot funding,
and the cancellation subsidy/surplus below.

**Resolution.** Trading stops at the close date (or when the admin closes/pauses). The admin proposes YES, NO or CANCELLED;
a dispute window (default 1 h) lets users flag it; then the admin finalizes (or re-proposes). On YES/NO every winning share
pays 1.00 from collateral (which ends at exactly 0). On CANCELLED, current holders are refunded their cost basis; because
shares trade at different prices, Σ cost basis ≠ collateral, so the difference is booked as an explicit `cancel_subsidy`
or `cancel_surplus` issuance transaction. Resolution sources implement `ResolutionSource` (`src/server/resolution.ts`):
`manual` and a `youtube_subscribers` stub that can *suggest* an outcome from the YouTube Data API.

**Market-maker bot.** `mm-bot` keeps two bids and two asks (±1¢ and ±3¢ around the last price) in every open market and only
re-quotes when the price moved or its orders were mostly filled. Toggle it on `/admin`, or set `MM_BOT=off`.

## Features

* **Markets list:** category chips, search, active/resolved filter, sorting (trending, closing soon, newest, toss-ups, most likely),
  YES %, 24h change, 24h volume, close date. Auto-refreshes every 20 s (toggle "Live").
* **Market page:** interactive price chart (1D / 1W / 1M / All, hover crosshair), unified order book with depth, recent trades,
  stats (last trade, 24h and total volume, traders), rules and source, related markets, live refresh every 10 s.
  On phones the trade panel comes right after the headline.
* **Trade panel:** Buy/Sell × YES/NO, market or limit, size chips and **Max** (what you can afford / hold), preview of fills,
  average price, price impact, fee, total cost, payout and return %, explicit confirm step.
* **Portfolio:** positions with avg price, mark, value and unrealized P&L; open orders (cancel); resolved history; full trade history
  (taker/maker, price, fee).
* **Wallet:** balance, reserved points, daily 100-point claim, ledger grouped by transaction with paging.
* **Leaderboard:** all-time and weekly profit. **Admin:** markets (create/edit/pause/close/propose/finalize/cancel), disputes,
  resolution-source check, user balance adjustments and bans, bot on/off, live invariant check.

## Safety features

* Play-money banner on every page; points cannot be bought or withdrawn.
* 18+ confirmation checkbox at sign-up.
* Insider-sensitive markets: listed subject/creator accounts are blocked from trading them (enforced in the engine).
* Admin can pause markets and ban users (bans cancel the user's open orders).
* Login throttling (8 failed attempts per username or IP per 15 min), sign-up throttling per IP, post-login redirects limited to
  same-site paths, sessions stored as SHA-256 hashes of random tokens in http-only cookies.
* Dependencies: `npm audit` reports 0 vulnerabilities (vulnerable transitive packages are pinned via `overrides` in package.json).

## Known limits (demo)

* Single process: writes are serialized by an in-process lock (fine for SQLite; use row locks or a queue for multi-instance Postgres).
* Leaderboard "this week" counts profit *realized* in the last 7 days; all-time adds unrealized P&L at the current mid price.

## Deploy (Render or Railway)

Hosted platforms don't keep a local SQLite file, so production uses **PostgreSQL**. `npm run build:prod` switches the Prisma
provider to `postgresql` (`scripts/use-postgres.mjs`) and builds; `npm run start:prod` creates/updates the tables, seeds the
SAMPLE data on first boot, and starts Next.js on `$PORT`. Verified locally against Postgres (seed, bot, invariant check, pages).

Environment variables:

| Variable | |
|---|---|
| `DATABASE_URL` | Postgres connection string (provided by the host's database add-on) |
| `ADMIN_PASSWORD` | password for the `admin` account. If unset in production, a random one is generated and printed **once** in the first boot log |
| `DISPUTE_WINDOW_MINUTES`, `BOT_INTERVAL_SECONDS`, `MM_BOT=off`, `YOUTUBE_API_KEY` | optional |

**Render (free tier):** push this folder to a GitHub repo, then Render → *New* → *Blueprint* → choose the repo.
`render.yaml` creates the web service and a free Postgres, and generates `ADMIN_PASSWORD` (see *Environment* in the dashboard).
Free web services sleep after ~15 min idle (first request wakes them in ~1 min); Render's free Postgres expires after 30 days.

**Railway:** `npm i -g @railway/cli`, `railway login`, `railway init`, `railway add --database postgres`, then in the service
settings set `DATABASE_URL=${{Postgres.DATABASE_URL}}` and `ADMIN_PASSWORD`, and run `railway up`. `railway.json` sets the
build/start commands and a health check. Generate a public domain under *Settings → Networking*.

The demo trader accounts (`alice` … `frank` / `demo1234`) also exist in production so visitors can try trading; they are play-money
SAMPLE accounts. The app keeps writes in one process (in-memory lock), so run a **single instance**.
