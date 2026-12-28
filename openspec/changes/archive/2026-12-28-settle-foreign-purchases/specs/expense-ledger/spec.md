## ADDED Requirements

### Requirement: Settling a linked purchase
The operation `set_settlement` of `adjust_transactions` SHALL settle a transaction at the billed amount of the entry it is linked to, in the version of the statement in force. It SHALL take `link_id`, the id of that link, beside the fields of every operation, and optional `owner_confirmed`, and SHALL NOT take an amount. The settlement SHALL be stored apart from the facts, the base amount and the rate of the transaction, and SHALL work on a checked transaction as on an open one.

#### Scenario: Checked purchase abroad
- **WHEN** a checked purchase of 100.00 USD with the base amount 3,485.00 THB, a category, a tag and a comment is linked to an entry of 100.00 USD billed at 3,495.00 THB, and the agent settles it without `owner_confirmed`
- **THEN** its row has `base_amount: "3495.00"`, `rate: null`, `converted: false`, and the state, category, tags, comment and day it had, and the outcome of its period is higher by 10.00 in the next call of every tool

#### Scenario: Purchase without a value
- **WHEN** a linked purchase without a base amount is settled at 3,495.00
- **THEN** it counts with 3,495.00 in every total, and no unvalued remainder counts it

#### Scenario: Added purchase at another amount
- **WHEN** a purchase of 10.00 USD was added from an entry billed at 349.50, and its link was moved to a corrected entry of 10.00 USD billed at 351.00 and is settled
- **THEN** its row has `base_amount: "351.00"` and the value 349.50 under the settlement

### Requirement: Settlement without the owner
A settlement SHALL need no `owner_confirmed` when the entry prints an original amount in another currency than the base currency, this amount and currency are those of the transaction, and nothing blocks the action `settle` of the entry. Sent without it, it SHALL be kept with the actor `agent`, and with it, with the actor `owner`.

#### Scenario: Several at once
- **WHEN** a comparison allows `settle` for three linked entries and one call settles the three
- **THEN** all three rows show the billed amount, each history has a `set_settlement` by `agent`, and the next comparison offers no `settle`

