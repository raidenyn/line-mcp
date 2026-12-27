## ADDED Requirements

### Requirement: Linking entries of a statement
`reconcile_transactions` `link` SHALL tie entries of the current version of a saved statement to transactions of the owner. It SHALL take `statement_id`, `comparison_token`, `idempotency_key` and `links`, 1 to 500 pairs of `entry_id` and `transaction_id`, and store all pairs or none. An entry SHALL have at most one linked transaction, and a transaction at most one linked entry over all statements.

#### Scenario: Certain pairs
- **WHEN** a comparison gives two entries as `matched` with `link` allowed, and one call links both with its token
- **THEN** both transactions have a link, the next comparison has both entries as `prior_decision` with the reason `linked` and their `link`, and the number of transactions is as before

#### Scenario: Purchase on two bills
- **WHEN** a transaction is linked to an entry of one statement, and an entry of another statement that does not overlap is to be linked to it with the owner's confirmation
- **THEN** the answer is `conflict` with the reason `transaction_linked` and the id of the first statement, and the first link stays

#### Scenario: One pair does not fit
- **WHEN** one call has a certain pair and a pair with a transaction of another card
- **THEN** the answer is `conflict` with `wrong_account` for the second in `details.refused`, and neither is linked

### Requirement: Answer of a link
The answer of `link` SHALL have the `statement_id` and in `linked` each pair in the order of the call with both ids, `link_id`, the revisions of the link and of the transaction, `date`, `occurred_at`, `account_id` and `card_id` as they are after it. That of `unlink` SHALL have the same for its link.

#### Scenario: Two pairs
- **WHEN** one call links two pairs
- **THEN** `linked` has both in the order of the call, and the revisions and dates are those that `list_transactions` shows afterwards

### Requirement: Pairs that need the owner
Without `owner_confirmed` a pair SHALL be linked only when the comparison has for the entry the action `link`, allowed, and this transaction, else it is refused as `not_certain` with result, reasons and blocking codes. With `owner_confirmed: true` and a `reason` the owner SHALL be able to link a pair that is ambiguous, was rejected before, or differs in merchant, day or currency, and one that a gap of the evidence blocks.

#### Scenario: Ambiguous pair
- **WHEN** an entry has two equal alerts, and a pair with one of them is sent without `owner_confirmed`, and then with it and a reason
- **THEN** the first call is `conflict` with `not_certain` and stores nothing, and the second links the pair

#### Scenario: Alert in the billing currency
- **WHEN** an entry of 10.00 USD billed as 350.00 THB has one alert of 349.00 THB on that day, and the owner confirms the pair
- **THEN** it is linked, and the amount and the base amount of the transaction stay 349.00

#### Scenario: Other candidate than the certain one
- **WHEN** an entry is `matched` with one transaction and the pair names another one of the comparison without `owner_confirmed`
- **THEN** the answer is `conflict` with `not_certain`

### Requirement: Pairs that cannot be linked
A pair SHALL be refused, also with the owner's confirmation, with the first reason that holds: `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs`, `amount_differs` (another original amount in the same currency), and `not_compared` (no item of the comparison names the transaction). The call SHALL be `conflict`, and `details.refused` SHALL have the place, both ids and the reason of each such pair.

#### Scenario: Other source and other account
- **WHEN** the owner confirms a pair with a transaction of another chat, and in another call one with a transaction of another account of the same chat
- **THEN** the reasons are `wrong_source` and `wrong_account`, and nothing is stored

#### Scenario: Other amount
- **WHEN** the owner confirms a pair whose original amounts are 3,495.00 THB and 3,485.00 THB
- **THEN** the answer is `conflict` with `amount_differs`, and nothing is stored

#### Scenario: Decided transactions
- **WHEN** confirmed pairs name a hidden addition, a transaction marked as a duplicate, and a checked one with a pending correction
- **THEN** the call is `conflict` with `hidden`, `marked_duplicate` and `correction_pending`, each at its place

### Requirement: Statements that cannot be linked
A `link` for a draft or for a statement that overlaps another one SHALL be `conflict` with `details.reason: "blocked"` and the codes in `details.blocked_by`, also for pairs that the owner confirmed.

