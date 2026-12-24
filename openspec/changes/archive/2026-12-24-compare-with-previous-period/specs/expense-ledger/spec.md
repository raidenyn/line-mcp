## ADDED Requirements

### Requirement: Previous period
Without a time bucket `previous_period` SHALL state the days that the period is compared with, as `period` does: for exactly a calendar month, quarter or year the one before it, for any other period with both ends the same number of days just before it. It SHALL be `null` for a period with an open end and when these days would begin before 0000-01-01. With a time bucket it SHALL be absent.

#### Scenario: Finished periods
- **WHEN** 2026-05-23 to 2026-05-29, March 2026, the first quarter of 2026, the year 2025 and 2026-03-05 to 2026-03-14 are asked for in turn
- **THEN** they are compared with 2026-05-16 to 2026-05-22, February 2026, the last quarter of 2025, the year 2024 and 2026-02-23 to 2026-03-04

#### Scenario: As long as a month
- **WHEN** the period is 2026-03-02 to 2026-04-01
- **THEN** it is compared with the 31 days from 2026-01-30 to 2026-03-01

#### Scenario: Open end
- **WHEN** only `date_from`, only `date_to` or no period is given
- **THEN** `previous_period` is `null`

### Requirement: Figures of the previous period
Without a time bucket `total`, every group at both levels and every `other` SHALL carry `previous`: the four figures of the transactions that the same filter matches in the previous period and that count in totals. It SHALL be `null` when `previous_period` is, and absent with a time bucket. Without one, a group with transactions in only one of the two periods SHALL be there with zeros for the other, and `other` SHALL cover the same values in both.

#### Scenario: Group in one period only
- **WHEN** a merchant has transactions only in the previous period and another only in this one, and the period is broken down by `merchant`
- **THEN** the first has zeros and its sums in `previous`, and the second its sums and zeros in `previous`

#### Scenario: Beyond the limit
- **WHEN** the same is asked for with `limit: 1`
- **THEN** the largest merchant of this period is named, and `other` has the sums of all other merchants in both periods

#### Scenario: Two breakdowns
- **WHEN** a period is broken down by `["merchant", "source"]`
- **THEN** each inner group and each inner `other` has `previous` too, and a source that has transactions of a merchant only in the previous period is in its group

#### Scenario: Time breakdown
- **WHEN** `group_by` is `["week"]`, `["month", "merchant"]` or `["merchant", "month"]`
- **THEN** nothing in the answer has `previous` or `previous_period`, and a merchant that has transactions only in the previous period has no group

#### Scenario: Left out before
- **WHEN** the previous period has a refunded purchase
- **THEN** it is neither in `previous` nor in `left_out`

#### Scenario: Only what does not count
- **WHEN** a closed period is asked for with `counts_in_totals: false`
- **THEN** `total` has zeros, and so has its `previous`

### Requirement: Same span of the previous period
While a period with both ends lasts, from its first to its last day in the owner's timezone, `previous_same_span` SHALL have the `total` of the first days of the previous period, as many as have passed in this one, today included, and never more than that period has. It SHALL state these days as `period` does, with and without a time bucket. For a period that has ended, has not begun or has an open end it SHALL be `null`. The period, the previous one and today SHALL be worked out once per call.

#### Scenario: Tenth of a month
- **WHEN** it is 2026-06-10 and `period: this_month` is asked for, without a breakdown, by `merchant`, by `day` and by `["month", "merchant"]`
- **THEN** each answer has the total of 2026-05-01 to 2026-05-10

#### Scenario: Shorter previous month
- **WHEN** it is 2026-03-31 and `period: this_month` is asked for
- **THEN** the days are 2026-02-01 to 2026-02-28

#### Scenario: Nothing to compare
- **WHEN** the period is the previous month, begins tomorrow or has an open end
- **THEN** `previous_same_span` is `null`

### Requirement: Unvalued transactions of a compared period
`previous_period` and `previous_same_span` SHALL each carry their own `unvalued`, in the shape of that of the answer: the count, and per currency the count and the incoming and outgoing totals of the transactions without a base amount in their days.

#### Scenario: Only in the previous period
- **WHEN** it is 2026-06-05, transactions without a base amount are of 2 May, 4 May and 20 May, and `period: this_month` is asked for
- **THEN** `unvalued` of the answer is empty, that of `previous_period` has all three and that of `previous_same_span` the first two

### Requirement: Daily average
`total`, every group and every `other` SHALL carry `daily_average` with `income`, `outcome` and `net` divided by `days`, exact and rounded half away from zero to the digits of the base currency. `days` SHALL be those of the time bucket for a bucket and everything inside it, else those of the period, as "Days of an average" counts them.