### Requirement: Settlements that need the owner
A settlement that the block codes of the entry leave to the owner SHALL be refused without `owner_confirmed: true`, with the entry in `details.needs_owner` and its codes in `blocked_by`, and SHALL be stored with it, with the actor `owner`. These codes SHALL be `original_in_base`, `original_missing`, `settlement_reversed`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff` and `evidence_changed`.

#### Scenario: Original in the base currency
- **WHEN** a purchase of 1,000.00 THB is linked to an entry that prints 1,000.00 THB and is billed at 1,010.00 THB, and `set_settlement` comes without and then with `owner_confirmed`
- **THEN** the first is `conflict` with `original_in_base` in `details.needs_owner` and stores nothing, and after the second the row has `base_amount: "1010.00"` and the amount 1,000.00

#### Scenario: No printed original
- **WHEN** the owner linked a purchase of 100.00 USD to an entry of 3,495.00 THB that prints no original amount
- **THEN** a settlement without `owner_confirmed` is refused with `original_missing`, and one with it is stored

#### Scenario: Failed refresh and changed evidence
- **WHEN** the chat cannot be read, or the message of the linked open purchase was read again with a day that does not fit the entry
- **THEN** a settlement without `owner_confirmed` is refused with `refresh_failed` or `evidence_changed`, and one with it is stored, after which the row has `evidence_changed: false`

### Requirement: Evidence of a confirmed settlement
A settlement with `owner_confirmed` SHALL take the present amount, currency, direction and day of the message as the new evidence, and leave the account of the evidence. One without it SHALL leave the evidence as it is.

#### Scenario: Message that names another card
- **WHEN** the message of a linked open purchase was read again with the identifier of another card, and the owner confirms the settlement
- **THEN** the settlement is stored and the row still has `evidence_changed: true`

### Requirement: Refused settlements
A `set_settlement` SHALL refuse the whole call as other adjustments do, whoever confirms, in the first list that fits: `stale`; `not_linked`, when `link_id` is not the active link of the transaction; `hidden`; `marked_duplicate`; `no_change`, at the billed amount already; `not_settleable`, with `because`; `blocked`, with `draft`, `overlap` or `correction_pending` in `blocked_by`.

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction, and the owner confirms the settlement
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: One of two
- **WHEN** a call settles a purchase that fits and one whose `expected_revision` is stale
- **THEN** the answer is `conflict` with the second in `details.stale`, and neither is settled

#### Scenario: Settled already
- **WHEN** a settled purchase is to be settled again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Settlement with another link
A `set_settlement` whose `link_id` is that of a link that ended, of a reference, or of a link of another transaction, statement or owner SHALL be answered with `not_linked` as an id that nobody has, and the answer SHALL not say which it is.

#### Scenario: Wrong links
- **WHEN** `link_id` is that of an unlinked pair, of a version no longer in force, of a reference, of another transaction, of another owner, or an id that nobody has
- **THEN** each answer is `conflict` with the same content of `details.not_linked` but for the place and the transaction, and nothing changes

### Requirement: Links that no settlement fits
No settlement SHALL fit, whoever confirms, with the first of these as `because`: `direction_differs`; for an original printed in another currency than the base currency, `currency_differs` when the transaction has another currency and `amount_differs` when it has another amount; else, for a transaction in the base currency, `amount_differs` when its amount is not the printed original, or without one the billed amount. The amount of the transaction SHALL be that of its message or addition.

#### Scenario: Other original amounts
- **WHEN** a linked purchase of 100.00 USD has 101.00 USD by an accepted correction while its entry prints 100.00 USD, and the owner confirms the settlement
- **THEN** the answer is `conflict` with `amount_differs` in `details.not_settleable`

#### Scenario: Other foreign currency
- **WHEN** the owner linked a purchase of 100.00 USD to an entry that prints 90.00 EUR and confirms its settlement
- **THEN** the answer is `conflict` with `currency_differs`

#### Scenario: Baht alert of a foreign purchase
- **WHEN** an alert of 3,480.00 THB is linked to an entry that prints 100.00 USD
- **THEN** no settlement fits, with `currency_differs`

### Requirement: Messages before a settlement
A call with a `set_settlement` SHALL fetch the new messages of the LINE sources of the transactions it settles, after a repeated key was answered, the guard was checked and each of these transactions was found, and before it stores anything. All conditions SHALL then be checked in the same database transaction that writes. A call without a `set_settlement` SHALL ask LINE for nothing.

#### Scenario: Message after the comparison
- **WHEN** a comparison allowed the settlement, a message then changes the amount of the purchase, and the settlement is sent
- **THEN** the call reads the message, answers `conflict` with the transaction in `details.stale`, and nothing is settled

#### Scenario: Repeated key
- **WHEN** a settlement is sent twice with the same `idempotency_key` and arguments, and it was taken back in between
- **THEN** both answers are identical, the second call fetches nothing, and the purchase stays as it was taken back

#### Scenario: Other operations
- **WHEN** a call hides, assigns, reverts, pairs or takes a settlement back
- **THEN** no source is asked

### Requirement: Settlement in a row
A row SHALL have `settlement`: `null` without one, else `billed_amount`, `valuation` with the `base_amount` and `rate` that the row would show without it, and `original`, which is `null`. With a settlement `base_amount` SHALL be the billed amount, `rate` SHALL be `null` and `converted` false.

#### Scenario: Converted before
- **WHEN** a purchase of 10.00 USD converted at 33.835 is settled at 339.90
- **THEN** its row has `base_amount: "339.90"`, `rate: null`, `converted: false` and `settlement: { "billed_amount": "339.90", "valuation": { "base_amount": "338.35", "rate": "33.835" }, "original": null }`

#### Scenario: No settlement
- **WHEN** a transaction was never settled
- **THEN** its row has `settlement: null`

### Requirement: Shown value of a settled transaction
While a settlement lies over a transaction, the billed amount SHALL be its value for every list, summary, breakdown, time bucket, compared period, average and unvalued remainder, for the candidates, settlement and arithmetic of a comparison, for the hints of a late alert and for the token of a page. What the message, the addition or a rate gives SHALL stay stored; new reads, corrections with their old values, the change log, late valuation and the balance cross-check SHALL use that.

#### Scenario: Every figure
- **WHEN** a purchase is settled at an amount higher by 10.00
- **THEN** the summary of a list, an analysis by category, by month, with a compared period and with an average all have it with the new amount, and so has a comparison of its statement

#### Scenario: Refund pair
- **WHEN** a purchase of 100.00 USD is paired with its full refund of 100.00 USD and settled, and a period holds both, then only the purchase
- **THEN** the pair cancels in the first period, and the second has the billed amount as outcome

#### Scenario: Late alert after a settlement
- **WHEN** an added purchase whose first billed amount was 300.00 THB is settled at 351.00 THB, and an alert of 352.00 THB for it arrives
- **THEN** both rows name each other in `possible_duplicates`

### Requirement: Taking a settlement back
The operation `unset_settlement` SHALL take away only the settlement, of a linked transaction and of one that is not linked any more, with the actor `owner`. The link, the purchase date and the account SHALL stay, and the row SHALL show the value that its message, its addition or a rate gives by then. It SHALL be refused with `stale`, or `no_change` without a settlement. When nothing else lies over a transaction that is not linked, `evidence_changed` SHALL be false afterwards.

#### Scenario: Taken back
- **WHEN** a settled purchase with the value 3,485.00 under the settlement is taken back
- **THEN** its row has `base_amount: "3485.00"`, its rate, `settlement: null`, the link and the purchase day, and every total is as before the settlement

#### Scenario: Rate that came late
- **WHEN** a purchase without a value is settled and taken back, once with the rate arriving before and once after the undoing
- **THEN** it has the converted amount and the rate both times

#### Scenario: Nothing to take back
- **WHEN** `unset_settlement` names a transaction without a settlement
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Remembered reversal of a settlement
After an `unset_settlement` on a linked transaction, the settlement of this link SHALL be blocked by `settlement_reversed`, also after a replacement of the statement gave the link a new id, until the owner confirms a settlement or the link ends. A pair that is linked again after an unlink SHALL begin without it.

#### Scenario: After a replacement
- **WHEN** the owner took a settlement back, and a corrected bill that keeps or moves the link comes in force
- **THEN** the comparison has `settle` for the entry with `allowed: false` and `settlement_reversed`, and `set_settlement` with the new `link_id` is refused without `owner_confirmed`

#### Scenario: Owner changes their mind
- **WHEN** the owner confirms the settlement, and later takes it back and confirms it again
- **THEN** each is stored, and after each confirmation the comparison offers no `settle`

#### Scenario: Linked again
- **WHEN** the owner took the settlement and then the link back, and confirms the link again
- **THEN** `settle` of the entry is not blocked by `settlement_reversed`

### Requirement: New reads of a settled transaction
A new read of the message, an accepted correction and a late valuation SHALL leave a settlement, and change only the value under it and what they change on any other transaction. The base amounts and rates of a correction and of the change log SHALL be those under the settlement.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked settled purchase is read again
- **THEN** no correction is proposed

#### Scenario: Changed message
- **WHEN** the message of an open settled purchase that states 352.00 THB is read again with 353.00 THB
- **THEN** the row still has the billed amount, `settlement.valuation.base_amount` is `"353.00"`, and the `revised` entry of the change log has 352.00 and 353.00

#### Scenario: Accepted correction
- **WHEN** a correction of the amount of a checked settled purchase is proposed and accepted
- **THEN** `correction.old_values` has the base amount under the settlement, and afterwards the row has the billed amount, the new value under it and `evidence_changed: true`

#### Scenario: Rate arrives
- **WHEN** the rate of a settled purchase without a value arrives
- **THEN** the row has the billed amount, the converted amount and rate under `settlement.valuation`, and one `valued` entry in the change log

### Requirement: Settling action of a comparison
A posted entry with an active link whose transaction does not show the billed amount SHALL have the action `settle`, and SHALL have the action `null` when the transaction is hidden or marked as a duplicate or when no settlement fits. `set_settlement` SHALL carry out exactly what the comparison allows without the owner. After a settlement no action SHALL be offered for the entry.

#### Scenario: Linked foreign purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is linked to a purchase of 100.00 USD with the base amount 3,485.00, or with none
- **THEN** its `automatic_action` is `{ "action": "settle", "allowed": true, "blocked_by": [] }`

#### Scenario: Settled
- **WHEN** the purchase was settled and the statement is compared again
- **THEN** the entry has the difference 0.00 and the action `null`, and `linked` of the arithmetic has 3,495.00 for it

#### Scenario: Nothing to offer
- **WHEN** the linked transaction shows the billed amount, is hidden, is marked as a duplicate, or has the original amount in another foreign currency
- **THEN** the action is `null`

### Requirement: Blocked settlements
`settle` SHALL be blocked by the codes that block the whole statement, by the codes that block a `link` of the pair, by `correction_pending` when the transaction has a pending correction, by `original_in_base` when the entry prints its original amount in the base currency, by `original_missing` when it prints none, and by `settlement_reversed` when the owner took a settlement of this link back.

#### Scenario: Pending correction
- **WHEN** a linked checked purchase has a pending correction and is not at the billed amount
- **THEN** its entry has `settle` with `allowed: false` and `blocked_by: ["correction_pending"]`, and `gaps` does not name it

#### Scenario: Message not read
- **WHEN** the message of a linked foreign purchase failed when it was read again
- **THEN** `settle` is not allowed, blocked by `failed_read`, and the entry shows the message

### Requirement: Boundary and gaps of a settlement
For a `settle`, `near_cutoff` SHALL be judged by the day that the message or the addition gives, not by the one that the link laid over it. `gaps` SHALL NOT list `correction_pending`, `original_in_base`, `original_missing` and `settlement_reversed`.

#### Scenario: Alert of the last day
- **WHEN** the owner confirmed the link of an entry of 24 December with an alert of 25 December, and the period ends on 25 December
- **THEN** `settle` is not allowed, blocked by `near_cutoff`

### Requirement: Settlement after a deletion
Deleting a statement SHALL leave the settlements of its transactions with the evidence they rest on, also when the link had set neither a day nor an account, and SHALL forget a remembered reversal. `revert` SHALL then take the settlement away with everything else that lies over the transaction.

#### Scenario: Bill deleted
- **WHEN** a statement with a settled purchase is deleted
- **THEN** the row has the billed amount and its `settlement`, every total is as before, and after a `revert` it shows what its message says, with no changed evidence

#### Scenario: Evidence of a link that set nothing
- **WHEN** the entry printed only a posting day, the purchase had its card already, it was settled, the statement was deleted, and the message is then read with another amount
- **THEN** the row has `evidence_changed: true` and needs review, until it is reverted

#### Scenario: Bill saved again
- **WHEN** the same bill is saved again and the settled purchase is linked to its entry
- **THEN** the comparison offers no `settle`, and an unlink leaves the settlement of before

### Requirement: Settlement of a moved link
When the owner moves the link of a settled transaction in `activate`, the transaction SHALL take the billed amount of the new entry in the same write when that entry prints an original amount and it has the amount and currency of the transaction, and else SHALL lose the settlement. A transaction without a settlement SHALL get none. A kept link SHALL keep the settlement.

#### Scenario: Corrected billed amount
- **WHEN** a purchase of 100.00 USD settled at 3,495.00 is moved to the corrected entry of 100.00 USD billed at 3,500.00
- **THEN** after the switch its row has `base_amount: "3500.00"`, the answer says so, its history has one `relink` with both amounts, and an unlink shows the value from before the first link

#### Scenario: Owner's case
- **WHEN** a purchase of 1,000.00 THB, settled at 1,010.00 after the owner's yes, is moved to an entry that prints 1,000.00 THB and is billed at 1,012.00 THB
- **THEN** its row has `base_amount: "1012.00"`

#### Scenario: No original any more
- **WHEN** a settled purchase of 100.00 USD is moved to an entry that prints no original amount
- **THEN** its row shows the value of its message, and the next comparison has `settle` for the entry, blocked by `original_missing`

#### Scenario: Kept link
- **WHEN** a corrected bill leaves the entry of a settled purchase as it was
- **THEN** its row but for the `link_id`, its revision and its history are as before, and the comparison offers no `settle`

### Requirement: Answer of a settlement
The element of `adjusted` for `set_settlement` and `unset_settlement` SHALL have `transaction_id`, `revision`, `hidden`, `base_amount`, `rate`, `converted` and `settlement`, as the row has them then. The last four SHALL also be in the answer of a `revert` and in an element of `moved` or `dropped` of `activate` when the transaction was or is settled.

#### Scenario: Revert of a settled purchase
- **WHEN** a settled purchase of a deleted statement and one that was only dated by its link are reverted in one call
- **THEN** the first element of `adjusted` has the four fields with `settlement: null`, and the second has none of them

### Requirement: History of a settlement
The history SHALL have `set_settlement` and `unset_settlement` with actor, reason and evidence, and with `base_amount`, `rate` and `settled_entry`, the id of the entry or `null`, before and after. A link, unlink, move, deletion or revert SHALL have these three beside its own values, before and after, only when the transaction was or is settled.

#### Scenario: Settled and taken back
- **WHEN** a purchase converted to 338.35 at 33.835 is settled by the agent at 339.90 and the owner takes it back
- **THEN** its history has `set_settlement` by `agent` from `{ "base_amount": "338.35", "rate": "33.835", "settled_entry": null }` to `{ "base_amount": "339.90", "rate": null, "settled_entry": "<entry id>" }`, and `unset_settlement` by `owner` with the opposite, each with reason and evidence

#### Scenario: Link without a settlement
- **WHEN** a pair is linked and unlinked and was never settled
- **THEN** no history entry has `base_amount`, `rate` or `settled_entry`

### Requirement: Invalid settlements
`invalid_argument` with the place in `details.field`, before any fetch and storing nothing, SHALL be: a `set_settlement` without `link_id`; `link_id` or `owner_confirmed` with another operation; an `owner_confirmed` that is not a boolean; and an amount or any other unknown field.

#### Scenario: Amount of the caller
- **WHEN** a `set_settlement` has `billed_amount`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].billed_amount"`, and no source is asked