#### Scenario: Overlap
- **WHEN** a statement overlaps another one, and a matched pair of it is sent with and without `owner_confirmed`
- **THEN** both answers are `conflict` with `blocked_by: ["overlap"]`, and nothing is stored

#### Scenario: Draft
- **WHEN** the owner confirms a pair of a draft
- **THEN** the answer is `conflict` with `blocked_by: ["draft"]`

### Requirement: Links need the current comparison
`link` SHALL fetch new messages as `compare` does, and compare again in the database transaction that writes. `link` and `unlink` with a token that is not that of this comparison SHALL be `conflict` with `details.reason: "stale_comparison"` and store nothing of the call but what the fetch brought.

#### Scenario: New alert
- **WHEN** LINE gets another alert that fits the entry after the comparison, and the pair is sent with its token
- **THEN** the answer is `conflict` with `stale_comparison`, the new alert is stored, and nothing is linked

#### Scenario: Changed transaction
- **WHEN** a transaction of a batch of two pairs changes after the comparison
- **THEN** the answer is `conflict` with `stale_comparison`, and neither pair is linked

#### Scenario: Failed fetch
- **WHEN** LINE cannot be reached at the time of the `link`, and could be at the time of the comparison
- **THEN** the answer is `conflict` with `stale_comparison`

### Requirement: Links are private to their owner
A statement, an entry, a transaction or a link that this owner does not have SHALL be `not_found` in `link` and `unlink`, alike whether it belongs to another owner or to nobody, with its place in `details.field` and without the sent id. An entry of another statement or of an earlier version SHALL be `not_found` too.

#### Scenario: Transaction of another owner
- **WHEN** owner B links an entry of their own statement to a transaction of owner A
- **THEN** the answer is `not_found` with `details.field: "links[0].transaction_id"`, as for an id that nobody has, and nothing is stored

#### Scenario: Link of another owner
- **WHEN** owner B sends the `link_id` of owner A in an `unlink` of their own statement
- **THEN** the answer is `not_found` with `details.field: "link_id"`, and the link stays

### Requirement: Invalid links
These SHALL be `invalid_argument` with the place in `details.field`, and store and fetch nothing: a missing argument of the action; `links` that is no list, empty or longer than 500; a pair with a missing or an unknown field; an entry or a transaction named by two pairs; `owner_confirmed: true` without a `reason` and a `reason` without it; a reason that is empty, above 500 characters or holds a full card number; and an `expected_revision` that is not an integer of at least 1.

#### Scenario: Confirmation without a reason
- **WHEN** the second pair has `owner_confirmed: true` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "links[1].reason"`

#### Scenario: One transaction twice
- **WHEN** two pairs name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "links[1].transaction_id"`

### Requirement: Reasons of links are private
The reason of a `link` or an `unlink` SHALL NOT be repeated in a refusal and SHALL NOT be written to a log of the server.

#### Scenario: Card number in a reason
- **WHEN** a pair of a `link`, or an `unlink`, has a reason with the number 4111 1111 1111 1111
- **THEN** the answer is `invalid_argument` with the place and without the number, and nothing is stored or logged

### Requirement: Purchase date of a link
A link to an entry with a complete printed purchase day SHALL lay that day over the date of the transaction. A printed time SHALL give the instant in the source's timezone; when only hours and minutes are printed and the shown instant is in that minute, it stays. Without a printed time the instant known for that day SHALL stay, and another day SHALL have none. An entry without a complete purchase day SHALL change no date, and the posting date SHALL never be used.

#### Scenario: Late alert
- **WHEN** an alert of 11 December 00:20 is linked to an entry with the purchase date 10 December and the time 23:55
- **THEN** its row has the date 10 December and the instant of 23:55 that day in the timezone of the source, and `overrides.purchase` has 11 December and the instant of 00:20

#### Scenario: Day only
- **WHEN** an alert of 11 December 00:20 is linked to an entry that prints 10 December without a time
- **THEN** its row has the date 10 December and `occurred_at: null`

#### Scenario: Same day without a time
- **WHEN** an alert of 10 December 14:32 is linked to an entry that prints 10 December without a time
- **THEN** its row keeps the date and the instant of 14:32

#### Scenario: Posting date only
- **WHEN** an alert of 10 December is linked to an entry with the posting date 12 December only
- **THEN** its row keeps its date and instant, and `overrides.purchase` is `null`

