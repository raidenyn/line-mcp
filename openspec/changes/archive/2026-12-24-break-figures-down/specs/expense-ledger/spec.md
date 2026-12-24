## ADDED Requirements

### Requirement: Figures of a query
`analyze_transactions` SHALL take the `filter` of `list_transactions`, refresh the sources it covers and return `total`, with `income`, `outcome`, `net` and `count` of every matching transaction that counts in totals, in exact decimal text of the base currency. Transactions that do not count SHALL be in no other figure than `left_out`, by the reasons and in the form of the summary.

#### Scenario: Same as the summary
- **WHEN** a week holds transactions in and out, open and checked, one without a base amount, an internal transfer, a reversal and a refunded purchase, and `analyze_transactions` gets the filter `period: this_week` and no `group_by`
- **THEN** `total` and `left_out` have the sums of these transactions and equal those of `list_transactions` with `include_summary` for the same filter

#### Scenario: No filter
- **WHEN** it is called without arguments
- **THEN** it totals everything but marked duplicates, and `period` is `null`

#### Scenario: Without a base amount
- **WHEN** a matching transaction of 10.00 USD has no base amount
- **THEN** it is in `count` and in no amount of `total`, and `unvalued` has its 10.00 USD

### Requirement: Fields beside the figures
The answer of `analyze_transactions` SHALL carry `base_currency`, `unvalued`, `period` and `sources` as `list_transactions` does, and no transaction. Everything in it SHALL show one state of the ledger. Without a breakdown it SHALL have neither `groups` nor `other`.

#### Scenario: Same as the list
- **WHEN** `analyze_transactions` without `group_by` and `list_transactions` are called with the same filter
- **THEN** `base_currency`, `unvalued`, `period` and `sources` are equal, and the first answer has besides them only `filter`, `total` and `left_out`

### Requirement: Breakdown of the figures
With `group_by`, a list of one of `category`, `source`, `account`, `card`, `merchant`, `currency` and `tag`, the answer SHALL have `groups`, one for each value with transactions that count, with the four figures. The transactions without a value SHALL be a group of their own, with the category `uncategorised` and otherwise `null`. An empty list SHALL be the same as no `group_by`.

#### Scenario: Each breakdown
- **WHEN** the same week is broken down by each of the seven values in turn
- **THEN** every group, the one without a value included, has the sums of its transactions, and `total` and `left_out` are the same each time

#### Scenario: Account of a card
- **WHEN** transactions of a card and of its account itself are broken down by `account` and by `card`
- **THEN** by `account` all are in the group of the account, and by `card` those of the account itself are in the group `null`

### Requirement: Value of a group
A group SHALL carry its value under the name of the breakdown: the name of a category, merchant or tag, the code of a currency, `id` and `name` of an account or card, and `source_id` and `label` of a source.

#### Scenario: Value of each kind
- **WHEN** transactions of the source "Cards", the card "Visa" and the category "Food" are broken down by `source`, `card` and `category`
- **THEN** the groups have `source` with the `source_id` and the label "Cards", `card` with the id and the name "Visa", and `category: "Food"`

### Requirement: Share of a group
Each group and `other` SHALL carry `share` with `income` and `outcome`: its part of the same figure of `total` in percent, as text with one digit after the point, rounded half up. A part SHALL be `null` when that figure of `total` is zero.

#### Scenario: Shares
- **WHEN** 170.00 go out in total and 150.00 of them in one group
- **THEN** the group has the share `outcome: "88.2"`

#### Scenario: Nothing came in
- **WHEN** no matching transaction came in
- **THEN** every share has `income: null`

### Requirement: Number of groups
`groups` SHALL name at most `limit` values, 1 to 100 and 20 by default: those with the largest sum of `income` and `outcome` first, equal ones by count and then by name. The group without a value SHALL come last, whenever it has transactions, on top of the limit. `other` SHALL have the four figures, the share and the number, as `group_count`, of the remaining values, and SHALL be `null` when there are none. `total` SHALL NOT depend on `limit`.

