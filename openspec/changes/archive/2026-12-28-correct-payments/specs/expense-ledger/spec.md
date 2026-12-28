## MODIFIED Requirements

### Requirement: Shown amount and currency
The adopted amount and currency SHALL be those shown in every list, for the filters `currency`, `amount_min` and `amount_max`, the breakdown by `currency`, the unvalued remainder, the amounts that a link or move compares, refund pairs, and the pairs and candidates of a comparison, also in place of proposed ones. "Late alert of an added purchase" SHALL hold by the shown values and, under an adoption, by the own ones too. Without an adoption the corrected ones SHALL show, else the own ones.

#### Scenario: Filters and breakdown
- **WHEN** the original 100.00 USD of a baht purchase was adopted
- **THEN** `currency: "USD"` with `amount_min: "100"` and `amount_max: "100"` finds it, `currency: "THB"` does not, and an analysis by `currency` has its 3,495.00 in the group `USD` and none of it in `THB`

#### Scenario: Bill saved again
- **WHEN** the statement of an adopted purchase is deleted, saved again and compared
- **THEN** its entry is `matched` with the purchase by 100.00 USD, `link` is allowed, and once it is linked no action is offered

#### Scenario: Pending correction of an adopted purchase
- **WHEN** the statement of an adopted purchase is deleted, its message is read again with 3,480.00 THB, and a bill with one entry of 100.00 USD of that day and one of 3,480.00 THB three days later, which is outside the days of a pair, is compared
- **THEN** the purchase is a candidate of the entry of 100.00 USD only, and not of the other by the amount that the correction proposes

#### Scenario: Another billed amount after a deletion
- **WHEN** the bill is saved again with 100.00 USD billed at 3,500.00 THB, and the purchase is linked to it
- **THEN** `settle` is allowed, and carried out without `owner_confirmed` the row has `base_amount: "3500.00"`, 100.00 USD and the same `settlement.original`

#### Scenario: Refund in dollars
- **WHEN** an adopted purchase of 100.00 USD is paired with a credit of 100.00 USD
- **THEN** the pair is stored, `refund_pair.fits` is true, and a period with both counts neither

#### Scenario: Adoption undone in a pair
- **WHEN** the adoption of this purchase is taken back
- **THEN** the pair stays, both rows have `refund_pair.fits: false`, and both sides count

### Requirement: Shown date of a transaction
While a purchase date lies over a transaction, or else a corrected day, that day and its instant SHALL be the ones that its row shows and that the periods, the date order, the review start, the time buckets, the figures and the comparisons use. What the message or the addition says SHALL stay stored; rereads, corrections with their old values, the change log, the rate of a conversion and the balance cross-check SHALL use that, but for the value of a corrected amount and its log entry.

#### Scenario: Purchase of the month before
- **WHEN** an alert of 1 December is linked to an entry with the purchase date 30 November
- **THEN** the lists and figures of November have it, those of December do not, and its amount, base amount and rate are as before

#### Scenario: Change log
- **WHEN** a linked open transaction is read again with another merchant code
- **THEN** both sides of its `revised` entry have the date of the message

### Requirement: Base amount
Each stored transaction SHALL have an amount in the owner's base currency, or none. But for a settlement or a corrected amount, which lie over it, it SHALL be the billed amount of an entry that was added from a statement; else the transaction's own amount when that is in the base currency; else the amount the message states in the base currency, when the template captures `amount` and `currency`; else its converted amount. A balance or a difference of balances SHALL NOT be used as an amount.

#### Scenario: Base currency
- **WHEN** a transaction that was not added from a statement is in the base currency
- **THEN** its base amount equals its amount, it has no rate and `converted: false`, and the provider is not asked

#### Scenario: Stated by the message
- **WHEN** a message gives 10 USD and also an amount of 352.00 in the account currency THB, the base currency
- **THEN** the base amount is 352.00 with no rate and `converted: false`, and the provider is not asked

#### Scenario: Only a foreign amount and no rate
- **WHEN** a message gives a foreign amount and a balance, the balance before it is known, and there is no rate
- **THEN** the transaction has no base amount

### Requirement: Conversion
A conversion SHALL use the provider's rate for the date that the message or the addition states, also while another day lies over it, or for a corrected amount the day of "Value of a corrected amount", and store it with the base amount. It SHALL be exact and rounded half up to the base currency's minor unit. Without a rate, with an unknown currency, or when the result is above `Number.MAX_SAFE_INTEGER`, the transaction SHALL have no base amount.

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