#### Scenario: Link id for another operation
- **WHEN** an `unset_settlement` has `link_id`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].link_id"`

### Requirement: Settlements are private to their owner
A transaction that the owner does not have SHALL be `not_found` in both operations, alike whether it belongs to another owner or to nobody, before any fetch, and nothing SHALL change. No refusal SHALL tell that a link of another owner exists.

#### Scenario: Transaction of another owner
- **WHEN** owner B settles a transaction of owner A with the link id and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, `ledger_schema_steps` records all twenty steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 20 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 20 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 20 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 20 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 20 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 20 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 20 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 20 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 20 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 20 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 20 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 20 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 20 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 20 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 20 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 20 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 20 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 and 20 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only step 20 runs, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

### Requirement: Transaction row
A row SHALL have id, source, `overrides`, `evidence_changed`, `origin`, `revision`, `hidden`, `statement_links`, date, instant or `null`, first seen, amount, currency, direction, money fields, `settlement`, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant`, `category`, `suggested_categories`, `reversal`, `refunded`, `refund_pair`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of`, `possible_duplicates` and `correction`.

#### Scenario: The amount of a row
- **WHEN** a row is listed
- **THEN** its amount is exact unsigned text in the currency's digits

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction names no other transaction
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
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `settlement: null`, `evidence_changed: false` and `hidden: false`

