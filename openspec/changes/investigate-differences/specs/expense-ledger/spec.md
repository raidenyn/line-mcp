## ADDED Requirements

### Requirement: Opening an investigation
`reconcile_transactions` SHALL have the action `investigate` with `transaction_id`, `expected_revision`, `reason`, `evidence` and `idempotency_key`, and `statement_id`, `entry_id` and `comparison_token` together or none of them. With an entry it SHALL fetch and judge the token as `link` does. It SHALL open one investigation of the transaction and change nothing else of it but its revision and history. The answer SHALL have `transaction_id`, `revision` and `investigation`.

#### Scenario: Differing amount
- **WHEN** an alert of 120.00 THB is the `amount_difference` of an entry of 125.00 THB, and the agent sends both without `owner_confirmed`
- **THEN** the row has the investigation with both ids, reason, evidence, the id of its message and `opened_by: "agent"`, its revision is one higher, and its category, state and every total are as before

#### Scenario: After a restart
- **WHEN** the server is started again and the statement is compared
- **THEN** the entry is `amount_difference` with the reasons `amount_differs` and `under_investigation` and the action `null`, and the list shows the same investigation

#### Scenario: Without an entry
- **WHEN** the owner has an alert investigated that no bill names, with `owner_confirmed: true`
- **THEN** it has an investigation with `statement_id: null`, `entry_id: null` and `opened_by: "owner"`, and no source was asked

#### Scenario: Retried
- **WHEN** the call is sent twice with its key and arguments
- **THEN** both answers are the same, and there is one investigation and one history entry

### Requirement: Offer of an investigation
An entry that is not under investigation SHALL have the action `investigate` when it is `amount_difference`, and, in place of `settle`, when it is linked to a transaction, neither hidden nor marked, whose message says another amount than the evidence of the link, in the currency of the entry, that is not the amount of the entry. The codes that block a `link` SHALL block it, but `evidence_changed`. Without `owner_confirmed` only an allowed offer for this very transaction SHALL be carried out.

#### Scenario: Offered
- **WHEN** an entry is `amount_difference` and nothing of the evidence is missing
- **THEN** its `automatic_action` is `{ "action": "investigate", "allowed": true, "blocked_by": [] }`

#### Scenario: Message changed after the link
- **WHEN** an open alert of 125.00 THB is linked to an entry of 125.00 THB, and its message is read again with 130.00 THB
- **THEN** the entry has the reasons `linked` and `evidence_changed` and the allowed action `investigate`

#### Scenario: Way back to a link
- **WHEN** that pair is investigated, unlinked, corrected to 125.00 THB and resolved as `corrected`
- **THEN** the owner can link the pair again

#### Scenario: Gap in the evidence
- **WHEN** the message of the candidate of such an entry could not be read again
- **THEN** the action is blocked by `failed_read`, and without the owner the call is `needs_owner` with this code

#### Scenario: Other transaction
- **WHEN** the agent names the entry with a transaction that is not its candidate
- **THEN** the answer is `conflict` with `needs_owner`

#### Scenario: Other change of the message
- **WHEN** the message of a linked alert now says another day, another currency, or the amount of the entry
- **THEN** the action is not `investigate`

#### Scenario: Message accepted
- **WHEN** an alert of 120.00 THB was corrected to 125.00 THB and linked, its message then says 130.00 THB, and the owner accepts the evidence
- **THEN** the action was `investigate` before and is not any more