#### Scenario: More values than the limit
- **WHEN** there are 21 currencies and no `limit`
- **THEN** 20 are in `groups`, `other` has the last one with `group_count: 1`, and with `limit: 100` all are in `groups`, `other` is `null` and `total` is the same

#### Scenario: Group without a value
- **WHEN** `limit` is 1 and transactions of three tags and of none are broken down by `tag`
- **THEN** `groups` has the largest tag and `null`

### Requirement: Breakdown by tag
With `tag` a transaction SHALL be in the group of each of its tags and once in `total`. `other` SHALL have every transaction with at least one tag that is not named, once. When the filter names tags, only these SHALL have groups.

#### Scenario: Two tags
- **WHEN** a transaction carries "Trip" and "AI"
- **THEN** it is in both groups and once in `total`

#### Scenario: Two tags beyond the limit
- **WHEN** a transaction carries two tags that are both not named
- **THEN** it is in `other` once, and `group_count` counts both tags

#### Scenario: Tag filter
- **WHEN** the filter names "AI" and a matching transaction also carries "Trip"
- **THEN** the only group is "AI"

### Requirement: Transactions behind a figure
The answer SHALL carry `filter`, which selects exactly the transactions of `total` in `list_transactions`: the filter of the request with `date_from` and `date_to` in place of `period`, and with `counts_in_totals: true`. Each group SHALL carry `filter` with the fields that, put into the filter of the answer in place of its own, select exactly the transactions of the group. `other` SHALL carry none.

#### Scenario: Rows of each group
- **WHEN** `period: this_week` is broken down by each of the seven values and `list_transactions` is called with the filter of the answer and that of each group combined
- **THEN** it returns exactly the transactions of that group, the one without a value included, also when the next week has begun in between

#### Scenario: Request that names values
- **WHEN** the request names two accounts and a card of one of them and is broken down by `account`
- **THEN** the filter of the group replaces `accounts` and the card of the request stays, and both together list the transactions of the group

### Requirement: Nothing that counts is asked for
With `counts_in_totals: false` in the filter, `analyze_transactions` SHALL answer with `filter: null`, a `total` of zero and every matching transaction in `left_out`, and with a breakdown also with empty `groups` and `other: null`.

#### Scenario: Only what does not count
- **WHEN** a week with an internal transfer, a reversal and a refunded purchase is asked for with `counts_in_totals: false` and `group_by: ["tag"]`
- **THEN** `left_out` has the three reasons, `total` has zero amounts and the count 0, `groups` is empty, and `other` and `filter` are `null`

### Requirement: Transactions without a value in a filter
The filter fields `has_account`, `has_card`, `has_merchant` and `has_tag` SHALL be booleans: `true` matches the transactions with an account, a card, a merchant or a tag, and `false` exactly the others. A transaction of a card SHALL have the account of the card.

#### Scenario: With and without
- **WHEN** a list is asked for with one of the four fields as `false` and then as `true`
- **THEN** the first has exactly the transactions without that value and the second all others

#### Scenario: Account itself
- **WHEN** a transaction belongs to an account and to no card
- **THEN** `has_account: true` and `has_card: false` match it

#### Scenario: Tagging
- **WHEN** a tag is added by the filter `has_tag: false`
- **THEN** exactly the transactions that the list returned for this filter before the call carry the tag

### Requirement: Arguments of an analysis
A `group_by` that is no list, has more than one entry or an entry that is no breakdown, a `limit` outside 1 to 100, and any argument other than `filter`, `group_by` and `limit` SHALL be answered with `invalid_argument` that names it, also before setup and before any fetch. For a filter field outside `filter` the message SHALL say where it belongs.

#### Scenario: Two breakdowns
- **WHEN** `group_by` is `["category", "tag"]`, `["month"]`, `"category"` or `null`
- **THEN** the answer is `invalid_argument` and names `group_by`

#### Scenario: Arguments of other tools
- **WHEN** `transaction_ids`, `cursor` or `idempotency_key` is given
- **THEN** the answer is `invalid_argument` and names it

