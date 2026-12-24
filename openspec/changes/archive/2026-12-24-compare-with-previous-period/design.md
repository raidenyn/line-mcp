## Context

`analyze_transactions` reads grouped rows (`LedgerStore.figures`), puts days into buckets (`intoBuckets`) and builds groups
with a pure function (`summarise`). The decisions, constraints and rejected alternatives are in `brainstorm.md`; this file
adds the contract of the answer and how the parts work together. All paths are under `packages/bank-mcp/src` unless they
start with another folder.

## Goals / Non-Goals

**Goals:**
- The comparison, the same span and the averages of the weekly report in one call, all from one state of the ledger and one "today".
- Both periods grouped once and together.
- `list_transactions` answers as before.

**Non-Goals:**
- A previous-period figure in a time breakdown, any other comparison, a change in percent, shares or averages of the previous period.

## Decisions

### Answer

The request does not change. On 2026-06-05 `{ "filter": { "period": "this_month" }, "group_by": ["merchant"] }` gives,
shortened to one group and without the fields that stay:

```json
{
  "previous_period": { "from": "2026-05-01", "to": "2026-05-31", "timezone": "Asia/Bangkok", "unvalued": { "count": 0, "totals": [] } },
  "previous_same_span": {
    "from": "2026-05-01", "to": "2026-05-05", "timezone": "Asia/Bangkok", "unvalued": { "count": 0, "totals": [] },
    "total": { "income": "52000.00", "outcome": "9500.00", "net": "42500.00", "count": 44 }
  },
  "total": {
    "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
    "daily_average": { "income": "10400.00", "outcome": "1600.00", "net": "8800.00", "days": 5 },
    "previous": { "income": "52000.00", "outcome": "41000.00", "net": "11000.00", "count": 210 }
  },
  "groups": [{
    "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
    "daily_average": { "income": "0.00", "outcome": "1000.00", "net": "-1000.00", "days": 5 },
    "previous": { "income": "0.00", "outcome": "21000.00", "net": "-21000.00", "count": 120 },
    "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
  }]
}
```

| Field | Time bucket in `group_by` | Open end, or nothing before | Closed period |
|---|---|---|---|
| `previous_period`, and `previous` in `total`, each group and each `other` | absent | `null` | given |
| `previous_same_span` | as without a bucket | `null` | given while from ≤ today ≤ to, else `null` |
| `daily_average` | of the bucket for a bucket and all inside it, else of the period | see "Days of an average" | given, `null` before the first day |

- `unvalued` of a compared period covers everything its days match, the left-out ones included, as the `unvalued` of the answer does.
- `share` and `filter` do not change. To list the rows of the previous period, an agent takes the filter it has and puts the days of `previous_period` into it.
- With `counts_in_totals: false` all figures are zero in both periods, and the days are stated as usual.

### Previous period and same span

`ledger/comparison.ts`, pure functions over days as text:

- `previousPeriod(period)`: `null` with an open end. When the period is exactly a month, quarter or year (`bucketStart` of its first day is that day, and the next bucket starts the day after its last), the bucket before. Otherwise the same number of days just before; this covers a day and a week from Saturday to Friday. `null` when it would start before 0000-01-01.
- `sameSpan(period, previous, today)`: from the first day of the previous period, as many days as from the first day to today, both included, cut to the last day of the previous period.
- `daysPassed(period, today)`: the days from the first to the earlier of the last day and today, both included; `null` when that is none or there is no first day.

`today` is that of the resolved filter, taken once with the preset. The periods are worked out from it after the fetch, with no second look at the clock.

### One grouping for both periods

1. The store reads `figures` for the period and, when there is a previous one and no time bucket, again with `{ ...resolved, period: previous }`. Names were resolved once, so both use the same ids.
2. `withPrevious(rows, previousRows)` drops what the previous period left out, and turns each remaining row into one with zero figures and its own under `previous`.
3. `summarise` adds both up. `previous` of a sum is absent when no row has one; the tool writes zeros there.
4. `largestFirst` compares size and count in the period, then size and count in the previous one, then name and id. Without previous rows this is the order of today, so the summary of the list does not change.

A row with several tags stays one row in either period, so `other` and `total` count it once in each.

### Days of an average

The period of the average starts at `from`, or with an open start at `LedgerStore.firstDay`: the day of the first transaction
that the query matches and that counts. It is the earlier of the first date without an instant and the day of the first
instant, by `dayFinder`, so it equals the first day of the first bucket. A bucket brings its own days, and groups inside it
use them. `perDay` in `ledger/money.ts` divides an exact integer and rounds half away from zero.

### Reads

At most three reads of figures (period, previous, span), three of `unvalued` and one of the first day, all without an `await`
in between. SQLite calls are synchronous and no other write can come between them, as today.

## Risks / Trade-offs

- [An agent compares a running month with the whole month before] → the description and the guide say to use `previous_same_span` while a period lasts.
- [Answers grow] → the number of groups stays limited to 1,000 over both levels, and groups of the previous period count.
- [More reads per call] → a read without a time bucket took 40 to 57 ms for 20,000 transactions (measured for #224); the previous period is read without one. The new calls were not measured.
- [Averages of groups do not add up to that of `total`] → stated in the guide.

## Migration Plan

None: no schema step. A rollback removes the new fields.

## Open Questions

None.
