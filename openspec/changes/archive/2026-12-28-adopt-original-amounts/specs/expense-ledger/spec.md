## ADDED Requirements

### Requirement: Adopting a printed original amount
A `set_settlement` with `adopt_original: true` and `owner_confirmed: true` SHALL lay the original amount and currency that the linked entry prints, and its billed amount, over the transaction in one write, with the actor `owner`. It SHALL fit a transaction from a bank message or entered by the owner, whose own currency is the base currency, linked to an entry of the same direction with an original in another currency. The caller SHALL name no amount and no currency.

#### Scenario: Baht alert of a dollar purchase
- **WHEN** a checked purchase of 3,485.00 THB with a category, a tag and a comment is linked with the owner's yes to an entry of 100.00 USD billed at 3,495.00 THB, and `set_settlement` has `adopt_original` and `owner_confirmed`
- **THEN** its row has `amount: "100.00"`, `currency: "USD"`, `base_amount: "3495.00"` and `settlement.original: { "amount": "3485.00", "currency": "THB" }`, and the state, category, tags, comment and day it had, and the outcome of its period is higher by 10.00 in the next call of every tool

#### Scenario: Payment entered by the owner
- **WHEN** a payment of 3,485.00 THB that the owner added by hand is linked to that entry and the original is adopted
- **THEN** its row is as that of the alert, but for its origin

#### Scenario: Billed amount already
- **WHEN** the message says 3,495.00 THB and the entry prints 100.00 USD billed at 3,495.00 THB, and the owner confirms the adoption
- **THEN** the row shows 100.00 USD, `base_amount` stays `"3495.00"`, and every total stays

### Requirement: No adoption without the owner
The server SHALL adopt an original only in a call with both `adopt_original: true` and `owner_confirmed: true`. `adopt_original: true` without `owner_confirmed: true` SHALL be `invalid_argument`. A `set_settlement` without `adopt_original` SHALL be refused for such a pair as "Refused settlements" says, also with `owner_confirmed`.

#### Scenario: One of the two is missing
- **WHEN** the original of a linked baht alert of 3,485.00 THB is to be adopted, once without `owner_confirmed` and once with it but without `adopt_original`
- **THEN** the first is `invalid_argument` with `details.field: "adjustments[0].owner_confirmed"` and asks no source, the second is `conflict` with `currency_differs` in `details.not_settleable`, and nothing is stored

### Requirement: Refused adoptions
A `set_settlement` with `adopt_original` SHALL refuse the whole call in the first list that fits: `stale`; `not_linked`; `hidden`; `marked_duplicate`; `no_change`, when the row shows the adopted original of the entry at its billed amount; `not_adoptable`, with `because`: `direction_differs`, `added_from_statement`, `payment_foreign` or `original_not_foreign`; `paired`, for a side of a refund pair; `blocked`, as for any settlement. The owner's yes SHALL pass the gaps of the evidence.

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

### Requirement: Shown amount and currency
The adopted amount and currency SHALL be those of the transaction in every list, for the filters `currency`, `amount_min` and `amount_max`, the breakdown by `currency`, the unvalued remainder, the amounts that a link or move compares, refund pairs, and the pairs and candidates of a comparison, there also in place of proposed ones. "Late alert of an added purchase" SHALL hold by the shown or by the own values. Without an adoption they SHALL be those of the message or addition.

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

### Requirement: Own amount under an adoption
The amount, currency and value of the message or addition SHALL stay stored under an adoption. New reads, corrections with both their sets of values, the change log, rates and late valuation, the balance cross-check, the evidence of a decision and `evidence_changed` SHALL use these. A new read and an accepted correction SHALL leave the adopted values as they are.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked adopted purchase is read again
- **THEN** no correction is proposed, and the row is as before

#### Scenario: Changed message
- **WHEN** the message of an open adopted purchase is read again with 3,480.00 THB
- **THEN** the row still shows 100.00 USD and 3,495.00, `settlement.original.amount` and `settlement.valuation.base_amount` are `"3480.00"`, the `revised` entry of the change log has 3,485.00 and 3,480.00 THB, and the row has `evidence_changed: true` and needs review

