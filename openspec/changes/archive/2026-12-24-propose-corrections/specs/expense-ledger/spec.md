## ADDED Requirements

### Requirement: Proposed correction
When a read of the message of a checked transaction gives other facts, the refresh SHALL store them as a pending correction with an id of its own and the time, and SHALL log one entry `correction_proposed` with the values before and the proposed ones, both with the stored state and reversal mark. This SHALL hold after a changed message, a changed template or alias, and an imported message replaced by its fetched copy. The transaction, its state and every figure SHALL stay as they are.

#### Scenario: Each cause
- **WHEN** the message of a checked transaction changes to another amount, date, merchant code or stated base amount, or its template gives another direction
- **THEN** its stored values and the summary are unchanged, it has a pending correction with the new values, the log has one `correction_proposed` entry with both sets, and `changed_since` of that day finds it

#### Scenario: Two owners
- **WHEN** two owners follow one chat, the transaction of its message is checked for one and open for the other, and the message changes
- **THEN** only the first has a proposed correction, and the transaction of the other has the new facts

#### Scenario: Write fails
- **WHEN** a refresh that would replace a pending correction fails while it writes
- **THEN** the pending correction is as it was

### Requirement: Compared facts
The compare of a checked transaction with a new read SHALL cover amount, currency, direction, date, instant, account identifier and merchant code and, for a transaction in another currency than the base currency, the base amount that the message states. For one in the base currency a stated account amount SHALL NOT be compared. The reversal mark, the merchant and the category SHALL NOT be proposed, and a late valuation SHALL NOT cause a proposal.

#### Scenario: Reversal hint
- **WHEN** only the reversal hint of the template of a checked transaction changes
- **THEN** no correction is proposed and nothing is logged, and a later correction of the amount is logged with the stored mark on both sides

#### Scenario: Account amount in the base currency
- **WHEN** the message of a checked transaction in the base currency changes so that it states another account amount and the same facts
- **THEN** no correction is proposed

#### Scenario: Rate arrives
- **WHEN** the missing rate of a checked transaction arrives and its message is read again with the same facts
- **THEN** the log has a `valued` entry and no correction is proposed

### Requirement: Latest read of a checked transaction
A transaction SHALL have at most one pending correction, and the latest read SHALL count. Other facts than the pending ones SHALL replace it by a new one with a new id; the same facts SHALL leave it as it is. The stored facts, facts the owner rejected, or no template that reads the message SHALL withdraw it. A template that failed to run SHALL be no read and SHALL leave it. A replaced or withdrawn correction SHALL be kept with that decision and its time, and SHALL get no entry in the change log.

#### Scenario: Other facts
- **WHEN** a checked transaction of 1 THB has a pending correction to 2 THB and its message changes to 3 THB
- **THEN** the pending correction is 3 THB under another id, and the first one is `replaced`

#### Scenario: Same facts
- **WHEN** the message changes in a way that gives the facts already proposed, and the source is refreshed twice
- **THEN** the pending correction has the same id and time, and the log has no further entry

#### Scenario: Stored facts
- **WHEN** the message changes back to the stored facts
- **THEN** no correction is pending and the transaction no longer needs review

#### Scenario: Failed template run
- **WHEN** the template fails to run on the message that changed again, and a later refresh reads it with other facts
- **THEN** the pending correction is unchanged after the first refresh and replaced after the second

### Requirement: Rejected facts
Facts that the owner rejected for a transaction SHALL NOT be proposed for it again as long as its stored facts are those they were rejected against. When another correction of the transaction is accepted, every earlier rejection of it SHALL end.

#### Scenario: Read again
- **WHEN** a correction to 2 THB was rejected and the message is read again with 2 THB
- **THEN** nothing is proposed

#### Scenario: Back to rejected facts
- **WHEN** a correction to 2 THB was rejected, one to 3 THB is pending, and the message changes to 2 THB
- **THEN** the pending correction is withdrawn and nothing is proposed

#### Scenario: After an accepted correction
- **WHEN** a correction to 2 THB was rejected, one to 3 THB was accepted, and the message changes to 2 THB
- **THEN** 2 THB is proposed

### Requirement: Correction in the row
The row of a transaction with a pending correction SHALL have `correction`: `id`, `at` (epoch milliseconds), `old_values`, its stored facts, and `new_values`, the proposed ones, both with base amount and rate and in the form of the change log, without state and reversal mark. The base amount of `new_values` SHALL follow from the proposed facts: the own amount in the base currency, else the stated one, else a conversion at the stored rate, else `null`.

