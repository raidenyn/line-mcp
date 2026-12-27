## Context

`compare` says for each entry of a saved statement whether it may be added (`automatic_action` `add`), and nothing carries that out. `link` and `unlink` write the matches. Totals leave a transaction out by marks on that transaction alone.
The decisions and constraints are in `brainstorm.md`; this file adds the contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

What is there and is used as it is:

- `StatementComparison.requireCurrent(owner, statementId, token)` compares again and throws `conflict` with `details.reason: "stale_comparison"`. Inside `write()` it is a part of that database transaction.
- `LedgerStore.write(owner, keys, work)` returns the stored answer of a repeated key, else runs `work` and stores its answer, in one database transaction.
- `storeTransaction` inserts a row, classifies it by the owner's merchants, and writes the change `new` and the trace. `adjusted` raises a revision and writes the history.
- `entryFactsOf` (`ledger/statement-comparison.ts`) gives an entry as the comparison reads it: `amount` and `currency` are the original ones when printed, else the billed ones; `billed` is in the base currency.
- `matching()` gives the conditions and the parameters of every query over a resolved filter.

## Goals / Non-Goals

**Goals:** verified absences are added once, whatever is retried; a late alert is seen; a full refund is judged by the requested period in every list and figure; all of it reversible and refused with the writes turned off.

**Non-Goals:** replacing a version, overlap review, settlements, hiding LINE rows, investigation, closure, partial refunds. No change to how `compare` pairs.

## Decisions

### Schema step 18

```sql
CREATE TABLE ledger_refund_pairs (
  purchase  TEXT PRIMARY KEY REFERENCES ledger_transactions(id),
  credit    TEXT NOT NULL UNIQUE REFERENCES ledger_transactions(id),
  owner     TEXT NOT NULL,
  paired_at INTEGER NOT NULL,
  CHECK (purchase <> credit)
);
```

A row is an active pair. Undoing deletes it; who, when and why is in `ledger_adjustments` of both transactions. Rows added from a statement need no new column: `origin` allows `statement` since step 14.

### Adding entries of a statement

**Arguments** of `add_transactions`: either `transactions`, as now, or all of `statement_id`, `comparison_token` and `entries`; `idempotency_key` with both. Neither form, both, or a part of the second is `invalid_argument` with the field: `transactions` when it comes with one of the three or when nothing is given, else the missing one.
`entries` is a list of 1 to 100 objects `{ entry_id, date? }`; an unknown field, an entry named twice or a `date` that is no day is `invalid_argument` with its place. An element of `transactions` still refuses `entry_id`.

**Order in the tool:** arguments, `ledger.replayed(owner, keys)`, `requireReconciliationWrites`, `refresher.refresh` of the statement's source (`bankStatements.comparison.source`, which throws `setup_required` and `not_found`), then the write. A failed fetch does not end the call: it is stored with the source and blocks every entry. No rate is asked for.

**The write** is in the new `ledger/statement-additions.ts`, offered as `bankStatements.additions`:

```ts
export interface AddedEntry { entry_id: string; date: string | null }
export class StatementAdditions {
  /** Adds all entries or none; the ids of their transactions in the order of the call. */
  add(owner: string, target: Target, entries: readonly AddedEntry[], keys: WriteKeys): AddedTransactions;
}
```

It runs in `host.write` in this order; the first that fails ends the call and nothing is stored:

1. `requireWrites('Adding and adjusting transactions')`, the text that `add_transactions` uses now.
2. Each `entry_id` belongs to the current version of the owner's statement, else `not_found` with `details.field` `entries[<i>].entry_id` (or `statement_id`), without the sent id.
3. **Repeat:** when every entry has an active link to a transaction of origin `statement`, the answer is these rows as they are now. Token, blocks and `date` are not looked at. This holds beyond the 24 hours of the key and with another key.
4. `requireCurrent`.
5. Every entry is checked on the state before the call. Those that do not fit: `conflict` with `details.refused`, a list of `{ field: "entries[<i>]", entry_id, reason, … }`, each with the first reason that holds:

| `reason` | Holds when | More |
|---|---|---|
| `entry_linked` | the entry has an active link | `link_id`, `transaction_id` |
| `not_addable` | its item has not `automatic_action` `add`, allowed | `result`, `reasons`, `blocked_by` |
| `date_missing` | it prints no purchase day and `date` is not given | |
| `date_printed` | it prints one and `date` is given | |
| `date_outside` | `date` is outside `searchDays` of the entry, before 2000-01-01 or after `host.lastDay` | `from`, `to`: `searchDays` cut to 2000-01-01 and `lastDay`, the days that would be accepted |

   A draft and an overlap are in `blocked_by`, so they need no refusal of their own. `searchDays` is what the comparison searched, so no day is taken for which absence was not checked.
6. Each entry becomes a row and an active match, in the order of the call.

**The row:**

| Column | Value |
|---|---|
| `origin`, `source`, `direct_account` | `statement`; the source of the account; the card of the section, or the account without one |
| `amount`, `currency`, `direction` | those of `entryFactsOf` |
| `base_amount`, `fx_rate` | the billed amount, always; `NULL` |
| `date`, `occurred_at` | the printed day, with the instant of a printed time or `NULL`; or the given `date` and `NULL` |
| `merchant_code` | the description |
| state, merchant, category | by the owner's merchants, as for any new row |

`storeTransaction` gets the valuation in `RowExtra` as `value?: Valuation`; without it `newValues` works it out as now. A bill that prints an original amount in the base currency, other than the billed one, thereby keeps both. A late valuation only touches rows without a base amount, so it never changes this one.

**The match** is written by the statement that `link` uses, moved into a function that both call. `replaced` is the row's own `Override`: no purchase date, its direct account, no evidence. So nothing lies over the row, and an unlink or a deletion of the statement writes back what is there. The addition writes no history entry and leaves the revision at 1; the change `new` and the link tell where the row comes from.

**Answer:** that of an addition: `base_currency`, `unvalued` (always empty here) and `transactions` in the order of the call. `statement_links` of each row has its `entry_id` and `link_id`.

`StatementHost` gets two functions, implemented by `LedgerStore`: `store(owner, { source, account, facts, value }): string`, one new row of origin `statement`, and `answer(owner, ids): AddedTransactions`, which `addTransactions` uses too; it puts the rows into the order of `ids`, since a repeat can name entries of several calls in any order.

**After it.** `compare` shows the entry as `prior_decision` with `linked`. `unlink` works as for any link; the pairing is then rejected and the entry `prior_decision` with `pairing_rejected`, so it is not added again. `hide` and `restore` already take every row that is not of a message. After a deletion the same bill, saved again, finds the rows as candidates, so no entry with one is `statement_only`.

### Late alert (`ledger/filter-sql.ts`)

One condition over an added row `a` and an alert `l`:

```ts
/** An alert `l` that could be the message of the row `a`, which was added from a statement. */
const isLateAlert = (a: string, l: string): string => `(
  ${a}.origin = 'statement' AND ${l}.origin = 'line'
  AND ${l}.owner = ${a}.owner AND ${l}.source = ${a}.source AND ${l}.direction = ${a}.direction
  AND ${a}.hidden = 0 AND ${l}.hidden = 0 AND ${a}.duplicate_of IS NULL AND ${l}.duplicate_of IS NULL
  AND ${l}.date BETWEEN date(${a}.date, '-1 day') AND date(${a}.date, '+1 day')
  AND <the record of l is unknown, is that of a, is its account, or is a card of it>
  AND NOT <both are proven by entries of their own>
  AND (${l}.currency = ${a}.currency AND ${l}.amount = ${a}.amount
    OR (${l}.merchant_id IS NULL OR ${a}.merchant_id IS NULL OR ${l}.merchant_id = ${a}.merchant_id)
      AND (${l}.base_amount IS NULL OR ABS(${l}.base_amount - ${a}.base_amount) * 10 <= ${a}.base_amount)))`;
```