### Requirement: Refused investigations
An `investigate` that does not fit SHALL be `conflict`, store nothing, and have in `details.reason` the first that holds of `stale_comparison`, `blocked` (a draft or an unconfirmed overlap), `stale`, `under_investigation` (of the transaction or the entry), `hidden`, `marked_duplicate`, `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `direction_differs`, `currency_differs`, `no_difference` and `needs_owner`. Only `needs_owner` SHALL end with `owner_confirmed`.

#### Scenario: Each reason
- **WHEN** each of these holds in a case of its own, also with `owner_confirmed: true` but for `needs_owner`
- **THEN** the answer has this reason, with the `current_revision`, `investigation_id`, `duplicate_of`, link or blocking codes where there is one, and row, history and comparison are as before

#### Scenario: Same amount
- **WHEN** the row shows the amount of the entry
- **THEN** the answer is `no_difference`, unless the pair is linked and its message says another amount than the evidence of the link and than the entry

#### Scenario: Alert that no bill has
- **WHEN** a LINE-only alert is sent without `owner_confirmed`
- **THEN** the answer is `conflict` with `needs_owner`, and nothing is stored

#### Scenario: Entry in another investigation
- **WHEN** the entry of an open investigation is sent with another transaction
- **THEN** the answer is `under_investigation` with the id of the open one

### Requirement: Investigation in a row
A row SHALL have `investigation`, `null` without an open one, else `investigation_id`, `revision`, `statement_id`, `entry_id`, `reason`, `evidence`, `message_id`, `opened_at` and `opened_by`. The filter field `under_investigation` SHALL be a boolean that matches exactly the rows with and without one. Such a row SHALL be listed and counted as before, and `needs_review: true` SHALL find it whatever its day and state.

#### Scenario: Found
- **WHEN** a checked alert dated before the `review_from` of its source is put under investigation
- **THEN** `under_investigation: true` and `needs_review: true` return it, `under_investigation: false` and `needs_review: false` do not, and the total of its month is as before

#### Scenario: Hidden while it is open
- **WHEN** the owner hides an alert under investigation
- **THEN** `needs_review: true` returns it, `under_investigation: true` alone does not, and with `hidden: true` it does

#### Scenario: Added row
- **WHEN** a payment that was added by hand is under investigation
- **THEN** its `message_id` is `null`

### Requirement: Pair left alone during an investigation
While an investigation is open, `link` of its transaction or its entry with any partner, `set_settlement` of the transaction with and without `adopt_original`, an addition of the entry or of one whose candidates have the transaction, and a link or reference that `activate` moves to either SHALL be refused as `under_investigation` with the `investigation_id`, also with `owner_confirmed`, and change nothing.

#### Scenario: Every write of the pair
- **WHEN** each of these calls comes with and without `owner_confirmed`
- **THEN** each is `conflict` with this reason before any other of the pair, and rows, links, statement version and totals are as before

#### Scenario: Automatic activation
- **WHEN** a staged bill changes the billed amount of a linked purchase that is under investigation
- **THEN** its review has `automatic.blocked_by: ["under_investigation"]`, and the automatic call is `conflict` with `not_automatic`

#### Scenario: Settlement of a changed message
- **WHEN** a linked purchase was corrected to the 100.00 USD of its entry and has not the billed value, its message now says 90.00 USD, so that `investigate` is offered, and `set_settlement` comes without `owner_confirmed`
- **THEN** it is refused as `needs_owner` with `evidence_changed` in `blocked_by`

### Requirement: Steps that stay possible during an investigation
While an investigation is open, `unlink`, a dropped link, `correct`, `revert`, `hide`, `restore`, `assign`, `accept_evidence`, `unset_settlement`, a refund pair, a duplicate mark, category, tags, comment, and the deletion of the statement SHALL work as without it, and SHALL leave it open.

#### Scenario: Steps of the owner
- **WHEN** the owner unlinks, corrects, hides, restores, assigns, categorises, comments and marks a transaction under investigation
- **THEN** each is stored, and the row still has the same `investigation_id`

### Requirement: Resolving an investigation
The action `resolve` SHALL take `investigation_id`, `expected_revision` of the investigation, `outcome`, `reason`, `evidence` and `idempotency_key`, ask no source, change no amount and hide nothing. It SHALL end the investigation with the outcome `corrected`, `hidden`, `duplicate`, `different_payments` or `confirmed` only when the ledger shows it. The answer SHALL have both ids and revisions, `outcome`, `resolved_at`, `statement_id` and `entry_id`.

#### Scenario: Corrected
- **WHEN** an alert of 120.00 THB is corrected to the 125.00 THB of its entry and resolved as `corrected`
- **THEN** the row has `investigation: null`, the next comparison has the pair as `matched`, and it can be linked

#### Scenario: Refused as stale
- **WHEN** the `expected_revision` is not that of the investigation
- **THEN** the answer is `conflict` with `stale` and `current_revision`

#### Scenario: Resolved already
- **WHEN** a resolved investigation is resolved again with a new key
- **THEN** the answer is `conflict` with `already_resolved` and the stored `outcome`

#### Scenario: Retried
- **WHEN** a `resolve` is sent again with its key after the investigation was opened again
- **THEN** the stored answer returns and the investigation stays open

### Requirement: Outcomes that hold in the ledger
`corrected` SHALL need a correction of the row, `hidden` a hidden row, `duplicate` a duplicate mark, `different_payments` an entry to which the row is not linked, and `confirmed` a row neither hidden nor marked. With an entry, `corrected` and `confirmed` SHALL also need the row to show the original amount and currency of the entry. Else the answer SHALL be `conflict` with `not_resolved`, `missing` and the amounts of both, and the investigation SHALL stay open.

#### Scenario: A reason alone
- **WHEN** the amounts still differ, and the owner resolves as `confirmed`, and then as `corrected` after a correction to a third amount
- **THEN** both are `not_resolved` with `missing: "amount"`, and the investigation stays open with its revision

#### Scenario: Step not done
- **WHEN** an outcome comes before its step
- **THEN** `missing` is `correction`, `hidden`, `duplicate_mark`, `entry` or `unlink`, and for `confirmed` of a hidden or marked row `restore` or `unmark`

#### Scenario: Different payments
- **WHEN** an investigation with an entry is resolved as `different_payments`
- **THEN** the entry has `pairing_rejected` for the transaction in the next comparison, as after an unlink

#### Scenario: Without an entry
- **WHEN** an alert that no bill has is resolved as `confirmed`
- **THEN** it is stored, and the alert counts as before

### Requirement: Investigation opened again
When `restore`, a duplicate mark taken off, or a `correct` or `revert` that changes the shown amount or currency takes back what the latest outcome of this kind rests on, the same write SHALL open it again with its reason, evidence and time, and raise its revision and that of the transaction. `corrected` without an entry SHALL also open when the correction ends. While another one of the transaction is open, none SHALL be opened. The answer of `adjust_transactions` SHALL name the investigation.

#### Scenario: Restored
- **WHEN** an investigation was resolved as `hidden`, and the alert is restored
- **THEN** the same answer has `investigation` with its id and the last `revision` of the row, and the row has it again with the first reason

#### Scenario: Reverted and unmarked
- **WHEN** the correction of one that was resolved as `corrected` is reverted, and the mark of one resolved as `duplicate` is taken off
- **THEN** each is open again

#### Scenario: Another one is open
- **WHEN** a second investigation of the restored alert is open
- **THEN** it stays the only open one

#### Scenario: Entry has another payment
- **WHEN** the entry of the hidden alert was linked to another payment before the restore
- **THEN** the investigation opens with `entry_id: null`, and the link of the other payment and its settlement work as before

#### Scenario: Step that leaves the amount
- **WHEN** only the day of a payment is corrected after the outcome `confirmed`
- **THEN** nothing is opened

### Requirement: Investigation over a replacement and a deletion
A switch of versions SHALL move the investigations of an unchanged entry, and an automatic one those of every entry, to the entry in its place. When the entry has none, or its statement is deleted, the investigation SHALL stay on the transaction, open or resolved as it was, with `statement_id: null` and `entry_id: null`, and follow the rules without an entry. Both SHALL raise its revision and add nothing to the history of the transaction.

#### Scenario: Entry kept
- **WHEN** a bill with an investigated entry is replaced by one that keeps this entry
- **THEN** the row has the investigation with the new `entry_id`, and the next comparison shows the reason `under_investigation`

#### Scenario: Entry billed anew
- **WHEN** an automatic activation bills an entry anew that is under investigation and has no link
- **THEN** the investigation goes to the entry in its place

#### Scenario: Entry gone
- **WHEN** the staged version does not have the entry any more, or the statement is deleted
- **THEN** the row has the investigation without ids of a bill, `confirmed` is accepted, and `different_payments` is `not_resolved` with `missing: "entry"`

### Requirement: History of an investigation
`adjustment_history` SHALL have an entry `investigate` for an opening, `resolve` for an outcome and `reopen_investigation` for an opening again, each with actor, reason, evidence, time, revision, and `old_values` and `new_values` with `under_investigation`, `investigation_id`, `entry_id` and the `outcome` where there is one. A reopening SHALL have a reason that names the step.

#### Scenario: Opened, resolved and opened again
- **WHEN** an investigation is opened by the agent, resolved as `hidden` and opened again by a restore
- **THEN** the history has `investigate` by `agent`, `hide`, `resolve` with the outcome, `restore` and `reopen_investigation` in this order, with the reasons that were sent

### Requirement: Invalid investigations
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: a missing or unused argument; only some of `statement_id`, `entry_id` and `comparison_token`; an `expected_revision` below 1; an unknown `outcome`; and a reason or evidence that is empty, over 500 characters or holds a full card number. No answer or log SHALL repeat the text.

#### Scenario: Entry without a token
- **WHEN** an `investigate` has `statement_id` and `entry_id` only
- **THEN** the answer is `invalid_argument` with `details.field: "comparison_token"`

#### Scenario: Unknown outcome
- **WHEN** a `resolve` has the outcome `ignored`
- **THEN** the answer is `invalid_argument` with `details.field: "outcome"`

#### Scenario: Card number
- **WHEN** the reason holds a full card number
- **THEN** the answer is `invalid_argument`, and neither the answer, the log nor the ledger has it

### Requirement: Investigations are private to their owner
A transaction, statement, entry or investigation that the owner does not have SHALL be `not_found` with the field, as an id that nobody has, and nothing SHALL be stored. No log SHALL hold merchant text, a reason or evidence of an investigation.

#### Scenario: Other owner
- **WHEN** owner B sends an `investigate` with the transaction, and a `resolve` with the investigation, of owner A
- **THEN** both answers are `not_found`, and both ledgers are unchanged

### Requirement: Investigations with the guard off
With the guard `off`, `investigate`, `resolve` and a confirmed addition SHALL be `conflict` with `writes_disabled` and ask no source, while a repeated key gets its stored answer. Rows, lists, history and comparisons SHALL show what was stored. A duplicate mark taken off SHALL open its investigation again as with `on`.

#### Scenario: Guard off
- **WHEN** a ledger with an open and a resolved investigation is opened with the guard `off`
- **THEN** new calls are refused and fetch nothing, a stored key gets its answer, and the row, the filter and the comparison are as before

### Requirement: Investigations and the version before
A ledger with investigations that the previous version opened, read and wrote to SHALL have them unchanged when this version opens it again. A statement that the previous version deleted SHALL leave its investigations without an entry.

#### Scenario: Round trip
- **WHEN** a ledger with an open investigation, a resolved one and a confirmed addition is opened by the previous version and by this one again
- **THEN** rows, investigations, outcomes, rejected pairings, history and totals are as before

#### Scenario: Deleted by the previous version
- **WHEN** the previous version deletes the statement of an investigated entry
- **THEN** the deletion works, and here the investigation is open with `entry_id: null`

### Requirement: Confirmed addition
An element of `entries` SHALL be able to have `owner_confirmed: true` with a `reason`: the owner says that no payment in the ledger is this posting. It SHALL then be added whatever its result but for a linked and an informational entry, and in spite of `outside_period`, `unparsed_message`, `failed_read` and `deferred_read`. It SHALL be `not_addable` with the codes in `blocked_by` for `draft`, `overlap`, `refresh_failed`, `not_caught_up`, `unread_messages` and `card_unidentified`.

#### Scenario: Only other payments
- **WHEN** an entry is `ambiguous` with two alerts of other purchases, and the owner confirms the addition with a reason
- **THEN** one payment is added and linked with the revision 2 and `add_confirmed` in its history, and a repeat adds nothing

#### Scenario: After the outcome
- **WHEN** an investigation was resolved as `different_payments`, and its entry is added with the yes of the owner
- **THEN** the ledger has both payments, and the entry is linked to the added one

#### Scenario: Gaps that the owner passes
- **WHEN** an entry is posted outside the period, or a message of its days is plausible and unparsed, failed or deferred
- **THEN** it is refused without the yes and added with it

#### Scenario: Gaps that nobody passes
- **WHEN** the statement is a draft or has an unconfirmed overlap, the fetch failed or did not catch up, messages are unread, or the card has no identifier
- **THEN** it is refused with the yes too, and nothing is stored

#### Scenario: Entry without any day
- **WHEN** a posted entry prints no complete day, so that its statement is a draft
- **THEN** it is refused with the yes too, with `draft` in `blocked_by`

### Requirement: Candidates of a confirmed addition
A confirmed addition SHALL, in the same write, remember every transaction that the comparison names for the entry as rejected for it. None of them and the added payment SHALL name each other in `possible_duplicates` nor need review for it, also after an unlink, a replacement or a deletion of the statement.

#### Scenario: No possible double
- **WHEN** an entry of 120.00 THB has an alert of 120.00 THB of another purchase as candidate and is added with the yes
- **THEN** neither row names the other, the alert needs no review for it, and after the statement is deleted this is still so

#### Scenario: Later alert
- **WHEN** an alert that was no candidate arrives afterwards with the amount and day of the added payment
- **THEN** both rows name each other as before

### Requirement: Entry that was added before
While a payment that an addition stored for this entry is neither hidden nor a marked duplicate and has no active link, a confirmed addition of the entry SHALL be refused as `added_before` with its `transaction_id`. This SHALL also hold for the entry that takes the place of an unchanged one, or that such a payment was moved to.

#### Scenario: Unlinked and counting
- **WHEN** an entry was added and unlinked, and is sent again with the yes
- **THEN** the answer is `added_before` with the id of the payment, and once the owner hid it the entry can be added

#### Scenario: Replaced bill
- **WHEN** the bill of an entry whose added payment was unlinked is replaced by one that keeps the entry, and the new entry is sent with the yes
- **THEN** the answer is `added_before`

#### Scenario: Added for another entry
- **WHEN** a candidate of the entry is a payment that was added from another entry
- **THEN** it does not refuse the addition

#### Scenario: Upgraded ledger
- **WHEN** an entry whose added payment was unlinked before the upgrade to step 25 is sent with the yes
- **THEN** the answer is `added_before`

## MODIFIED Requirements

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `settle` and `investigate` as "Settling action of a comparison" and "Offer of an investigation" say, or `null`. `allowed` SHALL be true only for an action without a block. Without the owner, `link`, `investigate`, `adjust_transactions` (`settle`) and `add_transactions` (`add`) SHALL carry out an allowed one, but for the day in "Entry without a purchase day".

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, or `prior_decision` without a link
- **THEN** its action is `null` and not allowed

#### Scenario: Under investigation
- **WHEN** an entry or a transaction that it names is under investigation
- **THEN** its action is `null`, not allowed, with `blocked_by: []`

### Requirement: Settling action of a comparison
A posted entry with an active link SHALL have the action `settle` when its transaction does not show the billed amount, or could adopt the printed original and does not show it, and SHALL have the action `null` when the transaction is hidden, a marked duplicate or under investigation or when neither fits; "Offer of an investigation" goes first. `set_settlement` SHALL carry out exactly what the comparison allows without the owner. After a settlement no action SHALL be offered for the entry.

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

### Requirement: Links and rejected pairings of a statement
An entry with a link SHALL be `prior_decision` with the reason `linked`, whatever the facts, followed by `evidence_changed`, `correction_pending`, `possible_double` and `under_investigation` when they hold for the transaction, and have `link` with id and revision. A rejected pairing SHALL never be proposed again, and its transaction SHALL stay a candidate of the entry whatever its facts, so that the entry is not added by itself. Deleting a statement SHALL delete its links and rejected pairings.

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

### Requirement: Reasons of a transaction without an entry
A `ledger_only` transaction SHALL have the reasons `unassigned`, `card_unclear`, `authorization_hold` and `correction_pending` where they apply, `possible_double` for a late alert, `near_cutoff` when its day is on or after the fifth day before the last day of the period, and `under_investigation`, also as `prior_decision`, while its investigation is open.

#### Scenario: Unassigned alert without an entry
- **WHEN** an unassigned alert of the chat in the middle of the period fits no entry
- **THEN** it is `ledger_only` with the reason `unassigned`

#### Scenario: Last days of the period
- **WHEN** the period ends on 25 December and the card has an alert of 24 December that no entry names
- **THEN** it is `ledger_only` with the reason `near_cutoff`

#### Scenario: Investigated alert
- **WHEN** the owner has an alert investigated that no entry names
- **THEN** it is `ledger_only` with the reason `under_investigation` last

### Requirement: Gaps of a comparison
The answer SHALL list in `gaps` each code of evidence, a card or the boundary whose condition holds for an entry, whatever the result of the entry, those about a linked transaction itself only while `settle` or `investigate` is offered, once for each card where it is about one, with the number of messages or the time since when messages are unread, and SHALL give the days that were searched in `scope`.

#### Scenario: Unread messages
- **WHEN** the refresh stopped before it had read all messages, and the oldest one left is from before the end of the days of the search
- **THEN** `gaps` has `unread_messages` with the time of the oldest one that was not read

### Requirement: Pairs that cannot be linked
A pair SHALL be refused, also when confirmed, with the first that holds: `under_investigation` (of either), `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs`, `amount_differs` (another original amount in the same currency), and `not_compared` (no item of the comparison names the transaction). The call SHALL be `conflict`, and `details.refused` SHALL have place, both ids and reason of each such pair.

#### Scenario: Other source and other account
- **WHEN** the owner confirms a pair with a transaction of another chat, and in another call one with a transaction of another account of the same chat
- **THEN** the reasons are `wrong_source` and `wrong_account`, and nothing is stored

#### Scenario: Other amount
- **WHEN** the owner confirms a pair whose original amounts are 3,495.00 THB and 3,485.00 THB
- **THEN** the answer is `conflict` with `amount_differs`, and nothing is stored

#### Scenario: Decided transactions
- **WHEN** confirmed pairs name a hidden addition, a transaction marked as a duplicate, and a checked one with a pending correction
- **THEN** the call is `conflict` with `hidden`, `marked_duplicate` and `correction_pending`, each at its place

### Requirement: Refused settlements
A `set_settlement` without `adopt_original` SHALL refuse the whole call as other adjustments do, whoever confirms, in the first list that fits: `stale`; `under_investigation`; `not_linked`, when `link_id` is not the active link of the transaction; `hidden`; `marked_duplicate`; `no_change`, at the billed amount already; `not_settleable`, with `because`; `blocked`, with `draft`, `overlap` or `correction_pending` in `blocked_by`.

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction, and the owner confirms the settlement
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: One of two
- **WHEN** a call settles a purchase that fits and one whose `expected_revision` is stale
- **THEN** the answer is `conflict` with the second in `details.stale`, and neither is settled

#### Scenario: Settled already
- **WHEN** a settled purchase is to be settled again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Refused adoptions
With `adopt_original`, `set_settlement` SHALL refuse the call in the first list that fits: `stale`; `under_investigation`; `not_linked`; `hidden`; `marked_duplicate`; `no_change`, when the row shows the adopted original at its billed amount; `not_adoptable`, `because` `direction_differs`, `added_from_statement`, `corrected_amount`, `payment_foreign` or `original_not_foreign`; `paired`, for a side of a refund pair; `blocked`, as for any. The owner's yes SHALL pass the gaps of the evidence.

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

### Requirement: Moves that do not fit
A move that does not fit SHALL be named in `details.refused` with `field`, `link_id`, `entry_id`, `transaction_id` and the first `reason` that holds of `under_investigation`, `entry_linked`, `other_kind` (a link to an informational entry, or a reference to a posted one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` and `amount_differs`. Another billed amount alone SHALL be no refusal. An adopted transaction follows "Adoption after a replacement".

