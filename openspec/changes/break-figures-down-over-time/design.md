## Context

`analyze_transactions` reads one grouped query (`LedgerStore.figures`) and builds its groups with a pure function
(`summarise`). A row carries the list of its values in the breakdown. The decisions, constraints and rejected alternatives
are in `brainstorm.md`; this file adds the contract of the answer and how the parts work together. All paths are under
`packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- Any filter with any breakdown over time, and any two breakdowns, in one call.
- The bucket of a transaction is the one whose `filter` lists it, without exception.
- One calculation for the summary of the list and for one or two breakdowns.

**Non-Goals:**
- Previous period, same-span total, daily average (task 5 of M3), a configurable week, three breakdowns.

## Decisions

### Request

- `group_by`: a list of none, one or two of the twelve breakdowns. Not a list, three entries, an unknown entry, the same one twice or two time buckets is `invalid_argument` on `group_by`, before setup and before any fetch.
- `limit`: the number of values named of each breakdown that is no time bucket.

### Answer

The same field names at both levels. Shortened to one group of each level:

```json
{
  "total": { "income": "104000.00", "outcome": "20000.00", "net": "84000.00", "count": 90 },
  "groups": [{
    "month": { "from": "2026-05-01", "to": "2026-05-31" },
    "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
    "share": { "income": "50.0", "outcome": "40.0" },
    "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" },
    "groups": [{
      "category": "Food", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
      "share": { "income": "0.0", "outcome": "25.0" },
      "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31", "categories": ["Food"] }
    }],
    "other": {
      "group_count": 3, "income": "52000.00", "outcome": "3000.00", "net": "49000.00", "count": 15,
      "share": { "income": "50.0", "outcome": "15.0" }
    }
  }],
  "other": null
}
```

- With one breakdown a group has neither `groups` nor `other`, so the answers of today do not change.
- `share` is measured against `total` at both levels.
- The `filter` of an inner group is the outer one with the inner fields added. Two different breakdowns never use the same field, so nothing is overwritten.
- `other` has no `filter` and no groups inside.

### Buckets of a period

| Period | First day | Last day |
|---|---|---|
| closed, or a preset | its first day | its last day, also when it lies ahead |
| open start | the day of the first transaction that counts; without one there are no buckets | — |
| open end | — | today, or the day of the last transaction that counts when that is later |

There are no buckets when the last day lies before the first. Buckets are natural days, weeks from Saturday, months, quarters
from January and years; the first and the last are cut to the period. With a time bucket inside, every outer group has all
buckets of the period.

### Which groups are named

| Outer | Inner groups |
|---|---|
| time bucket | chosen once over the whole query: the largest `limit` values, then the group without a value when the query has one. Each bucket has them all, in this order, with zeros where it has nothing. `other` holds the remaining values, with the same `group_count` in each bucket. |
| other breakdown | each outer group chooses among its own transactions, as a single breakdown does |
| other breakdown, time bucket inside | all buckets, `other: null` |

### Days

`dayFinder` in `ledger/dates.ts` gives the day whose span from its `startOfDay` to that of the next day holds an instant.
The period filter uses the same two starts, so a bucket and its `filter` cannot disagree, also where a clock change repeats or
skips midnight. No timezone is a day or more away from UTC, so only the UTC day, the one before and the one after are
candidates. It keeps the starts it worked out: one takes about a millisecond. The store registers it as the SQL function
`ledger_day(timezone, instant)`; a transaction without an instant uses its `date`.

### From rows to groups

1. `figures(owner, query, breakdowns)` groups by reason and the values of both breakdowns. A row has `values` for the first and `within` for the second. A time breakdown gives the day as its one value.
2. `intoBuckets(rows, breakdowns, period, today, most)` in `ledger/buckets.ts` replaces days by buckets and returns the level of each breakdown: the list of buckets, or `null` for "the largest". Without a time breakdown it returns the rows as they are.
3. `summarise(rows, limit, levels)` in `ledger/figures.ts` builds the groups of both levels. `levels` defaults to one breakdown by size, which is what the summary of the list uses.
4. The tool counts the groups of both levels, refuses more than 1,000, and writes the answer.

A row with several tags stays one row with several values at either level, so each `other` and `total` counts it once.

### Size of an answer

`intoBuckets` stops at 1,001 buckets, so a request for ten thousand years of days is refused and not computed. The refusal
is `invalid_argument` on `group_by`: "This would give more than 1000 groups. What helps: a longer time bucket, a shorter
period, a lower limit." It names only what helps for the request: the first two with a time bucket, else "a narrower
filter", and the limit with two breakdowns. It comes after the fetch, because the number depends on the ledger.

## Risks / Trade-offs

- [A cut bucket is compared with a full one] → it states its days, and the guide says to mention it.
- [`other` of a bucket says 3 groups and has a count of 0] → stated in the guide: it is the same line in every bucket.
- [First call by time after a start is slow on a long ledger] → 970 ms once for three years of days, then about 0.1 s.
- [Starts of days stay in memory] → one number for each day and timezone that a ledger uses.
- [A refused request has waited for LINE] → at most 15 seconds, as every call; the next one finds the sources caught up.
- [Large answers] → at most 1,000 groups.

## Migration Plan

None: no schema step. A rollback removes the new values of `group_by`.

## Open Questions

None.