#### Scenario: Row without a refund pair
- **WHEN** a transaction is in no refund pair
- **THEN** its row has `refund_pair: null`

### Requirement: Base amount
Each stored transaction SHALL have an amount in the owner's base currency, or none. But for a settlement, which lies over it, it SHALL be the billed amount of an entry that was added from a statement; else the transaction's own amount when that is in the base currency; else the amount the message states in the base currency, when the template captures `amount` and `currency`; else its converted amount. A balance or a difference of balances SHALL NOT be used as an amount.

#### Scenario: Base currency
- **WHEN** a transaction that was not added from a statement is in the base currency
- **THEN** its base amount equals its amount, it has no rate and `converted: false`, and the provider is not asked

#### Scenario: Stated by the message
- **WHEN** a message gives 10 USD and also an amount of 352.00 in the account currency THB, the base currency
- **THEN** the base amount is 352.00 with no rate and `converted: false`, and the provider is not asked

#### Scenario: Only a foreign amount and no rate
- **WHEN** a message gives a foreign amount and a balance, the balance before it is known, and there is no rate
- **THEN** the transaction has no base amount

### Requirement: Base amount follows the facts
When the changed message of an open transaction gives other facts or another stated amount in the base currency, its base amount and rate SHALL be worked out again and written with them. The base amount of a checked transaction SHALL change only by late valuation or when the owner accepts a correction; a settlement SHALL change what is shown and not this amount.

#### Scenario: Amount changed
- **WHEN** the message of an open transaction of 10 USD, valued at 33.835, changes to 20 USD on the same date
- **THEN** its base amount is 676.70, and the `revised` entry holds both base amounts

#### Scenario: Only the stated amount changed
- **WHEN** a message keeps its 10 USD and its stated amount changes from 352.00 to 353.00 THB
- **THEN** the base amount is 353.00 and the log gets a `revised` entry

#### Scenario: New currency without a rate
- **WHEN** the message of a valued open transaction changes to a currency without a rate
- **THEN** the transaction has no base amount and no rate, and counts as unvalued

### Requirement: Late valuation
When a refresh has the rate of an unvalued transaction of its sources, it SHALL store the base amount and the rate and log one entry `valued` with the values before and after, also for a checked or a settled transaction, of which only the value under the settlement is judged and changed. Nothing else of the transaction but its revision SHALL change.

#### Scenario: Rate arrives
- **WHEN** a transaction was stored without a rate, and a later refresh gets the rate
- **THEN** the transaction has a base amount and the rate, the log has one `valued` entry after `new`, and it is no longer counted as unvalued

#### Scenario: Checked transaction
- **WHEN** the unvalued transaction is checked
- **THEN** it is valued and its facts, state and marks are unchanged