#### Scenario: Other original amount
- **WHEN** a link of 3,485.00 THB is to move to an entry of 3,495.00 THB
- **THEN** the answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Other billed amount
- **WHEN** a purchase of 10.00 USD is linked and the corrected entry has the same original amount and another billed one
- **THEN** the link can be moved, the amounts of a transaction that was not settled stay, and the comparison shows the difference and offers `settle`

#### Scenario: Two moves to one entry
- **WHEN** a decision names an entry that a kept link has
- **THEN** the answer is `conflict` with `entry_linked`

### Requirement: Reasons of a link
These SHALL follow in `automatic.blocked_by`, in this order: `unread_messages`, `failed_read`, `deferred_read` and `near_cutoff`, as they block a settlement; `evidence_changed`; `correction_pending`; `hidden`; `marked_duplicate`; `settlement_reversed`, when the owner took the settlement of the link back; `original_differs`, when the payment does not show the original amount and currency of its entry; and `under_investigation`, when the payment or the entry of a link that is billed anew is.

#### Scenario: Each reason of a changed link
- **WHEN** the payment of a purchase that is billed anew, each in a case of its own, has unread or failed messages of its days, a message day at the end of the period, a pending correction, is hidden, is a marked duplicate, had its settlement taken back by the owner, or says only baht and has no adopted original
- **THEN** each review has the reason of that case alone, an automatic activation changes nothing, and the review by the owner works as before