### Requirement: Late valuation
When a refresh has the rate of an unvalued transaction of its sources, it SHALL store the base amount and the rate and log one entry `valued` with the values before and after, also for a checked or a settled transaction, of which only the value under the settlement is judged and changed. Nothing else of the transaction but its revision SHALL change. A corrected amount SHALL be valued apart, as "Late rate of a corrected amount" says.

#### Scenario: Rate arrives
- **WHEN** a transaction was stored without a rate, and a later refresh gets the rate
- **THEN** the transaction has a base amount and the rate, the log has one `valued` entry after `new`, and it is no longer counted as unvalued

#### Scenario: Checked transaction
- **WHEN** the unvalued transaction is checked
- **THEN** it is valued and its facts, state and marks are unchanged

### Requirement: Taking a settlement back
The operation `unset_settlement` SHALL take away only the settlement and an adopted original, linked or not, by the owner. The link, the purchase date and the account SHALL stay, and the row SHALL show the value that its correction, else its message, its addition or a rate gives by then. It SHALL be refused with `stale`, or `no_change` without a settlement. When nothing else lies over a transaction that is not linked, `evidence_changed` SHALL then be false, but for a hiding, mark or correction.

#### Scenario: Taken back
- **WHEN** a settled purchase with the value 3,485.00 under the settlement is taken back
- **THEN** its row has `base_amount: "3485.00"`, its rate, `settlement: null`, the link and the purchase day, and every total is as before the settlement

#### Scenario: Rate that came late
- **WHEN** a purchase without a value is settled and taken back, once with the rate arriving before and once after the undoing
- **THEN** it has the converted amount and the rate both times

