# analyze_transactions

**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing or by two, also over time, beside the figures of the period before and per day. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add, subtract or divide amounts yourself to get a figure that the answer has.

**Prerequisites:** The same as `list_transactions`: a source and templates for its chat. Before the first source it answers `setup_required`.

**Next steps:** Report the figures together with `unvalued`, and with `incomplete` when it is there. To check a figure, list the rows behind it with `list_transactions`, see [Rows behind a figure](#rows-behind-a-figure).

## Arguments

All are optional. Without any, the answer totals every transaction but the marked duplicates.

| Argument | Meaning |
|---|---|
| `filter` | The filter of `list_transactions`, whose guide describes every field, such as `{ "period": "this_month" }`. All filter fields go inside it. |
| `group_by` | A list with one or two breakdowns: `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag`, or a time bucket: `day`, `week`, `month`, `quarter`, `year`. Such as `["category"]`, or `["month", "category"]` for the categories within each month, see [Two breakdowns](#two-breakdowns). At most one is a time bucket. Without it, or with an empty list, only the totals are returned. |
| `limit` | The most groups to name of each breakdown, 1 to 100, default 20. Time buckets are never limited. |

## Result

`analyze_transactions` with `{ "filter": { "period": "this_month" }, "group_by": ["merchant"], "limit": 1 }`:

```json
{
  "base_currency": "THB",
  "unvalued": { "count": 1, "totals": [{ "currency": "VND", "count": 1, "in": "0", "out": "1200000" }] },
  "period": { "from": "2026-06-01", "to": "2026-06-30", "timezone": "Asia/Bangkok" },
  "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true },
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
  "groups": [
    {
      "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
      "daily_average": { "income": "0.00", "outcome": "1000.00", "net": "-1000.00", "days": 5 },
      "previous": { "income": "0.00", "outcome": "21000.00", "net": "-21000.00", "count": 120 },
      "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
    },
    {
      "merchant": null, "income": "52000.00", "outcome": "1000.00", "net": "51000.00", "count": 5,
      "daily_average": { "income": "10400.00", "outcome": "200.00", "net": "10200.00", "days": 5 },
      "previous": { "income": "52000.00", "outcome": "11000.00", "net": "41000.00", "count": 40 },
      "share": { "income": "100.0", "outcome": "12.5" }, "filter": { "has_merchant": false }
    }
  ],
  "other": {
    "group_count": 3, "income": "0.00", "outcome": "2000.00", "net": "-2000.00", "count": 10,
    "daily_average": { "income": "0.00", "outcome": "400.00", "net": "-400.00", "days": 5 },
    "previous": { "income": "0.00", "outcome": "9000.00", "net": "-9000.00", "count": 50 },
    "share": { "income": "0.0", "outcome": "25.0" }
  },
  "left_out": [{ "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }],
  "sources": [{ "provider": "line", "source_id": "C0123456789abcdef", "last_caught_up_at": 1780643160000 }]
}
```

- All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
- `total` covers every transaction that the filter matches and that is income or spending, each once. It does not depend on `group_by` or `limit`.
- `groups` has one entry per value; time buckets come in time order, see [Over time](#over-time), other values with the most money moved in and out first. The value is under the name of the breakdown: a name for `category`, `merchant` and `tag`, a code for `currency`, `{ id, name }` for `account` and `card`, `{ source_id, label }` for `source`. An account includes its cards.
- The transactions without a value come last and are always named, on top of `limit`: `uncategorised` for a category, `null` for an account, a card, a merchant or a tag.
- `share` is the part of the `income` and of the `outcome` of `total`, in percent with one digit after the point, `null` when that total is zero. Rounded shares need not add up to 100.
- `other` sums the groups beyond `limit` and says how many they are in `group_count`; it is `null` when all are named, and time buckets are never in it. Raise `limit` or narrow the filter to see them.
- With `tag`, a transaction is in the group of each of its tags. The groups may overlap and add up to more than `total`; `other` holds each transaction of the unnamed tags once, also one that a named tag has too. When the filter has `tags`, only these tags have a group.
- `left_out` holds what is no income or spending and in no other figure, by reason: `hidden`, `duplicate`, `reversal`, `refunded`, `refund_pair`, `internal_transfer`. `refund_pair` is a purchase and its full refund that [`adjust_transactions`](adjust_transactions.md) paired, both inside the period; with one side inside, that one counts as any other. `hidden` is a transaction that was hidden with `adjust_transactions`, such as an added payment taken back or an alert that is no payment; it is here only when the filter returns hidden rows, such as with `hidden: true`, and no other figure has it.
- A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included.
- A payment whose amount or day was corrected counts with the corrected values.
- `period`, `sources` and `incomplete` are those of `list_transactions`. So an account without LINE can be named in `filter.sources`, and it is in neither of the two.

## Beside the period before

Without a time bucket, `previous` in `total`, in every group at both levels and in `other` has the figures of the period before, for the same filter. `previous_period` states its days and has its own `unvalued`: report that too when you compare.

- A calendar month, quarter or year is compared with the one before it, any other period with the same number of days just before it: a day with the day before, a week from Saturday to Friday with the week before.
- A period with an open end is not compared: `previous_period` and every `previous` are `null`. In a time breakdown they are absent, because the bucket before is the comparison.
- A group that has transactions only in the period before is there too, with zeros for this one: a category that fell to nothing. Groups are ordered, and chosen for `limit`, by this period first and then by the one before. `other` has the same groups in both.
- **A period that has not ended** is compared with `previous_same_span`: the total of the first days of the period before, as many as have passed in this one, today included, and never more than that period has. On the 10th it is the first 10 days of the month before, and on 31 March all of February. It states its days, has its own `unvalued`, and comes with and without a time bucket. It is `null` for a period that has ended, has not begun or has an open end. `previous` is the whole period before, so say so when you report it beside a month that is still running.

To see the rows behind a figure of the period before, take the filter for this period, see [Rows behind a figure](#rows-behind-a-figure), and put `from` and `to` of `previous_period` or `previous_same_span` into its `date_from` and `date_to`. Refund pairs of the period before are judged by its own days; when the filter of the call has `report_period`, leave that out of the list of a period before.

## Per day

`daily_average` in `total`, in every group and in `other` is the figure divided by `days`: the calendar days of the period up to today, today included, whether or not they have transactions. It is rounded to the base currency, so the averages of groups need not add up to that of `total`.

- A time bucket, and every group inside it, has the days of that bucket.
- Without `date_from` the days start with the first transaction that counts.
- It is `null` when no day has passed, or when there is no first transaction to start from.

## Over time

A time bucket answers "how did it develop": the category Car&Bike by month is one call, everything tagged "AI" by quarter another.

```json
{ "filter": { "period": "this_year", "categories": ["Car&Bike"] }, "group_by": ["month"] }
{ "filter": { "tags": ["AI"] }, "group_by": ["quarter"] }
```

```json
{
  "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "0.00", "outcome": "2400.00", "net": "-2400.00", "count": 3,
  "daily_average": { "income": "0.00", "outcome": "77.42", "net": "-77.42", "days": 31 },
  "share": { "income": null, "outcome": "30.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" }
}
```

- The bucket before is the comparison: compare a month with the entry before it, and make no second call for the previous period.
- A bucket states its first and last day. A week runs from Saturday to Friday. A transaction is on its day in the owner's timezone, as in the `period` of a filter.
- The first and the last bucket end where the period ends, so they may be shorter than the others: say so when you compare them.
- Every bucket of the period is there, one without transactions with zeros. Without `date_from` they start with the first transaction that counts; without `date_to` they end today, or with the last transaction when that is later.

## Two breakdowns

With two, the first one is outside: each of its groups has `groups` and `other` of its own by the second. `["month", "category"]` gives the categories of each month, `["category", "month"]` the months of each category.

```json
{
  "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
  "daily_average": { "income": "1677.42", "outcome": "258.06", "net": "1419.35", "days": 31 },
  "share": { "income": "50.0", "outcome": "40.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" },
  "groups": [
    {
      "category": "Food", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
      "daily_average": { "income": "0.00", "outcome": "161.29", "net": "-161.29", "days": 31 },
      "share": { "income": "0.0", "outcome": "25.0" },
      "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31", "categories": ["Food"] }
    }
  ],
  "other": {
    "group_count": 3, "income": "52000.00", "outcome": "3000.00", "net": "49000.00", "count": 15,
    "daily_average": { "income": "1677.42", "outcome": "96.77", "net": "1580.65", "days": 31 },
    "share": { "income": "50.0", "outcome": "15.0" }
  }
}
```

- `share` is always the part of `total` of the whole answer, also in an inner group.
- With a time bucket outside, every bucket names the same inner groups, chosen by their size over the whole period, so they can be compared line by line. One without transactions in a bucket has zeros there, and `group_count` of `other` is the same in every bucket.
- Otherwise each outer group names its own largest inner groups.
- An answer has at most 1,000 groups, inner ones included. A call that would give more is `invalid_argument`: take a longer time bucket, a shorter period or a lower `limit`.

## Rows behind a figure

`filter` of the answer selects exactly the transactions of `total`: the filter of the call with the days of the period, so it still means the same days tomorrow, and `counts_in_totals: true`. The `filter` of a group holds the fields that differ: replace these fields and keep the others. For the first group above:

```json
{ "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true, "merchants": ["7-Eleven"] } }
```

`list_transactions` with it returns the 25 rows. The `filter` of a group inside another holds the fields of both, so take only that one. When the owner has a refund pair, the `filter` of a time bucket also has `report_period`, the days of the call, and passes it to the groups inside: keep it, so that a purchase and its refund in two buckets stay out of both lists as they are out of both figures. `other` has no filter: raise `limit` first. For the rows of `left_out`, use `counts_in_totals: false`.

When the call itself has `counts_in_totals: false`, nothing it matches is income or spending: `total` is zero, there are no groups but the buckets of a time breakdown, with zeros, `filter` is `null` everywhere, and the figures are in `left_out`.

## When LINE cannot be read

As with `list_transactions`: a call waits at most 15 seconds for LINE, then answers from the stored ledger and names each source that could not be caught up in `incomplete`. The figures may not be full: tell the owner.
