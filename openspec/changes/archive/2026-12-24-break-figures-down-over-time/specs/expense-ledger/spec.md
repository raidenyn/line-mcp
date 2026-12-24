## ADDED Requirements

### Requirement: Time buckets
With `day`, `week`, `month`, `quarter` or `year` in `group_by` each transaction SHALL be in the bucket of its day, as "Periods" gives it. A week SHALL run from Saturday to Friday and a quarter SHALL start in January, April, July or October. Buckets SHALL come in time order, SHALL not be limited and SHALL never be in `other`.

#### Scenario: Each bucket
- **WHEN** transactions with an instant and with only a day lie on both sides of the ends of a day, week, month, quarter and year, and a closed period around them is broken down by each time bucket in turn
- **THEN** each transaction is in the bucket of its day in the owner's timezone, and the buckets add up to `total`

#### Scenario: Source in another timezone
- **WHEN** the owner is in `Asia/Bangkok` and a source in `Asia/Tokyo` has a transaction at 01:30 on Saturday, Tokyo time
- **THEN** it is in the week that ends on Friday and in the day of that Friday

#### Scenario: Clock change at midnight
- **WHEN** a clock change skips or repeats midnight in the owner's timezone
- **THEN** a transaction near it is in the same day by `day` as with the period filter

### Requirement: Buckets of a period
Every bucket of the period SHALL be returned, one without transactions with zeros, and the first and the last SHALL be cut to the period. An open start SHALL be the day of the first transaction that counts, and an open end today or the day of the last transaction that counts when that is later. There SHALL be no buckets when the start is open and no transaction counts, or when an open end lies before the start.

#### Scenario: Cut ends
- **WHEN** 2025-12-30 to 2026-06-06 is broken down by `quarter`
- **THEN** the buckets are 2025-12-30 to 2025-12-31, 2026-01-01 to 2026-03-31 and 2026-04-01 to 2026-06-06

#### Scenario: Preset that has not ended
- **WHEN** it is 2026-06-05 and `period: this_month` is broken down by `week`
- **THEN** the buckets reach to 2026-06-30

#### Scenario: Open period
- **WHEN** it is 2026-06-05, the first transaction that counts is of 2026-04-20 and there is no period
- **THEN** the months are 2026-04-20 to 2026-04-30, 2026-05-01 to 2026-05-31 with zeros and 2026-06-01 to 2026-06-05

#### Scenario: Start after today
- **WHEN** it is 2026-06-05 and only `date_from: 2026-06-06` is given
- **THEN** there are no buckets, but with a transaction of 2026-07-02 they reach from 2026-06-06 to 2026-07-02

### Requirement: Two breakdowns
With two entries in `group_by` the groups of the first SHALL each have, beside their own figures, `groups` and `other` by the second, over the transactions of that group. `limit` SHALL hold for each breakdown that is no time bucket. `share` SHALL be measured against `total` of the answer at both levels. The `other` of the first breakdown SHALL have no groups inside.

#### Scenario: Category by month
- **WHEN** the category Food is asked for with `group_by: ["category", "month"]`
- **THEN** the group Food has every month of the period with its sums, and its `other` is `null`

#### Scenario: Two that are not time
- **WHEN** transactions of two accounts, two categories and none are broken down by `["account", "category"]`
- **THEN** each account has only the categories of its own transactions, largest first, and `uncategorised` last where it has such transactions

#### Scenario: More inner groups than the limit
- **WHEN** an outer group has more inner values than `limit`
- **THEN** it has its own `other` with the figures and the number of the values that are not named in it

#### Scenario: Same outer figures
- **WHEN** a period is broken down by `["month"]` and by `["month", "category"]`
- **THEN** the months have the same figures, shares and filters in both answers

### Requirement: Same groups in every bucket
With a time bucket first, the named inner groups SHALL be chosen once, by their size over the whole query, and SHALL stand in every bucket in the same order, with zeros where a bucket has none of their transactions; so SHALL the group without a value when the query has such a transaction. When values are beyond the limit, every bucket SHALL have `other` with the same `group_count`.

#### Scenario: Limit of one
- **WHEN** May has only uncategorised transactions, June also some of Work and Food, Work being the largest, and `["month", "category"]` is asked for with `limit: 1`
- **THEN** both months have the groups Work and `uncategorised` and an `other` with `group_count: 1`, in May with zeros for Work and `other`

### Requirement: Size of an analysis
An answer SHALL hold at most 1,000 groups over both levels, `other` not counted. A request that would give more SHALL be answered with `invalid_argument` that names `group_by` and says what helps: a longer time bucket, a shorter period or a lower limit, as far as they apply.

#### Scenario: Days of a long period
- **WHEN** 1,000 days and then 1,001 days are broken down by `day`
- **THEN** the first answer has 1,000 groups and the second is `invalid_argument` and names a longer time bucket and a shorter period

#### Scenario: Two that are not time
- **WHEN** 21 currencies with 51 tags each are broken down by `["currency", "tag"]` with `limit: 100`
- **THEN** the answer is `invalid_argument` and names a shorter period and a lower limit

#### Scenario: Both levels
- **WHEN** 251 days with three currencies are broken down by `["day", "currency"]`
- **THEN** the answer is `invalid_argument` and also names a lower limit

## MODIFIED Requirements

### Requirement: Breakdown of the figures
With `group_by`, a list of `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag` or a time bucket, the answer SHALL have `groups` with the four figures, one for each value with transactions that count; for time buckets and the groups in them "Buckets of a period" and "Same groups in every bucket" hold. The transactions without a value SHALL be a group of their own, with the category `uncategorised` and otherwise `null`. An empty list SHALL be the same as no `group_by`.