#### Scenario: Nothing to take back
- **WHEN** `unset_settlement` names a transaction without a settlement
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Reverting what lies over a transaction
The operation `revert` of `adjust_transactions` SHALL take the purchase date, the correction, the settlement and, for a transaction of a bank message, the direct account away together, so that its row shows what the message says, or what was added. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`, and for a corrected transaction the money values and `corrected: null`.

#### Scenario: After a deletion
- **WHEN** a statement is deleted whose link set the date and the account of an alert, and the alert is reverted with its current revision
- **THEN** its row has the date, the instant and the missing account of its message, no changed evidence, and the category and comment it had

#### Scenario: Added transaction
- **WHEN** an added transaction kept the date of a deleted statement and is reverted
- **THEN** it has the date it was added with and stays in its account

#### Scenario: Settlement alone
- **WHEN** a settled purchase of a deleted statement has no other day or account over it, and is reverted
- **THEN** its row has the base amount and rate of before and `settlement: null`

#### Scenario: Everything together
- **WHEN** a corrected alert of a deleted statement also kept the day of that statement and an assigned card, and is reverted
- **THEN** its row shows exactly the amount, currency, day, instant, base amount, rate and account of its message, with `corrected: null` and `evidence_changed: false`, and `has_override: true` no longer finds it

### Requirement: Changed evidence and automatic links
The actions `link` and `settle` of an entry SHALL be blocked by `evidence_changed` when the transaction of its pair or link has changed evidence. A link that the owner confirms SHALL take the present message as the new evidence, also for a correction of the transaction. For the correction alone, a move by the owner's decision and a confirmed settlement SHALL do so too.

#### Scenario: Bill saved again
- **WHEN** a linked statement is deleted, the message of its transaction is read with a day far from the bill, and the same bill is saved and compared
- **THEN** the pair is not linked without `owner_confirmed`, and with it `evidence_changed` is false

#### Scenario: Corrected transaction
- **WHEN** the message of a corrected transaction says another amount, and the owner confirms its link to the entry of the corrected amount
- **THEN** the row keeps its corrected amount and has `evidence_changed: false`

### Requirement: Reconciliation filters
The filter fields `has_statement_link`, `evidence_changed` and `has_override` SHALL be booleans that match exactly the transactions with and without a link, changed evidence, and a purchase date, a correction, an assignment or a settlement. `statements` SHALL match the transactions linked to an entry of any statement it names; an id that the owner does not have SHALL be `not_found` with `details.field: "filter.statements"`, before any fetch.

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

### Requirement: Boundary and gaps of a settlement
For a `settle`, `near_cutoff` SHALL be judged by the corrected day, else the one that the message or the addition gives, not by the one that the link laid over it. `gaps` SHALL NOT list `correction_pending`, `original_in_base`, `original_missing`, `original_unconfirmed` and `settlement_reversed`.

#### Scenario: Alert of the last day
- **WHEN** the owner confirmed the link of an entry of 24 December with an alert of 25 December, and the period ends on 25 December
- **THEN** `settle` is not allowed, blocked by `near_cutoff`

### Requirement: History of a settlement
The history SHALL have `set_settlement` and `unset_settlement` with actor, reason, evidence, `base_amount`, `rate` and `settled_entry`, the id of the entry or `null`, before and after. A link, unlink, move, deletion or revert SHALL have these three before and after only when the transaction was or is settled or, for a `revert`, corrected. Each SHALL also have the shown `amount` and `currency`, before and after, when the transaction had or has an adopted original.

#### Scenario: Settled and taken back
- **WHEN** a purchase converted to 338.35 at 33.835 is settled by the agent at 339.90 and the owner takes it back
- **THEN** its history has `set_settlement` by `agent` from `{ "base_amount": "338.35", "rate": "33.835", "settled_entry": null }` to `{ "base_amount": "339.90", "rate": null, "settled_entry": "<entry id>" }`, and `unset_settlement` by `owner` with the opposite, each with reason and evidence

#### Scenario: Link without a settlement
- **WHEN** a pair is linked and unlinked and was never settled
- **THEN** no history entry has `base_amount`, `rate` or `settled_entry`

#### Scenario: Adopted and taken back
- **WHEN** the original of an alert of 3,485.00 THB is adopted and taken back
- **THEN** `set_settlement` has `amount: "3485.00"`, `currency: "THB"` before and `amount: "100.00"`, `currency: "USD"` after, and `unset_settlement` the opposite, both by `owner`

### Requirement: Refused adoptions
With `adopt_original`, `set_settlement` SHALL refuse the call in the first list that fits: `stale`; `not_linked`; `hidden`; `marked_duplicate`; `no_change`, when the row shows the adopted original of the entry at its billed amount; `not_adoptable`, with `because`: `direction_differs`, `added_from_statement`, `corrected_amount`, `payment_foreign` or `original_not_foreign`; `paired`, for a side of a refund pair; `blocked`, as for any settlement. The owner's yes SHALL pass the gaps of the evidence.

#### Scenario: Payments that cannot adopt
- **WHEN** the owner confirms the adoption for a payment added from a statement, for an alert of 90.00 EUR linked to an entry of 100.00 USD, and for baht alerts linked to an entry without an original and to one with an original in THB
- **THEN** each is in `details.not_adoptable`, with `added_from_statement`, `payment_foreign`, `original_not_foreign` and `original_not_foreign`, and nothing is stored

#### Scenario: In a refund pair
- **WHEN** the baht purchase is paired with its refund in baht, and the owner confirms the adoption
- **THEN** the answer is `conflict` with it in `details.paired`, the other side as `refund_pair`, and after `unpair_refund` the adoption is stored

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: Gap in the evidence
- **WHEN** the chat cannot be read, or `settle` is also blocked by `near_cutoff`, and the owner confirms the adoption
- **THEN** it is stored

#### Scenario: Adopted already
- **WHEN** an adopted purchase is to be adopted again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

#### Scenario: Corrected amount
- **WHEN** an alert whose amount was corrected is linked to an entry that prints 100.00 USD, and the owner confirms the adoption
- **THEN** the answer is `conflict` with it in `details.not_adoptable` and `because: "corrected_amount"`, no comparison offers the adoption, and an alert whose day alone was corrected can adopt

### Requirement: Invalid adjustments
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or unknown field; an operation other than `hide`, `restore`, `assign`, `revert`, `pair_refund`, `unpair_refund`, `set_settlement`, `unset_settlement`, `accept_evidence` and `correct`; an `expected_revision` below 1 or no integer; an empty reason or evidence or one over 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `investigate`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows exactly the ten operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

#### Scenario: Field of another operation
- **WHEN** an `accept_evidence` has an `account_id`, a `link_id` or `owner_confirmed`
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Changed pages
A call SHALL be `conflict`, storing nothing, when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, what lies under a settlement or correction, merchant, category, a mark, changed evidence, the hidden flag or `duplicate_of`. `details.stale_tokens` SHALL name exactly these tokens, as `{ field, ack_token }`. A page with a filter name that is gone SHALL be stale too.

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

#### Scenario: Message changed under an adoption
- **WHEN** an adopted `auto` row was shown, and a new read then changes the amount of its message
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Hidden after the page
- **WHEN** an `auto` alert of a page was shown and is then hidden
- **THEN** the token of the page is refused with `conflict`, and the alert is not checked

#### Scenario: Evidence accepted after the page
- **WHEN** a linked `auto` row was shown with changed evidence, and the owner then accepts the evidence
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token from before the upgrade
- **WHEN** a page without a hidden row was read before the upgrade to step 23, and nothing changed since
- **THEN** its token is accepted

#### Scenario: Corrected after the page
- **WHEN** an `auto` row of a page was shown and its amount or day is then corrected, or it was shown corrected and is reverted or its message changes
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token of a page without a correction
- **WHEN** a page without a corrected row was read before the upgrade to step 24, and nothing changed since
- **THEN** its token is accepted

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, step 23 creates `ledger_message_evidence` and extends `ledger_decided_evidence`, step 24 extends `ledger_transactions`, `ledger_schema_steps` records all twenty-four steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 24 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 24 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 24 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 24 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 24 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 24 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 24 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 24 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 24 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 24 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 24 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 24 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 24 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 24 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 24 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 24 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 24 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 24 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 24 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 to 24 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only steps 22 to 24 run, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

#### Scenario: Database at step 22
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 22 with a linked, an assigned and a hidden added transaction, a marked alert and a marked added one
- **THEN** only steps 23 and 24 run, a copy `bank.db.before-step-23` with twenty-two steps exists, only the marked alert has a remembered message, no evidence counts as accepted, no transaction has changed evidence that had none, and the values and totals of all rows are unchanged

#### Scenario: Database at step 23
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 23 with a linked, a settled, an adopted and an assigned transaction, a hidden and a marked alert, an added row, one without a rate and one that kept the day of a deleted statement
- **THEN** only step 24 runs, a copy `bank.db.before-step-24` with twenty-three steps exists, no transaction has a correction, and the values, links, history and totals of all rows are unchanged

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

#### Scenario: Hidden alerts and accepted evidence
- **WHEN** a ledger with a hidden alert, one with accepted evidence and one with changed evidence is opened with the guard `off`
- **THEN** a hide, a restore and an `accept_evidence` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, lists, history and figures are as before

#### Scenario: Corrections
- **WHEN** a ledger with a corrected payment is opened with the guard `off`
- **THEN** a `correct` and a `revert` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, lists, history and figures are as before

### Requirement: Accepting changed evidence
The operation `accept_evidence` of `adjust_transactions` SHALL make what the message of a transaction says now the evidence of its link, its assignment, what a deleted statement left, its hiding, its duplicate mark and its correction. `evidence_changed` SHALL then be `false`, and a further change SHALL be reported again. It SHALL change no shown value, link, settlement, account, category or total, and SHALL ask no source. The entry of the answer SHALL also have `evidence_changed: false`.

#### Scenario: Day outside the entry
- **WHEN** the message of a linked open transaction says a day far from its entry, and the owner sends `accept_evidence`
- **THEN** its row differs from before only in `evidence_changed: false`, `needs_review` and its revision, all totals are the same, and another amount afterwards gives `evidence_changed: true`

#### Scenario: Other card
- **WHEN** a link ties an alert to card A, its message then names card B, and the owner sends `accept_evidence`
- **THEN** the row still belongs to card A with `evidence_changed: false`, and a message that then names a third card or none gives `evidence_changed: true`

#### Scenario: Unlinked afterwards
- **WHEN** the evidence of a linked transaction was accepted and the link is taken back
- **THEN** the row has the day, account, settlement and assignment that lay over it before the link

#### Scenario: Assigned, left by a deletion, hidden or marked
- **WHEN** a transaction that was assigned, one whose statement was deleted, a hidden alert and a marked one each have changed evidence, and one call accepts all four
- **THEN** each has `evidence_changed: false`, and is assigned, dated, hidden and marked as before

#### Scenario: History of an acceptance
- **WHEN** an acceptance is listed with `include_adjustment_history: true`
- **THEN** its entry has the operation `accept_evidence`, the actor `owner`, the reason, the evidence, the time, the revision, `old_values: { "evidence_changed": true }` and `new_values: { "evidence_changed": false }`

### Requirement: Transaction row
A row SHALL have id, source, `overrides`, `evidence_changed`, origin, revision, hidden, `statement_links`, date, instant or null, first seen, amount, currency, direction, money fields, `settlement`, `corrected`, merchant code, account identifier, `account` and `card` (`{ id, name }` or null), state, `merchant`, `category`, `suggested_categories`, `reversal`, `refunded`, `refund_pair`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of`, `possible_duplicates` and `correction`.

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
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `settlement: null`, `corrected: null`, `evidence_changed: false` and `hidden: false`