- The day of the alert is its own one, what the message says. For an added row the own day is the day of purchase. The range is written so that the index `(owner, source, date)` serves both directions; when `a` is looked for from `l`, the same range is written over `a.date`.
- The record of `l` is `COALESCE(direct_account, <the record of its identifier>)`; that of `a` is its `direct_account`. Two different cards do not fit.
- Two entries prove two payments: both have an active link, or the last of `link`, `unlink` and `statement_deleted` in the history of both is `statement_deleted` and the two were linked at one time: neither has a `link` in its history (`ledger_adjustments.id`) after the last `statement_deleted` of the other, and the added row, whose first link writes no history, was stored before that of the alert (`first_seen_at` not after its `at`). One linked and one not is no proof: the added row may have been unlinked so that the alert could take its entry, and then both count until the owner hides or marks one. The same holds for a row that a deleted statement left and an alert that the same bill, saved again, is linked to, also after that bill is deleted too.
- "A tenth" is the rule of `near` in `ledger/statement-match.ts`.

Schema step 18 also makes a partial index on the added rows (`owner, source, date` where `origin = 'statement'`): the search from an alert reads it, since without it the comparison of a ledger of 5,000 rows took more than its 2 seconds.

`LATE_ALERTS`, over `t`, is the JSON list of the ids on the other side, by `seq`. `POSSIBLE_DUPLICATES` becomes the copies of the message group, in their present order, followed by `LATE_ALERTS`. `NEEDS_REVIEW` gets `OR (t.origin = 'line' AND t.state <> 'checked' AND <a late alert of some added row>)` beside `EVIDENCE_CHANGED`: whatever the day, never for a hidden or marked row. Answering or acknowledging the alert ends the review and not the hint.

**Comparison** (`ledger/statement-comparison.ts`, `ledger/statement-match.ts`):

- `ROWS` reads one day more on each side than the searched days, so that the alert of a row on the first or last of them is there; the rows of these two days change nothing else: a candidate has its day within `searchDays`, a rejected or linked row was read before, whatever its day, and the days of "Transactions without an entry" stay as they are. The `scope` of the answer stays.
- `ROWS` reads `LATE_ALERTS` as `RowFacts.late: string[]`; `ComparisonRow` answers it as `possible_duplicates`. It is in the digest of a row, so a late alert makes a token stale even when no item changes otherwise.
- A linked entry whose transaction has one gets the reason `possible_double` after `linked`, `evidence_changed` and `correction_pending`.
- A `ledger_only` alert with one gets `possible_double` as the last reason. Such an alert is in the answer also when its day is outside the days of "Transactions without an entry", if the added row is linked to an entry of the compared version.

### Refund pairs

**Operations** of `adjust_transactions` (`ledger/adjustments.ts`):

| Operation | Fields beside `reason` and `evidence` |
|---|---|
| `pair_refund` | `transaction_id` and `expected_revision` of the purchase, `refund_id` and `refund_revision` of the refund |
| `unpair_refund` | `transaction_id` and `expected_revision` of either one |

`refund_id` and `refund_revision` are required for `pair_refund` and refused for every other operation, as `account_id` is for `assign`. A transaction may be named once in a call, as `transaction_id` or as `refund_id`. `Adjustment` gets `refund: { id: string; expected_revision: number } | null`.

**Refusals** stay lists in `details`, each entry in the first list that fits, checked on the state before the call. An entry has `field` and `transaction_id`, for a pair that of the side it is about, the purchase first:

| Operation | Order |
|---|---|
| `pair_refund` | `stale` (`current_revision`), `paired` (`refund_pair`: the id it is paired with), `left_out` (`because`: `hidden`, `duplicate`, `reversal`, `refunded` or `internal_transfer`), `not_refund` (`refund_id`, `because`: `direction`, `currency` or `amount`) |
| `unpair_refund` | `stale`, `not_paired` |