### Requirement: Money fields of a row
A row SHALL carry the money fields `base_amount`, `rate`, `converted` and `balance_mismatch`. The base amount SHALL be exact decimal text in the digits of the base currency, without a sign, and the rate the exact decimal text of the provider's number, without an exponent; each SHALL be `null` when there is none. `converted` SHALL be true exactly when a rate was applied. For a settled transaction `base_amount` SHALL be the billed amount, without a rate.

#### Scenario: Unvalued row
- **WHEN** a transaction has no base amount
- **THEN** its row has `base_amount: null`, `rate: null`, `converted: false` and `balance_mismatch: false`

#### Scenario: Converted row
- **WHEN** a transaction of 10 USD was converted to THB at 33.835
- **THEN** its row has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Settled row
- **WHEN** this transaction is settled at 339.90
- **THEN** its row has `base_amount: "339.90"`, `rate: null` and `converted: false`

### Requirement: Unvalued remainder
Every ledger bank tool that returns or totals transactions SHALL report the base currency, the number of transactions without a base amount or a settlement, and per original currency their number and their incoming and outgoing totals as exact decimal text. These SHALL cover everything the request matches, whatever the page. One helper SHALL build them.

#### Scenario: Unvalued row on another page
- **WHEN** a list of three transactions is read in pages of one and only the last one, 100 VND going out, is unvalued
- **THEN** every page reports a count of 1 and for `VND` the count 1, `in: "0"` and `out: "100"`

#### Scenario: Filter
- **WHEN** the filter does not match the unvalued transaction
- **THEN** the count is 0 and there are no totals

#### Scenario: Several currencies
- **WHEN** 5.000 KWD coming in, 1.000 KWD going out and 100 VND going out are unvalued
- **THEN** the count is 3, `KWD` has `in: "5.000"` and `out: "1.000"`, and `VND` has `in: "0"` and `out: "100"`

#### Scenario: Settled transaction
- **WHEN** one of two unvalued transactions is settled
- **THEN** the count is 1, and the totals are those of the other

### Requirement: Changed pages
A call SHALL be `conflict` and store nothing when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, value under a settlement, merchant, category, a mark, changed evidence or the transaction they are a duplicate of. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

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

#### Scenario: Settled after the page
- **WHEN** a linked `auto` row was shown and is then settled, or was shown settled and the settlement is taken back
- **THEN** the token of the page is refused with `conflict`

### Requirement: Correction in the row
The row of a transaction with a pending correction SHALL have `correction`: `id`, `at` (epoch milliseconds), `old_values`, its stored facts with the value under a settlement, and `new_values`, the proposed ones, both with base amount and rate and in the form of the change log, without state and reversal mark. The base amount of `new_values` SHALL follow from the proposed facts: the own amount in the base currency, else the stated one, else a conversion at the stored rate, else `null`.

#### Scenario: Both sets
- **WHEN** a checked transaction of 10 USD with a stated 352.00 THB gets a correction to a stated 353.00 THB
- **THEN** the row has `base_amount: "352.00"`, `old_values.base_amount: "352.00"` and `new_values.base_amount: "353.00"`

#### Scenario: Base currency
- **WHEN** a checked transaction of 1 THB of an owner with the base currency THB gets a correction to 2 THB
- **THEN** `new_values` has `amount: "2.00"`, `base_amount: "2.00"` and `rate: null`

#### Scenario: Rate stored later
- **WHEN** the proposed currency has no rate at first and its rate is stored later
- **THEN** `new_values` has `base_amount: null` before and the converted amount with its rate after, under the same correction id

### Requirement: Settled amounts
For a certain pair whose value in the base currency is not the billed amount, the result SHALL be `settlement_difference`, with the reason `settlement_differs`, or `not_valued` without a value. Every single paired or linked transaction SHALL come with the billed amount, its base amount and the difference, base less billed. The base amount SHALL be the one that the row shows, and a comparison SHALL change none.

#### Scenario: Purchase abroad
- **WHEN** an entry of 10.00 USD is billed as 350.00 THB and its alert of 10.00 USD is valued at 345.00 THB
- **THEN** the entry is `settlement_difference` with the difference `-5.00`, and the transaction keeps 345.00

#### Scenario: Linked and settled
- **WHEN** this pair is linked, compared, settled and compared again
- **THEN** the linked entry has the difference `-5.00` before the settlement and `0.00` after it

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `settle` as "Settling action of a comparison" says, else `null`. `allowed` SHALL be true only when there is an action and nothing blocks it. Without the owner, `link` SHALL carry out an allowed `link`, `adjust_transactions` an allowed `settle`, and `add_transactions` an allowed `add`, but for the day of "Entry without a purchase day".

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, `amount_difference`, or `prior_decision` without a link
- **THEN** its action is `null` and not allowed

### Requirement: Messages that block an action
A message of the source from the days of the search that could not be read SHALL block every action of an entry, as `failed_read` or `deferred_read`; so SHALL days with messages that the last refresh did not reach, as `unread_messages`. A failed or deferred message of a paired or linked transaction SHALL block its `link` or `settle`, whenever it was sent. The entry SHALL show these messages with their text, shortened as every raw text.

#### Scenario: Template fails on a message
- **WHEN** a template timed out on a message two days before an entry without a candidate
- **THEN** `add` is not allowed, blocked by `failed_read`, and the entry shows the message

#### Scenario: Reading put off
- **WHEN** a message of the days of the search is still to be read again after a template changed, and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `deferred_read`

#### Scenario: Reading of the pair's own alert is due again
- **WHEN** an entry is matched with a transaction whose message failed when it was read again
- **THEN** `link` is not allowed, blocked by `failed_read`

### Requirement: Gaps of a comparison
The answer SHALL list in `gaps` each code of evidence, a card or the boundary whose condition holds for an entry, whatever the result of the entry, those about a linked transaction itself only while `settle` is offered, once for each card where it is about one, with the number of messages or the time since when messages are unread, and SHALL give the days that were searched in `scope`.

