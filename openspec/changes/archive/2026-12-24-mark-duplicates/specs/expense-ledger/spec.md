## ADDED Requirements

### Requirement: Duplicate marks
`duplicates` of `classify_transactions` SHALL be a list of entries with a `transaction_id` and a `duplicate_of`. The id of another transaction of the owner, flagged or not, SHALL mark the first as a duplicate of it or point a marked one to it; `null` SHALL take the mark off. A mark SHALL change nothing else of either transaction, and write one trace entry set by `owner` and nothing to the change log. The server SHALL mark nothing by itself.

#### Scenario: Marked and unmarked
- **WHEN** an open transaction dated after `review_from` is marked as a duplicate of another one, and unmarked later
- **THEN** while marked it has the same state and category, `counts_in_totals: false` and `needs_review: false`, the row of the other one is unchanged, and after the second call its row is as it was before the first and needs review again

#### Scenario: Checked transaction
- **WHEN** a checked transaction that counts is marked and unmarked
- **THEN** it is `checked` with its category throughout, and the figures are the same before and after

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except one with a pending correction under `needs_review: true` and those named in `transaction_ids`. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, and after the owner accepted or rejected the correction only its mark is left and `needs_review: true` does not return it

### Requirement: Marks of one call together
A marked transaction SHALL never be the duplicate of a marked one. The entries of a call SHALL be judged by their joint result, not by their order. Entries that would leave such a pair SHALL be `conflict` with two lists in `details`: `marked`, `{ field, transaction_id, duplicate_of }` of each `duplicate_of` that would be marked itself, and `pointed_to`, `{ field, transaction_id, duplicates }` of each transaction to mark to which others without an entry point.

#### Scenario: Duplicate of a marked one
- **WHEN** the second of two entries names a `duplicate_of` that is marked, or that the other entry marks
- **THEN** the answer is `conflict`, `details.marked` names that entry's place, the marked transaction and what it points to, and nothing is stored

#### Scenario: Others point to it
- **WHEN** a call marks a transaction to which two others point
- **THEN** the answer is `conflict` and `details.pointed_to` names the transaction and the ids of the two, and after one is pointed elsewhere and the other unmarked, also in the same call, the mark is accepted

#### Scenario: Group turned around
- **WHEN** B and C are duplicates of A, and one call unmarks B and marks A and C as duplicates of B
- **THEN** the call succeeds, B is not marked, and A and C point to B

### Requirement: Result of marks
When a call has `duplicates`, the result SHALL have `duplicates` with `marked`, the number of transactions marked or pointed elsewhere, and `unmarked`. An entry that repeats what is stored SHALL change nothing and count in neither. Marks SHALL count neither in `checked` nor in `changed`, and a changed one SHALL raise the classification revision.

#### Scenario: Repeated mark
- **WHEN** a call sends a stored mark again and unmarks a transaction that has no mark
- **THEN** the result has `duplicates: { marked: 0, unmarked: 0 }` and the same `classification_revision`, and the trace has no new entry

#### Scenario: Repeated call
- **WHEN** a call with an `idempotency_key` marks a transaction, another call unmarks it, and the first is sent again
- **THEN** the third answer equals the first, and the transaction is not marked

### Requirement: Marks beside other lists
Tokens SHALL be compared and filters of `tags` matched on the state before the marks. A transaction that an entry marks SHALL NOT be checked by a token of the same call. An answer for it SHALL be stored together with the mark. A refused entry of any list SHALL refuse the whole call.

#### Scenario: Token of its page
- **WHEN** a call has the token of a page and marks one of its `auto` rows as a duplicate
- **THEN** the call succeeds, the other `auto` rows are `checked`, the marked one is still `auto`, neither `open` nor `open_on_pages` counts it, and it needs review again once it is unmarked

#### Scenario: Answer for it
- **WHEN** a call answers an open transaction with a category and marks it as a duplicate
- **THEN** it is `checked` in that category and marked