#### Scenario: Row without a refund pair
- **WHEN** a transaction is in no refund pair
- **THEN** its row has `refund_pair: null`

### Requirement: Late alert of an added purchase
A transaction of the origin `statement` and one of the origin `line` SHALL name each other in `possible_duplicates` with one source and direction, no different card or account, the corrected, else own, day of the alert within one day of the purchase, and either the same currency and amount, or a `base_amount` of the alert that is missing or within a tenth of the added one's and no two different merchants. Neither SHALL be hidden or marked. The hint SHALL change no total nor end with an answer.

#### Scenario: Alert after the import
- **WHEN** an entry of 120.00 THB is added, and the alert of this purchase arrives afterwards
- **THEN** both rows name each other in `possible_duplicates`, both count in totals, and marking the alert as a duplicate of the added row leaves the purchase once in every total and ends the hint

#### Scenario: Baht alert of a dollar purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is added, and an alert of 3,480.00 THB of the next day arrives
- **THEN** both rows name each other

#### Scenario: Other purchase
- **WHEN** an alert has another card, another direction, a day two days away, or the same day with an amount a third higher
- **THEN** no row names another one

#### Scenario: Adopted alert
- **WHEN** an entry of 3,485.00 THB was added and its link taken back, an alert of 3,485.00 THB of that day is linked to an entry of another statement that prints 100.00 USD billed at 5,000.00 THB, and its original is adopted
- **THEN** both rows name each other as before the adoption

