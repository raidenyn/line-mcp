## ADDED Requirements

### Requirement: Token of a page
Each page of `list_transactions` that has rows SHALL carry `ack_token` when its filter has `needs_review: true` or `state: "open"`, with any other fields, and its order is ingest order. Every other answer SHALL have no `ack_token`: another list, date order, a list with `transaction_ids`, and a page without rows. The server SHALL store nothing about a token.

#### Scenario: Review and open lists
- **WHEN** the pages of a list with `needs_review: true`, of one with `state: "open"`, and of one that also names a period, a currency or the state `auto` are read
- **THEN** each page has an `ack_token`, and no two pages of a list have the same

#### Scenario: Other lists
- **WHEN** a list has no filter, only the state `auto`, `needs_review: false`, `order: "date"` or `transaction_ids`, or no row
- **THEN** its answer has no `ack_token`

### Requirement: Acknowledged pages
`classify_transactions` SHALL take `acknowledge`, a list of at least one `ack_token`. Each `auto` transaction of these pages SHALL become `checked` with its merchant, category and marks unchanged, and get one trace entry set by `owner`. Every other transaction SHALL stay as it is, also one without a category on these pages and one stored after the page was read. A transaction on two of the pages SHALL count once.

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

### Requirement: Result of an acknowledgement
With `acknowledge` in the call, the answer SHALL also give `open_on_pages`, the number of transactions on the acknowledged pages that are still open, without marked duplicates. Without it the answer SHALL have no `open_on_pages`. `checked` SHALL count the acknowledged transactions together with the answered ones.

#### Scenario: Numbers of an acknowledgement
- **WHEN** an owner with seven open transactions acknowledges one page of three rows, of which one is `auto`
- **THEN** the result has `checked: 1`, `open: 6` and `open_on_pages: 2`

#### Scenario: Call without tokens
- **WHEN** a call has only `answers` or `tags`
- **THEN** the result has no `open_on_pages`

### Requirement: Changed pages
A call SHALL be refused with `conflict`, storing nothing of it, when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, merchant, category or a mark. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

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

### Requirement: Refused tokens
A damaged token, a text that is no token, a token that another owner got and a token that the call already has SHALL be `invalid_argument` with `details.field: "acknowledge[<index>]"`, and nothing of the call SHALL be stored. The first three SHALL be answered alike.

#### Scenario: Damaged or of another owner
- **WHEN** the second of two tokens was shortened or changed, or belongs to another owner, beside a valid answer
- **THEN** the answer is `invalid_argument` with `details.field: "acknowledge[1]"`, and no transaction of either owner changed

#### Scenario: Same token twice
- **WHEN** the third token of a call equals the first
- **THEN** the answer is `invalid_argument` with `details.field: "acknowledge[2]"`

### Requirement: Answers beside an acknowledgement
Tokens SHALL be compared, and filters of `tags` matched, on the state before the call. An answer for a transaction of an acknowledged page SHALL win over the acknowledgement. A refused answer, token or entry of `tags` SHALL refuse the whole call.

#### Scenario: Another category for an automatic row
- **WHEN** a call acknowledges a page and answers one of its `auto` rows with another category
- **THEN** that row is `checked` with the category of the answer and has one trace entry set by `owner`, and the other `auto` rows are `checked` with theirs

#### Scenario: Tags in the same call
- **WHEN** a call acknowledges a page of the filter `tags: ["Trip"]`, takes "Trip" off its rows, and adds a tag by the filter `state: "auto"`
- **THEN** the call succeeds, and the second entry matched the rows that were `auto` before the call

#### Scenario: Refused tag
- **WHEN** a call has a valid token and an entry of `tags` with an unknown tag
- **THEN** the answer is `not_found` and no transaction is `checked`

## MODIFIED Requirements

### Requirement: Idempotent writes
A `manage_accounts`, `manage_categories` or `manage_merchants` write, a `classify_transactions` call or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