`not_refund` holds when the purchase is not `out` or the refund not `in`, when the currencies differ, or when the amounts differ. When two entries undo the same pair by its two sides, the second is `not_paired`. An unknown id or one of another owner is `not_found`, as elsewhere. Statement links, the source, the account and the days do not matter.

The checks and the writes are in the new `ledger/refund-pairs.ts`; `adjustTransactions` only sends the entry there, as it does for `assign`. Both rows are changed through `adjusted`, so both revisions rise and `changed_since` finds them. `AdjustmentValues` gets `refund_pair?: string | null`, the other id, before and after.
`adjusted[]` has for both operations `transaction_id`, `revision`, `hidden` and `refund: { transaction_id, revision }`, the other side.

**When a pair cancels**, over `t` and the days of the request:

```ts
/** `t` and the other side of its pair are both in the requested period and still a full refund. */
const CANCELLED = `EXISTS (
  SELECT 1 FROM ledger_refund_pairs y
  JOIN ledger_transactions o ON o.id = CASE WHEN y.purchase = t.id THEN y.credit ELSE y.purchase END
  WHERE (y.purchase = t.id OR y.credit = t.id) AND ${stillFits} AND o.hidden = 0 AND o.duplicate_of IS NULL
    AND ${inDays('t', 'window')} AND ${inDays('o', 'window')})`;
```

- `stillFits`: equal currency and amount and opposite directions. A new read or an accepted correction can change a side; then both count again and the row says so.
- `inDays(alias, prefix)` is the present rule of `filterConditions` for a period, by the shown day or instant in the owner's timezone, written once for an alias: `(@window_from IS NULL OR …)` and `(@window_to IS NULL OR …)`. `filterConditions` always gives `window_from`, `window_from_ms`, `window_to` and `window_until_ms`, `NULL` for an open end. `SHOWN_DATE` and `SHOWN_AT` become functions of an alias with the present constants for `t`.
- A hidden or marked other side is as if it were not there, so this one counts.
- `COUNTS_IN_TOTALS` gets `AND NOT ${CANCELLED}`. `LEFT_OUT_REASON` gets `WHEN ${CANCELLED} THEN 'refund_pair'` between `refunded` and the default `internal_transfer`; `LEFT_OUT_REASONS` in `ledger/figures.ts` has it at the same place.

**The requested period.** `ResolvedFilter` gets `window: Period`. `resolveFilter` sets it to `filter.report_period` when that is given, else to the resolved period, also when that comes from a cursor or a page token. No period is an open window: every pair is inside.
Every reader of `COUNTS_IN_TOTALS` and `LEFT_OUT_REASON` (`listTransactions`, `figures`, `firstDay`, the filter `counts_in_totals`, tagging by filter) already takes its parameters from `matching()`, so no other query changes.
Only the period and `report_period` make the window; no other field of the filter does, and neither do `transaction_ids`.

In `tools/analyze-transactions.ts`, `during(period)` sets `period` and `window`, and `readRows` uses it for the previous period, so the previous period and the same span judge pairs by their own days, whatever `report_period` says.

**Filter field `report_period`:** `{ from, to }`, both required, each a day or `null` for an open end, `from` not after `to`; anything else is `invalid_argument` with `filter.report_period` or the field in it. It selects nothing.

**Rows behind a time bucket.** The filter of a group whose value has days gets `report_period`, the window of the call, beside `date_from` and `date_to`, and passes it on to the groups inside. It is added only when the owner has a refund pair (`store.hasRefundPairs(owner)`), since without one it changes nothing. The filter of the answer never gets it by itself, so putting the days of `previous_period` or `previous_same_span` into it stays right. A `report_period` of the request stays in the filter of the answer; the guide says to leave it out for a period before.

**Row:** `refund_pair`: `null`, or `{ transaction_id, date, fits }`: the other side, its shown day, and `stillFits`. `counts_in_totals` of a row is the answer for the window of that call.