### Requirement: Figures are private to their owner
`analyze_transactions` SHALL total only the caller's transactions, in the caller's base currency, and group them only by the caller's categories, accounts, cards, merchants and tags. A name or id of another owner in its filter SHALL be `not_found` before any fetch.

#### Scenario: Same chat
- **WHEN** two owners follow the same chat and one of them has categories, accounts, cards, merchants and tags for it
- **THEN** the other gets only their own figures, in one group without a value for each of these breakdowns

#### Scenario: Name of another owner
- **WHEN** the filter names a source, account, card, category, merchant or tag that only another owner has
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Which tool answers what
The description of `analyze_transactions` SHALL say that it answers every question about how much, that `list_transactions` shows the rows and that amounts are never added up, how to list the rows behind a figure, and that groups of tags may overlap. The description of `list_transactions` SHALL send questions about how much to `analyze_transactions`.

#### Scenario: Descriptions
- **WHEN** a client lists the tools
- **THEN** each of the two descriptions names the other tool for the other kind of question

## MODIFIED Requirements

### Requirement: Bank tool envelope
The answers of all nine bank tools, those beside the five messenger tools, SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a bank tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a bank tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field

### Requirement: Setup required before the first source
Before an owner has a source, `ledger_status`, `list_transactions`, `analyze_transactions`, `classify_transactions`, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source` SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

#### Scenario: Status before setup
- **WHEN** a signed-in owner with no source calls `ledger_status`
- **THEN** the answer is `setup_required` with a non-empty `action`

#### Scenario: List before setup
- **WHEN** a signed-in owner with no source calls `list_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Categories before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_categories` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Answers before setup
- **WHEN** a signed-in owner with no source calls `classify_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Merchants before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_merchants` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Figures before setup
- **WHEN** a signed-in owner with no source calls `analyze_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are fourteen: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions` and `analyze_transactions`

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter` object that declares `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `has_account`, `has_card`, `has_merchant` and `has_tag`. A transaction SHALL match only when it matches every field given; in a list any entry matches.

#### Scenario: Combined
- **WHEN** a filter names a period, two sources, a state, a currency, a direction and an amount range
- **THEN** exactly the rows that match all of them are returned

#### Scenario: Amount range
- **WHEN** `amount_min: "100"` is given and the ledger holds 100.00 THB, 100 JPY and 20.50 USD
- **THEN** the first two are returned, each compared in its own currency

#### Scenario: Field outside the filter
- **WHEN** `period` or another filter field is given next to `filter` instead of inside it
- **THEN** the answer is `invalid_argument` and names the field

#### Scenario: Unknown filter field
- **WHEN** the filter has a field that the filter set does not declare
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Incomplete transaction list
When the catch-up of a source in the query failed or passed the deadline, `list_transactions` and `analyze_transactions` SHALL carry an `incomplete` list with one entry per such source: `provider`, `source_id`, `last_caught_up_at`, `error` with `code` and `message`, and a `message` that the transaction list may not be full. Without a failure the field SHALL be absent. No tool that neither returns nor totals transactions SHALL carry it.

#### Scenario: LINE is down
- **WHEN** LINE cannot be reached and `list_transactions` is called
- **THEN** the stored rows are returned with an `incomplete` entry that names the source, the error and the last successful catch-up

#### Scenario: LINE is back
- **WHEN** LINE can be reached again and `list_transactions` is called
- **THEN** the answer has no `incomplete` field

#### Scenario: Source outside the query
- **WHEN** LINE is down and the filter names one of two sources
- **THEN** `incomplete` has one entry, for the named source

#### Scenario: Export imported during an outage
- **WHEN** a chat export is imported with the messenger tools while LINE is down and `list_transactions` is called
- **THEN** the imported bank messages are in the list

#### Scenario: Figures while LINE is down
- **WHEN** LINE cannot be reached and `analyze_transactions` is called
- **THEN** the figures of the stored transactions are returned with the same `incomplete` entries as those of `list_transactions`

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are fifteen: the overview and one guide for each of the fourteen tools

#### Scenario: Text that agents read
- **WHEN** a client reads every guide and every tool description of either server
- **THEN** none names a removed tool