#### Scenario: Message that waits for a new read
- **WHEN** the fetch of the review stops before a message of the days of such a payment is read again
- **THEN** the review has `unread_messages` and `deferred_read`

### Requirement: Adding entries of a statement
`add_transactions` SHALL take, in place of `transactions`, `statement_id`, `comparison_token` and `entries`, 1 to 100 objects with an `entry_id` of the current version, optionally `date`, and `owner_confirmed` with `reason`, and store one transaction with an active link for each, all or none, in the order of the call. It SHALL fetch before the write, as `link` does, and ask no rate. Its facts SHALL come from the saved statement only. Each row SHALL get one change entry `new` and one trace entry.

#### Scenario: Missing postings of a bill
- **WHEN** an open statement has two equal purchases, a fee and a credit that the ledger does not have, and one call names these four entries with the token of a comparison of now
- **THEN** the ledger has four transactions more, two of them equal with different ids, each row has its entry in `statement_links`, outcome is higher by the two purchases and the fee and income by the credit, and a new comparison has all four entries as `prior_decision` with the reason `linked`

#### Scenario: Nothing but entries
- **WHEN** the bill prints an opening balance, a closing balance and a total
- **THEN** no call can name them, since only an entry has an `entry_id`, and none is in the ledger after the import

#### Scenario: One of two equal purchases is there
- **WHEN** a bill has two equal purchases, the ledger has the alert of one, linked to the first entry, and the second entry is added
- **THEN** the ledger has two transactions, one of each entry