### Requirement: Refused marks
A `transaction_id` or `duplicate_of` that this owner does not have SHALL be `not_found` with `details.transaction_id`, alike whether it belongs to another owner or to nobody. These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry without a `transaction_id` or without `duplicate_of`, a field that an entry does not have, a transaction named by two entries, and a transaction marked as a duplicate of itself.

#### Scenario: Another owner
- **WHEN** a call beside a valid answer names the id of another owner's transaction on either side of an entry, or an id that nobody has
- **THEN** the answer is `not_found` with that id, and nothing of either owner is changed

#### Scenario: Itself
- **WHEN** the second of two entries has the same id on both sides
- **THEN** the answer is `invalid_argument` with `details.field: "duplicates[1].duplicate_of"`

#### Scenario: Left out
- **WHEN** the first entry has no `duplicate_of`
- **THEN** the answer is `invalid_argument` with `details.field: "duplicates[0].duplicate_of"`, and no mark is taken off

## MODIFIED Requirements

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open`, the transactions that the filter `state: "open"` matches, `transactions.needs_review`, those that the filter `needs_review: true` matches, and `transactions.proposed_corrections`, the checked ones with a pending correction. After a failed fetch it SHALL still answer, with the `last_error`. Before setup it SHALL answer `setup_required` without a fetch.

#### Scenario: Older than the review start
- **WHEN** a source has two open transactions and one is dated before its `review_from`
- **THEN** `ledger_status` reports `open: 2` and `needs_review: 1` for it

#### Scenario: New messages are counted
- **WHEN** three new bank messages arrived since the last call
- **THEN** the next `ledger_status` counts them and its `last_caught_up_at` is later than before

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** `ledger_status` succeeds with the counts of the stored ledger, the unchanged `last_caught_up_at` and a `last_error` with code, message and time

#### Scenario: Pending corrections in two sources
- **WHEN** two checked transactions of one source, dated before its `review_from`, and one of another source have pending corrections, and each source has one more open transaction, of which only that of the second is dated after `review_from`
- **THEN** `ledger_status` reports `open: 1, needs_review: 2, proposed_corrections: 2` for the first source and `open: 1, needs_review: 2, proposed_corrections: 1` for the second, and each last number is that of the rows of `list_transactions` with that source, `needs_review: true` and `state: "checked"`

#### Scenario: Marked duplicates
- **WHEN** open and checked transactions of a source are marked as duplicates, some dated before its `review_from`, and one of the checked ones has a pending correction
- **THEN** `open`, `needs_review` and `proposed_corrections` are the numbers of rows of the lists with `state: "open"`, with `needs_review: true`, and with `needs_review: true` and `state: "checked"`

### Requirement: Transaction row
A row SHALL carry id, source, date, instant (`null` for a day only), first-seen time, amount, currency, direction, money fields, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant` and `category` (name or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `needs_review`, `counts_in_totals`, `duplicate_of` (id or `null`), `possible_duplicates` (ids) and `correction`. The amount SHALL be exact unsigned text in the currency's digits.

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction is not flagged
- **THEN** its row has `possible_duplicates: []`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

#### Scenario: No account
- **WHEN** no account or card of the source holds the account identifier of a transaction
- **THEN** its row has the `account_identifier`, `account: null` and `card: null`

#### Scenario: Category of a transaction
- **WHEN** one transaction has a category, another has none, and the category is renamed
- **THEN** the first row has the category's new name as `category` and the second has `category: null`

#### Scenario: Refunded transaction
- **WHEN** one transaction has the refunded mark and another has not
- **THEN** their rows have `refunded: true` and `refunded: false`, and both have the amount of the bank message

#### Scenario: Reversal
- **WHEN** one transaction has the reversal mark and another has not
- **THEN** their rows have `reversal: true` and `reversal: false`

#### Scenario: Tags
- **WHEN** one transaction carries the tags "AI" and "Trip", of which "Trip" was the first to be added with `add_tag` and the last to be put on the transaction, another carries none, and "Trip" is renamed to "Japan"
- **THEN** the first row has `tags: ["Japan", "AI"]` and the second has `tags: []`

#### Scenario: No correction
- **WHEN** a transaction has no pending correction
- **THEN** its row has `correction: null`

#### Scenario: Marked duplicate
- **WHEN** a transaction is marked as a duplicate of another one
- **THEN** its row has the id of the other one as `duplicate_of`, and the row of the other one has `duplicate_of: null`

### Requirement: Filter set
`list_transactions` SHALL take one `filter` object that declares every field of the filter set: `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals` and `marked_duplicate`. A row SHALL be returned only when it matches every field given; within one list any entry matches.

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

### Requirement: Review and totals filters
The state `open` SHALL match every transaction not `checked`. `needs_review: true` SHALL match the open ones dated on or after their source's `review_from`, or found by a re-request, but no marked duplicate, and every checked one with a pending correction. `counts_in_totals` SHALL be false for a reversal, a refunded transaction, a marked duplicate and an internal transfer, in any state. With `false` both SHALL match exactly the rows that `true` does not, among marked and among unmarked ones.

#### Scenario: Older than the review start
- **WHEN** an open transaction that no re-request found is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

#### Scenario: Internal transfer
- **WHEN** a transaction without a base amount is in the category "internal transfer"
- **THEN** `counts_in_totals: false` returns it and counts it as unvalued, and `counts_in_totals: true` does neither

#### Scenario: Checked transaction with a correction
- **WHEN** a checked transaction dated before its source's `review_from` gets a proposed correction
- **THEN** `needs_review: true` and the state filter `checked` return it, and `needs_review: false` and the state filters `open`, `auto`, `suggested` and `unidentified` do not

#### Scenario: Marked duplicate with a correction
- **WHEN** a checked transaction marked as a duplicate gets a proposed correction that is withdrawn later
- **THEN** `needs_review: true` returns it until the withdrawal and not after it

### Requirement: Possible duplicates
When a new message has the same text in the same minute as a gone one and does not take over its record, every transaction SHALL stay, and the transactions of all recorded messages that count with that text and minute SHALL be flagged as possible duplicates of each other. The flag SHALL NOT change the state, the review or the totals of a transaction. It SHALL stay when the owner marks or unmarks one of them. Messages with the same text and minute of which none is gone SHALL NOT be flagged.

#### Scenario: Two identical imported messages
- **WHEN** two identical messages of one minute were imported and ingested, and LINE serves one copy
- **THEN** three transactions exist, the two old ones with their ids, and each names the other two as possible duplicates

#### Scenario: Copies in two refreshes
- **WHEN** LINE serves the second copy in a later refresh
- **THEN** four transactions exist and each names the other three

#### Scenario: Restored cache
- **WHEN** a fetched message is gone and an imported one with the same text and minute is new
- **THEN** both transactions exist and name each other

#### Scenario: Two equal payments
- **WHEN** LINE serves two messages with the same text in one minute and holds both
- **THEN** both transactions exist and neither is flagged

#### Scenario: Settled by the owner
- **WHEN** three transactions name each other as possible duplicates and the owner marks two of them as duplicates of the third
- **THEN** the third is the only one in the list, unchanged, and still names the other two in `possible_duplicates`

### Requirement: Answers of the owner
`classify_transactions` SHALL take at least one of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`. `answers` is a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both; a reversal needs only the `transaction_id`. The call SHALL be stored in one database transaction or not at all, set no limit of its own on entries, and fetch nothing. An answer SHALL take any of the owner's categories, change no fact and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with none of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

#### Scenario: Empty list and reserved category
- **WHEN** a call has `answers: []`, or its first entry the category `uncategorised`, or `acknowledge: []`
- **THEN** the answer is `invalid_argument` with `details.field` `answers`, `answers[0].category` or `acknowledge`

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1].transaction_id"`

#### Scenario: Not refunded alone
- **WHEN** an entry for an open transaction without the reversal mark has only `refunded: false`
- **THEN** the answer is `invalid_argument` with `details.field: "answers[0].category"`

#### Scenario: Argument of a later version
- **WHEN** a call has an argument that the tool does not have, such as `filter`, beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has none of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`
- **THEN** the answer is `invalid_argument` with `details.field: "answers"`

### Requirement: Classification trace
Each time the classification of a transaction is set or changed, one entry SHALL be stored in the same database transaction: the transaction, what set it (`auto` for the merchants and the reversal hint, also when a transaction is stored, or `owner` for the owner's call), the time, and the resulting state, merchant, category and marks, with the names as they are at that moment. What changes no state, merchant, category or mark SHALL store none. No tool SHALL decide anything by the trace.

#### Scenario: Answered and changed
- **WHEN** a transaction is answered with "Food" and later with "Travel"
- **THEN** the trace has exactly two entries set by `owner` for it, both with the state `checked`, the first with "Food" and the second with "Travel"

#### Scenario: Mark alone
- **WHEN** an open transaction without a category is answered with `refunded: true` only
- **THEN** the entry set by `owner` has no category and the refunded mark

#### Scenario: Stored transactions
- **WHEN** a transaction with the code of a merchant with one category and one without a code are stored
- **THEN** each has exactly one entry, set by `auto`: the first with the state `auto`, the merchant and the category, the second with `unidentified` and neither

#### Scenario: Renamed merchant
- **WHEN** a merchant is renamed and then a transaction of it is answered with a category
- **THEN** the rename stores no entry, and the entry of the answer is set by `owner` and has the new name of the merchant

#### Scenario: Reversal hint
- **WHEN** a template with the hint reads a new message, and later the hint is removed and the source is refreshed
- **THEN** the trace has two `auto` entries for the transaction, the first with the reversal mark and the second without it

#### Scenario: Answered and marked in one call
- **WHEN** one call answers an open transaction and marks it as a duplicate
- **THEN** the trace has one entry set by `owner` for it, with the answer and the mark

### Requirement: Tagging by filter
The `filter` of an entry SHALL take the filter set of `list_transactions` and match every stored transaction that the list returns for it over all its pages, whatever their number. It SHALL be matched on the state before the call, also when the call has answers or other entries, and nothing SHALL be fetched. An empty filter SHALL match every transaction of the owner that is not marked as a duplicate.

#### Scenario: More than one page
- **WHEN** a filter matches more transactions than a page of the list holds, and one call adds a tag by this filter
- **THEN** exactly the transactions on the pages of the list for this filter carry the tag, and `matched` and `changed` are their number

#### Scenario: Second call
- **WHEN** the same call is sent again without a key
- **THEN** `matched` is the same, `changed` is 0, and the classification revision is unchanged

#### Scenario: Answer in the same call
- **WHEN** a call answers an open transaction and adds a tag by the filter `needs_review: true`, which matched it before the call
- **THEN** the transaction is `checked` and carries the tag

#### Scenario: Entry before it
- **WHEN** the first entry adds "AI" to transactions without a tag and the second removes "Trip" by the filter `tags: ["AI"]`
- **THEN** the second entry has `matched: 0`

#### Scenario: Marked duplicates
- **WHEN** a tag is added by a filter with or without `marked_duplicate` while some transactions are marked as duplicates
- **THEN** exactly the rows of the list for this filter carry the tag

### Requirement: Transactions left out of the summary
A transaction that does not count in totals SHALL be in no group, in neither `other` nor `total`, and SHALL be in `left_out` exactly once, under the first reason that holds of `duplicate`, `reversal`, `refunded` and `internal_transfer`. Each reason that has transactions SHALL carry the same four figures as a group.

#### Scenario: Each reason
- **WHEN** a list with `transaction_ids` holds a purchase, an internal transfer, a reversal, a refunded purchase and a marked duplicate
- **THEN** only the purchase is in a group, each of the others is in `left_out` under its reason, and the counts of `total` and `left_out` add up to the number of rows of the list

#### Scenario: Several reasons
- **WHEN** a transaction in the category "internal transfer" also has the refunded mark
- **THEN** it is in `left_out` once, under `refunded`

#### Scenario: Marked duplicates hidden
- **WHEN** the same transactions are summed up without `transaction_ids` and without `marked_duplicate`, and then with `marked_duplicate: true`
- **THEN** the first summary has no reason `duplicate`, and the second has only that one

### Requirement: Acknowledged pages
`classify_transactions` SHALL take `acknowledge`, a list of at least one `ack_token`. Each `auto` transaction of these pages SHALL become `checked` with its merchant, category and marks unchanged, and get one trace entry set by `owner`, except one that an entry of `duplicates` in the call marks. Every other transaction SHALL stay as it is, also one without a category on these pages and one stored after the page was read. A transaction on two of the pages SHALL count once.

#### Scenario: Several pages and answers
- **WHEN** a review list of three pages has `auto`, `suggested` and `unidentified` rows, and one call sends the tokens of all pages and an answer for the `suggested` row
- **THEN** every shown `auto` row and the answered one are `checked`, the categories of the `auto` rows are unchanged, and the `unidentified` rows are still open

#### Scenario: Arrived later
- **WHEN** a message is stored as an `auto` transaction after the pages were read, and their tokens are sent
- **THEN** the call succeeds and the new transaction is still open and needs review

#### Scenario: Preset after midnight
- **WHEN** a page of `period: "today"` is read before midnight and its token is sent after it
- **THEN** the `auto` rows of the day before are `checked`

#### Scenario: Page without an automatic row
- **WHEN** a token of a page without an `auto` row is sent alone and nothing changed
- **THEN** the call succeeds with `checked: 0` and the same `classification_revision`

#### Scenario: Reversal
- **WHEN** an acknowledged page has two transactions with the reversal mark, one `auto` and one without a merchant
- **THEN** the first is `checked` in the category of its merchant, and the second stays open

### Requirement: Changed pages
A call SHALL be refused with `conflict`, storing nothing of it, when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, merchant, category, a mark or the transaction they are a duplicate of. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

#### Scenario: One page changed
- **WHEN** two pages are acknowledged beside an answer, and since they were read one row of the second page got another category by a merchant write, another amount or another stated base amount by a new read, or its missing rate
- **THEN** the answer is `conflict` with only the second token in `details.stale_tokens`, and no transaction of either page, no answered one, no trace entry and no revision changed

#### Scenario: New automatic row
- **WHEN** a merchant added after the page was read makes a shown `unidentified` row `auto`
- **THEN** the token of that page is refused with `conflict`

#### Scenario: Page read again
- **WHEN** the changed page is read again and the call is repeated with its new token
- **THEN** the call succeeds and the `auto` rows have the categories and amounts shown last

#### Scenario: Several stale pages
- **WHEN** a call has a token whose filter names a tag that was renamed since, a valid one, and one whose row was checked since
- **THEN** `details.stale_tokens` has the first and the third, with the fields `acknowledge[0]` and `acknowledge[2]`

#### Scenario: Row without a category changed
- **WHEN** the amount of an `unidentified` row changed after the page was read and the row is still `unidentified`
- **THEN** the token is accepted

#### Scenario: Tags changed
- **WHEN** the tags of an `auto` row changed after two pages with it were read, one of a filter without `tags` and one of a filter by the tag that the row lost
- **THEN** the token of the first page is accepted, and that of the second is refused with `conflict`

#### Scenario: Marked after the page
- **WHEN** an `auto` row of a page is marked as a duplicate after the page was read, and the token is sent
- **THEN** the token is refused with `conflict`

#### Scenario: Pointed elsewhere after the page
- **WHEN** a page of `state: "open", marked_duplicate: true` shows an `auto` row, which is then marked as a duplicate of another transaction
- **THEN** its token is refused with `conflict`