#### Scenario: Replay applied once
- **WHEN** `update_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the source's `revision` rose by exactly 1, and its `updated_at` did not change on the second call

#### Scenario: Retried add
- **WHEN** `add_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** the second answer equals the first, not `conflict`

#### Scenario: Retried template write
- **WHEN** a confirming call is sent twice with the same `idempotency_key`, and the templates were changed again in between
- **THEN** both answers are identical and the later change is kept

#### Scenario: One key, two tools
- **WHEN** a confirming `manage_templates` call uses a key that the owner used for `manage_accounts`
- **THEN** it is applied as a new write

#### Scenario: Key reused with other arguments
- **WHEN** a write reuses an `idempotency_key` with different arguments
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Expired key
- **WHEN** a write reuses an `idempotency_key` more than 24 hours after it was recorded
- **THEN** it is applied as a new write

#### Scenario: Retried category writes
- **WHEN** `add_category`, `rename_category` or `delete_category` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical and the write was applied once

#### Scenario: Retried answers
- **WHEN** `classify_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the answers was changed by another call in between
- **THEN** both answers of the tool are identical, and the later answer of the owner and the trace are unchanged by the second call

#### Scenario: Retried merchant writes
- **WHEN** `add_merchant`, `update_merchant` or `delete_merchant` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the numbers of changed transactions included, and merchants, transactions and trace are unchanged by the second call

#### Scenario: Retried tag writes
- **WHEN** `add_tag`, `rename_tag` or `delete_tag`, or a `classify_transactions` call with `tags`, is sent twice with the same `idempotency_key` and arguments, and the tags of the transactions were changed by another call in between
- **THEN** both answers are identical, and tags and transactions are unchanged by the second call

#### Scenario: Retried acknowledgement
- **WHEN** a call with `acknowledge` is sent twice with the same `idempotency_key` and arguments, and then without the key
- **THEN** the first two answers are identical and the pages were checked once, and the third call is `conflict`

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder, the owner's classification revision and, per source in the query, the last successful catch-up. It SHALL carry no other totals than the summary by category, on request. Its description SHALL tell the agent not to add amounts up.

#### Scenario: No totals
- **WHEN** a list without a filter is returned without `include_summary`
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

### Requirement: Answers of the owner
`classify_transactions` SHALL take at least one of `answers`, `acknowledge` and `tags`. `answers` is a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both, or for a reversal the `transaction_id` alone. The whole call SHALL be stored in one database transaction, or nothing of it. It SHALL set no limit of its own on the number of entries, accept any category of the owner, fetch nothing, change no fact of a transaction and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Result of a classify call
The answer of `classify_transactions` SHALL give `checked`, the number of open transactions that became checked; `changed`, the number of checked ones whose answer is another one now; `open`, the number of the owner's transactions still open over all sources, without marked duplicates; and `classification_revision`.

#### Scenario: Numbers
- **WHEN** an owner with four open transactions answers three of them in the first call
- **THEN** the result is `checked: 3`, `changed: 0`, `open: 1` and `classification_revision: 2`

#### Scenario: Marked duplicate
- **WHEN** an open transaction is marked as a duplicate
- **THEN** `open` does not count it

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with none of `answers`, `acknowledge` and `tags`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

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
- **WHEN** a call has `corrections` or `duplicates` beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has none of `answers`, `acknowledge` and `tags`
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

### Requirement: Result of tagging
With `tags` in the call, the answer of `classify_transactions` SHALL give `tags`, one object per entry in their order: `matched`, the number of transactions the entry named or its filter matched, and `changed`, the number of those that got or lost a tag by it. Without `tags` in the call it SHALL have no `tags`. `checked` and `changed` of the call SHALL NOT count tagged transactions.

#### Scenario: Tags without answers
- **WHEN** a call has one entry of `tags` that names three transactions, of which one carries the tag already
- **THEN** the result has `checked: 0`, `changed: 0` and `tags: [{ matched: 3, changed: 2 }]`

#### Scenario: No tags in the call
- **WHEN** a call has only `answers`
- **THEN** the result has no `tags`
