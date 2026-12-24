# analyze_transactions

**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add amounts up yourself.

**Prerequisites:** The same as `list_transactions`: a source and templates for its chat. Before the first source it answers `setup_required`.

**Next steps:** Report the figures together with `unvalued`, and with `incomplete` when it is there. To check a figure, list the rows behind it with `list_transactions`, see [Rows behind a figure](#rows-behind-a-figure).

## Arguments

All are optional. Without any, the answer totals every transaction but the marked duplicates.

| Argument | Meaning |
|---|---|
| `filter` | The filter of `list_transactions`, whose guide describes every field, such as `{ "period": "this_month" }`. All filter fields go inside it. |
| `group_by` | A list with one breakdown: `["category"]`, `["source"]`, `["account"]`, `["card"]`, `["merchant"]`, `["currency"]` or `["tag"]`. Without it, or with an empty list, only the totals are returned. |
| `limit` | The most groups to name, 1 to 100, default 20. |

## Result

`analyze_transactions` with `{ "filter": { "period": "this_month" }, "group_by": ["merchant"], "limit": 1 }`:

```json
{
  "base_currency": "THB",
  "unvalued": { "count": 1, "totals": [{ "currency": "VND", "count": 1, "in": "0", "out": "1200000" }] },
  "period": { "from": "2026-06-01", "to": "2026-06-30", "timezone": "Asia/Bangkok" },
  "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true },
  "total": { "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40 },
  "groups": [
    {
      "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
      "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
    },
    {
      "merchant": null, "income": "52000.00", "outcome": "1000.00", "net": "51000.00", "count": 5,
      "share": { "income": "100.0", "outcome": "12.5" }, "filter": { "has_merchant": false }
    }
  ],
  "other": {
    "group_count": 3, "income": "0.00", "outcome": "2000.00", "net": "-2000.00", "count": 10,
    "share": { "income": "0.0", "outcome": "25.0" }
  },
  "left_out": [{ "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }],
  "sources": [{ "provider": "line", "source_id": "C0123456789abcdef", "last_caught_up_at": 1780643160000 }]
}
```

- All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
- `total` covers every transaction that the filter matches and that is income or spending, each once. It does not depend on `group_by` or `limit`.
- `groups` has one entry per value, the ones with the most money moved in and out first. The value is under the name of the breakdown: a name for `category`, `merchant` and `tag`, a code for `currency`, `{ id, name }` for `account` and `card`, `{ source_id, label }` for `source`. An account includes its cards.
- The transactions without a value come last and are always named, on top of `limit`: `uncategorised` for a category, `null` for an account, a card, a merchant or a tag.
- `share` is the part of the `income` and of the `outcome` of `total`, in percent with one digit after the point, `null` when that total is zero. Rounded shares need not add up to 100.
- `other` sums the groups beyond `limit` and says how many they are in `group_count`; it is `null` when all are named. Raise `limit` or narrow the filter to see them.
- With `tag`, a transaction is in the group of each of its tags. The groups may overlap and add up to more than `total`; `other` holds each transaction of the unnamed tags once, also one that a named tag has too. When the filter has `tags`, only these tags have a group.
- `left_out` holds what is no income or spending and in no other figure, by reason: `duplicate`, `reversal`, `refunded`, `internal_transfer`.
- A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included.
- `period`, `sources` and `incomplete` are those of `list_transactions`.

## Rows behind a figure

`filter` of the answer selects exactly the transactions of `total`: the filter of the call with the days of the period, so it still means the same days tomorrow, and `counts_in_totals: true`. The `filter` of a group holds the fields that differ: replace these fields and keep the others. For the first group above:

```json
{ "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true, "merchants": ["7-Eleven"] } }
```

`list_transactions` with it returns the 25 rows. `other` has no filter: raise `limit` first. For the rows of `left_out`, use `counts_in_totals: false`.

When the call itself has `counts_in_totals: false`, nothing it matches is income or spending: `total` is zero, there are no groups, `filter` is `null`, and the figures are in `left_out`.

## When LINE cannot be read

As with `list_transactions`: a call waits at most 15 seconds for LINE, then answers from the stored ledger and names each source that could not be caught up in `incomplete`. The figures may not be full: tell the owner.