#### Scenario: Both sets
- **WHEN** a checked transaction of 10 USD with a stated 352.00 THB gets a correction to a stated 353.00 THB
- **THEN** the row has `base_amount: "352.00"`, `old_values.base_amount: "352.00"` and `new_values.base_amount: "353.00"`

#### Scenario: Base currency
- **WHEN** a checked transaction of 1 THB of an owner with the base currency THB gets a correction to 2 THB
- **THEN** `new_values` has `amount: "2.00"`, `base_amount: "2.00"` and `rate: null`

#### Scenario: Rate stored later
- **WHEN** the proposed currency has no rate at first and its rate is stored later
- **THEN** `new_values` has `base_amount: null` before and the converted amount with its rate after, under the same correction id

### Requirement: Corrections and answers
Neither an `ack_token` nor an answer in `classify_transactions` SHALL decide a pending correction. A correction that is proposed after a page was read SHALL NOT make the token of that page stale.

#### Scenario: Token of the page
- **WHEN** a review page has two `auto` rows and a checked row with a correction, and its token is sent
- **THEN** the `auto` rows are `checked`, and the correction is still pending with the same id

#### Scenario: Correction after the page
- **WHEN** a page is read, a checked transaction between its rows then gets a proposed correction, and the token of the page is sent
- **THEN** the call succeeds

#### Scenario: Answer
- **WHEN** a checked transaction with a pending correction is answered with `refunded: true`
- **THEN** it has the mark and the same pending correction, and still needs review

### Requirement: Corrections in the effect
The changed transactions of the effect SHALL include the checked ones that would get a proposed correction, in the same order, count and pages as the open ones. Each entry SHALL have a `kind`, `revised` or `correction_proposed`, and the effect SHALL give the number of the latter as `proposed_corrections`. Their values SHALL be those of the change log. Facts already proposed or rejected SHALL NOT be listed, and nothing of another owner.

#### Scenario: Open and checked transactions
- **WHEN** an edit changes the amounts of one open and two checked transactions, and leaves that of a third checked one, and the effect is asked for with `limit: 2`
- **THEN** `count` is 3 and `proposed_corrections` is 2, two pages give the three transactions with old and new values and their kinds, nothing is changed before the confirmation, and after it the open one has its new amount and the pending corrections are exactly the ones shown

#### Scenario: Already proposed or rejected
- **WHEN** a write would give a checked transaction the facts of its pending correction, or facts that the owner rejected
- **THEN** the effect does not list it

