## ADDED Requirements

### Requirement: Summary by category
With `include_summary: true`, and only then, `list_transactions` SHALL return `summary`: `groups` with the figures `income`, `outcome`, `net` and `count` per category, and `total` with their sum. It SHALL cover everything the query matches, whatever the page, in the same state as the page. Transactions without a category SHALL be the group `uncategorised`.

#### Scenario: Several pages
- **WHEN** open and checked transactions, incoming and outgoing, of two categories and of none are listed in three pages with `include_summary`
- **THEN** every page has the same summary, each group has the sums and the number of all its transactions, `uncategorised` is its own group, and `total` is the sum of the groups

#### Scenario: Filter
- **WHEN** a filter or `transaction_ids` match only some transactions
- **THEN** the summary covers exactly those

#### Scenario: Nothing matches
- **WHEN** the query matches no transaction
- **THEN** `groups` and `left_out` are empty, `other` is `null`, and `total` has zero amounts and the count 0

#### Scenario: Not asked for
- **WHEN** `include_summary` is not given
- **THEN** the answer has no `summary`

#### Scenario: Another owner
- **WHEN** another owner of the same chat asks for a summary
- **THEN** it covers only their own transactions, in their own base currency

### Requirement: Amounts of the summary
The amounts of the summary SHALL be exact decimal text in the digits of the base currency. `net` SHALL be `income` minus `outcome`, with a `-` when it is negative.

#### Scenario: More going out than coming in
- **WHEN** a category has 20.00 THB coming in and 150.15 THB going out
- **THEN** its group has `income: "20.00"`, `outcome: "150.15"` and `net: "-130.15"`

#### Scenario: Base currency without decimals
- **WHEN** the base currency is JPY and 5 JPY go out
- **THEN** the group has `income: "0"`, `outcome: "5"` and `net: "-5"`

### Requirement: Transactions left out of the summary
A transaction that does not count in totals SHALL be in no group, in neither `other` nor `total`, and SHALL be in `left_out` exactly once, under the first reason that holds of `duplicate`, `reversal`, `refunded` and `internal_transfer`. Each reason that has transactions SHALL carry the same four figures as a group.

#### Scenario: Each reason
- **WHEN** the list holds a purchase, an internal transfer, a reversal, a refunded purchase and a marked duplicate
- **THEN** only the purchase is in a group, each of the others is in `left_out` under its reason, and the counts of `total` and `left_out` add up to the number of rows of the list

#### Scenario: Several reasons
- **WHEN** a transaction in the category "internal transfer" also has the refunded mark
- **THEN** it is in `left_out` once, under `refunded`

### Requirement: Unvalued transactions in the summary
A transaction without a base amount SHALL be in the `count` of its group or reason and in no amount of the summary.

#### Scenario: Unvalued row on another page
- **WHEN** the first page is asked for with the summary and a transaction of a later page has no base amount
- **THEN** the amounts of its group leave it out, the `count` includes it, and `unvalued` has its amount

#### Scenario: Rate arrives
- **WHEN** the rate of that transaction arrives
- **THEN** the amounts of its group include it and the `count` is unchanged

### Requirement: Size of the summary
The summary SHALL name at most 20 categories, those with the largest sum of `income` and `outcome` first, equal ones by count and then by name, and after them `uncategorised` whenever it has transactions. `other` SHALL carry the four figures of the remaining categories and their number as `categories`, and SHALL be `null` when there are none.

#### Scenario: More categories than the limit
- **WHEN** the query matches transactions of 23 categories and one without a category
- **THEN** the 20 largest categories and `uncategorised` are in `groups`, `other` has the sums of the three smallest and `categories: 3`, and `total` is the sum of all

#### Scenario: Large in both directions
- **WHEN** a category has 50.00 coming in and 50.00 going out, and every other category has less than 100.00 in both together
- **THEN** it comes first, with a `net` of `"0.00"`

#### Scenario: Exactly the limit
- **WHEN** the query matches transactions of 20 categories
- **THEN** all are in `groups` and `other` is `null`

## MODIFIED Requirements

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder, the owner's classification revision and, per source in the query, the last successful catch-up. It SHALL carry no other totals than the summary by category, on request. Its description SHALL tell the agent not to add amounts up.

#### Scenario: No totals
- **WHEN** a list is returned without `include_summary`
- **THEN** the answer has only `base_currency`, `unvalued`, `period`, `transactions`, `classification_revision`, `next_cursor` and `sources`, and `incomplete` when a catch-up failed

#### Scenario: One transaction
- **WHEN** a source holds one stored transaction of 1,234.50 THB going out
- **THEN** its row has `amount: "1234.50"`, `currency: "THB"`, `direction: "out"`, `occurred_at`, `first_seen_at` and `counts_in_totals: true`, and `sources` names the source with its `last_caught_up_at`

#### Scenario: New message
- **WHEN** a bank message arrived since the last refresh and `list_transactions` is called
- **THEN** its transaction is in the list

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** the stored rows are returned and the source's `last_caught_up_at` is unchanged

### Requirement: Cursor of another query
A cursor used with another list, filter, id list or order, or a text that is no cursor, SHALL be answered with `invalid_argument`. Page size, raw text, the change log and the summary MAY change between pages, and the same query written differently SHALL be accepted.

#### Scenario: Same filter written differently
- **WHEN** the next page is asked for with the same sources in another order
- **THEN** the cursor is accepted

#### Scenario: Other filter
- **WHEN** a cursor is used with a filter other than the one it was made with
- **THEN** the answer is `invalid_argument`

#### Scenario: Summary on a later page
- **WHEN** the first page is read without the summary and the second one with `include_summary: true`
- **THEN** the cursor is accepted and the summary covers all pages