#### Scenario: Unread messages
- **WHEN** the refresh stopped before it had read all messages, and the oldest one left is from before the end of the days of the search
- **THEN** `gaps` has `unread_messages` with the time of the oldest one that was not read

### Requirement: Changed evidence and automatic links
The actions `link` and `settle` of an entry SHALL be blocked by `evidence_changed` when the transaction of its pair or link has changed evidence. A link that the owner confirms SHALL take the present message as the new evidence.

#### Scenario: Bill saved again
- **WHEN** a linked statement is deleted, the message of its transaction is read with a day far from the bill, and the same bill is saved and compared
- **THEN** the pair is not linked without `owner_confirmed`, and with it `evidence_changed` is false

### Requirement: What a link keeps
A link and an unlink SHALL NOT add or remove a transaction, and SHALL NOT change its origin, amount, currency, direction, base amount, rate, merchant code, merchant, category, state, marks, tags or comment, but for the settlement that an unlink takes back or gives back, with the base amount and rate that the row then shows, and SHALL write nothing to the change log and the trace.

#### Scenario: Categorised purchase
- **WHEN** a checked transaction with a category, a tag and a comment is linked and unlinked
- **THEN** its row then differs from the first one only in the revision, which is higher by two

### Requirement: Taking a link back
`reconcile_transactions` `unlink` SHALL take `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason` and `idempotency_key`, all required. It SHALL give the transaction back the purchase date, direct account, evidence and settlement, or none, that it had before the link, and keep the pairing as rejected. It SHALL work for a statement that overlaps or has gaps in its evidence.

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

#### Scenario: Settled purchase
- **WHEN** a purchase whose link set its day was settled, and the link is taken back
- **THEN** its row has the day, account, base amount and rate from before the link and `settlement: null`, and every total is as before the link

### Requirement: Changed evidence
A transaction with a link, or with a date, account or settlement left by a deleted one, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than at the link or a confirmed settlement, or another day that is also outside the days of a pair of the entry, or has not the account or card of then by message or direct account, or its identifier is that of another record. One that was only assigned SHALL have it while its identifier is that of another record.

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

### Requirement: Reconciliation filters
The filter fields `has_statement_link`, `evidence_changed` and `has_override` SHALL be booleans that match exactly the transactions with and without a link, changed evidence, and a purchase date, an assignment or a settlement. `statements` SHALL match the transactions linked to an entry of any statement it names; an id that the owner does not have SHALL be `not_found` with `details.field: "filter.statements"`, before any fetch.

#### Scenario: Not linked yet
- **WHEN** one of three transactions is linked, and a list and an analysis are asked for with `has_statement_link: false`
- **THEN** both have exactly the other two

#### Scenario: Two statements
- **WHEN** two statements have one linked transaction each and `statements` names one, and then both
- **THEN** the first list has its transaction and the second has both

#### Scenario: Statement of another owner
- **WHEN** `statements` names a statement of another owner
- **THEN** the answer is `not_found`, as for an id that nobody has

#### Scenario: Only settled
- **WHEN** a settlement is all that lies over a transaction of a deleted statement, and a list is asked for with `has_override: true`
- **THEN** it has the transaction, whether it came from a message or was added