### Requirement: Shown date of a transaction
While a purchase date lies over a transaction, that date and its instant SHALL be the ones that its row shows and that the periods, the date order, the review start, the time buckets, the figures and the comparisons use. What the message or the addition says SHALL stay stored; rereads, corrections with their old values, the change log, the rate of a conversion and the balance cross-check SHALL use that.

#### Scenario: Purchase of the month before
- **WHEN** an alert of 1 December is linked to an entry with the purchase date 30 November
- **THEN** the lists and figures of November have it, those of December do not, and its amount, base amount and rate are as before

#### Scenario: Change log
- **WHEN** a linked open transaction is read again with another merchant code
- **THEN** both sides of its `revised` entry have the date of the message

### Requirement: Account set by a link
A link SHALL give a transaction of a bank message that belongs to no account the card of the entry's section, or the statement's account for a section without a card. A transaction that has an account or a card SHALL keep it.

#### Scenario: Unassigned alert
- **WHEN** the owner confirms the pair of an entry in the section of card A and an alert whose identifier no record holds
- **THEN** its row has card A and the account of the card, `account_identifier` is unchanged, `overrides.assigned` is true, and the figures of card A include it

#### Scenario: Card not clear
- **WHEN** the owner confirms the pair of an entry of card A and a transaction of the account itself
- **THEN** it keeps the account and `card: null`

### Requirement: What a link keeps
A link and an unlink SHALL NOT add or remove a transaction, and SHALL NOT change its origin, amount, currency, direction, base amount, rate, merchant code, merchant, category, state, marks, tags or comment, and SHALL write nothing to the change log and the trace.

#### Scenario: Categorised purchase
- **WHEN** a checked transaction with a category, a tag and a comment is linked and unlinked
- **THEN** its row then differs from the first one only in the revision, which is higher by two

### Requirement: Taking a link back
`reconcile_transactions` `unlink` SHALL take `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason` and `idempotency_key`, all required. It SHALL give the transaction back the purchase date, direct account and evidence that it had before the link, and keep the pairing as rejected. It SHALL work for a statement that overlaps or has gaps in its evidence.

#### Scenario: Wrong match
- **WHEN** an unassigned alert was linked with another date, nothing else fits the entry, and the link is taken back
- **THEN** its row has the date, instant and missing account of before, and the entry is `prior_decision` with `pairing_rejected` and no action

#### Scenario: Another purchase fits
- **WHEN** a link is taken back and another transaction is the only other one that fits the entry
- **THEN** the entry is `matched` with that one, and `link` for the rejected one without `owner_confirmed` is `not_certain`

#### Scenario: Assigned by the owner before
- **WHEN** a transaction that the owner assigned to card A is linked and unlinked
- **THEN** it still belongs to card A

#### Scenario: Linked again
- **WHEN** the owner confirms a rejected pairing
- **THEN** it is linked under the same `link_id` with a revision higher by one than that of the unlink

### Requirement: Stale links
An `unlink` whose link is not active any more or has another revision than `expected_revision` SHALL be `conflict` with `details.reason: "stale_link"`, `current_revision` and `active`, and change nothing.

#### Scenario: Retry after a new link
- **WHEN** a pair is linked, unlinked and linked again, and an `unlink` comes with the revision of the first link, a new key and the current token
- **THEN** the answer is `conflict` with `stale_link`, and the link stays

#### Scenario: Unlinked already
- **WHEN** an `unlink` comes for a link that was taken back, with the current token
- **THEN** the answer is `conflict` with `active: false`

### Requirement: New reads of a linked transaction
A new read of the message, an accepted correction and a late valuation SHALL change what they change on any other transaction, and SHALL leave a purchase date and a direct account that lie over it. An unlink or a revert after it SHALL show what the message says by then.

#### Scenario: Template change
- **WHEN** an open transaction is linked with the date 10 December over 11 December, and a template change makes its message read 12 December
- **THEN** its row still shows 10 December, `overrides.purchase.date` is 12 December, and after an unlink the row shows 12 December

#### Scenario: Accepted correction
- **WHEN** the owner accepts a correction of the date and the account identifier of a checked linked transaction
- **THEN** the date and account that the link set stay, and the correction shows the dates of the message on both sides

