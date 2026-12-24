## Context

A checked transaction is skipped by `applyReread` in the refresh and by `checkWrite` in the effect of a template write.
The decisions, constraints and rejected alternatives are in `brainstorm.md`; this file adds the contract of the table, the
rule and what the tools show. All paths are under `packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- Every read that gives a checked transaction other facts is visible wherever the owner can ask about it.
- The refresh and the effect cannot disagree about what is proposed.
- #197 can decide a proposal from the table alone.

**Non-Goals:**
- Accepting or rejecting; the values `accepted` and `rejected` exist, and no code of this change sets them.
- Proposals for classification, or by hand.

## Decisions

### The table

`ledger_corrections` (step 12): `seq` (autoincrement), `id` (UUID, unique), `owner`, `transaction_id`, `proposed_at`, the
facts `amount`, `currency`, `direction`, `date`, `occurred_at`, `account_identifier`, `merchant_code`, then
`stated_base_amount`, `decision` (`pending`, `accepted`, `rejected`, `replaced`, `withdrawn`) and `decided_at`.

- A `CHECK` ties `decided_at IS NULL` to `pending`. A partial unique index allows one pending proposal per transaction.
- Since a new proposal is inserted only after the pending one has ended, the order of `seq` is the order of the decisions.
- `stated_base_amount` is `NULL` when the message states none, and always when the transaction's currency is the base currency.

### What is compared

`StatedFacts` = the seven facts and `stated_base_amount`.

| Side | `stated_base_amount` |
| --- | --- |
| stored transaction | `base_amount` when the currency is not the base currency and `fx_rate` is null, else null |
| read | the account amount when the transaction's currency is not the base currency and the account's is, else null |

A converted amount always has its rate, so a stored one without a rate is stated. A late valuation adds a base amount
together with a rate and therefore changes neither side.

### The rule

`correctionStep(stored, read, { pending, rejected })` returns `{ ended, proposed }`:

| Read | No pending proposal | Pending proposal |
| --- | --- | --- |
| no template reads the message (`null`) | nothing | `withdrawn` |
| the stored facts | nothing | `withdrawn` |
| facts of a rejection in force | nothing | `withdrawn` |
| the facts of the pending proposal | — | kept, same id |
| any others | proposed | `replaced`, and proposed under a new id |

A template that failed to run does not reach the rule: `writeOutcome` keeps such a message for a later refresh.

In force are the pending proposal and those rejected whose `seq` is above that of the last accepted one. A rejection
therefore ends exactly when the stored facts change by an accepted correction.

### Where it runs

- `LedgerStore.correctionOf(owner, before, read, base, history)` wraps the rule and works out the values to show and log for a new proposal: the stored ones with the proposed facts, base amount and rate in their place, so `state` and `reversal` are the stored ones on both sides.
- Refresh: `applyReread` takes `read: null` too. On a checked transaction it calls `applyCorrection`, which ends and inserts in the refresh's one database transaction and logs `correction_proposed`. `unreadable` is logged once as before, also for a checked transaction.
- Effect: `checkWrite` calls the same method with the history that `checkedRecords` loaded, and writes nothing. The history is part of the confirm token, so a new proposal or a decision between the calls gives `effect_outdated`.

### The base amount of a proposal

It is not stored. `valuedFacts` works it out with `valueOf` from the proposed facts, the stated base amount and the rate
stored for that day. The refresh asks for the missing rate of a re-read message as it does for an open one. When none is
found, `new_values` has `base_amount: null` and `rate: null` until a rate for that pair and day is stored.

### What the tools show

- Row: `correction` is `null` or `{ id, at, old_values, new_values }`; each side has `amount`, `currency`, `direction`, `date`, `occurred_at`, `account_identifier`, `merchant_code`, `base_amount`, `rate`, formatted by `toFactValues` in `tools/logged-values.ts`, on which `toLoggedValues` is built.
- `HAS_CORRECTION` in `ledger/filter-sql.ts` is the one condition for the count and for `NEEDS_REVIEW`, which becomes `(open, eligible and no marked duplicate) OR HAS_CORRECTION`. The state filters are unchanged.
- `ledger_status`: `transactions` is `{ open, needs_review, proposed_corrections }`.
- Effect: `changed_transactions` is `{ count, proposed_corrections, items, next_cursor }`, an item `{ id, kind, old_values, new_values }`. `kind` is `revised` or `correction_proposed`.

### Tests

- New `ledger/corrections.test.ts`: the rule and the two sides of the comparison.
- `ledger/refresh.test.ts`: replace, withdraw, keep, failure, rejection, end of a rejection, failed write. Decisions of the owner are set in the database, since no tool makes them yet.
- New `tools/corrections.test.ts`: every criterion that a tool answers, one case per cause, with two sources and two owners.
- `tools/manage-templates.test.ts`: the effect, its pages, the write after it, another owner, outdated confirmations.

## Risks / Trade-offs

- [A repaired template proposes a correction for every checked transaction it read] → the effect shows the number before the write is saved; one call will decide many (#197).
- [Until #197 a proposal cannot be decided] → the guides say so; nothing is released before the end of M4.
- [`needs_review` gets a second subquery per row] → it uses the partial index on pending proposals.
- [A rate missed for a proposal is not retried] → the proposal shows `base_amount: null`; the stored amount in the totals is not affected.

## Migration Plan

Step 12 creates an empty table when the ledger is opened and changes no row. An older server ignores the table. No release
is dispatched before the end of M4.

## Open Questions

None.