### Requirement: Reverting what lies over a transaction
The operation `revert` of `adjust_transactions` SHALL take the purchase date, the settlement and, for a transaction of a bank message, the direct account away together, so that its row shows what the message says, or what was added. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`.

#### Scenario: After a deletion
- **WHEN** a statement is deleted whose link set the date and the account of an alert, and the alert is reverted with its current revision
- **THEN** its row has the date, the instant and the missing account of its message, no changed evidence, and the category and comment it had

#### Scenario: Added transaction
- **WHEN** an added transaction kept the date of a deleted statement and is reverted
- **THEN** it has the date it was added with and stays in its account

#### Scenario: Settlement alone
- **WHEN** a settled purchase of a deleted statement has no other day or account over it, and is reverted
- **THEN** its row has the base amount and rate of before and `settlement: null`

### Requirement: Transactions of a deleted statement
Deleting a statement SHALL leave the purchase date, the direct account and the settlement of its linked transactions, and everything else of them, and give each a history entry `statement_deleted` and a revision higher by one. No total SHALL change.

#### Scenario: Linked bill deleted
- **WHEN** a statement is deleted whose links set a date and an account
- **THEN** both rows are listed with the same date, account, origin, category and amount, `statement_links: []` and a history of `link` and `statement_deleted`, and all figures are as before

### Requirement: Added entries after an unlink or a deletion
An unlink, a restore, and the deletion of the statement SHALL leave the amount, currency, base amount, day, time, account, category, tags and comment of a transaction added from a statement as they are. An unlink SHALL give back the settlement, or none, that the transaction had before the link, and a deletion SHALL leave it; the base amount under a settlement SHALL stay the first billed amount. `hide` and `restore` SHALL take it like any added one.

#### Scenario: Unlinked
- **WHEN** an added entry is unlinked
- **THEN** its row has the same facts and `base_amount`, `statement_links: []` and `origin: "statement"`, and every total is as before

#### Scenario: Hidden and restored
- **WHEN** an added row with a category is hidden and restored
- **THEN** no total has it in between, and afterwards all totals and its category are as before

#### Scenario: Bill deleted and saved again
- **WHEN** a statement whose entries were all added is deleted, saved again and compared
- **THEN** the rows and totals are as before the deletion, no entry is `statement_only`, and a call that names any of its entries adds nothing

### Requirement: Late alert of an added purchase
A transaction of the origin `statement` and one of the origin `line` SHALL name each other in `possible_duplicates` when they have one source and direction, no different card or account, a message at most one day from the day of purchase, and either the same currency and amount, or a `base_amount` of the alert that is missing or within a tenth of the added one's and no two different merchants. Neither SHALL be hidden or marked. The hint SHALL change no total and SHALL NOT end with an answer.

#### Scenario: Alert after the import
- **WHEN** an entry of 120.00 THB is added, and the alert of this purchase arrives afterwards
- **THEN** both rows name each other in `possible_duplicates`, both count in totals, and marking the alert as a duplicate of the added row leaves the purchase once in every total and ends the hint

#### Scenario: Baht alert of a dollar purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is added, and an alert of 3,480.00 THB of the next day arrives
- **THEN** both rows name each other

#### Scenario: Other purchase
- **WHEN** an alert has another card, another direction, a day two days away, or the same day with an amount a third higher
- **THEN** no row names another one

### Requirement: Moved and kept links
A moved link SHALL be judged as if its transaction had no link, and then lay the day of the new entry over it as "Purchase date of a link" and "Account set by a link" say. A kept or moved link SHALL have a new `link_id`, and taking it back SHALL give the transaction what it had before its first link. A settlement SHALL follow "Settlement of a moved link". An `unlink` with a `link_id` of an earlier version SHALL be `conflict` with `stale_link`.

#### Scenario: Corrected day
- **WHEN** a link that set the purchase day 10 December is moved to the entry corrected to 11 December, and later taken back
- **THEN** the row shows 11 December after the switch, and after the unlink the day and account that the message says

#### Scenario: Corrected card
- **WHEN** an unassigned alert was linked to an entry of card A, and the corrected entry is on card B
- **THEN** the move is accepted, and the row is on card B

#### Scenario: Unlink of before the switch
- **WHEN** an `unlink` with the `link_id` of before the switch arrives after it, with the current comparison token
- **THEN** the answer is `conflict` with `stale_link`, and the new link stays

### Requirement: History of a switch
A moved link SHALL be kept in the history of its transaction as `relink` by `owner`, with the id of the new entry, the reason of the switch, and `linked`, day, instant, account and card before and after, with those of "History of a settlement", and raise its revision by one. A dropped one SHALL be kept as `unlink`. A kept link and a reference SHALL change neither history nor revision.

#### Scenario: Moved and kept
- **WHEN** a switch moves one link to a changed entry and keeps another
- **THEN** the first transaction has a `relink` with `linked: true` before and after and a revision higher by one, and the history and revision of the second are as before

### Requirement: Moves that do not fit
A move that does not fit SHALL be named in `details.refused` with `field`, `link_id`, `entry_id`, `transaction_id` and the first `reason` that holds of `entry_linked`, `other_kind` (a link to an informational entry, or a reference to a posted one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` and `amount_differs`. Another billed amount alone SHALL be no refusal.

#### Scenario: Other original amount
- **WHEN** a link of 3,485.00 THB is to move to an entry of 3,495.00 THB
- **THEN** the answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Other billed amount
- **WHEN** a purchase of 10.00 USD is linked and the corrected entry has the same original amount and another billed one
- **THEN** the link can be moved, the amounts of a transaction that was not settled stay, and the comparison shows the difference and offers `settle`

#### Scenario: Two moves to one entry
- **WHEN** a decision names an entry that a kept link has
- **THEN** the answer is `conflict` with `entry_linked`

### Requirement: Deleting a statement with links
The first call of `delete` SHALL answer the number of links beside those of versions and entries, and with at least one link a third warning: that the linked transactions keep the purchase date, account and settlement, and that `revert` takes them away. The second call SHALL delete the links and rejected pairings too and answer their number of links.

#### Scenario: Two links
- **WHEN** `delete` is called for a statement with two links, first with its id only and then confirmed
- **THEN** the first answer has `links: 2` and three warnings, and the second has `links: 2`

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, assignment, revert, settlement or its undoing, refund pairing or its undoing, and deletion of its linked statement. The link that comes with an addition SHALL not raise it. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Adjustment history
Each adjustment SHALL be kept with its operation, the actor, `owner` but for certain links and settlements, the reason, the evidence, the time, the revision after it, and the values that it is about, before and after. `list_transactions` SHALL return them as `adjustment_history` of each row, oldest first, when `include_adjustment_history` is true, and SHALL leave the field out otherwise. An adjustment SHALL write nothing to the change log and the trace.

#### Scenario: History of a restored row
- **WHEN** a transaction is hidden and restored, each with a reason and evidence, and listed with `include_adjustment_history: true` after a restart
- **THEN** its history has a `hide` with `old_values: { "hidden": false }` and `new_values: { "hidden": true }` and a `restore` with the opposite, each with actor, reason, evidence, time and revision

#### Scenario: Row that was never adjusted
- **WHEN** a transaction of a bank message is listed with `include_adjustment_history: true`
- **THEN** its row has `adjustment_history: []`

### Requirement: Invalid adjustments
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or an unknown field; an operation other than `hide`, `restore`, `assign`, `revert`, `pair_refund`, `unpair_refund`, `set_settlement` and `unset_settlement`; an `expected_revision` that is not an integer of at least 1; a reason or evidence that is empty or above 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `correct`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows only the eight operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

### Requirement: Rollback guard for new writes
With the guard `off`, every write that adds or changes a standalone account, its card or its source, and every call of `add_transactions` and `adjust_transactions`, in both forms and with every operation, also for LINE accounts, SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. All reads, and all writes to LINE records, settings and classification, SHALL work as with `on`.

#### Scenario: First standalone write
- **WHEN** the guard is `off` and an owner without a ledger adds a standalone account
- **THEN** the answer is `conflict` with the reason `writes_disabled`, and no settings, source or account exist