#### Scenario: Another owner's checked transaction
- **WHEN** another owner of the chat has a checked transaction that the write would read with other facts
- **THEN** the effect neither counts nor lists it, and that owner's next refresh proposes the correction to them

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, `ledger_schema_steps` records all twelve steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 12 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 12 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 12 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 12 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 12 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 12 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 12 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 12 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 12 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 and 12 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only step 12 runs, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open`, the transactions that are not `checked`, `transactions.needs_review`, those that the filter `needs_review: true` matches, and `transactions.proposed_corrections`, the checked ones with a pending correction. After a failed fetch it SHALL still answer, with the `last_error`. Before setup it SHALL answer `setup_required` without a fetch.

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

### Requirement: Transaction row
A row SHALL carry id, source, date, the instant (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `merchant` and `category` (a name or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `needs_review`, `counts_in_totals`, `possible_duplicates` (ids) and `correction`. The amount SHALL be exact, unsigned decimal text in the currency's digits.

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

### Requirement: Review and totals filters
The state `open` SHALL match every transaction not `checked`. `needs_review: true` SHALL match the open transactions dated on or after their source's `review_from`, or found by a re-request, without marked duplicates, and every checked one with a pending correction. `counts_in_totals` SHALL be false for a reversal, a refunded transaction, a marked duplicate and an internal transfer, whatever the state. A boolean filter with `false` SHALL match exactly the rows that `true` does not.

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

### Requirement: Revised transaction
When a changed message gives other facts, another base amount, rate or reversal mark, its open transaction SHALL take them and the classification of its merchant code now, and keep its id, its place in ingest order, the time first seen and its other marks, and the log SHALL get one entry `revised` with the facts, state, reversal mark, base amount and rate before and after. When it gives the same of these, nothing SHALL be logged. The facts of a checked one SHALL NOT be replaced.

#### Scenario: Text changed
- **WHEN** the text of the message of an open transaction changes from an amount of 1 THB to 2.50 THB and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with 1 THB as old and 2.50 THB as new amount

#### Scenario: Only the time changed
- **WHEN** the creation time of a message changes and its transaction takes its instant from it
- **THEN** the transaction has the new instant and the log has a `revised` entry

#### Scenario: Same facts
- **WHEN** the text changes and the template reads the same facts and the same amount in the base currency from it
- **THEN** the transaction and the log are unchanged, and the next refresh does not read the message again

#### Scenario: Checked transaction
- **WHEN** the message of a checked transaction changes to other facts
- **THEN** the facts stay, no `revised` entry is written, and the log gets one `correction_proposed` entry

#### Scenario: Another merchant code
- **WHEN** the message or the template of an `auto` transaction changes so that it gives a code of a merchant with several categories
- **THEN** after the same refresh the transaction is `suggested` with that merchant and without a category, the `revised` entry has both states, and the trace has one more `auto` entry

#### Scenario: Other facts, same merchant
- **WHEN** the message of an `auto` transaction changes to another amount and another code of the same merchant
- **THEN** the amount is the new one, state, merchant and category are the same, and the trace has no new entry

#### Scenario: Another template reads the message
- **WHEN** the message of an open transaction changes so that a template with the reversal hint reads it, with the code of another merchant
- **THEN** the transaction has the mark and the new classification, with one `revised` entry and one new trace entry

### Requirement: Changed message that no template reads
When no template reads the message of a transaction any more, after a change of the message or of the templates, the transaction SHALL keep its id and its facts, and the change log SHALL get one entry `unreadable`. A pending correction of the transaction SHALL be withdrawn. No further entry SHALL be written until a template has read the message again.

#### Scenario: Unreadable text
- **WHEN** the text of a message with a transaction changes so that no template reads it, the templates are unchanged, and the source is refreshed twice
- **THEN** the transaction has its id and facts, and the log has exactly one `unreadable` entry

#### Scenario: Still unreadable
- **WHEN** the message of an unreadable transaction changes to another text that no template reads, or another template change leaves it unreadable
- **THEN** the log gets no further `unreadable` entry

#### Scenario: Pending correction
- **WHEN** a checked transaction has a pending correction, and its message changes to a text that no template reads or the only template that reads it is deactivated
- **THEN** the transaction has `correction: null` and its stored facts, and the log gets one `unreadable` entry

### Requirement: Imported message served by LINE
A new message SHALL take over the record of a gone one, and so its transaction, only when the gone one was imported, the new one was fetched, both have the same text in the same minute, and no other recorded or stored message of the source has that text in that minute. The new message SHALL then be treated as a changed message. A message the source still holds SHALL count with its current text and time, a gone one with the recorded ones.

#### Scenario: One imported, one fetched
- **WHEN** a chat export with one bank message was imported and ingested, and LINE later serves the same text in the same minute
- **THEN** one transaction exists with the id it had, its record names the fetched message, and it takes the more precise time

#### Scenario: Another text or minute
- **WHEN** an imported message is gone and a fetched one has another text or lies in another minute
- **THEN** the fetched message gets its own transaction and nothing is carried over

#### Scenario: Another message left the text
- **WHEN** an imported message is gone, another recorded one of the same text and minute now holds another text, and one fetched message with the old text is new
- **THEN** the fetched message takes over the record of the gone one

#### Scenario: Checked transaction
- **WHEN** the transaction of the imported message is checked and takes its instant from the message, and the fetched copy has a more precise time
- **THEN** the transaction keeps its id and its instant, and its proposed correction has the instant of the fetched copy

### Requirement: Reading again after a template change
When the revision of a chat differs from the one last applied to a source, or none was applied yet, the next refresh SHALL read every recorded message of that source again, from the ledger's own copy, also one that no template read before and one the source no longer holds. The rules for a changed message SHALL apply to each. The revision SHALL be stored in the same database transaction as the results.

#### Scenario: Edited template
- **WHEN** the template of an open transaction of 1 THB is edited so that it reads 2.50 THB, and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with both amounts

#### Scenario: Newly readable message
- **WHEN** a template that reads a recorded message without a transaction is saved and the source is refreshed
- **THEN** the message has a transaction with a `new` entry, last in ingest order

#### Scenario: Template no longer reads
- **WHEN** the only template that reads the message of a transaction is deactivated and the source is refreshed twice
- **THEN** the transaction keeps its id and facts, and the log has exactly one `unreadable` entry

#### Scenario: Alias
- **WHEN** an alias is saved that maps the captured currency of an open transaction to another code
- **THEN** the next refresh gives the transaction that currency, with a `revised` entry

#### Scenario: Checked transaction
- **WHEN** a template edit would give a checked transaction other facts
- **THEN** its facts stay, no `revised` entry is written, and the other facts are its proposed correction

#### Scenario: Write fails
- **WHEN** the refresh after a template change fails while it writes
- **THEN** no fact, change entry or revision of it is stored, and the next refresh reads every recorded message again

#### Scenario: Ledger from before template revisions
- **WHEN** a ledger whose source has recorded messages and no template revision is refreshed twice, with unchanged templates
- **THEN** the first refresh reads each recorded message once, and the second reads none

### Requirement: Changed transactions in the effect
The effect SHALL give the full count of the open transactions whose facts, reversal mark, base amount or rate would change, and list them in ingest order with old and new values, in pages of 50 by default and 200 at most. Repeating the first call with `cursor` SHALL continue after the last one returned, and SHALL return no `confirm_token`. The effect SHALL also count the open transactions whose message no template would read any more, which keep their facts.

#### Scenario: Edited amount
- **WHEN** an edit changes the amount that two open transactions were read with
- **THEN** the effect shows both with old and new values, and they are unchanged until the write is confirmed and the chat refreshed

#### Scenario: First match deleted
- **WHEN** the template that reads a message first is deleted and a later one reads it with other facts
- **THEN** the effect shows the transaction with old and new values

#### Scenario: Changed alias
- **WHEN** an alias is changed to another code
- **THEN** the effect shows the transactions that would take the other currency

#### Scenario: More than one page
- **WHEN** a write would change more transactions than the limit
- **THEN** the count is the full number, and following `next_cursor` returns each exactly once

#### Scenario: Only reader deleted
- **WHEN** the only template that reads a transaction's message is deleted
- **THEN** the transaction counts as no longer read and not as changed

#### Scenario: Another state
- **WHEN** an edit makes an `auto` transaction give a merchant code that no merchant matches
- **THEN** the effect shows it with the old state `auto` and the new state `unidentified`

#### Scenario: Only the reversal hint
- **WHEN** the reversal hint is added to the template of an open and a checked transaction and nothing else is edited
- **THEN** the first call saves nothing and shows the open one with `reversal: false` as old and `reversal: true` as new value, and not the checked one

### Requirement: Refused confirmations
A confirmation SHALL be refused with `conflict`, saving nothing, when its token does not belong to the effect as it would be computed now: other arguments, changed templates, or, for a chat that is a source of the writer, changed messages, transactions, corrections in force or merchants. It SHALL also be refused, with `details.current_revision`, when `expected_revision` is given and is not the revision of the chat's templates. That revision is the text that the first call and `list` return.

#### Scenario: Templates changed
- **WHEN** another write is saved between the effect and its confirmation
- **THEN** the confirmation is `conflict` and the templates hold only the other write

#### Scenario: Template gone
- **WHEN** another write deletes the template between the effect of its deactivation and the confirmation
- **THEN** the confirmation is `conflict`, not `not_found`

#### Scenario: Messages changed
- **WHEN** a refresh records a new message between the effect and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Other arguments
- **WHEN** a token is used with another template than the one it was given for
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Stale expected revision
- **WHEN** a fresh effect is confirmed with an `expected_revision` from before the last write
- **THEN** the answer is `conflict` with the current revision, and the template file is unchanged

#### Scenario: Keys on the first call
- **WHEN** `idempotency_key` or `expected_revision` is given without a `confirm_token`
- **THEN** the answer is `invalid_argument`

#### Scenario: Merchants changed
- **WHEN** a merchant is added between the effect of a write for a source and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Corrections changed
- **WHEN** a correction of a checked transaction is proposed, or a pending one is decided, between the effect and its confirmation
- **THEN** the confirmation is `conflict` with `details.reason: "effect_outdated"` and nothing is saved
