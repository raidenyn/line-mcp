## Context

`list_transactions` can sum up its query by category. `LedgerStore.figures` reads one grouped query over the conditions of
the list, and `summarise` orders and caps the groups. The decisions, constraints and rejected alternatives are in
`brainstorm.md`; this file adds the contract of the answer and how the parts work together. All paths are under
`packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- Any filter with none or one of seven breakdowns, in one call, with no arithmetic left to the agent.
- For every figure of `total` and `groups`, a filter that lists exactly its transactions.
- One calculation for the summary and the tool, which the next tasks extend.

**Non-Goals:**
- Time buckets, a second breakdown, previous period, averages (tasks 4 and 5 of M3).
- Transactions in the answer, anything stored, a cursor or write keys.

## Decisions

### Request

- `filter`: `parseFilter`, unchanged semantics; its schema is `FILTER_SCHEMA`, the same object as in `list_transactions`.
- `group_by`: a list. Not a list, more than one entry, or an unknown entry is `invalid_argument` on `group_by`. Absent and `[]` mean no breakdown.
- `limit`: `parseLimit` with 20 and 100. It is checked and has no effect without a breakdown.
- Any other argument is `invalid_argument`; a filter field outside `filter` is told where it belongs. The input schema is loose for that, as in the list.
- Arguments are checked first, then names (`resolveFilter`), then LINE is asked, as in the list.

### Answer

The example is shortened to one group:

```json
{
  "base_currency": "THB", "unvalued": { "count": 0, "totals": [] },
  "period": { "from": "2026-06-01", "to": "2026-06-30", "timezone": "Asia/Bangkok" },
  "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true },
  "total": { "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40 },
  "groups": [{
    "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
    "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
  }],
  "other": {
    "group_count": 3, "income": "0.00", "outcome": "2000.00", "net": "-2000.00", "count": 10,
    "share": { "income": "0.0", "outcome": "25.0" }
  },
  "left_out": [], "sources": []
}
```

- `groups`: by `income + outcome`, then `count`, both descending, then name, then id; at most `limit`. After them the group without a value whenever it has transactions, outside the limit.
- `share`: `part / total` in percent, one digit, rounded half up on integers (`shareTenths`), each part `null` when its total is zero.
- `other`: `null` when every group is named; without a `filter`.
- `total`, `left_out`, `unvalued`: independent of `group_by` and `limit`.

| Breakdown | Value | `filter` of a group | Without a value |
|---|---|---|---|
| `category` | name | `categories: [name]` | `uncategorised`, `categories: ["uncategorised"]` |
| `source` | `{ source_id, label }` | `sources: [source_id]` | cannot happen |
| `account` | `{ id, name }` | `accounts: [id]` | `null`, `has_account: false` |
| `card` | `{ id, name }` | `cards: [id]` | `null`, `has_card: false` |
| `merchant` | name | `merchants: [name]` | `null`, `has_merchant: false` |
| `currency` | code | `currency: code` | cannot happen |
| `tag` | name | `tags: [name]` | `null`, `has_tag: false` |

### Rows behind a figure

The answer's `filter` is the parsed filter with `date_from` and `date_to` from the resolved period instead of `period`, and
with `counts_in_totals: true`. Replacing a field is enough because a group is always inside the request: a request for the
categories A and B has only the groups A and B, so `categories: ["A"]` narrows it, and a field the group does not name stays.
Tags are the exception, since a transaction with tag A may carry tag B that the request did not ask for: when the request
names tags, `figures` reads only these as values.

With `counts_in_totals: false` in the request nothing counts: `filter` is `null`, `total` is zero, `groups` is empty with a
breakdown, and every row is in `left_out`. This falls out of the same code; only the `null` is a case of its own.

### Figures

- `figures(owner, { resolved, ids }, breakdown)` gives each matching row its list of values as JSON text (`BREAKDOWN_VALUES`, `tagValues` in `ledger/filter-sql.ts`) and groups by reason and that text. Rows left out have no values, so there is one result row per reason.
- `summarise(rows, limit)` in `ledger/figures.ts` is pure. A row with several values adds to the group of each; `other` sums the rows that have at least one unnamed value; `total` sums all rows that count.
- The summary of the list calls both with `category` and 20 and keeps its field names (`category`, `categories`).

A second breakdown can group by two such lists, and a time bucket is another expression with exactly one value.

### Filter fields

`has_account`, `has_card`, `has_merchant` and `has_tag` are conditions over the joins that `matching` already has. They sit in
`presenceConditions`, outside `filterConditions`, which is at its complexity limit. They combine with every other field by
AND, so `has_tag: false` with `tags` matches nothing.

### Shared answer parts

`tools/query.ts` takes from `tools/list-transactions.ts` the refusal of unknown arguments, `toFigures`, the period, `sources`
and `incomplete`. The words of `incomplete` stay those of the list.

## Risks / Trade-offs

- [An agent adds up the groups of tags] → the description and the guide say that they overlap, and `total` is in every answer.
- [An agent lists a group with the group's `filter` alone] → description and guide say to replace fields in the answer's `filter`, with an example.
- [`other` of tags overlaps with named groups] → stated in the guide; it is the sum of what it stands for.
- [A renamed or deleted category between the two calls] → the list answers `not_found` for the old name; the agent asks for the figures again.
- [A new transaction between the two calls] → the list has one more row than the figure said, as with any two calls.
- [Large ledgers] → at most 117 ms for 20,000 transactions, synchronous like the list.

## Migration Plan

None: no schema step. A rollback removes the tool and the four fields.

## Open Questions

None.