### Requirement: Entries that cannot be added
Without `owner_confirmed`, an entry whose `automatic_action` is not an allowed `add` SHALL NOT be added. A call with an entry that cannot be added SHALL be `conflict` and store nothing, and `details.refused` SHALL name each with `field`, `entry_id` and the first `reason` that holds of `under_investigation` (of the entry or a candidate), `entry_linked`, `added_before`, `not_addable`, `date_missing`, `date_printed` and `date_outside`; `not_addable` with `result`, `reasons` and `blocked_by`.

#### Scenario: Possible duplicate
- **WHEN** one of three entries has a candidate in the ledger, so that it is `ambiguous`
- **THEN** the call is `conflict`, `details.refused` names this entry only, with `not_addable` and `result: "ambiguous"`, and no transaction, link, change or trace entry is stored

#### Scenario: Draft and overlap
- **WHEN** an absent entry belongs to a draft, or to a statement that overlaps another one
- **THEN** the call is `conflict` with `blocked_by` holding `draft` or `overlap`, and nothing is stored

#### Scenario: Decided before
- **WHEN** an entry was added, and its link was taken back
- **THEN** a call that names it is `conflict` with `result: "prior_decision"` and the reason `pairing_rejected`, and the ledger has one transaction of it

#### Scenario: Failed fetch
- **WHEN** LINE cannot be reached when a call for a LINE account comes
- **THEN** the call is `conflict` and nothing is stored