#### Scenario: Adopted alert of another amount
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB was added and its link taken back, and an alert of 3,480.00 THB of the same day adopts 90.00 USD billed at 5,000.00 THB from an entry of another statement
- **THEN** both rows name each other, since the own value of the alert is within a tenth

#### Scenario: Corrected alert
- **WHEN** an entry of 125.00 THB was added, and an alert of 200.00 THB two days before is corrected to 125.00 THB and the day of the entry
- **THEN** both rows name each other, and after a `revert` neither does

#### Scenario: Alert corrected away
- **WHEN** an entry of 125.00 THB was added and names an alert of 125.00 THB, which is then corrected to 200.00 THB
- **THEN** neither row names the other

#### Scenario: Day of the alert corrected away
- **WHEN** such an alert keeps its amount and is corrected to a day four days earlier
- **THEN** neither row names the other

#### Scenario: Corrected added purchase
- **WHEN** an added purchase of 200.00 THB is corrected to 125.00 THB, and an alert of 125.00 THB of its day is there
- **THEN** both rows name each other

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, assignment, correction, revert, settlement or its undoing, accepted evidence, refund pairing or its undoing, and deletion of its linked statement. The link that comes with an addition SHALL not raise it. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Base amount follows the facts
When the changed message of an open transaction gives other facts or another stated amount in the base currency, its base amount and rate SHALL be worked out again and written with them. The base amount of a checked transaction SHALL change only by late valuation or when the owner accepts a correction; a settlement and a corrected amount SHALL change what is shown and not this amount.

#### Scenario: Amount changed
- **WHEN** the message of an open transaction of 10 USD, valued at 33.835, changes to 20 USD on the same date
- **THEN** its base amount is 676.70, and the `revised` entry holds both base amounts

#### Scenario: Only the stated amount changed
- **WHEN** a message keeps its 10 USD and its stated amount changes from 352.00 to 353.00 THB
- **THEN** the base amount is 353.00 and the log gets a `revised` entry

#### Scenario: New currency without a rate
- **WHEN** the message of a valued open transaction changes to a currency without a rate
- **THEN** the transaction has no base amount and no rate, and counts as unvalued

## ADDED Requirements

### Requirement: Correcting a transaction
The operation `correct` of `adjust_transactions` SHALL lay the values of its `correction` over the amount, currency, day and time of a transaction of any origin without an active link, with the actor `owner`. `correction` SHALL have at least one of `amount`, `currency` (only with `amount`), `date` and `time` (only with `date`). State, category, tags, comment, marks, direction, merchant text, account and origin SHALL stay, and no source and no rate SHALL be asked for.

#### Scenario: Amount of an alert
- **WHEN** a checked alert of 120.00 THB with a category, tags and a comment is corrected to `amount: "125.00"`
- **THEN** its row has `amount: "125.00"`, `base_amount: "125.00"` and `corrected.original.amount: "120.00"`, every figure of its period is 5.00 higher in the next call, and state, category, tags, comment, day and time are as before