### Guides, skills and docs

- `docs/guide/tools/add_transactions.md`: both forms, the row, the refusals, the repeat, one JSON example each. `adjust_transactions.md`: both operations, what a pair does to figures, and that hiding also takes a row of a statement. `list_transactions.md`: `refund_pair`, `possible_duplicates`, `origin`, `report_period`. `analyze_transactions.md`: pairs, `refund_pair` in `left_out`, the filter of a bucket. `reconcile_transactions.md`: `add` is carried out by `add_transactions`; `possible_double`. `classify_transactions.md`: when `refunded` and when a pair.
- `docs/skills/save-statement.md`: a section "Add what is missing" after "Link": link first, compare again, add every entry whose `add` is allowed without asking, in calls of at most 100 with a new comparison before each; ask for the day of an entry without one; never add another one by yourself; settle the categories; how to undo. One executable call. The sentence that no tool adds goes.
- `docs/skills/daily-report.md`: a refund whose credit is in the ledger is paired after the one write of the report; without a credit the mark `refunded` stays. A row with `possible_duplicates` that was added from a statement stays, and the alert is marked as its duplicate, since the row has the value of the bill; when they are two payments, nothing is marked. An added row that is unlinked so that its alert can take the entry is hidden as well, else both count; `save-statement` says so too. `docs/skills/period-report.md`: `refund_pair` in `left_out`, and a refund of an earlier purchase as income of its period.
- The descriptions of the tools and `resources.ts` where they say that only added payments of origin `manual` can be hidden, that no action adds, or list the operations, origins or reasons.
- Both overviews, `README.md` (tools, step 18), `docs/ARCHITECTURE.md` (tools, guarded writes, modules, step 18, the window) and the Purpose of `openspec/specs/expense-ledger/spec.md`. The number of tools stays seventeen.

### Tests

`tools/posted-entries.test.ts` has `describe` blocks "posted entry scenario 1" to "4", one for each criterion, through the MCP client with `tools/statement-test-support.ts`. The rules of the late alert and of the pairs have tables of cases in `ledger/late-alert.test.ts` and `ledger/refund-pairs.test.ts`.
Two owners are in `packages/server/src/ledger-isolation.test.ts`, the calls of the skills in `skills.test.ts`, and an addition and a pair on the compiled server, read again with the writes turned off, in `tests/smoke/mock-line-smoke.test.ts`.
Lists of steps, tables, operations, filter fields, reasons and row keys in existing tests grow. No other expectation changes.

## Risks / Trade-offs

- [A reader forgets the window and counts a pair twice or not at all] → one place gives the parameters, and a query without them fails, since better-sqlite3 refuses a missing named parameter.
- [The figure of a December bucket and the list behind it differ] → `report_period` in the filter; a test compares every bucket and inner group with its list.
- [An alert is checked without a word about the hint] → the hint stays on both rows and in the comparison.
- [`NEEDS_REVIEW` and `possible_duplicates` look for a partner of every row] → the origin and the state end the condition for most rows, and the index on owner, source and day serves the rest; the existing speed test of a comparison stays, and one is added for a long list.
- [Two different purchases of one day with about the same amount are called a possible double] → it is a hint and changes no figure; checking the alert ends its review.
- [An alert more than a day away from the purchase is not recognised] → it stays `ledger_only` in the comparison, which the skill shows.
- [An owner reads December alone and sees the refund as income] → that is the owner's decision; the row names the purchase and its day.
- [The text of an entry becomes the merchant code of a row and outlives the statement] → it is a purchase then, as the RFC wants; the guide says that a deletion keeps it.

## Migration Plan

Step 18 is applied when the ledger opens, after the copy `bank.db.before-step-18`. It adds an empty table; no row changes.

Rollback: `BANK_RECONCILIATION_WRITES=off` refuses additions from a statement, `pair_refund` and `unpair_refund`, and leaves everything readable, pairs included. An older version opens the file and counts both sides of a pair.

## Open Questions

None.