### Requirement: Changed evidence
A transaction with a link, or with a date or account left by a link of a deleted statement, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than at the link, or another day that is also outside the days of a pair of the entry, or while it has not the account or card of then by its message or direct account, or its identifier is that of another record. One that was only assigned SHALL have it while its identifier is that of another record.

#### Scenario: Other amount
- **WHEN** the message of an unchecked linked transaction is read again with another amount
- **THEN** the row has `evidence_changed: true`, `needs_review: true` finds it whatever its date, and the entry has the reasons `linked` and `evidence_changed`

#### Scenario: Checked transaction
- **WHEN** the message of a checked linked transaction is read again with another amount
- **THEN** the row has a pending `correction` and `evidence_changed: false`, and after the owner accepts the correction `evidence_changed: true`

#### Scenario: Day that still fits
- **WHEN** the message of a transaction linked to an entry of 10 December is read again with 11 December
- **THEN** the row has `evidence_changed: false`

#### Scenario: Lost identifier
- **WHEN** the message of an unchecked linked transaction that had its card by its identifier is read again without one
- **THEN** the row has `evidence_changed: true`

#### Scenario: Statement deleted
- **WHEN** the statement of an unchecked linked transaction is deleted and its message is then read with another currency
- **THEN** the row has `evidence_changed: true`, until the message is read as before or the owner reverts

#### Scenario: Identifier of another card
- **WHEN** a transaction with an unknown identifier is assigned to card A, and card B gets this identifier
- **THEN** it still belongs to card A and has `evidence_changed: true`

### Requirement: Changed evidence and automatic links
The action `link` of an entry SHALL be blocked by `evidence_changed` when the transaction of its pair has changed evidence. A link that the owner confirms SHALL take the present message as the new evidence.

#### Scenario: Bill saved again
- **WHEN** a linked statement is deleted, the message of its transaction is read with a day far from the bill, and the same bill is saved and compared
- **THEN** the pair is not linked without `owner_confirmed`, and with it `evidence_changed` is false

### Requirement: Links in the list
`statement_links` of a row SHALL have one entry for a transaction with a link, with `link_id`, `revision`, `statement_id`, `statement_date`, `entry_id` and `linked_at`, and else be empty. `overrides` SHALL have `purchase`, the date and instant that the message or addition says while a purchase date lies over them, else `null`, and `assigned`, true for a transaction of a bank message with a direct account.

#### Scenario: Linked row
- **WHEN** a transaction is linked, listed, and listed again after the unlink
- **THEN** the first row has the link with its statement and entry, and the second has `statement_links: []` and `overrides: { "purchase": null, "assigned": false }`

### Requirement: Reconciliation filters
The filter fields `has_statement_link`, `evidence_changed` and `has_override` SHALL be booleans that match exactly the transactions with and without a link, changed evidence, and a purchase date or an assignment. `statements` SHALL match the transactions linked to an entry of any statement it names; an id that the owner does not have SHALL be `not_found` with `details.field: "filter.statements"`, before any fetch.

#### Scenario: Not linked yet
- **WHEN** one of three transactions is linked, and a list and an analysis are asked for with `has_statement_link: false`
- **THEN** both have exactly the other two

#### Scenario: Two statements
- **WHEN** two statements have one linked transaction each and `statements` names one, and then both
- **THEN** the first list has its transaction and the second has both

#### Scenario: Statement of another owner
- **WHEN** `statements` names a statement of another owner
- **THEN** the answer is `not_found`, as for an id that nobody has

### Requirement: Assigning a transaction
The operation `assign` of `adjust_transactions` SHALL put a transaction of a bank message that belongs to no account under the account in `account_id` or the card in `card_id` of its source, exactly one of which it needs. Other operations SHALL refuse both fields. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`.

#### Scenario: Unknown card of a chat
- **WHEN** an alert with an identifier that no record holds is assigned to card A
- **THEN** its row has card A and its account, its facts and category are unchanged, its revision is higher by one, and the next comparison of a bill of card A takes it as a transaction of the card

#### Scenario: Both fields
- **WHEN** an `assign` has `account_id` and `card_id`, or neither, or a `hide` has one of them
- **THEN** the answer is `invalid_argument` and names the place

### Requirement: Reverting what lies over a transaction
The operation `revert` of `adjust_transactions` SHALL take the purchase date and, for a transaction of a bank message, the direct account away together, so that its row shows what the message says, or what was added. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`.