#### Scenario: Added payment
- **WHEN** a payment added by hand, and one added from a statement whose link was taken back, each of 120.00 THB, are corrected to 125.00 THB
- **THEN** both show 125.00 and count 5.00 more, with the same id and origin

#### Scenario: Several in one call
- **WHEN** one call corrects two payments and the second entry is refused
- **THEN** neither is corrected

### Requirement: Fields of a correction
`amount` without `currency` SHALL be in the shown currency. A `date` SHALL be the shown day; with a `time` in the timezone of the source its instant SHALL be shown, and without one no time. Hours and minutes in the minute of the own or shown instant SHALL keep that instant. A later `correct` SHALL replace the fields that it names, `date` and `time` as one. A field with its own value again SHALL have no correction; the own day without a `time` SHALL show the own time again.

#### Scenario: Only the fields named
- **WHEN** an alert of 120.00 THB of 10 December is corrected to 125.00 THB, then to 9 December 14:30, and then to `amount: "130.00"`
- **THEN** it shows 130.00 THB and 9 December 14:30 in the timezone of its source, and `corrected.original` is the same each time

#### Scenario: Day without a time
- **WHEN** an alert of 10 December 14:32 is corrected to `date: "2026-12-09"`
- **THEN** it shows 9 December with `occurred_at: null`, is in the lists and figures of that day only, and its amount, base amount and rate are as before

#### Scenario: Time alone wrong
- **WHEN** the alert is corrected to its own day with the `time` 18:05
- **THEN** it shows this instant, and `corrected.original.occurred_at` is that of 14:32

#### Scenario: Back to the own values
- **WHEN** an alert of 10 December 14:32 corrected in amount and day gets its own amount again, and then `date: "2026-12-10"`
- **THEN** after the first the amount has no correction and the day still has, and after the second `corrected` is `null` and 14:32 shows again

#### Scenario: Same currency kept
- **WHEN** an alert of 10.00 USD corrected to 350.00 THB is corrected to `amount: "360"`
- **THEN** it shows 360.00 THB

#### Scenario: Day of a deleted statement
- **WHEN** an alert kept the purchase day of a deleted statement and its day is corrected
- **THEN** the corrected day shows, and `overrides.purchase` is `null`

### Requirement: Corrected row
A row SHALL have `corrected`: `null` without a correction, else `original` with the `amount`, `currency`, `date`, `occurred_at`, `base_amount` and `rate` that its message or addition gives by now, whichever of them the correction changed.

#### Scenario: Only the day corrected
- **WHEN** the day of a converted alert of 10.00 USD is corrected
- **THEN** `corrected.original` has its amount, currency, base amount and rate, equal to those of the row, and its own day and instant

#### Scenario: Settled later
- **WHEN** a corrected foreign purchase is linked and settled
- **THEN** `settlement.valuation` has the value of the corrected amount, and `corrected.original` the value of the message

### Requirement: Shown values of a corrected transaction
The corrected amount, currency, day, time and value SHALL be those of the transaction for every list with its order and cursor, the filters by amount, currency and period, `unvalued`, summaries, breakdowns, time buckets, compared periods and averages, the review start, refund pairs, possible duplicates and late alerts, and the candidates, settlement and arithmetic of a comparison, there also in place of proposed ones. A purchase date, an adoption and a settlement SHALL lie over them.

#### Scenario: Every reader
- **WHEN** a payment of 120.00 THB of November is corrected to 10.00 USD and a day in December at a stored rate
- **THEN** `currency: "USD"` with `amount_min` and `amount_max` of 10 finds it and `currency: "THB"` does not, only December has it in lists, summaries, breakdowns by currency and month and in a compared period, and a list by date that is read in pages has it once at its new place

#### Scenario: Refund of the corrected amount
- **WHEN** a purchase of 120.00 THB is corrected to 125.00 THB and paired with a credit of 125.00 THB
- **THEN** the pair is stored with `fits: true`, and after a `revert` of the purchase both rows have `fits: false` and count

#### Scenario: Pending correction of the message
- **WHEN** the message of a checked alert corrected to 125.00 THB is read again with 200.00 THB, and a bill with an entry of 125.00 THB of its day and one of 200.00 THB three days later, which is outside the days of a pair, is compared
- **THEN** the alert is a candidate of the entry of 125.00 only, and not of the other by the amount that the message proposes