#### Scenario: Accepted correction
- **WHEN** the message of a checked adopted purchase is read again with 3,480.00 THB and the owner accepts the correction
- **THEN** `correction` has 3,485.00 THB and 3,480.00 THB, and afterwards the adopted values stay and the row has `evidence_changed: true`

#### Scenario: Balance of the account
- **WHEN** a converted alert follows an adopted purchase on the same account
- **THEN** it is flagged `balance_mismatch` exactly as without the adoption

### Requirement: Adoption taken back as a whole
Original amount, currency and settlement SHALL be taken back together by `unset_settlement`, by `unlink`, by a dropped link, and by `revert` once the statement was deleted, and no operation SHALL take back one of them alone. An `unlink` and a dropped link SHALL give back what lay over the transaction before the link, an earlier adoption included. The deletion of a statement SHALL leave the adoption.

#### Scenario: Three ways back
- **WHEN** the original of a purchase of 3,485.00 THB was adopted, and it is taken back by `unset_settlement`, by `unlink`, or by `revert` after its statement was deleted
- **THEN** each time its row has `amount: "3485.00"`, `currency: "THB"`, `base_amount: "3485.00"` and `settlement: null`, every total is as before the adoption, and its history has the amounts and currencies of both states

#### Scenario: Statement deleted
- **WHEN** the statement of an adopted purchase is deleted
- **THEN** the row but for its link, its revision and its history, and every total, are as before

#### Scenario: Earlier adoption
- **WHEN** an adopted purchase of a deleted bill is linked to the bill saved again, and this link is taken back
- **THEN** the row still shows 100.00 USD and the adopted values of before

### Requirement: Adoption after a replacement
A link that a replacement keeps SHALL keep the adoption. A move of the link of an adopted transaction SHALL be judged by the original amount and currency that the row showed before the switch: with an entry that prints both alike, the original SHALL stay and the billed amount SHALL be that of the new entry; with any other entry, also one without an original, the move SHALL be refused with `amount_differs`.

#### Scenario: Corrected billed amount
- **WHEN** an adopted purchase of 100.00 USD is moved to the corrected entry of 100.00 USD billed at 3,500.00 THB
- **THEN** its row has 100.00 USD, `base_amount: "3500.00"` and the same `settlement.original`, and an unlink then shows 3,485.00 THB

#### Scenario: Other original
- **WHEN** the owner moves this link to an entry of 101.00 USD, of 100.00 EUR, or of 3,495.00 THB without an original
- **THEN** each answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Kept link
- **WHEN** a corrected bill leaves the entry of an adopted purchase as it was
- **THEN** the row keeps 100.00 USD, 3,495.00 and `settlement.original`

#### Scenario: Dropped link
- **WHEN** the owner drops the link of the adopted purchase
- **THEN** the row shows 3,485.00 THB, and the element of `dropped` says so

### Requirement: Adoption and the version before
A schema step SHALL store the adopted amount and currency beside the settlement, and the database SHALL refuse an adoption without a settlement. A ledger with adoptions that the previous version opened SHALL have them unchanged when this version opens it again.

#### Scenario: Read by the previous version
- **WHEN** a ledger with an adopted purchase is opened by the previous version, read, and opened by this version again
- **THEN** the columns that the previous version reads hold 3,485.00 THB, and afterwards the row, the link, the history and every total are as before

#### Scenario: Guard off
- **WHEN** a ledger with an adopted purchase and one that can adopt is opened with the guard `off`
- **THEN** `set_settlement` with `adopt_original` is refused with `writes_disabled` and asks no source, a repeated call with a stored key gets its answer, and rows, figures and comparisons are as before

#### Scenario: Other owner
- **WHEN** owner B adopts for a transaction of owner A with the link id and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, `ledger_schema_steps` records all twenty-one steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 21 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 21 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 21 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 21 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 21 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 21 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 21 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 21 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 21 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 21 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 21 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 21 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 21 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 21 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 21 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 21 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 21 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 21 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 and 21 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only step 21 runs, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

### Requirement: Changed pages
A call SHALL be `conflict` and store nothing when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, what lies under a settlement, merchant, category, a mark, changed evidence or the transaction they are a duplicate of. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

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