#### Scenario: After a deletion
- **WHEN** a statement is deleted whose link set the date and the account of an alert, and the alert is reverted with its current revision
- **THEN** its row has the date, the instant and the missing account of its message, no changed evidence, and the category and comment it had

#### Scenario: Added transaction
- **WHEN** an added transaction kept the date of a deleted statement and is reverted
- **THEN** it has the date it was added with and stays in its account

### Requirement: Refused assignments and reverts
An `assign` or `revert` that does not fit SHALL refuse the whole call as other adjustments do, in the first list that fits. For `assign`: `not_line`, an added transaction; `stale`; `linked`, with an active link; `has_account`; `wrong_source`, an account or card of another source. For `revert`: `stale`; `linked`; `no_change`, when nothing lies over it. An account or card that the owner does not have SHALL be `not_found`.

#### Scenario: Active link
- **WHEN** a linked transaction is to be reverted or assigned with its current revision
- **THEN** the answer is `conflict` with it, the link and the statement in `details.linked`, and nothing changes

#### Scenario: Stale revert
- **WHEN** a `revert` comes with the revision from before the statement was deleted
- **THEN** the answer is `conflict` with it in `details.stale`, and the date stays

#### Scenario: Card of another chat
- **WHEN** an unassigned alert is to be assigned to a card of another source of the owner
- **THEN** the answer is `conflict` with it in `details.wrong_source`

### Requirement: History of links
Each link, unlink and deletion of a linked statement SHALL be kept in the history of the transaction as an adjustment, with `linked`, `date`, `occurred_at`, `account_id` and `card_id` before and after. The actor SHALL be `agent` for a pair linked without the owner's confirmation, else `owner`. The evidence of a link SHALL name the entry by its id, and no text of the bill SHALL be written by the server.

#### Scenario: History of a link
- **WHEN** a certain pair is linked, unlinked by the owner with a reason, and the transaction is listed with its history
- **THEN** it has `link` by `agent` with the entry id in its evidence and `unlink` by `owner` with the reason, each with the values before and after

### Requirement: Deleting a statement with links
The first call of `delete` SHALL answer the number of links beside those of versions and entries, and with at least one link a third warning: that the linked transactions keep the purchase date and account, and that `revert` takes them away. The second call SHALL delete the links and rejected pairings too and answer their number of links.

#### Scenario: Two links
- **WHEN** `delete` is called for a statement with two links, first with its id only and then confirmed
- **THEN** the first answer has `links: 2` and three warnings, and the second has `links: 2`

### Requirement: Transactions of a deleted statement
Deleting a statement SHALL leave the purchase date and the direct account of its linked transactions, and everything else of them, and give each a history entry `statement_deleted` and a revision higher by one. No total SHALL change.

#### Scenario: Linked bill deleted
- **WHEN** a statement is deleted whose links set a date and an account
- **THEN** both rows are listed with the same date, account, origin, category and amount, `statement_links: []` and a history of `link` and `statement_deleted`, and all figures are as before

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, `ledger_schema_steps` records all seventeen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 17 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 17 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 17 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 17 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 17 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 17 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 17 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 17 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 17 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 17 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 17 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 17 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 17 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 17 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 and 17 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only step 17 runs, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transaction row
A row SHALL carry id, source, `overrides`, `evidence_changed`, `origin`, `revision`, `hidden`, `statement_links`, date, instant or `null`, first-seen time, amount, currency, direction, money fields, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant`, `category` (or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of` (id or `null`), `possible_duplicates` and `correction`.

#### Scenario: The amount of a row
- **WHEN** a row is listed
- **THEN** its amount is exact unsigned text in the currency's digits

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

#### Scenario: Comment
- **WHEN** one transaction has the comment "обед с Никой" and another has none
- **THEN** the first row has `comment: "обед с Никой"` and the second has `comment: null`

#### Scenario: No correction
- **WHEN** a transaction has no pending correction
- **THEN** its row has `correction: null`