#### Scenario: Candidate under investigation
- **WHEN** an entry with a candidate under investigation is sent, without and with `owner_confirmed`
- **THEN** both are `conflict` with `under_investigation` and the `investigation_id`

### Requirement: Row of an added entry
The transaction SHALL have the origin `statement`, the revision 1 (2 if confirmed), the card of the section or the account of a section without one, the description as merchant code, the direction of the entry, the original amount and currency when printed and else the billed ones, and the billed amount as `base_amount` without a rate, also when the original currency is the base currency. Its day SHALL be the printed purchase day, with the instant of a printed time and else `occurred_at: null`.

#### Scenario: Purchase in another currency
- **WHEN** an entry of 10.00 USD billed at 349.50 THB is added while no rate is known
- **THEN** its row has `amount: "10.00"`, `currency: "USD"`, `base_amount: "349.50"`, `rate: null` and `converted: false`, no rate was asked for, and a refresh when a rate is known changes nothing

#### Scenario: Original amount in the base currency
- **WHEN** an entry has the original amount 100.00 THB and is billed 103.00 THB
- **THEN** its row has the amount 100.00 THB and `base_amount: "103.00"`

#### Scenario: Day and time
- **WHEN** one entry prints 10 December 23:55 and was posted on 12 December, and another prints only 10 December
- **THEN** both rows have the day 10 December, the first with that instant in the timezone of the source and the second with `occurred_at: null`

#### Scenario: Categorisation
- **WHEN** the description of an entry matches a merchant with one category, that of another no merchant
- **THEN** the first row is `auto` in this category and the second `unidentified`, both can be answered, tagged and commented, and they are on the review list by the rules of every transaction

### Requirement: Invalid additions from a statement
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: `transactions` together with `statement_id`, `comparison_token` or `entries`; only some of these three; an empty list or more than 100 entries; an unknown field; an entry named twice; a `date` that is no day; `owner_confirmed` without a `reason` or a `reason` without it; and a `reason` that is empty, over 500 characters or holds a full card number.

#### Scenario: Both forms
- **WHEN** a call has `transactions` and `statement_id`
- **THEN** the answer is `invalid_argument` with `details.field: "transactions"`

#### Scenario: Facts beside an entry
- **WHEN** an element of `entries` has an `amount`
- **THEN** the answer is `invalid_argument` with `details.field: "entries[0].amount"`

#### Scenario: Yes without a reason
- **WHEN** an element of `entries` has `owner_confirmed: true` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "entries[0].reason"`

### Requirement: Late alert of an added purchase
A transaction of origin `statement` and one of `line` SHALL name each other in `possible_duplicates` with one source and direction, no different card or account, the corrected, else own, day of the alert within one day of the purchase, and the same currency and amount, or a `base_amount` of the alert that is missing or within a tenth of the other and no two different merchants. Neither SHALL be hidden, marked or told apart by a confirmed addition. It SHALL change no total nor end with an answer.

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

### Requirement: Review and totals filters
The state `open` SHALL match all not `checked`. `needs_review: true` SHALL match unmarked open ones dated from their source's `review_from`, or found by a re-request, any with an open late alert, and any, hidden or not, with a correction, changed evidence or an open investigation. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one, an internal transfer and a cancelled refund pair. With `false` both SHALL match the others that `marked_duplicate` and `hidden` leave.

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
- **WHEN** a checked transaction dated before its source's `review_from` gets changed evidence, hidden or not
- **THEN** `needs_review: true` returns it and `needs_review: false` does not

#### Scenario: Investigation
- **WHEN** a checked transaction dated before its source's `review_from` is put under investigation and resolved
- **THEN** `needs_review: true` returns it until the outcome and not after it

### Requirement: Finding hidden transactions
Without the filter field `hidden`, lists, `unvalued`, figures and filters of `tags` SHALL leave hidden transactions out, whatever the other fields, except those with a pending correction, changed evidence or an open investigation under `needs_review: true` and those named in `transaction_ids`. `hidden: true` SHALL match only hidden ones, marked duplicates among them included unless `marked_duplicate` is given, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Asked for
- **WHEN** a transaction is hidden
- **THEN** the lists without a filter, with its state, its account, `counts_in_totals: false`, `changed_since` or `hidden: false` do not return it, and `hidden: true` and `transaction_ids` with its id do, with `hidden: true`, `needs_review: false` and `counts_in_totals: false` in its row

#### Scenario: Hidden marked duplicate
- **WHEN** a hidden transaction is also marked as a duplicate
- **THEN** `hidden: true` returns it, and `marked_duplicate: true` returns it only together with `hidden: true`

#### Scenario: Page that the owner saw
- **WHEN** an `auto` row of a page is hidden after the page was read, and the token of the page is sent
- **THEN** the answer is `conflict` and names the token as stale

#### Scenario: Hidden alert in review
- **WHEN** a hidden alert has changed evidence
- **THEN** `needs_review: true` returns it, and the lists without a filter, with `evidence_changed: true` alone and with `needs_review: true` and `hidden: false` do not

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except those with a pending correction, changed evidence or an open investigation under `needs_review: true`, those named in `transaction_ids`, and those that `hidden: true` finds. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, after the owner rejected the correction only its mark is left and `needs_review: true` does not return it, and after the owner accepted it the row has `evidence_changed: true` and is returned until the evidence is accepted or the mark is taken off

#### Scenario: Changed evidence
- **WHEN** an unchecked linked transaction is marked as a duplicate and its message is then read with another amount
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `evidence_changed: true`, and the list without a filter does not

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `link`, `unlink`, `list`, `get`, `delete`, `stage`, `activate`, `discard`, `confirm_overlap`, `investigate` and `resolve`. Any other action, such as adding, settling or closing, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `add` or `replace`
- **THEN** the answer is `invalid_argument` and names the fourteen actions

#### Scenario: Closing
- **WHEN** `reconcile_transactions` is called with the action `close` or `reopen`
- **THEN** the answer is `invalid_argument`

### Requirement: Transaction row
A row SHALL have id, source, `overrides`, `evidence_changed`, origin, revision, hidden, `statement_links`, date, instant, first seen, amount, currency, direction, money fields, `settlement`, `corrected`, `investigation`, merchant code, account identifier, `account` and `card` (`{ id, name }`), state, `merchant`, `category`, `suggested_categories`, `reversal`, `refunded`, `refund_pair`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of`, `possible_duplicates` and `correction`.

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
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `settlement: null`, `corrected: null`, `investigation: null`, `evidence_changed: false` and `hidden: false`

