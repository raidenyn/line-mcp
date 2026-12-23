## Design Summary

Every stored transaction gets an amount in the owner's base currency. It is the transaction's own amount when that is in the
base currency, else the amount the message itself states in the base currency, else the original amount converted at the
provider's rate for the transaction's date. The rate is kept in the ledger, so it is asked for once. Without a rate the
transaction is unvalued; a later refresh asks again, fills it in and logs `valued`. A converted transaction that is stored as
the newest of its account is compared once with the step between two balances and flagged when they are far apart.
`list_transactions` shows the base amount, the rate and both flags, and on every page the unvalued count and totals per
original currency of everything the filter matches.

Input: task `expense-ledger/m1-ledger/7`, https://github.com/raidenyn/line-mcp/issues/137.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 9555bf3): no scope, criterion, dependency or contract has to change.

- Prerequisites: #134 merged as PR #177, #136 as PR #178.
- Refresh entry point: `refreshSources` in `packages/bank-mcp/src/ledger/refresh.ts`; it publishes with `LedgerStore.publishRefresh`.
- Ledger schema steps: `ledger/schema.ts`; steps 1 to 3 are merged, this task adds step 4.
- Envelope helper: `packages/bank-mcp/src/tools/envelope.ts`.
- Facts: `readFacts` in `ledger/facts.ts` drops the captures `amount`, `currency` and `balance` today; this task reads them.
- Balance neighbour (assumption in force): holds; `ledger_transactions` has `source` and `account_identifier`.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, each tested on 2026-12-23:
- The provider covers the owner's currencies — asked for the rate to THB on 2026-12-01. Covered: USD, EUR, GBP, JPY, HUF, IDR,
  KRW, ISK, and THB as a source. Not covered (404): KWD, CLF, BHD, VND. The presets use THB only; the test fixtures use THB,
  USD, EUR, JPY, GBP, HUF, IDR, KWD and CLF. Its currency list has 30 entries.
- The provider answers in time — no: about a third of the requests from this host hung until curl's limit, and the next try
  answered in 0.2 s. `getHistoricalRate` has no time limit, so the ledger needs one.
- A date without a published rate — the provider answers with the latest earlier one (24 December gave the rate of the 22nd),
  so a purchase of today is valued at once. A date months ahead gives 404.
- The conversion can be exact — a probe with `BigInt` on the decimal text of the rate: 10.00 USD × 33.835 = 338.35 THB,
  1000 JPY × 0.21164 = 211.64 THB, also for a rate written as `1e-7`.
- Reading the last 50 messages of an account is cheap enough — 7.6 ms with 5,000 transactions on the account, and only for a
  converted transaction that is being stored.
- `getHistoricalRate`'s test pins `fetch(url)` with one argument, so a time limit must be an optional argument.

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Schema steps are ordered and additive; merged steps are not edited — the same spec.
- All changes of one refresh are written in one database transaction — RFC, Publish-whole.
- A checked transaction changes only by its late valuation — RFC, Checked-is-final and Repeatable reads.
- The balance difference is never the amount — RFC, Balance amounts.
- Every row is owner-scoped; amounts are integers in the currency's minor unit — RFC, Ledger data model.
- No test uses the network; no new dependency; `applyBalanceDiffs` and `get_transactions` stay as they are — the task.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: ask for the rates between reading and writing.** After the messages are read, the refresh collects the (date,
currency) pairs that need a rate, asks the provider within a time limit, and publishes facts, rates and values together.

- Publishing the facts first and the values in a second write would answer faster when the provider hangs, but shows
  half-done rows and logs every foreign purchase twice.
- Converting when a list is read was rejected by the RFC: the amount and the rate are stored.

**The balance currency is proven, not guessed.** A template does not say which currency a balance is in. The old code takes
the most frequent currency; on a trip that is the foreign one, and right values would be flagged. The ledger accepts the base
currency only when a message of the account names it (capture `currency`), or an earlier step between two balances of the account is
exactly the amount of a base-currency transaction, and no recent message of the account names another currency.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Order of sources for the base amount**: own amount, stated amount, conversion. The RFC converts "when a message gives
  only a foreign amount", so a stated amount in the base currency is used as it is and is not `converted`.
- **Rate**: kept exactly as the provider gives it, for the transaction's date. The product is rounded half up to the base
  currency's minor unit without floating point, as the ledger reads amounts.
- **Unknown currency**: anything that is not a three-letter code. It is never asked for.
- **Asked again** at the earliest 30 minutes after a try without a rate, at the next refresh; never-tried pairs go first.
- **Time limits**: 5 seconds per lookup, 5 at a time, none started once 10 seconds have passed since the first. What was not
  reached is asked for at the next refresh.
- **Rates are stored per owner**, because every ledger row is owner-scoped. The process-wide memory of `getHistoricalRate` stays.
- **Flags** are named `converted` and `balance_mismatch`; the threshold stays 15%.
- **The cross-check runs only when the balance is in the base currency.** The converted amount is in the base currency, and
  both sides must be in the currency of the balance. It compares sizes without direction, because some cards state the outstanding debt.
- **Newest of its account** means a later message time than every other transaction of the account, and a date not before the
  one just before it. Equal times, as in chat exports, are not ordered, so no check is made. A message flagged as a possible
  duplicate is not checked either.
- **`balance_mismatch` is not worked out again** when facts are revised or a late rate arrives: the check is made once.
- **The balance is stored as the decimal text of the message**, because without a known currency it has no minor unit. It is evidence for the check, not an amount, and is not shown.
- **The account currency a message names** is stored next to the balance, so that an account with balances in two currencies is recognised.
- **Rows stored before this change** in the base currency are valued by the schema step without a log entry; foreign ones by the next refresh, logged.
- **The log** holds the base amount and the rate in every entry with values, and the new kind `valued`.
- **`unvalued`** is `{ count, totals: [{ currency, count, in, out }] }`. Incoming and outgoing money are not netted.
- `ledger_status` does not carry it: it neither returns nor totals transactions.

## Work decisions

Design: detailed — later tasks use the columns, the row fields and the `unvalued` block, and the task's text allows incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks share files, so their order matters.

Execution: direct — each task needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the rules and the material assumptions were tested first.
- Reversible: fails — a schema step extends and fills a table that holds user data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Planning reviews: proposal 2 rounds, design 2, specs 1, tasks 1, plan 1, all ended clean; the low findings are fixed.
- An amount the bank states in the base currency is used instead of a conversion.
- The balance is stored as text, since its currency is often unknown.
- The balance cross-check needs proof that the balance is in the base currency; without it no check is made.
- A missing rate is asked for again after 30 minutes at the earliest, and one refresh starts lookups for at most 10 seconds.
- A purchase of today is valued at the latest published rate and keeps it.
- A foreign transaction stored before this change is converted even when its message states the base amount, because the ledger did not keep it; no release has such a ledger.
- `getHistoricalRate` gets an optional abort signal; its other behavior is unchanged.
- #179 merged during apply: the rate lookup is an option of its `LedgerRefresher`, not of `BankToolDeps`, and a server stop ends it.
- Apply review: whole branch, 2 rounds; round 1 found one high (a stop waited for hanging lookups), fixed and re-reviewed clean.
- Low 1 of that review (rate waits add to the 15 s wait for LINE) is documented; the time limits are unchanged.
- #180 merged before the pull request: it took schema step 4, so this change's step is 5; its accounts test now applies steps up to 4; the unvalued count joins the accounts, so the account and card filters work there.

## Open Questions

None.