### Requirement: Value of a corrected amount
A corrected amount in the base currency SHALL be its own base amount. Another one SHALL be converted at the stored rate of the day that the row shows once it is corrected; without that rate the transaction SHALL be unvalued. An amount in the base currency that the message states SHALL NOT be used. A correction of the day or time alone, a link, a move and an unlink SHALL change no value that is there; while there is none, a corrected day SHALL be the day whose rate is asked for.

#### Scenario: Stored rate
- **WHEN** a payment of 120.00 THB is corrected to 10.00 USD and the ledger has the rate 33.835 of its shown day
- **THEN** it has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Amount and day together
- **WHEN** one `correct` names 10.00 USD and another day, and the rates of both days are stored
- **THEN** the rate of the new day is used

#### Scenario: Day later
- **WHEN** the day of this payment is corrected afterwards
- **THEN** its base amount and rate stay

#### Scenario: Stated amount
- **WHEN** a message gives 10.00 USD and also 352.00 THB, and the payment is corrected to 12.00 USD at the rate 33.835
- **THEN** its base amount is 406.02

### Requirement: Late rate of a corrected amount
A refresh SHALL ask for the missing rate of a corrected amount under the rules of "Rates asked for", and when it has the rate SHALL store the value, raise the revision and log one entry `valued` with the corrected amount, currency and day before and after. The value of the message or addition under it SHALL be valued as without the correction.

#### Scenario: Rate arrives
- **WHEN** a payment is corrected to 10.00 USD without a stored rate, and the next refresh gets it
- **THEN** between the two it is in `unvalued` as 10.00 USD and in no figure, and afterwards it counts at the rate and the change log has one more `valued` entry

#### Scenario: Both without a rate
- **WHEN** an alert of 5.00 EUR without a rate is corrected to 10.00 USD, a refresh gets both rates, and the row is reverted
- **THEN** the row counts 10.00 USD at its rate, and after the `revert` 5.00 EUR at its own rate

### Requirement: Own values under a correction
What the message or the addition says SHALL stay stored under a correction. New reads, proposed corrections with both their sets of values, the change log of a read, the balance cross-check, the check of a template write, and the evidence of a decision SHALL use it. A new read and an accepted proposed correction SHALL leave the corrected values as they are.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked corrected alert is read again
- **THEN** no correction is proposed, and the row is as before

#### Scenario: Changed message
- **WHEN** the message of an open alert of 120.00 THB corrected to 125.00 THB is read again with 122.00 THB
- **THEN** the row shows 125.00 THB, `corrected.original` has 122.00 for amount and base amount, and the row has `evidence_changed: true` and needs review

#### Scenario: Accepted proposal
- **WHEN** the message of a checked alert corrected to 125.00 THB is read again with 122.00 THB, and the owner accepts the proposed correction
- **THEN** `correction` has 120.00 and 122.00, and afterwards the row shows 125.00, `corrected.original.amount` is `"122.00"` and `evidence_changed` is true

#### Scenario: Checks of the account and the template
- **WHEN** a converted alert follows a corrected one on its account, and a template is previewed over both
- **THEN** the balance flag and the preview are exactly as without the correction

### Requirement: Message of a corrected alert
Each `correct` that leaves a correction on a transaction of a bank message SHALL remember its message as "Message of a hidden alert" says, and the row SHALL have `evidence_changed: true` while the message says another amount, currency, direction, day or account. `accept_evidence` SHALL accept the present message. When the correction ends, that SHALL be forgotten; an unlink SHALL leave it.

#### Scenario: Each fact
- **WHEN** the message of a corrected alert then says another amount, currency, direction, day or account, each in a case of its own
- **THEN** the row has `evidence_changed: true`, `needs_review: true` finds it, and its corrected values are shown

#### Scenario: Accepted
- **WHEN** the owner accepts such a message
- **THEN** the row has `evidence_changed: false` with its corrected values, and another amount afterwards is reported again

#### Scenario: Unlinked
- **WHEN** the owner confirmed a link of such a row and takes it back
- **THEN** the row has its corrected values and `evidence_changed: false`

#### Scenario: Reverted
- **WHEN** the owner reverts such a row
- **THEN** it shows what the message says now, with `evidence_changed: false`

#### Scenario: Added payment
- **WHEN** a payment without a message is corrected
- **THEN** its row never has changed evidence for it