### Requirement: Prior decisions
When every candidate of an entry is hidden, marked as a duplicate, linked elsewhere or rejected for it, the entry SHALL be `prior_decision` with the reasons `hidden`, `marked_duplicate`, `linked_elsewhere` and `pairing_rejected`. `linked_elsewhere` SHALL mean a link to any entry that is not of the compared version. A transaction marked as a duplicate SHALL be left out when it adds nothing to the one it duplicates, which an adopted original of one of them SHALL NOT change.

#### Scenario: Hidden addition
- **WHEN** the only transaction that fits an entry was added by hand and hidden
- **THEN** the entry is `prior_decision` with the reason `hidden`, and no addition is allowed

#### Scenario: Marked duplicate
- **WHEN** an entry fits two transactions and one is marked as a duplicate of the other
- **THEN** the entry is `matched` with the other one

#### Scenario: Copy of an alert that another entry has
- **WHEN** a marked duplicate repeats the money of a transaction already paired with or linked to another entry
- **THEN** it is no candidate, so a second purchase without an alert is `statement_only`, unless its own pairing was rejected

#### Scenario: Linked to another statement
- **WHEN** the only transaction that fits an entry is linked to an entry of another statement
- **THEN** the entry is `prior_decision` with the reason `linked_elsewhere`, and no addition is allowed

#### Scenario: Copy of an adopted alert
- **WHEN** of two purchases of 100.00 USD on one bill the first has an alert of 3,485.00 THB with a marked copy, its original is adopted, and the second has no alert
- **THEN** the second is `statement_only`, and `add` is not blocked by the copy

### Requirement: What a link keeps
A link and an unlink SHALL NOT add or remove a transaction, and SHALL NOT change its origin, amount, currency, direction, base amount, rate, merchant code, merchant, category, state, marks, tags or comment, but for the settlement that an unlink takes back or gives back, with the amount, currency, base amount and rate that the row then shows, and SHALL write nothing to the change log and the trace.

#### Scenario: Categorised purchase
- **WHEN** a checked transaction with a category, a tag and a comment is linked and unlinked
- **THEN** its row then differs from the first one only in the revision, which is higher by two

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

#### Scenario: Adopted alert
- **WHEN** an entry of 3,485.00 THB was added and its link taken back, an alert of 3,485.00 THB of that day is linked to an entry of another statement that prints 100.00 USD billed at 5,000.00 THB, and its original is adopted
- **THEN** both rows name each other as before the adoption

#### Scenario: Adopted alert of another amount
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB was added and its link taken back, and an alert of 3,480.00 THB of the same day adopts 90.00 USD billed at 5,000.00 THB from an entry of another statement
- **THEN** both rows name each other, since the own value of the alert is within a tenth

### Requirement: Moved and kept links
A moved link SHALL be judged as if its transaction had no link, but by the amount and currency that it shows, and then lay the day of the new entry over it as "Purchase date of a link" and "Account set by a link" say. A kept or moved link SHALL have a new `link_id`, and taking it back SHALL give the transaction what it had before its first link. A settlement SHALL follow "Settlement of a moved link". An `unlink` with a `link_id` of an earlier version SHALL be `conflict` with `stale_link`.

#### Scenario: Corrected day
- **WHEN** a link that set the purchase day 10 December is moved to the entry corrected to 11 December, and later taken back
- **THEN** the row shows 11 December after the switch, and after the unlink the day and account that the message says

#### Scenario: Corrected card
- **WHEN** an unassigned alert was linked to an entry of card A, and the corrected entry is on card B
- **THEN** the move is accepted, and the row is on card B

#### Scenario: Unlink of before the switch
- **WHEN** an `unlink` with the `link_id` of before the switch arrives after it, with the current comparison token
- **THEN** the answer is `conflict` with `stale_link`, and the new link stays

### Requirement: Entries that could be paired after a switch
An entry could be paired with a transaction when it is posted, of a card that is or could be that of the transaction, with the same direction, original amount and currency, and the day is within the days of a pair. Card, day, amount and currency SHALL be taken both as the transaction shows them and as it would show them without its link, and one of the two readings SHALL be enough.

#### Scenario: Transaction linked to another entry
- **WHEN** an alert of 11 December was rejected for the entry of 10 December and linked to one of 12 December, the first gets another description by a switch, and the link is then taken back
- **THEN** the first entry still has the alert as `pairing_rejected`