#### Scenario: Each breakdown
- **WHEN** the same week is broken down by each of the seven values in turn
- **THEN** every group, the one without a value included, has the sums of its transactions, and `total` and `left_out` are the same each time

#### Scenario: Account of a card
- **WHEN** transactions of a card and of its account itself are broken down by `account` and by `card`
- **THEN** by `account` all are in the group of the account, and by `card` those of the account itself are in the group `null`

### Requirement: Value of a group
A group SHALL carry its value under the name of the breakdown: the name of a category, merchant or tag, the code of a currency, `id` and `name` of an account or card, `source_id` and `label` of a source, and the first and the last day of a time bucket as `from` and `to`.

#### Scenario: Value of each kind
- **WHEN** transactions of the source "Cards", the card "Visa" and the category "Food" are broken down by `source`, `card` and `category`
- **THEN** the groups have `source` with the `source_id` and the label "Cards", `card` with the id and the name "Visa", and `category: "Food"`

#### Scenario: Value of a time bucket
- **WHEN** May 2026 is broken down by `month`
- **THEN** the group has `month: { "from": "2026-05-01", "to": "2026-05-31" }`

### Requirement: Number of groups
`groups` SHALL name at most `limit` values, 1 to 100 and 20 by default: those with the largest sum of `income` and `outcome` first, equal ones by count and then by name. The group without a value SHALL come last, whenever it has transactions, on top of the limit. `other` SHALL have the figures, the share and the number, as `group_count`, of the remaining values, or be `null` when there are none. `limit` SHALL NOT concern time buckets. `total` SHALL NOT depend on `limit`.

#### Scenario: More values than the limit
- **WHEN** there are 21 currencies and no `limit`
- **THEN** 20 are in `groups`, `other` has the last one with `group_count: 1`, and with `limit: 100` all are in `groups`, `other` is `null` and `total` is the same

#### Scenario: Group without a value
- **WHEN** `limit` is 1 and transactions of three tags and of none are broken down by `tag`
- **THEN** `groups` has the largest tag and `null`

#### Scenario: More buckets than the limit
- **WHEN** seven months are broken down by `month` with `limit: 1`
- **THEN** all seven are in `groups` and `other` is `null`

### Requirement: Transactions behind a figure
The answer SHALL carry `filter`, which selects exactly the transactions of `total`: that of the request with `date_from` and `date_to` in place of `period`, and with `counts_in_totals: true`. Each group SHALL carry `filter` with the fields that, put into the filter of the answer in place of its own, select exactly its transactions; a time bucket has its days there, and a group inside another the fields of both. `other` SHALL carry none.

#### Scenario: Rows of each group
- **WHEN** `period: this_week` is broken down by each of the seven values and `list_transactions` is called with the filter of the answer and that of each group combined
- **THEN** it returns exactly the transactions of that group, the one without a value included, also when the next week has begun in between

#### Scenario: Request that names values
- **WHEN** the request names two accounts and a card of one of them and is broken down by `account`
- **THEN** the filter of the group replaces `accounts` and the card of the request stays, and both together list the transactions of the group

#### Scenario: Rows of a bucket and of an inner group
- **WHEN** a request is broken down by a time bucket, by a tag and a quarter, or by two values, and `list_transactions` is called with the filter of the answer and that of a bucket or an inner group combined
- **THEN** it returns exactly the transactions of that bucket or inner group

### Requirement: Nothing that counts is asked for
With `counts_in_totals: false` in the filter, `analyze_transactions` SHALL answer with `filter: null`, a `total` of zero and every matching transaction in `left_out`, and with a breakdown also with empty `groups` and `other: null`. Only a time bucket as the first breakdown SHALL still give the buckets of the period, with zeros and `filter: null`, and with a second breakdown empty `groups` and `other: null` in each.

#### Scenario: Only what does not count
- **WHEN** a week with an internal transfer, a reversal and a refunded purchase is asked for with `counts_in_totals: false` and `group_by: ["tag"]`
- **THEN** `left_out` has the three reasons, `total` has zero amounts and the count 0, `groups` is empty, and `other` and `filter` are `null`

#### Scenario: Over time
- **WHEN** the same week is asked for with `counts_in_totals: false` and `group_by: ["month", "tag"]`
- **THEN** its two months are there with zeros, `filter: null`, empty `groups` and `other: null`

### Requirement: Arguments of an analysis
A `group_by` that is no list, has more than two entries, an entry that is no breakdown, the same entry twice or two time buckets, a `limit` outside 1 to 100, and any argument other than `filter`, `group_by` and `limit` SHALL be answered with `invalid_argument` that names it, also before setup and before any fetch. For a filter field outside `filter` the message SHALL say where it belongs.

#### Scenario: Two breakdowns
- **WHEN** `group_by` is `["month", "day"]` or `["tag", "tag"]`
- **THEN** the answer is `invalid_argument` and names `group_by`

#### Scenario: No list of breakdowns
- **WHEN** `group_by` is `["category", "tag", "month"]`, `["shop"]`, `"category"` or `null`
- **THEN** the answer is `invalid_argument` and names `group_by`

#### Scenario: Arguments of other tools
- **WHEN** `transaction_ids`, `cursor` or `idempotency_key` is given
- **THEN** the answer is `invalid_argument` and names it

### Requirement: Which tool answers what
The description of `analyze_transactions` SHALL say that it answers every question about how much, that `list_transactions` shows the rows and that amounts are never added up, how to list the rows behind a figure, that groups of tags may overlap, and that in a time breakdown the bucket before is the comparison. The description of `list_transactions` SHALL send questions about how much to `analyze_transactions`.

#### Scenario: Descriptions
- **WHEN** a client lists the tools
- **THEN** each of the two descriptions names the other tool for the other kind of question
