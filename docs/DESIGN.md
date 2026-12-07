# CloutMarket — data model & matching-engine design

Play-money binary prediction markets about online culture. Points have **no cash value**.

## 1. Units (all integers, no floats anywhere in money code)

| Quantity | Unit | Example |
|---|---|---|
| Price | cents of a point, integer 1–99 (tick = 1) | `63` = 0.63 = 63 % |
| Shares | whole shares | `10` |
| Points / balances / fees | **millipoints** (mp), 1 point = 1 000 mp | `630` mp = 0.63 pts |

One share at price `p` costs `p × 10` mp. A winning share redeems for 1 000 mp.

## 2. Data model (Prisma / SQLite)

```
User          id, username, passwordHash, isAdmin, isBot, isBanned, isSample,
              available (mp), locked (mp), lastClaimAt, ageConfirmedAt
Session       id (random token), userId, expiresAt
Market        id, slug, question, description, rules, sourceUrl,
              sourceType ("manual" | "youtube_subscribers"), sourceConfig (JSON),
              category, closeAt, status, feeBps, collateral (mp), lastPrice,
              insiderSensitive, restrictedUserIds (JSON),
              proposedResolution, proposedAt, disputeEndsAt, resolution, resolvedAt, isSample
Order         id, seq (global time priority), userId, marketId, outcome YES|NO, side BUY|SELL,
              type LIMIT|MARKET, price (own-outcome cents), qty, remaining,
              lockedFunds (mp still reserved), status OPEN|FILLED|CANCELLED
Position      userId+marketId+outcome (unique), shares, lockedShares, costBasis (mp), realizedPnl (mp)
Trade         marketId, price (YES cents), qty, kind TRANSFER_YES|TRANSFER_NO|MINT|MERGE,
              taker/maker order+user, takerOutcome, takerSide, fee
LedgerEntry   txId, account, delta (mp), reason, userId?, marketId?, ref?
SystemAccount "platform:fees", "system:issuance"
PnlEvent      userId, marketId, amount (mp)  — realized P&L stream, for weekly leaderboard
Dispute       marketId+userId (unique), reason
Setting       key/value (e.g. bot_enabled)
```

Market status: `OPEN → (PAUSED ↔ OPEN) → CLOSED → PROPOSED → RESOLVED | CANCELLED`.

## 3. Double-entry ledger

Every balance change is a **ledger transaction**: a set of entries whose deltas sum to **zero**.
Account names:

| Account | Meaning |
|---|---|
| `user:<id>:available` | spendable points |
| `user:<id>:locked` | points reserved by open buy orders |
| `market:<id>:collateral` | 1 000 mp for every outstanding YES+NO pair |
| `platform:fees` | taker fees |
| `system:issuance` | source of all points; its balance is −(total ever granted) |

Invariant (checked in tests and on the admin page):

```
Σ available + Σ locked + platform:fees + Σ collateral  ==  −system:issuance
```

The only transactions that touch `system:issuance` are explicit grants: sign-up / seed balances,
daily claims, admin adjustments, and the cancellation subsidy/surplus (see §6).
Further invariants: per unresolved market `Σ YES shares == Σ NO shares == collateral / 1000`;
per user `locked == Σ order.lockedFunds` of their open buy orders.

## 4. One unified book in YES terms

Every order is mapped to a bid or ask on the YES book:

| Order | YES-book side | YES price |
|---|---|---|
| BUY YES @ p | bid | p |
| SELL NO @ q | bid | 100 − q |
| SELL YES @ p | ask | p |
| BUY NO @ q | ask | 100 − q |

Bids sort by price desc, then `seq` asc; asks by price asc, then `seq` asc (**price-time priority**).
A taker crosses while `bid ≥ ask`. Execution price = **maker's** price (taker gets price improvement).

When a bid at YES price `a` meets an ask, the pair decides the kind of trade:

| Bid order | Ask order | Kind | Money flow (per share) |
|---|---|---|---|
| BUY YES | SELL YES | TRANSFER_YES | YES buyer pays `a` to YES seller; YES shares move |
| BUY YES | BUY NO | **MINT** | YES buyer pays `a`, NO buyer pays `100−a` → collateral +1.00; a new YES and a new NO share are created |
| SELL NO | SELL YES | **MERGE** | collateral −1.00 → YES seller gets `a`, NO seller gets `100−a`; one YES and one NO share are burned |
| SELL NO | BUY NO | TRANSFER_NO | NO buyer pays `100−a` to NO seller; NO shares move |

So `1 YES + 1 NO = 1.00` always holds: shares are only created or destroyed in complete pairs.

**Self-merge.** `mergePairs(user, market, n)` lets a holder of both outcomes burn `n` of their own unreserved pairs:
collateral −n×1.00 → their available balance; cost basis of both legs is removed and the difference is realized P&L.

## 5. Reservation, fees, order types

* **Limit BUY**: reserves `qty × price × 10` + a fee cap (`qty × ceil(feePerShare at worst price)`), available → locked.
  Fills pay from the lock. Once the order rests, the lock is trimmed to exactly `remaining × price × 10`
  (makers pay no fee). Cancel releases the lock.
* **SELL** (limit or market): you can only sell shares you hold and have not already offered; they are locked as `lockedShares`.
* **MARKET** orders are IOC: they cross up to price 99 (buy) / 1 (sell); the unfilled rest is cancelled.
  Market buys pay straight from `available` and stop when the user cannot afford the next share.
* **Taker fee** = `ceil(feeBps × shares × p × (100 − p) / 50 000)` mp, with `p` the trade price.
  That is `2 × rate × shares × p × (1−p)` points: with the default 100 bps it is exactly 1 % of notional at 50¢
  and falls toward 0 near 1¢ / 99¢. Fees go to `platform:fees`. Makers pay nothing.
* **Self-trade prevention**: if a taker meets its own resting order, that resting order is cancelled.

## 6. Resolution

`CLOSED` (by close date or admin) cancels all open orders. Admin **proposes** YES / NO / CANCELLED;
a dispute window (default 60 min, `DISPUTE_WINDOW_MINUTES`) lets users flag it. After the window the
admin **finalizes** (or re-proposes, which restarts the window).

* YES / NO: every winning share pays 1 000 mp from collateral; losing shares go to 0. Collateral ends at exactly 0.
* CANCELLED: each current holder is refunded their **cost basis** (what they paid, fees excluded).
  Because shares change hands, Σ cost basis ≠ collateral in general; the difference is an explicit
  `cancel_subsidy` (from issuance) or `cancel_surplus` (back to issuance) ledger transaction.

`ResolutionSource` (src/server/resolution.ts) is the plug-in point: `manual` (admin decides) and a
`youtube_subscribers` stub that reads a channel's subscriber count when `YOUTUBE_API_KEY` is set and
*suggests* an outcome; the admin still proposes/finalizes.

## 7. Module layout

* `src/engine/` — pure TypeScript, no Next/Prisma imports. `Exchange` operates on an `ExchangeState`
  (maps of accounts, markets, positions, orders + new ledger entries/trades), with injected clock and id generator.
  Unit-tested with Vitest.
* `src/server/` — loads a market-scoped snapshot from SQLite, runs one engine operation under a process-wide
  mutex inside a Prisma transaction, and writes back only the dirty rows plus new ledger/trades.
* `src/app/` — Next.js App Router pages and server actions.