#### Scenario: Marked duplicate
- **WHEN** a transaction is marked as a duplicate of another one
- **THEN** its row has the id of the other one as `duplicate_of`, and the row of the other one has `duplicate_of: null`

#### Scenario: Row of a bank message
- **WHEN** a transaction was made from a bank message and nothing changed it since
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `evidence_changed: false` and `hidden: false`

### Requirement: Review and totals filters
The state `open` SHALL match every transaction not `checked`. `needs_review: true` SHALL match the unmarked open ones dated on or after their source's `review_from`, or found by a re-request, and any with a pending correction or changed evidence, but no hidden one. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one and an internal transfer, in any state. With `false` both SHALL match exactly the other rows that `marked_duplicate` and `hidden` leave.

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

#### Scenario: Changed evidence
- **WHEN** a checked transaction dated before its source's `review_from` gets changed evidence and is not hidden
- **THEN** `needs_review: true` returns it and `needs_review: false` does not

### Requirement: Changed pages
A call SHALL be refused with `conflict`, storing nothing of it, when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, merchant, category, a mark, changed evidence or the transaction they are a duplicate of. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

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

#### Scenario: Evidence changed after the page
- **WHEN** a linked `auto` row was shown, and a new read of its message then gives a day that does not fit the link
- **THEN** the token of the page is refused with `conflict`

### Requirement: Account of a transaction
A transaction of a bank message SHALL belong to the card or account of its source whose identifier equals its account identifier, compared exactly; a transaction of a card SHALL also belong to the card's account. One that was added, or that a link or the owner assigned, SHALL belong to the card or account given then, whatever the identifiers. This SHALL hold for transactions stored before and after the record changed. It SHALL change no fact of a transaction and add no entry to the change log.

#### Scenario: Transaction of a card
- **WHEN** an account has two cards and a message is ingested that carries the identifier of one
- **THEN** its row shows that card and the account

#### Scenario: Account added later
- **WHEN** transactions are stored and an account with their identifier is added afterwards
- **THEN** they are listed under it, and their change log still has only its `new` entry

#### Scenario: Almost the same identifier
- **WHEN** a card has the identifier `x1234` and a transaction the account identifier `X1234`, or the same `x1234` in another source
- **THEN** the transaction does not belong to the card

#### Scenario: Added transaction and identifiers
- **WHEN** a payment is added to a card without an identifier, and later the card gets the identifier `x1` and another account of its source `x2`
- **THEN** its row has that card, the account of the card and `account_identifier: null` throughout

#### Scenario: Card moved
- **WHEN** a card of a LINE source with an added transaction and one of a bank message is moved to another account of the source
- **THEN** both transactions belong to the card and to its new account

### Requirement: Conversion
A conversion SHALL use the provider's rate for the date that the message or the addition states, also while a purchase date lies over it, and store it with the base amount. It SHALL be exact and rounded half up to the base currency's minor unit. Without a rate, with an unknown currency, or when the result is above `Number.MAX_SAFE_INTEGER`, the transaction SHALL have no base amount.

#### Scenario: Converted once
- **WHEN** the base currency is THB, a transaction of 10.00 USD is ingested, the provider gives 33.835 for its date, and it is listed twice
- **THEN** both lists show the base amount 338.35, the rate 33.835 and `converted: true`, and the provider was asked once

#### Scenario: Half a minor unit
- **WHEN** 1.00 USD is converted to THB at 1.005
- **THEN** its base amount is 1.01

#### Scenario: Too large
- **WHEN** the converted amount is above `Number.MAX_SAFE_INTEGER` in minor units
- **THEN** the transaction has no base amount and no rate

#### Scenario: Other minor digits
- **WHEN** a transaction of 1000 JPY is converted to THB at 0.21164
- **THEN** its base amount is 211.64

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, assignment, revert and deletion of its linked statement. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter` with `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `hidden`, `has_account`, `has_card`, `has_merchant`, `has_tag`, `has_comment` and those of "Reconciliation filters". A transaction SHALL match every one; in a list any entry matches.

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

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except those with a pending correction or changed evidence under `needs_review: true`, those named in `transaction_ids`, and those that `hidden: true` finds. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, and after the owner accepted or rejected the correction only its mark is left and `needs_review: true` does not return it