#### Scenario: Row without a refund pair
- **WHEN** a transaction is in no refund pair
- **THEN** its row has `refund_pair: null`

### Requirement: Revision of a transaction
The `revision` SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, investigation step, assignment, correction, revert, settlement or its undoing, accepted evidence, refund pairing or its undoing, and deletion of its linked statement. The link that comes with an addition SHALL not raise it, a confirmed one SHALL. Answers, tags, comments, duplicate marks by themselves and merchant writes SHALL not.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Adjustment history
Each adjustment SHALL be kept with its operation, the actor, `owner` but for certain links, settlements and investigations, the reason, the evidence, the time, the revision after it, and the values that it is about, before and after. `list_transactions` SHALL return them as `adjustment_history` of each row, oldest first, when `include_adjustment_history` is true, and SHALL leave the field out otherwise. An adjustment SHALL write nothing to the change log and the trace.

#### Scenario: History of a restored row
- **WHEN** a transaction is hidden and restored, each with a reason and evidence, and listed with `include_adjustment_history: true` after a restart
- **THEN** its history has a `hide` with `old_values: { "hidden": false }` and `new_values: { "hidden": true }` and a `restore` with the opposite, each with actor, reason, evidence, time and revision

#### Scenario: Row that was never adjusted
- **WHEN** a transaction of a bank message is listed with `include_adjustment_history: true`
- **THEN** its row has `adjustment_history: []`

### Requirement: Changed pages
A call SHALL be `conflict`, storing nothing, when the `auto` rows of an acknowledged page are not those shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, what lies under a settlement or correction, merchant, category, a mark, changed evidence, an investigation, the hidden flag or `duplicate_of`. `details.stale_tokens` SHALL name exactly these, as `{ field, ack_token }`. A page whose filter name is gone SHALL be stale too.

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

#### Scenario: Investigated after the page
- **WHEN** an `auto` row of a page was shown and is then put under investigation, or its investigation is resolved
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token of a page without an investigation
- **WHEN** a page without a row under investigation was read before the upgrade to step 25, and nothing changed since
- **THEN** its token is accepted

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, step 23 creates `ledger_message_evidence` and extends `ledger_decided_evidence`, step 24 extends `ledger_transactions`, step 25 creates `ledger_investigations` and `ledger_distinct_payments` and extends `ledger_statement_matches`, `ledger_schema_steps` records all twenty-five steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 25 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 25 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 25 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 25 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 25 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 25 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 25 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 25 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 25 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 25 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 25 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 25 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 25 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 25 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 25 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 25 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 25 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 25 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 25 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 to 25 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only steps 22 to 25 run, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

#### Scenario: Database at step 22
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 22 with a linked, an assigned and a hidden added transaction, a marked alert and a marked added one
- **THEN** only steps 23 to 25 run, a copy `bank.db.before-step-23` with twenty-two steps exists, only the marked alert has a remembered message, no evidence counts as accepted, no transaction has changed evidence that had none, and the values and totals of all rows are unchanged

#### Scenario: Database at step 23
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 23 with a linked, a settled, an adopted and an assigned transaction, a hidden and a marked alert, an added row, one without a rate and one that kept the day of a deleted statement
- **THEN** only steps 24 and 25 run, a copy `bank.db.before-step-24` with twenty-three steps exists, no transaction has a correction, and the values, links, history and totals of all rows are unchanged

#### Scenario: Database at step 24
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 24 with a linked, an added, a corrected, a hidden and a settled transaction, a rejected pairing of an alert and one of an added payment
- **THEN** only step 25 runs, a copy `bank.db.before-step-25` with twenty-four steps exists, there is no investigation, only the pairs of added payments count as added, and the values, links, history and totals of all rows are unchanged

### Requirement: Hidden transactions
`adjust_transactions` SHALL take `adjustments`, 1 to 100 entries with `transaction_id`, `expected_revision`, `operation`, `reason` and `evidence`, and an `idempotency_key`, all required, and store all entries or none. `hide` SHALL hide a transaction of any origin and `restore` show it again; but for the revision and "Investigation opened again" nothing else of its row SHALL change. The answer SHALL be `adjusted`, the `transaction_id`, `revision` and `hidden` of each, in the order of the entries.

#### Scenario: Hide and restore
- **WHEN** an added transaction with a category, a tag and a comment is hidden and then restored
- **THEN** while it is hidden the default list, `needs_review: true`, `state: "open"`, `ledger_status` and every total are as if it did not exist, and afterwards its row differs from the first one only in its revision, which is higher by two, and all totals are as before

#### Scenario: Transaction with a comment
- **WHEN** a commented transaction is hidden with an `idempotency_key`
- **THEN** neither the answer nor the record of the key holds the comment, and the comment is on the row after a restore

#### Scenario: Several at once
- **WHEN** one call hides one transaction and restores another
- **THEN** both are stored, and `adjusted` has both ids in the order of the entries with their new revisions, `hidden: true` and `hidden: false`