#### Scenario: Other amount after the drop
- **WHEN** a link is dropped for a corrected entry with another original amount
- **THEN** the two are no rejected pairing

### Requirement: Moves that do not fit
A move that does not fit SHALL be named in `details.refused` with `field`, `link_id`, `entry_id`, `transaction_id` and the first `reason` that holds of `entry_linked`, `other_kind` (a link to an informational entry, or a reference to a posted one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` and `amount_differs`. Another billed amount alone SHALL be no refusal. An adopted transaction follows "Adoption after a replacement".

#### Scenario: Other original amount
- **WHEN** a link of 3,485.00 THB is to move to an entry of 3,495.00 THB
- **THEN** the answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Other billed amount
- **WHEN** a purchase of 10.00 USD is linked and the corrected entry has the same original amount and another billed one
- **THEN** the link can be moved, the amounts of a transaction that was not settled stay, and the comparison shows the difference and offers `settle`

#### Scenario: Two moves to one entry
- **WHEN** a decision names an entry that a kept link has
- **THEN** the answer is `conflict` with `entry_linked`

### Requirement: Settling a linked purchase
The operation `set_settlement` of `adjust_transactions` SHALL settle a transaction at the billed amount of its linked entry, in the version in force. It SHALL take `link_id`, the id of that link, beside the fields of every operation, and optional `owner_confirmed` and `adopt_original`, and no amount. The settlement SHALL be stored apart from the facts, the base amount and the rate of the transaction, and SHALL work on a checked transaction as on an open one.

#### Scenario: Checked purchase abroad
- **WHEN** a checked purchase of 100.00 USD with the base amount 3,485.00 THB, a category, a tag and a comment is linked to an entry of 100.00 USD billed at 3,495.00 THB, and the agent settles it without `owner_confirmed`
- **THEN** its row has `base_amount: "3495.00"`, `rate: null`, `converted: false`, and the state, category, tags, comment and day it had, and the outcome of its period is higher by 10.00 in the next call of every tool

#### Scenario: Purchase without a value
- **WHEN** a linked purchase without a base amount is settled at 3,495.00
- **THEN** it counts with 3,495.00 in every total, and no unvalued remainder counts it

#### Scenario: Added purchase at another amount
- **WHEN** a purchase of 10.00 USD was added from an entry billed at 349.50, and its link was moved to a corrected entry of 10.00 USD billed at 351.00 and is settled
- **THEN** its row has `base_amount: "351.00"` and the value 349.50 under the settlement

### Requirement: Refused settlements
A `set_settlement` without `adopt_original` SHALL refuse the whole call as other adjustments do, whoever confirms, in the first list that fits: `stale`; `not_linked`, when `link_id` is not the active link of the transaction; `hidden`; `marked_duplicate`; `no_change`, at the billed amount already; `not_settleable`, with `because`; `blocked`, with `draft`, `overlap` or `correction_pending` in `blocked_by`.

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction, and the owner confirms the settlement
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: One of two
- **WHEN** a call settles a purchase that fits and one whose `expected_revision` is stale
- **THEN** the answer is `conflict` with the second in `details.stale`, and neither is settled

#### Scenario: Settled already
- **WHEN** a settled purchase is to be settled again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Links that no settlement fits
A settlement without `adopt_original` SHALL NOT fit, whoever confirms, with the first of these as `because`: `direction_differs`; for an original printed in another currency than the base currency, `currency_differs` when the transaction has another currency and `amount_differs` when it has another amount; else, for a transaction in the base currency, `amount_differs` when its amount is not the printed original, or without one the billed amount. The amounts SHALL be the shown ones.

#### Scenario: Other original amounts
- **WHEN** a linked purchase of 100.00 USD has 101.00 USD by an accepted correction while its entry prints 100.00 USD, and the owner confirms the settlement
- **THEN** the answer is `conflict` with `amount_differs` in `details.not_settleable`

#### Scenario: Other foreign currency
- **WHEN** the owner linked a purchase of 100.00 USD to an entry that prints 90.00 EUR and confirms its settlement
- **THEN** the answer is `conflict` with `currency_differs`

#### Scenario: Baht alert of a foreign purchase
- **WHEN** an alert of 3,480.00 THB is linked to an entry that prints 100.00 USD
- **THEN** no settlement without `adopt_original` fits, with `currency_differs`

### Requirement: Settlement in a row
A row SHALL have `settlement`: `null` without one, else `billed_amount`, `valuation` with the `base_amount` and `rate` that the row would show without it, and `original`, the `amount` and `currency` of the message or addition under an adopted original, else `null`. With a settlement `base_amount` SHALL be the billed amount, `rate` SHALL be `null` and `converted` false.

#### Scenario: Converted before
- **WHEN** a purchase of 10.00 USD converted at 33.835 is settled at 339.90
- **THEN** its row has `base_amount: "339.90"`, `rate: null`, `converted: false` and `settlement: { "billed_amount": "339.90", "valuation": { "base_amount": "338.35", "rate": "33.835" }, "original": null }`

#### Scenario: No settlement
- **WHEN** a transaction was never settled
- **THEN** its row has `settlement: null`

#### Scenario: Adopted
- **WHEN** the original 100.00 USD of an alert of 3,485.00 THB is adopted at 3,495.00
- **THEN** its row has `settlement: { "billed_amount": "3495.00", "valuation": { "base_amount": "3485.00", "rate": null }, "original": { "amount": "3485.00", "currency": "THB" } }`

### Requirement: Taking a settlement back
The operation `unset_settlement` SHALL take away only the settlement and an adopted original, of a transaction linked or not, with the actor `owner`. The link, the purchase date and the account SHALL stay, and the row SHALL show the value that its message, its addition or a rate gives by then. It SHALL be refused with `stale`, or `no_change` without a settlement. When nothing else lies over a transaction that is not linked, `evidence_changed` SHALL be false afterwards.

#### Scenario: Taken back
- **WHEN** a settled purchase with the value 3,485.00 under the settlement is taken back
- **THEN** its row has `base_amount: "3485.00"`, its rate, `settlement: null`, the link and the purchase day, and every total is as before the settlement

#### Scenario: Rate that came late
- **WHEN** a purchase without a value is settled and taken back, once with the rate arriving before and once after the undoing
- **THEN** it has the converted amount and the rate both times

#### Scenario: Nothing to take back
- **WHEN** `unset_settlement` names a transaction without a settlement
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Settling action of a comparison
A posted entry with an active link SHALL have the action `settle` when its transaction does not show the billed amount, or could adopt the printed original and does not show it, and SHALL have the action `null` when the transaction is hidden or marked as a duplicate or when neither fits. `set_settlement` SHALL carry out exactly what the comparison allows without the owner. After a settlement no action SHALL be offered for the entry.

#### Scenario: Linked foreign purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is linked to a purchase of 100.00 USD with the base amount 3,485.00, or with none
- **THEN** its `automatic_action` is `{ "action": "settle", "allowed": true, "blocked_by": [] }`

#### Scenario: Settled
- **WHEN** the purchase was settled and the statement is compared again
- **THEN** the entry has the difference 0.00 and the action `null`, and `linked` of the arithmetic has 3,495.00 for it

#### Scenario: Nothing to offer
- **WHEN** the linked transaction shows the billed amount and has no original to adopt, is hidden, is marked as a duplicate, or has the original amount in another foreign currency
- **THEN** the action is `null`

#### Scenario: Baht alert
- **WHEN** an alert of 3,485.00 THB, or of 3,495.00 THB, is linked to an entry of 100.00 USD billed at 3,495.00 THB
- **THEN** its `automatic_action` is `{ "action": "settle", "allowed": false, "blocked_by": ["original_unconfirmed"] }`, and after the adoption it is `null`

### Requirement: Blocked settlements
`settle` SHALL be blocked by the codes that block the whole statement, by the codes that block a `link` of the pair, by `correction_pending` when the transaction has a pending correction, by `original_in_base` when the entry prints its original amount in the base currency, by `original_missing` when it prints none, by `original_unconfirmed` when only an adoption fits, and by `settlement_reversed` when the owner took a settlement of this link back.

#### Scenario: Pending correction
- **WHEN** a linked checked purchase has a pending correction and is not at the billed amount
- **THEN** its entry has `settle` with `allowed: false` and `blocked_by: ["correction_pending"]`, and `gaps` does not name it

#### Scenario: Message not read
- **WHEN** the message of a linked foreign purchase failed when it was read again
- **THEN** `settle` is not allowed, blocked by `failed_read`, and the entry shows the message

### Requirement: Boundary and gaps of a settlement
For a `settle`, `near_cutoff` SHALL be judged by the day that the message or the addition gives, not by the one that the link laid over it. `gaps` SHALL NOT list `correction_pending`, `original_in_base`, `original_missing`, `original_unconfirmed` and `settlement_reversed`.

#### Scenario: Alert of the last day
- **WHEN** the owner confirmed the link of an entry of 24 December with an alert of 25 December, and the period ends on 25 December
- **THEN** `settle` is not allowed, blocked by `near_cutoff`

### Requirement: Settlement of a moved link
When the owner moves the link of a settled transaction in `activate`, the transaction SHALL take the billed amount of the new entry in the same write when that entry prints an original amount and it has the amount and currency of the transaction, and else SHALL lose the settlement. An adopted one follows "Adoption after a replacement". A transaction without a settlement SHALL get none. A kept link SHALL keep the settlement.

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
The element of `adjusted` for `set_settlement` and `unset_settlement` SHALL have `transaction_id`, `revision`, `hidden`, `base_amount`, `rate`, `converted` and `settlement`, as the row has them then. The last four SHALL also be in the answer of a `revert` and in an element of `moved` or `dropped` of `activate` when the transaction was or is settled. Each of these elements SHALL also have `amount` and `currency` when the transaction had or has an adopted original.

#### Scenario: Revert of a settled purchase
- **WHEN** a settled purchase of a deleted statement and one that was only dated by its link are reverted in one call
- **THEN** the first element of `adjusted` has the four fields with `settlement: null`, and the second has none of them

#### Scenario: Adopted
- **WHEN** an original is adopted and another purchase is settled in one call
- **THEN** the first element of `adjusted` has `amount: "100.00"` and `currency: "USD"`, and the second has neither

### Requirement: History of a settlement
The history SHALL have `set_settlement` and `unset_settlement` with actor, reason and evidence, and with `base_amount`, `rate` and `settled_entry`, the id of the entry or `null`, before and after. A link, unlink, move, deletion or revert SHALL have these three beside its own values, before and after, only when the transaction was or is settled. Each of these entries SHALL also have the shown `amount` and `currency`, before and after, when the transaction had or has an adopted original.

#### Scenario: Settled and taken back
- **WHEN** a purchase converted to 338.35 at 33.835 is settled by the agent at 339.90 and the owner takes it back
- **THEN** its history has `set_settlement` by `agent` from `{ "base_amount": "338.35", "rate": "33.835", "settled_entry": null }` to `{ "base_amount": "339.90", "rate": null, "settled_entry": "<entry id>" }`, and `unset_settlement` by `owner` with the opposite, each with reason and evidence

#### Scenario: Link without a settlement
- **WHEN** a pair is linked and unlinked and was never settled
- **THEN** no history entry has `base_amount`, `rate` or `settled_entry`

#### Scenario: Adopted and taken back
- **WHEN** the original of an alert of 3,485.00 THB is adopted and taken back
- **THEN** `set_settlement` has `amount: "3485.00"`, `currency: "THB"` before and `amount: "100.00"`, `currency: "USD"` after, and `unset_settlement` the opposite, both by `owner`

### Requirement: Invalid settlements
`invalid_argument` with the place in `details.field`, before any fetch and storing nothing, SHALL be: a `set_settlement` without `link_id`; `link_id`, `owner_confirmed` or `adopt_original` with another operation; an `owner_confirmed` or `adopt_original` that is not a boolean; `adopt_original: true` without `owner_confirmed: true`; and an amount or any other unknown field.

#### Scenario: Amount of the caller
- **WHEN** a `set_settlement` has `billed_amount`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].billed_amount"`, and no source is asked

#### Scenario: Link id for another operation
- **WHEN** an `unset_settlement` has `link_id`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].link_id"`