#### Scenario: Reads stay
- **WHEN** a ledger with a standalone account and a card is opened with the guard `off`
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards`, `ledger_status` and `list_transactions` answer as before, and `update_source`, `update_account`, `add_card` and `update_card` on the standalone records are refused with `writes_disabled`

#### Scenario: LINE writes stay
- **WHEN** the guard is `off` and an owner adds a LINE source, an account and a card, and changes them
- **THEN** all are stored

#### Scenario: Additions and adjustments
- **WHEN** a ledger with an added, a hidden and a LINE transaction is opened with the guard `off`
- **THEN** `add_transactions` to a LINE and to a standalone account, a hide and a restore are refused with `writes_disabled` and ask for no rate, the lists, the figures and the adjustment history are as before, the added transaction can still be answered, tagged and commented, and a repeated call with a stored key gets its answer

#### Scenario: Entries and refund pairs
- **WHEN** a ledger with a row added from a statement, a refund pair and an absent entry is opened with the guard `off`
- **THEN** an addition of the entry, also a repeat of a stored one with a new key, a `pair_refund` and an `unpair_refund` are refused with `writes_disabled`, fetch nothing and change nothing, and rows, links, pairs, hints, comparisons and figures are as before

#### Scenario: Settlements
- **WHEN** a ledger with a settled purchase and one that can be settled is opened with the guard `off`
- **THEN** `set_settlement` and `unset_settlement` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, figures, history and comparisons are as before

### Requirement: Arithmetic of the linked transactions
The answer SHALL have the arithmetic of the bill in `extracted`, as `get` shows it, and apart from it in `linked` the same formula over the base amounts that the rows of the linked transactions show, with the numbers of entries, of linked entries and of linked transactions without a value. A proposed pair SHALL NOT count as linked. Informational entries and their references SHALL count in none of these sums and numbers.

#### Scenario: Nothing linked
- **WHEN** a statement with matched entries and no link is compared
- **THEN** `extracted` has the difference 0.00, and `linked` has debits and credits of 0.00 and 0 linked entries

#### Scenario: One entry linked
- **WHEN** an entry of 50.00 is linked to a transaction with the base amount 50.00
- **THEN** `linked` has debits of 50.00 in that section and one linked entry

#### Scenario: Settled purchases
- **WHEN** every entry of a complete bill is linked and every purchase shows its billed amount after settlements
- **THEN** `linked` has the difference 0.00 in every section and for the whole

### Requirement: Idempotent writes
A write of `manage_accounts`, `manage_categories`, `manage_merchants`, `classify_transactions`, `add_transactions` or `adjust_transactions`, or a confirming `manage_templates` call, that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer; one with others SHALL be `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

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

#### Scenario: Retried addition
- **WHEN** `add_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the added transactions was answered in between
- **THEN** both answers are identical, ids included, each payment is stored once, and no rate is asked for by the second call

#### Scenario: Retried adjustment
- **WHEN** a hide is sent twice with the same `idempotency_key` and arguments, and the transaction was restored in between
- **THEN** both answers are identical, the transaction stays restored, and the second call adds nothing to its history

#### Scenario: Retried settlement
- **WHEN** a `set_settlement` is sent twice with the same `idempotency_key` and arguments, and the statement was deleted in between
- **THEN** both answers are identical, and the second call fetches nothing and adds nothing to the history

### Requirement: Decisions after a rollback
When the previous release, v0.2.0, has used a data root of this release and this release opens it again, every decision of the owner SHALL be as it was: categories, tags, merchants, answers, comments, refund marks, acknowledged transactions, decisions on corrections, duplicate marks and the classification trace. Templates and `categories` rows that v0.2.0 wrote in between SHALL be kept.

#### Scenario: Rollback and return
- **WHEN** a data root holds a category, a tag, a merchant and transactions that were answered, acknowledged, tagged, commented and marked as a duplicate, one proposed correction was accepted and one rejected, v0.2.0 saves a template and a legacy category on it, and this release opens it again
- **THEN** the lists, the summary, the labels, the comments and the trace are the same as before, no correction is proposed again, the templates are the earlier ones with their reversal hints and the new one, and the legacy category is in the `categories` table

#### Scenario: Previous release on the data root
- **WHEN** v0.2.0 opens a data root with decisions of the owner and a template with a reversal hint
- **THEN** both databases have its definitions beside the tables whose names start with `ledger_`, and its loader returns every active template

#### Scenario: Settled purchase and the version before
- **WHEN** a ledger with a settled, linked purchase is opened by the previous version, read, and opened by this version again
- **THEN** the columns that the previous version reads hold the value and rate under the settlement, and afterwards the settlement, the link, the history and every total are as before

### Requirement: Links that need the owner
A link SHALL be kept without a decision only when its entry is unchanged and its transaction still says what it said when it was linked or its settlement was confirmed. Every other link SHALL need a decision, with the reasons `entry_changed` or `entries_alike`, and `evidence_changed`. A reference SHALL need one only for its entry.

#### Scenario: Message read anew
- **WHEN** the entry of a link is unchanged and a new template reads another amount from the message of its transaction
- **THEN** the link needs the owner with the reason `evidence_changed`

### Requirement: Saved statements do not change spending
Saving, correcting and deleting a statement SHALL NOT add or change a transaction, a balance, a figure, a category or a comment, but for what "Transactions of a deleted statement" says of linked ones. A list or figure of transactions SHALL depend on a statement only through a link, a settlement or an addition from it.

#### Scenario: Figures after a save
- **WHEN** a statement with purchases that the ledger does not have is saved, compared and then deleted without a link
- **THEN** `list_transactions`, `analyze_transactions` and `ledger_status` answer the same before, between and after