#### Scenario: Alert of a bank message
- **WHEN** a LINE alert with a category, a tag and a comment is hidden and then restored
- **THEN** while it is hidden it is in no default list, review, count, total or late-alert hint and `hidden: true` finds it with its category, tag and comment, and afterwards its row differs from the first one only in its revision, and all totals are as before

#### Scenario: Linked alert
- **WHEN** a linked alert is hidden
- **THEN** its entry is still linked and shows the transaction with `hidden: true`, and the row keeps its link and what lies over it

### Requirement: Duplicate marks
`duplicates` of `classify_transactions` SHALL be a list of entries with a `transaction_id` and a `duplicate_of`. The id of another transaction of the owner that is not hidden, flagged or not, SHALL mark the first as a duplicate of it or point a marked one to it; `null` SHALL take the mark off. But for "Investigation opened again", a mark SHALL change nothing else of either, and write one trace entry set by `owner` and nothing to the change log. The server SHALL mark nothing by itself.

#### Scenario: Marked and unmarked
- **WHEN** an open transaction dated after `review_from` is marked as a duplicate of another one, and unmarked later
- **THEN** while marked it has the same state and category, `counts_in_totals: false` and `needs_review: false`, the row of the other one is unchanged but for a hint about the marked one, and after the second call its row is as it was before the first and needs review again

#### Scenario: Checked transaction
- **WHEN** a checked transaction that counts is marked and unmarked
- **THEN** it is `checked` with its category throughout, and the figures are the same before and after

### Requirement: After a deletion
A deletion SHALL change no figure, and of transactions only the links, history and revision of linked ones and the ids of the bill in an investigation, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement with a link that was made by the agent, and without an addition, is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted

### Requirement: Retry keys of statement writes
A `save`, a `stage`, a `discard`, a `confirm_overlap`, a `link`, an `unlink`, an `investigate`, a `resolve`, a confirming `activate` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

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

#### Scenario: Retried switch
- **WHEN** a confirming `activate` is sent twice with the same `idempotency_key` and arguments, and a moved link was taken back in between
- **THEN** both answers are identical, the second call fetches nothing, and the link stays taken back

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `stage`, `discard`, `confirm_overlap`, `link`, `unlink`, `investigate`, `resolve`, the confirming call of `activate`, automatic or not, and both calls of `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list`, `get` and the first call of `activate` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

#### Scenario: Replacement with the guard off
- **WHEN** a ledger with a staged version, a confirmed overlap and a reference is opened with the guard `off`
- **THEN** `stage`, `discard`, `confirm_overlap` and a confirming `activate`, automatic or not, are refused with `writes_disabled` and change nothing, and `preview`, `compare`, `list`, `get` and the first call of `activate` show the staged version, the confirmation and the reference as before

### Requirement: Reconciliation filters
The filter fields `has_statement_link`, `evidence_changed`, `has_override` and `under_investigation` SHALL be booleans that match exactly the transactions with and without a link, changed evidence, a purchase date, correction, assignment or settlement, and an open investigation. `statements` SHALL match the transactions linked to an entry of any statement it names; an id that the owner does not have SHALL be `not_found` with `details.field: "filter.statements"`, before any fetch.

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

### Requirement: Stale activation
The `confirm_token` SHALL cover the statement with its revision, the staged version, every link and reference with its transaction, the rejected pairings, the open investigations of its entries and linked transactions, and the overlaps with their revisions and confirmations. A confirming `activate` SHALL fetch new messages first and work the review out again in the transaction of the switch; with another token it SHALL be `conflict` with `stale_token`.

#### Scenario: Link after the review
- **WHEN** an entry of the version in force is linked, or a linked transaction changes, after the review
- **THEN** the call is `conflict` with `stale_token`, and the previous version stays in force with that link

#### Scenario: Two agents
- **WHEN** two confirming calls with different keys carry the same token
- **THEN** the first switches, and the second is `conflict` with the `current_revision`

#### Scenario: Staged anew
- **WHEN** another version is staged after the review
- **THEN** the call is `conflict` with the `current_revision`, and nothing switches

#### Scenario: Investigated after the review
- **WHEN** a linked transaction is put under investigation after the review
- **THEN** the call is `conflict` with `stale_token`

### Requirement: Messages that block an action
A message of the source from the days of the search that could not be read SHALL block every action of an entry, as `failed_read` or `deferred_read`; so SHALL days with messages that the last refresh did not reach, as `unread_messages`. A failed or deferred message of a paired or linked transaction SHALL block its `link`, `settle` or `investigate`, whenever it was sent. The entry SHALL show these messages with their text, shortened as every raw text.

#### Scenario: Template fails on a message
- **WHEN** a template timed out on a message two days before an entry without a candidate
- **THEN** `add` is not allowed, blocked by `failed_read`, and the entry shows the message

#### Scenario: Reading put off
- **WHEN** a message of the days of the search is still to be read again after a template changed, and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `deferred_read`

#### Scenario: Reading of the pair's own alert is due again
- **WHEN** an entry is matched with a transaction whose message failed when it was read again
- **THEN** `link` is not allowed, blocked by `failed_read`

### Requirement: Boundary and gaps of a settlement
For a `settle`, and an `investigate` of a linked transaction, `near_cutoff` SHALL be judged by the corrected day, else the one that the message or the addition gives, not by the one that the link laid over it. `gaps` SHALL NOT list `correction_pending`, `original_in_base`, `original_missing`, `original_unconfirmed` and `settlement_reversed`.

#### Scenario: Alert of the last day
- **WHEN** the owner confirmed the link of an entry of 24 December with an alert of 25 December, and the period ends on 25 December
- **THEN** `settle` is not allowed, blocked by `near_cutoff`