#### Scenario: Changed evidence
- **WHEN** an unchecked linked transaction is marked as a duplicate and its message is then read with another amount
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `evidence_changed: true`, and the list without a filter does not

### Requirement: Adjustment history
Each adjustment SHALL be kept with its operation, the actor, `owner` but for the links of "History of links", the reason, the evidence, the time, the revision after it, and the values that it is about, before and after. `list_transactions` SHALL return them as `adjustment_history` of each row, oldest first, when `include_adjustment_history` is true, and SHALL leave the field out otherwise. An adjustment SHALL write nothing to the change log and the trace.

#### Scenario: History of a restored row
- **WHEN** a transaction is hidden and restored, each with a reason and evidence, and listed with `include_adjustment_history: true` after a restart
- **THEN** its history has a `hide` with `old_values: { "hidden": false }` and `new_values: { "hidden": true }` and a `restore` with the opposite, each with actor, reason, evidence, time and revision

#### Scenario: Row that was never adjusted
- **WHEN** a transaction of a bank message is listed with `include_adjustment_history: true`
- **THEN** its row has `adjustment_history: []`

### Requirement: Refused adjustments
A `hide` or `restore` that does not fit the ledger SHALL refuse the whole call with `conflict`, and `details` SHALL name the place and the transaction in the first list that fits: `not_added`, a transaction of a bank message; `stale`, another revision than `expected_revision`, with `current_revision`; `no_change`, one that is hidden or shown already; `pointed_to`, a hide of a transaction that others are marked as duplicates of, with their ids in `duplicates`.

#### Scenario: Stale revision
- **WHEN** a transaction was hidden and restored, and a hide comes with the revision from before, beside a valid entry
- **THEN** the answer is `conflict`, `details.stale` has the place, the id and `current_revision: 3`, and neither transaction changed

#### Scenario: Transaction of a bank message
- **WHEN** a hide names a transaction with the origin `line` and its current revision
- **THEN** the answer is `conflict` with it in `details.not_added`, and it still counts

#### Scenario: Others are duplicates of it
- **WHEN** a LINE transaction is marked as a duplicate of an added one, and the added one is to be hidden
- **THEN** the answer is `conflict` with the id of the LINE transaction in `details.pointed_to`, and after the mark was taken off the hide is stored

