## Context

A link ties an entry of a bill to a transaction and lays its day and account over it; the amount stays. `brainstorm.md` has the decisions, assumptions and constraints; the task (issue #281) has the contract of a settlement. This file adds the internal contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

What is there and is used as it is:

- `ledger/overrides.ts`: `Override` is all that lies over a transaction. `readDecided` reads a transaction with it, `writeOverride` sets all of it, and a link keeps the earlier one as JSON in `ledger_statement_matches.replaced`.
- `LedgerStore.write(owner, keys, work)`: a stored answer of the key, else `work` in one database transaction; what it throws undoes everything. `adjusted` raises a revision by one and writes the history.
- `StatementComparison.compare(owner, statementId)` works from the ledger as it is and can be called inside a write.
- `EVIDENCE_CHANGED` says whether a message still fits what a decision was made on.
- `link` in `tools/reconcile-transactions.ts`: stored answer → guard → refresh → write.

## Goals / Non-Goals

**Goals:** a linked purchase counts at the billed amount everywhere at once; the value under it goes on living as if there were no settlement; every path that lays something over a transaction, or takes it away, does the right thing with it; what a comparison offers is exactly what the write accepts.

**Non-Goals:** `adopt_original` (`m2/6`), automatic versions (`m2/7`), investigation, closure, `correct`, fees, a settlement of a transaction that is not linked, any change to `link` or `classify_transactions`.

## Decisions

### Schema step 20

```sql
ALTER TABLE ledger_transactions ADD COLUMN settled_amount INTEGER NULL CHECK (settled_amount > 0);
ALTER TABLE ledger_transactions ADD COLUMN settled_entry TEXT NULL CHECK ((settled_entry IS NULL) = (settled_amount IS NULL));
ALTER TABLE ledger_statement_matches ADD COLUMN settlement_reversed INTEGER NOT NULL DEFAULT 0 CHECK (settlement_reversed IN (0, 1));
```

`settled_amount` is in minor units of the base currency. `settled_entry` is the id of the entry it was taken from, without a foreign key: a deletion removes the entry and keeps the settlement. `base_amount` and `fx_rate` go on holding the value under the settlement, which every older version reads.

### Shown value and value under it

`filter-sql.ts` gets, beside `shownDate`:

```ts
export const shownBase = (alias: string): string => `COALESCE(${alias}.settled_amount, ${alias}.base_amount)`;
export const SHOWN_BASE = shownBase('t');
export const SHOWN_RATE = 'CASE WHEN t.settled_amount IS NULL THEN t.fx_rate END';
```

| Reader | Value |
|---|---|
| `listTransactions`: `base_amount`, `fx_rate` of the row | shown |
| `unvalued`, `figures` (so summaries, breakdowns, time buckets, compared periods, daily average, the figures behind a refund pair) | shown |
| `ROWS` of the comparison: candidates, `settlement`, `arithmetic.linked`, `unvalued` | shown |
| `isLateAlert`, both sides | shown |
| `fingerprint` of a page token | shown, and the value under a settlement |
| `HAS_OVERRIDE`, `hasOverride` | also true with a settlement, whatever the origin |
| `checkedRecords`, `loggedValues`, `replaceFacts`, `applyCorrection`, `pendingCorrections`, the change log | under it |
| `ratesToAsk`, `valueLate`, `crossCheck` | under it |

`listTransactions` also selects `t.base_amount AS own_base, t.fx_rate AS own_rate, t.settled_amount`, and hands `pendingCorrections` the values under the settlement, as it hands it the day of the message today. So an unvalued transaction that is settled is still asked a rate for and valued late, and a new read proposes a correction only when the message changed.

`fingerprint` adds the two values under a settlement to the element of a row only when there is one. Tokens from before the upgrade stay valid, and a page whose row was settled, taken back, or changed under its settlement is stale.

The row of `list_transactions` (`toRow`), and with it the rows of `add_transactions` and of the review of `activate`, gets after `converted`:

```ts
settlement: { billed_amount: string; valuation: { base_amount: string | null; rate: string | null }; original: null } | null
```

`LedgerTransaction` holds it in minor units, without `original`, which `m2/6` adds.

### The override

```ts
export interface Settlement { amount: number; entry: string }
export interface Override { purchase_date; purchase_at; direct_account; evidence; settlement: Settlement | null }
export function parseOverride(stored: string): Override;             // the JSON of `replaced`; an absent settlement is null
export function withoutTrace(origin: DecidedRow['origin'], override: Override): Override;  // evidence null when nothing lies over the row
```

"Nothing lies over the row" is the opposite of `hasOverride`: no purchase date, no settlement, and no direct account on a row of the origin `line`. The direct account of an added row is its own.

`DecidedRow` gets `value: Valuation` (stored under the settlement), and its `link` gets `settlement_reversed: boolean`. Every `JSON.parse(replaced)` goes through `parseOverride`.

| Path | Settlement | Evidence |
|---|---|---|
| `laidOver` (link, move) | stays as the row has it | that of the pair, as today |
| `unlink`, `drop`, `withoutLink` | the one in `replaced` | the one in `replaced`, as today |
| `reverted` | gone | gone, as today |
| `assigned` | stays | as today |
| `keep` | stays; `settled_entry` goes on naming the entry of the earlier version, whose row stays stored | as today |
| `move` | see "Moves" | that of the pair |
| `release` (deletion) | stays | see below |
| `store` of an addition | `replaced.settlement` is `null` | as today |

`release` today gives a link that set neither day nor account its earlier evidence back. It does so no longer when the row has a settlement that `replaced` does not have (another amount or entry): the settlement rests on the evidence of this link. What it gives back goes through `withoutTrace`.

### When a settlement fits (`ledger/settlement-fit.ts`, pure)

`EntryFacts` gets `original_printed: boolean`; its `amount` and `currency` already are the original ones when printed, else the billed ones.

```ts
export type SettlementFit =
  | { fits: false; because: 'direction_differs' | 'currency_differs' | 'amount_differs' }
  | { fits: true; asks: 'original_in_base' | 'original_missing' | null };
export function settlementFit(entry: EntryFacts, row: Pick<RowFacts, 'amount' | 'currency' | 'direction'>, base: string): SettlementFit;
```

The amounts of the row are those of its message, never the shown value. In this order:

1. Another direction: `direction_differs`.
2. The entry prints an original in another currency than the base: the row's currency differs → `currency_differs`; its amount differs → `amount_differs`; else it fits and asks nothing.
3. The entry prints one in the base currency, or none. A row in the base currency with another amount than the original, or the billed one without an original → `amount_differs`. Else it fits and asks `original_in_base` when one is printed, `original_missing` when not.

A row in the base currency against a printed foreign original is `currency_differs` here; `m2/6` opens this case.

### The action `settle`

`CODES` gets `correction_pending`, `original_in_base`, `original_missing` and `settlement_reversed` at its end, in this order. For a posted entry with an active link (`linked` in its reasons), the comparison offers `settle` when all hold: the shown value of the row is not the billed amount (`null` included), the row is neither hidden nor marked, and `settlementFit` fits. Else the action is `null`, as today.

`blocked_by` of a `settle`, in the order of `CODES`: the codes of the whole statement; the codes that `link` has for a pair (`unread_messages`, `failed_read`, `deferred_read`, `near_cutoff`, `evidence_changed`), worked out with the linked row as the row of the pair; `correction_pending` with a pending correction; what `asks` says; `settlement_reversed` when the match has the flag. `decided()` reads the flag into a set of entries of its own in `Read`, so that `link` of an item stays `{ link_id, revision }`. The messages behind the codes are shown as for `link`.

`entryBlockers` takes the row it judges as an argument: that of a single pair, or the linked one when `settle` is offered. For a linked row `near_cutoff` judges the day of its message or addition (`t.date AS own_date` in `ROWS` and `RowFacts`), not the shown one: the link has laid the printed day over the row, and by that day no settlement would ever be near the end of a period. So a pair that needed the owner for its link because of the boundary needs them for its settlement too. `near_cutoff` and `evidence_changed` of a linked entry show in `gaps` only while a settlement is open. The four new codes are about one pair, and `gaps` does not list them.

After a settlement the row is at the billed amount, so nothing is offered twice. A valuation that changes later under the settlement does not matter.

### Settling and taking back (`ledger/statement-settlements.ts`)

`StatementSettlements` is built by `StatementStore` like `StatementLinks`, with the host, `current` and the comparison, and is used by `LedgerStore.adjustTransactions`.

```ts
export type SettlementRefusal = [
  list: 'stale' | 'not_linked' | 'hidden' | 'marked_duplicate' | 'no_change' | 'not_settleable' | 'blocked' | 'needs_owner',
  more: Record<string, unknown>,
];
export class StatementSettlements {
  /** One comparison for each statement that the links of the rows name, as the ledger is before the call. */
  read(owner: string, adjustments: readonly Adjustment[], rows: readonly DecidedRow[]): Offers;
  refusalOf(offers: Offers, adjustment: Adjustment, row: DecidedRow): SettlementRefusal | undefined;
  apply(owner: string, offers: Offers, adjustment: Adjustment, row: DecidedRow): AdjustResult['adjusted'][number];
}
```

`Offers` holds, by entry id, the `ComparisonItem` and the `EntryFacts`. `set_settlement` is refused by the first that holds:

| List | Holds when | `more` |
|---|---|---|
| `stale` | another revision | `current_revision` |
| `not_linked` | the row has no active link, or `link_id` is not its id. The same answer for an ended link, a reference, a link of another row, statement or owner, and an unknown id | nothing |
| `hidden` | the row is hidden | nothing |
| `marked_duplicate` | it is marked | `duplicate_of` |
| `no_change` | the shown value is the billed amount | `billed_amount` |
| `not_settleable` | `settlementFit` does not fit | `because` |
| `blocked` | `blocked_by` holds `draft`, `overlap` or `correction_pending` | `blocked_by`: these |
| `needs_owner` | `owner_confirmed` is not true and `blocked_by` is not empty | `blocked_by`: all |

`unset_settlement`: `stale`, then `no_change` when the row has no settlement. It is allowed on a hidden and on a marked row, linked or not.

As for all adjustments, every entry of a call is judged on the ledger before the call, and one refusal refuses the call. With `needs_owner` in the details, the `action` of the error also says that the owner is asked first and the entry is sent again with `owner_confirmed`.

`apply` of a settlement:

1. The override gets `settlement: { amount: entry.billed, entry: entry.entry_id }`. With `owner_confirmed` it also gets the evidence of now: `evidenceOf(account, row.own, pairDays(entry))`, where `account` is that of the evidence the row has, and only without one its card or account. So the present amount, currency, direction and day are accepted, and a message that names another card stays reported. Without `owner_confirmed` the evidence stays; an added row has none.
2. `settlement_reversed` of the match becomes 0.
3. One history entry, actor `owner` with `owner_confirmed`, else `agent`.

`apply` of an undoing: the settlement goes. With an active link the evidence stays and `settlement_reversed` becomes 1; without one the override goes through `withoutTrace`. The actor is `owner`. The revision of a link changes in neither case; the comparison token changes with the revision of the transaction.

### History and answers

`moneyOf(row, base)` in `overrides.ts` gives `{ base_amount: string | null, rate: string | null, settled_entry: string | null }`, the first two as the row shows them. It is the `old_values` and `new_values` of both operations. `link`, `unlink`, `relink`, `statement_deleted` and `revert` add it to theirs only when a settlement lies on one of the two sides, so that every other history entry stays as it is.

The element of `adjusted` for `set_settlement` and `unset_settlement` is `{ transaction_id, revision, hidden, base_amount, rate, converted, settlement }`, the last four as in the row. A `revert` that takes a settlement away has these four beside its own fields, and so has an element of `moved` or `dropped` in the answer of `activate` when a settlement lies on either side: the owner hears at once which totals changed.

### Reversal and matches

`writeMatch` takes `reversed: boolean` (default false) and sets the column on insert and on conflict, so a link that is made again begins without the flag. `keep` copies the flag, `move` hands it on. `unlink` and `drop` end the pairing; a deletion removes it.

### Moves

In `Switch.move` the settlement is set in the same `writeOverride` as the day, from the row as it was before the switch:

- it had none: none, also when `replaced` holds an older one;
- it had one, and the new entry prints an original whose amount and currency are those of the row, in the same direction: `{ amount: entry.billed, entry }`. An original in the base currency counts too: the owner said yes to such a settlement before, and the moving is their decision;
- else none, so also when no original is printed.

`replaced` stays that of the first link. The `relink` entry has the money values when a settlement lies on either side. The next comparison offers `settle` for a row that lost its settlement and can have another.

### The tool

`adjust_transactions` gets the operations `set_settlement` and `unset_settlement`, and the fields `link_id` (string) and `owner_confirmed` (boolean). `set_settlement` requires `link_id`; either field with another operation is `invalid_argument` with its place. There is no amount field, and an unknown field is refused as today.

The handler is asynchronous. A call with at least one `set_settlement`:

1. checks the arguments;
2. returns the stored answer of the key, `ledger.replayed`;
3. `requireReconciliationWrites`;
4. `ledger.settlementSources(owner, adjustments)`: the distinct sources of the rows with a `set_settlement`; `setup_required`, or `not_found` for a row the owner does not have;
5. `refresher.refresh(owner, sources)`; a failed fetch does not end the call, since `refresh_failed` then blocks;
6. `ledger.adjustTransactions`, which checks everything in its write.

Every other call goes from 1 to 6. The expected revision was read before the fetch, so a message or a rate that changes the row makes the entry `stale`: the agent reads again.

### Deleting a statement

The third warning of the first `delete` call also says that settlements stay and that `revert` takes them away.

### The skill

`save-statement` gets a section "Settle foreign purchases" between "Link" and "Add what is missing". Order: `analyze_transactions` for the period of the bill; one `adjust_transactions` with every allowed `settle` (at most 100); the same analysis; a comparison. The owner hears the total before and after. For each entry that `blocked_by` leaves to the owner they see both amounts and are asked; `original_in_base` says that the difference may hold a fee, and the skill never names one as such. An example of `unset_settlement` follows. "Work left for later" keeps the baht alert of a foreign purchase and the investigation of an amount.

## Risks / Trade-offs

- [A reader of `base_amount` is missed and shows the old value] → the table above is the complete list of today; a test settles one row and reads it through every tool and field; `m2/6` can use the same helper.
- [A settlement is proposed as a correction] → it never enters `base_amount`; a test reads an unchanged and a changed message again after a settlement.
- [100 rows on as many statements need as many comparisons in one write] → one comparison for each statement, and rows of one bill are the usual case; a test settles 100 of 500 entries beside 5,000 transactions in one call; it asserts no duration, and its data is prepared before the test, so that the call alone stays under the 500 ms of a unit test.
- [An older version unlinks a settled row, and the settlement stays] → the row shows `settlement`, `unset_settlement` and `revert` fit it, and the documented rollback turns the writes off.
- [An older version replaces a bill and forgets a reversal, or links a row that kept a settlement of a deleted bill and stores `replaced` without it, so that a later unlink takes that settlement away] → the same rollback rule.
- [A changed account in the message stays reported after an owner's yes] → as for a confirmed link; the guide says so.

## Migration Plan

Step 20 runs when the ledger opens, after the copy `bank.db.before-step-20`. Three columns with defaults; no stored value changes. Rollback: set `BANK_RECONCILIATION_WRITES=off`, start the older version; it ignores the columns and shows the values under the settlements. After going forward again every settlement is there. The round trip is in `packages/server/src/ledger-rollback.test.ts`; the implementing session also runs a real older build on a copy with a settled, linked row (list, unlink, deletion with writes on) and reports it in the pull request.

## Open Questions

None.