### Requirement: Refused corrections
A `correct` that does not fit SHALL refuse the whole call, in the first list that fits: `stale`; `linked`, with an active link; `hidden`; `marked_duplicate`; `correction_pending`; `settled`, with a settlement that a deleted statement left; `paired`, for a side of a refund pair; `no_change`, when the row would show and keep what it has. Nothing SHALL be stored, and a transaction of another owner SHALL be `not_found`.

#### Scenario: Each reason
- **WHEN** a `correct` comes with an old revision, and one each for a linked, a hidden, a marked and a paired row, a row with a pending correction and one with a retained settlement
- **THEN** each answer is `conflict` with the row in its list and in no other, with `current_revision`, the link and statement, `duplicate_of` or `refund_pair` where the reason has one, and nothing is stored

#### Scenario: Nothing new
- **WHEN** a row of 120.00 THB is corrected to `amount: "120"` and `currency: "THB"`, or a corrected one to its corrected values
- **THEN** the answer is `conflict` with it in `details.no_change`

#### Scenario: Order
- **WHEN** a linked, hidden row is corrected with an old revision, and then with the current one
- **THEN** it is in `details.stale` first and in `details.linked` then

### Requirement: Invalid corrections
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a `correct` without `correction`; `correction` with another operation; one that is no object, is empty or has an unknown field; `currency` without `amount`; `time` without `date`; an `amount` that is no text, not above zero or has more digits than its currency; a currency, day or time of a wrong form; and a day before 2000-01-01 or after tomorrow in the timezone of the source.

#### Scenario: Each fault
- **WHEN** an entry has one of these faults
- **THEN** the answer is `invalid_argument` and `details.field` names the entry and the field, such as `adjustments[0].correction.currency`

#### Scenario: Digits of the shown currency
- **WHEN** a row that shows JPY is corrected to `amount: "10.5"`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].correction.amount"`

### Requirement: Corrected transaction in a comparison
After a correction the transaction SHALL be compared, linked and settled by its shown values. A link SHALL lay its day over the corrected one, and an unlink SHALL give the corrected values back. The deletion of a statement SHALL leave the correction as it is.

#### Scenario: Amount conflict resolved
- **WHEN** an alert of 120.00 THB is an `amount_difference` of an entry of 125.00 THB, and is corrected to 125.00 THB
- **THEN** the next comparison has the pair as `matched`, `link` is allowed, and once it is linked the difference of the linked payments is zero

#### Scenario: Unlinked
- **WHEN** an alert corrected to 125.00 THB and 9 December is linked to an entry of 8 December and unlinked
- **THEN** it shows 8 December while it is linked, and 125.00 THB and 9 December afterwards, not 120.00 THB

#### Scenario: Foreign purchase
- **WHEN** an alert is corrected to 10.00 USD, linked to an entry of 10.00 USD billed at 340.00 THB, settled, and the settlement is taken back
- **THEN** it counts 340.00 while it is settled, and the value of 10.00 USD at its rate afterwards

#### Scenario: Token of a comparison
- **WHEN** a statement is compared, and one of its candidates is then corrected
- **THEN** a link with the old `comparison_token` is refused with `stale_comparison`

### Requirement: History of a correction
`adjustment_history` SHALL have an entry `correct` with actor, reason, evidence, time and revision, and `old_values` and `new_values` with the shown `amount`, `currency`, `date`, `occurred_at`, `base_amount` and `rate`, beside the account and card; the `revert` of a corrected transaction SHALL have them too. The entry of the answer SHALL have the values that the row shows now, with `converted`, `settlement` and `corrected`.

#### Scenario: Corrected and reverted
- **WHEN** an alert of 120.00 THB is corrected to 125.00 THB and reverted, and listed with `include_adjustment_history: true` after a restart
- **THEN** the `correct` has 120.00 before and 125.00 after, the `revert` the opposite, each for amount and base amount, with the reason and evidence of its call

### Requirement: Correction and the version before
A ledger with corrections that the previous version opened SHALL have them unchanged when this version opens it again. The columns that the previous version reads SHALL hold the facts of the message or the addition. No log SHALL hold merchant text, a reason or evidence of a correction.

#### Scenario: Read by the previous version
- **WHEN** a ledger with a corrected alert and a corrected added payment is opened by the previous version, read, and opened by this version again
- **THEN** the previous version shows the facts of the message and the addition, and afterwards rows, history and totals are as before

#### Scenario: Other owner
- **WHEN** owner B corrects a transaction of owner A with the revision that A sees
- **THEN** the answer is `not_found`, and both ledgers are unchanged