#### Scenario: Finished and unfinished
- **WHEN** 100.00 went out in a finished week, and 1.00 in this month and it is the 5th
- **THEN** the averages are 14.29 over 7 days and 0.20 over 5 days

#### Scenario: Buckets
- **WHEN** it is 2026-06-05 and 2026-05-28 to 2026-07-31 is broken down by `["month", "currency"]`
- **THEN** May and its groups have 4 days, June and its groups 5, July has `daily_average: null`, and `total` has 9 days

#### Scenario: Currency without decimals
- **WHEN** the base currency is JPY, and 5 went out and 2 came in over two days
- **THEN** the averages are `outcome: "3"`, `income: "1"` and `net: "-2"`

### Requirement: Days of an average
The days of an average SHALL be the calendar days of the period or bucket up to today, today included, whether or not they have transactions. An open start SHALL be the day of the first transaction that the query matches and that counts. `daily_average` SHALL be `null` when no day has passed, and when the start is open and no transaction counts.

#### Scenario: No period
- **WHEN** it is 2026-06-05, there is no period and the first transaction that counts is of 2026-05-27
- **THEN** `total` has 10 days, and by `month` May has 5

#### Scenario: Not begun
- **WHEN** the period begins tomorrow
- **THEN** `daily_average` is `null`

## MODIFIED Requirements

### Requirement: Fields beside the figures
The answer of `analyze_transactions` SHALL carry `base_currency`, `unvalued`, `period` and `sources` as `list_transactions` does, and no transaction. Everything in it SHALL show one state of the ledger. It SHALL also carry `previous_same_span` and, without a time bucket, `previous_period`. Without a breakdown it SHALL have neither `groups` nor `other`.

#### Scenario: Same as the list
- **WHEN** `analyze_transactions` without `group_by` and `list_transactions` are called with the same filter
- **THEN** `base_currency`, `unvalued`, `period` and `sources` are equal, and the first answer has besides them only `filter`, `previous_period`, `previous_same_span`, `total` and `left_out`

### Requirement: Breakdown of the figures
With `group_by`, a list of `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag` or a time bucket, the answer SHALL have `groups` with the four figures, one for each value with transactions that count in the period or, without a time bucket, the previous one; buckets follow "Buckets of a period" and "Same groups in every bucket". Those without a value SHALL be a group of their own, with the category `uncategorised` and otherwise `null`. An empty list SHALL equal no `group_by`.

#### Scenario: Each breakdown
- **WHEN** the same week is broken down by each of the seven values in turn
- **THEN** every group, the one without a value included, has the sums of its transactions, and `total` and `left_out` are the same each time

#### Scenario: Account of a card
- **WHEN** transactions of a card and of its account itself are broken down by `account` and by `card`
- **THEN** by `account` all are in the group of the account, and by `card` those of the account itself are in the group `null`

### Requirement: Number of groups
`groups` SHALL name at most `limit` values, 1 to 100 and 20 by default: the largest sum of `income` and `outcome` first, then the higher count, then both in the previous period, then by name. The group without a value SHALL come last, whenever it has transactions, on top of the limit. `other` SHALL have the figures, the share and the number, as `group_count`, of the remaining values, or be `null`. `limit` SHALL NOT concern time buckets. `total` SHALL NOT depend on `limit`.

#### Scenario: More values than the limit
- **WHEN** there are 21 currencies and no `limit`
- **THEN** 20 are in `groups`, `other` has the last one with `group_count: 1`, and with `limit: 100` all are in `groups`, `other` is `null` and `total` is the same

#### Scenario: Equal in this period
- **WHEN** three merchants have the same sum and count in this period and different sums in the previous one
- **THEN** the one with the largest sum in the previous period comes first

#### Scenario: Group without a value
- **WHEN** `limit` is 1 and transactions of three tags and of none are broken down by `tag`
- **THEN** `groups` has the largest tag and `null`

#### Scenario: More buckets than the limit
- **WHEN** seven months are broken down by `month` with `limit: 1`
- **THEN** all seven are in `groups` and `other` is `null`

### Requirement: Which tool answers what
The description of `analyze_transactions` SHALL say that it answers every question about how much, that `list_transactions` shows the rows and that amounts are never added up, how to list the rows behind a figure, that groups of tags may overlap, that in a time breakdown the bucket before is the comparison, and what `previous`, `previous_same_span` and `daily_average` are for. The description of `list_transactions` SHALL send questions about how much to `analyze_transactions`.

#### Scenario: Descriptions
- **WHEN** a client lists the tools
- **THEN** each of the two descriptions names the other tool for the other kind of question