#### Scenario: Hidden already
- **WHEN** a hidden transaction is to be hidden again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`, and its history has one entry

### Requirement: Invalid adjustments
These SHALL be `invalid_argument` with the place in `details.field`, and store nothing: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or an unknown field; an operation other than `hide`, `restore`, `assign` and `revert`; an `expected_revision` that is not an integer of at least 1; a reason or evidence that is empty or above 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `set_settlement` or `correct`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows only the four operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `link`, `unlink`, `list`, `get` and `delete`. Any other action, such as adding or replacing, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `add` or `replace`
- **THEN** the answer is `invalid_argument` and names the eight actions

### Requirement: Deleting a statement
`delete` SHALL need two calls. The first, with `statement_id` only, SHALL change nothing and answer what would be deleted, the current revision, a `confirm_token`, and the warnings that backups may still hold the statement and that a later import of it is not recognised as a repeat. The second, with `confirm_token`, `expected_revision` and `idempotency_key`, SHALL delete the statement with all its versions, sections and entries.

#### Scenario: First call
- **WHEN** `delete` is called with a `statement_id` only
- **THEN** the answer has the numbers of versions and entries, both warnings and a `confirm_token`, and the statement is still there

#### Scenario: Confirmed
- **WHEN** the second call has the token, the revision and a key
- **THEN** `get` answers `not_found`, no table of statements has a row of it, and without links the figures and transactions are as before

#### Scenario: Statement changed in between
- **WHEN** a draft gets a new version between the two calls
- **THEN** the second call is `conflict` with `details.current_revision`, and the statement is kept

### Requirement: Confirming a deletion
With the current revision, a `confirm_token` that is not the one of this statement, its revision and its links SHALL be `conflict` with `details.reason: "stale_token"`. `confirm_token`, `expected_revision` and `idempotency_key` SHALL come together, else the answer is `invalid_argument`. Nothing SHALL be deleted in either case.

#### Scenario: Wrong token
- **WHEN** the second call has the current revision and a token that the first call did not give for this statement
- **THEN** the answer is `conflict` with the reason `stale_token`, and the statement is kept

#### Scenario: Incomplete confirmation
- **WHEN** `delete` has one or two of `confirm_token`, `expected_revision` and `idempotency_key`
- **THEN** the answer is `invalid_argument` with the missing field, and the statement is kept

#### Scenario: Linked in between
- **WHEN** an entry is linked between the two calls
- **THEN** the second call is `conflict` with the reason `stale_token`, and the statement and the link are kept

### Requirement: After a deletion
A deletion SHALL change no figure, and of transactions only the links, history and revision of linked ones, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement with a link that was made by the agent is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted

### Requirement: Saved statements do not change spending
Saving, correcting and deleting a statement SHALL NOT add or change a transaction, a balance, a figure, a category or a comment, but for what "Transactions of a deleted statement" says of linked ones. A list or figure of transactions SHALL depend on a statement only through a link.

#### Scenario: Figures after a save
- **WHEN** a statement with purchases that the ledger does not have is saved, compared and then deleted without a link
- **THEN** `list_transactions`, `analyze_transactions` and `ledger_status` answer the same before, between and after

### Requirement: Retry keys of statement writes
A `save`, a `link`, an `unlink` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

#### Scenario: Retried save
- **WHEN** a `save` is sent twice with the same `idempotency_key` and arguments, and the statement got a new version in between
- **THEN** both answers are identical, and the second call stores nothing

#### Scenario: Key with other content
- **WHEN** a `save` reuses an `idempotency_key` with another entry
- **THEN** the answer is `conflict`, and nothing is stored

#### Scenario: Retried deletion
- **WHEN** a confirming `delete` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical

#### Scenario: Retried link
- **WHEN** a `link` is sent twice with the same `idempotency_key` and arguments, and the pair was unlinked in between
- **THEN** both answers are identical, the second call fetches nothing, and the pair stays unlinked

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `link`, `unlink` and both calls of `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list` and `get` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

### Requirement: Links and rejected pairings of a statement
An entry with a link to a transaction SHALL be `prior_decision` with the reason `linked`, whatever the facts, followed by `evidence_changed` and `correction_pending` when they hold for the transaction, and have `link` with id and revision. A rejected pairing SHALL never be proposed again, and its transaction SHALL stay a candidate of the entry whatever its facts, so that the entry is not added by itself. Deleting a statement SHALL delete its links and rejected pairings.

#### Scenario: Linked before
- **WHEN** an entry is linked to a transaction with another amount and another day
- **THEN** the entry is `prior_decision` with the reason `linked` and names it, and no other entry does

#### Scenario: Rejected before
- **WHEN** the owner rejected the pairing of an entry with the only transaction that fits it
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`

#### Scenario: Rejected pairing of another day
- **WHEN** the owner rejected the pairing of an entry with a transaction ten days later, and nothing else fits the entry
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Rejected for one, linked to the other
- **WHEN** of two equal entries the pairing of the first with a transaction was rejected, and the second is linked to it
- **THEN** both are `prior_decision`, the first with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Statement deleted
- **WHEN** a statement with links and rejected pairings is deleted
- **THEN** none of them is left, and the facts of the transactions are unchanged

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `null` for every other result. `allowed` SHALL be true only when there is an action and nothing blocks it. `link` SHALL carry out an allowed `link` without the owner; no tool SHALL carry out `add`, and the guide SHALL say so.

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, `amount_difference` or `prior_decision`
- **THEN** its action is `null` and not allowed

### Requirement: Comparison token
`compare` SHALL answer a `comparison_token` that covers the statement with its revision and version, the overlapping statements with theirs, the scope, the gaps, every result with all its candidates and their revisions, the links with theirs, the messages that block and the arithmetic. It SHALL differ as soon as one of these does.

#### Scenario: New alert
- **WHEN** an alert that fits an entry is stored after a comparison
- **THEN** the next comparison has another token

#### Scenario: Changed coverage
- **WHEN** a statement that overlaps is saved, or a draft gets its next version
- **THEN** the next comparison has another token

#### Scenario: Linked entry
- **WHEN** an entry is linked or unlinked after a comparison
- **THEN** the next comparison has another token
