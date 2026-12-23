## Context

Every row already says whether it counts (`counts_in_totals`), and `LedgerStore.unvalued` already totals over a whole
filter. The decisions, constraints and rejected alternatives are in `brainstorm.md`; this file adds the contract of the
answer and how the parts work together. All paths are under `packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- Figures an agent can report without any arithmetic, over everything the query matches.
- A place for every matching row: one category, or one reason.
- One calculation that M3 extends.

**Non-Goals:**
- Other dimensions, shares, averages, periods side by side, an argument for the limit (M3).
- Any stored figure.

## Decisions

### Request and answer

`include_summary` is an optional boolean, checked by `optionalBoolean`. It is not in the fingerprint of the cursor. With
`true` the answer has `summary` after `period`; otherwise the field is absent. The example
shows one entry of each list, so its numbers do not add up:

```json
"summary": {
  "total": { "income": "1020.50", "outcome": "160.15", "net": "860.35", "count": 7 },
  "groups": [{ "category": "Food", "income": "20.00", "outcome": "150.15", "net": "-130.15", "count": 3 }],
  "other": { "categories": 3, "income": "0.00", "outcome": "6.00", "net": "-6.00", "count": 3 },
  "left_out": [{ "reason": "refunded", "income": "0.00", "outcome": "40.00", "net": "-40.00", "count": 2 }]
}
```

- Amounts are exact decimal text in the digits of the base currency. `net` is `income - outcome` and has a `-` when negative; it is the only signed amount.
- `groups`: at most 20 categories by `income + outcome`, then `count`, both descending, then name; after them `uncategorised` when there are such rows.
- `other`: the figures of the remaining categories and their number, or `null`.
- `total`: all groups and `other`. With nothing to count, its amounts are zero and `groups` is empty.
- `left_out`: only reasons that have rows, in the order `duplicate`, `reversal`, `refunded`, `internal_transfer`, which is also the order in which a reason wins.
- `total.count` plus the counts of `left_out` is the number of rows of the list over all its pages.

A filter works on the summary as on the rows: with `counts_in_totals: true` nothing is left out, with `false` everything is.

### Unvalued rows

A row without a base amount adds 1 to its `count` and nothing to an amount, in `groups` as in `left_out`. The existing
`unvalued` covers all matching rows, left-out ones included, and does not change. When a rate arrives, the row gets its
base amount and the next summary includes it.

### Store and ledger

- `LEFT_OUT_REASON` in `ledger/filter-sql.ts` is a `CASE` that starts with `COUNTS_IN_TOTALS`, so a row has no reason exactly when it counts. `internal_transfer` is the `ELSE`: a new condition in `COUNTS_IN_TOTALS` needs its reason here.
- `LedgerStore.figures(owner, { resolved, ids })` groups the rows of `matching` by reason and, for those that count, by category name, which is unique per owner. Sums leave SQLite as text and become `bigint`, as in `unvalued`.
- `summarise(found)` in the new `ledger/figures.ts` is pure: order, limit, `other`, `total`. The limit is applied there and not in SQL, because the rest must be summed.
- `formatAmount` in `ledger/money.ts` learns negative amounts.
- `tools/list-transactions.ts` calls `figures` right after `listTransactions` and `unvalued`, with no `await` between them, so all three show one state.

M3 can group by another column in `figures` and pass its own limit to `summarise`.

## Risks / Trade-offs

- [An agent reports `left_out` as spending] → the description and the guide say that it is in no category figure.
- [An agent adds the groups of several pages] → the argument's text says that the summary is the same on each page.
- [A summary on every page costs a query each time] → 57 ms for 20,000 rows, and only when asked for.
- [SQLite refuses a sum above 2^63] → more than 1,000 transactions of the largest storable amount; `unvalued` has the same limit.

## Migration Plan

None: no schema step. A rollback removes the argument.

## Open Questions

None.
