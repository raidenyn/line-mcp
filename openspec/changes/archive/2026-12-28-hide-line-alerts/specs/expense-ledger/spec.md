## ADDED Requirements

### Requirement: Hiding only by the owner
Only the operation `hide` SHALL hide a transaction, with the actor `owner`. No read, automatic action, addition, link or activation SHALL hide one, and no comparison SHALL offer it as an action.

#### Scenario: Alert without an entry
- **WHEN** a bill is compared and an alert of its period has no entry
- **THEN** the alert is `ledger_only`, it still counts, and its item has no action that hides it

### Requirement: Possible duplicates of a hidden transaction
While a transaction is hidden, no other one SHALL name it in `possible_duplicates`. The hidden one SHALL still name the copies of its message that are shown.

#### Scenario: One of two copies hidden
- **WHEN** one of two transactions that name each other is hidden, and restored later
- **THEN** the other one has `possible_duplicates: []` while it is hidden, and names it again afterwards

### Requirement: Message of a hidden alert
Hiding a transaction of a bank message SHALL remember the amount, currency, direction, day and account identifier of the message and the account or card that it names. While the message says another of these, the row SHALL have `evidence_changed: true`. The same identifier, or another one of the same account or card, SHALL NOT count as another one. No read, template change, rate or requested range SHALL show the row again. `restore` SHALL forget what was remembered.

#### Scenario: Read again without a change
- **WHEN** a hidden alert is read again unchanged, its template changes only its merchant code, its rate arrives and its range is requested again
- **THEN** it is still hidden with `evidence_changed: false`, and it is in no list, count or total

#### Scenario: Other amount, currency, direction, day or account
- **WHEN** the message of an unchecked hidden alert then says another amount, currency, direction, day or account, each in a case of its own
- **THEN** the row has `hidden: true`, `evidence_changed: true`, `needs_review: true` and `counts_in_totals: false`, the filter `needs_review: true` finds it without `hidden`, and every total is as before

#### Scenario: Old text again
- **WHEN** the message of such a row says again what it said at the hiding
- **THEN** the row has `evidence_changed: false` and `needs_review: true` does not find it

#### Scenario: Restored
- **WHEN** a hidden alert with changed evidence is restored
- **THEN** its row has `evidence_changed: false`, shows what the message says now, and counts

#### Scenario: Checked alert
- **WHEN** the message of a checked hidden alert is read with another amount, and the owner accepts the correction
- **THEN** `needs_review: true` finds it with its pending `correction` and `evidence_changed: false` before, and with `evidence_changed: true` afterwards, until the evidence is accepted or the row restored

#### Scenario: Identifier that becomes a card
- **WHEN** an alert with an unknown account identifier is hidden, and a card gets this identifier later
- **THEN** the row has `evidence_changed: false`

#### Scenario: In review before
- **WHEN** a linked alert with changed evidence is hidden
- **THEN** `needs_review: true` still finds it, until the evidence is accepted

### Requirement: Message of a marked duplicate
A duplicate mark on a transaction of a bank message SHALL remember its message as "Message of a hidden alert" says, with what the message says after the corrections that the same call accepts, and the row SHALL have `evidence_changed: true` while the message says something else. Pointing the mark elsewhere SHALL remember the present message, sending the same mark again SHALL change nothing, and taking the mark off SHALL forget it.

#### Scenario: Changed message of a duplicate
- **WHEN** the message of an unchecked marked alert says another amount, currency, direction, day or account, each in a case of its own
- **THEN** `needs_review: true` finds the row with its `duplicate_of` and `evidence_changed: true`, until the owner accepts the evidence or takes the mark off

#### Scenario: Mark from before the upgrade
- **WHEN** a ledger with a marked alert is upgraded from step 22, and the message then says another amount
- **THEN** the row has `evidence_changed: false` after the upgrade and `true` after the new read

#### Scenario: Same mark again
- **WHEN** the message of a marked alert changed and the same `duplicate_of` is sent again
- **THEN** `duplicates` counts nothing, and the row still has `evidence_changed: true`

#### Scenario: Correction in the same call
- **WHEN** one call accepts a correction of the amount of a checked alert and marks the alert as a duplicate
- **THEN** the row has `evidence_changed: false`

### Requirement: Accepting changed evidence
The operation `accept_evidence` of `adjust_transactions` SHALL make what the message of a transaction says now the evidence of its link, its assignment, what a deleted statement left, its hiding and its duplicate mark. `evidence_changed` SHALL then be `false`, and a further change SHALL be reported again. It SHALL change no shown value, link, settlement, account, category or total, and SHALL ask no source. The entry of the answer SHALL also have `evidence_changed: false`.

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

### Requirement: Change after an acceptance
After an acceptance, a transaction with a link, or with what one left, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than then, or another day that is also outside the days of the pair, or names neither the accepted account or card nor that of the decision. An identifier that names none SHALL count as another one unless it is the accepted one, as SHALL a missing one. For one that was only assigned the account or card alone SHALL count.

#### Scenario: Assigned alert that loses its identifier
- **WHEN** an alert is assigned to card A, its message then names card B, the owner accepts it, and the message is read again without an identifier
- **THEN** the row has `evidence_changed: true`

#### Scenario: Card of the decision again
- **WHEN** a link ties a transaction to card A over its message, which names card B, the owner accepts it, and the message then names card A
- **THEN** the row has `evidence_changed: false`

### Requirement: Refused acceptances
An `accept_evidence` that does not fit SHALL refuse the whole call with `conflict`, and `details` SHALL name it in the first list that fits: `stale`, with `current_revision`; `correction_pending`; `no_change`, without changed evidence; and for a linked transaction `wrong_account`, `direction_differs` or `amount_differs`, with `link_id`, exactly where a link of this pair with `owner_confirmed` would be refused for this reason now.

#### Scenario: Other original amount or direction
- **WHEN** the message of a linked open transaction says another amount in the same currency, or another direction
- **THEN** the answer is `conflict` with it in `details.amount_differs` or `details.direction_differs`, nothing changed, and after an unlink the row has no changed evidence

#### Scenario: Card by the message alone
- **WHEN** a linked transaction has its card only by its message, and the message now names a card of another account
- **THEN** the answer is `conflict` with it in `details.wrong_account`

#### Scenario: Nothing to accept
- **WHEN** an entry names a transaction without changed evidence, one with a pending correction and one with an older revision
- **THEN** the answer is `conflict` with them in `no_change`, `correction_pending` and `stale`, and none changed

### Requirement: Accepted message in later decisions
An account or card that the owner accepted SHALL stay accepted, so that the same message is not reported again, when the transaction is linked or assigned or its link is moved while the message still names it, when its settlement is confirmed, and when its statement is deleted. A link, move or assignment made over another message SHALL take that message instead, and end the acceptance.

#### Scenario: Moved link
- **WHEN** an alert is assigned to a card and linked, its message then names another card, the owner accepts it, and the link is moved to a corrected entry
- **THEN** the row has `evidence_changed: false`

#### Scenario: Another message at a new link
- **WHEN** an assigned alert whose message named another card was accepted, the message then has an unknown identifier, and the owner confirms a link to an entry of the assigned card
- **THEN** the link takes the present message as its evidence, and the row has `evidence_changed: false`

#### Scenario: Another message at an assignment
- **WHEN** the owner accepted that a linked alert names no account, its statement is deleted, its message then has an unknown identifier, and the owner assigns it to card A
- **THEN** the row belongs to card A and has `evidence_changed: false`

#### Scenario: Confirmed settlement
- **WHEN** the message of a linked purchase that names another card was accepted, and the owner confirms its settlement
- **THEN** the row has `evidence_changed: false`

#### Scenario: Deleted statement
- **WHEN** an assigned alert is linked to an entry with only a posting day, its message names another card, the owner accepts it, and the statement is deleted
- **THEN** the row has its assigned card and `evidence_changed: false`

## MODIFIED Requirements

### Requirement: Hidden transactions
`adjust_transactions` SHALL take `adjustments`, 1 to 100 entries with `transaction_id`, `expected_revision`, `operation`, `reason` and `evidence`, and an `idempotency_key`, all required, and store all entries or none. `hide` SHALL hide a transaction of any origin and `restore` show it again; but for the revision nothing else of its row SHALL change. The answer SHALL be `adjusted`, the `transaction_id`, `revision` and `hidden` of each, in the order of the entries.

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

### Requirement: Finding hidden transactions
Without the filter field `hidden`, lists, `unvalued`, figures and filters of `tags` SHALL leave hidden transactions out, whatever the other fields, except those with a pending correction or changed evidence under `needs_review: true` and those named in `transaction_ids`. `hidden: true` SHALL match only hidden ones, marked duplicates among them included unless `marked_duplicate` is given, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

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

### Requirement: Refused adjustments
A `hide` or `restore` that does not fit the ledger SHALL refuse the whole call with `conflict`, and `details` SHALL name the place and the transaction in the first list that fits: `stale`, another revision than `expected_revision`, with `current_revision`; `no_change`, one that is hidden or shown already; `pointed_to`, a hide of a transaction that others are marked as duplicates of, with their ids in `duplicates`.

#### Scenario: Stale revision
- **WHEN** a transaction was hidden and restored, and a hide comes with the revision from before, beside a valid entry
- **THEN** the answer is `conflict`, `details.stale` has the place, the id and `current_revision: 3`, and neither transaction changed

#### Scenario: Transaction of a bank message
- **WHEN** a hide names a transaction with the origin `line` and its current revision
- **THEN** it is hidden and does not count; with another revision the answer is `conflict` with it in `details.stale`, and no answer has the list `not_added`

#### Scenario: Others are duplicates of it
- **WHEN** a LINE transaction is marked as a duplicate of an added one, and the added one is to be hidden
- **THEN** the answer is `conflict` with the id of the LINE transaction in `details.pointed_to`, and after the mark was taken off the hide is stored

#### Scenario: Hidden already
- **WHEN** a hidden transaction is to be hidden again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`, and its history has one entry

#### Scenario: Alert that others are duplicates of
- **WHEN** an alert is marked as a duplicate of another alert, and the other one is to be hidden beside a valid entry
- **THEN** the answer is `conflict` with the id of the marked one in `details.pointed_to`, and nothing changed

### Requirement: Invalid adjustments
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or unknown field; an operation other than `hide`, `restore`, `assign`, `revert`, `pair_refund`, `unpair_refund`, `set_settlement`, `unset_settlement` and `accept_evidence`; an `expected_revision` that is not an integer of at least 1; a reason or evidence of no or over 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `correct`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows only the nine operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

#### Scenario: Field of another operation
- **WHEN** an `accept_evidence` has an `account_id`, a `link_id` or `owner_confirmed`
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, assignment, revert, settlement or its undoing, accepted evidence, refund pairing or its undoing, and deletion of its linked statement. The link that comes with an addition SHALL not raise it. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Changed evidence
Until an acceptance, a transaction with a link, or what one left, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than at the link or a confirmed settlement, or another day that is also outside the days of a pair of the entry, or has not the account or card of then by message or direct account, or its identifier is that of another record. One that was only assigned SHALL have it while its identifier is that of another record.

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

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except those with a pending correction or changed evidence under `needs_review: true`, those named in `transaction_ids`, and those that `hidden: true` finds. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, after the owner rejected the correction only its mark is left and `needs_review: true` does not return it, and after the owner accepted it the row has `evidence_changed: true` and is returned until the evidence is accepted or the mark is taken off

#### Scenario: Changed evidence
- **WHEN** an unchecked linked transaction is marked as a duplicate and its message is then read with another amount
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `evidence_changed: true`, and the list without a filter does not

### Requirement: Links that need the owner
In an `activate` that is not automatic, a link SHALL be kept without a decision only when its entry is unchanged and its transaction has no changed evidence, that of a hiding or a duplicate mark included. Every other link SHALL need a decision, with the reasons `entry_changed` or `entries_alike`, and `evidence_changed`. A reference SHALL need one only for its entry.

#### Scenario: Message read anew
- **WHEN** the entry of a link is unchanged and a new template reads another amount from the message of its transaction
- **THEN** the link needs the owner with the reason `evidence_changed`

#### Scenario: Accepted message
- **WHEN** the message of a linked transaction says another day, the owner accepts it, and a newer version of the bill is staged with the same entry
- **THEN** the link is kept without a decision

### Requirement: Review and totals filters
The state `open` SHALL match all not `checked`. `needs_review: true` SHALL match the unmarked open ones dated from their source's `review_from`, or found by a re-request, any with an open late alert, and any, hidden or not, with a correction or changed evidence. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one, an internal transfer and a cancelled refund pair, in any state. With `false` both SHALL match the other rows that `marked_duplicate` and `hidden` leave.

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

#### Scenario: Hidden alerts
- **WHEN** one open alert is hidden, one hidden open alert has changed evidence, and one hidden checked alert has a pending correction
- **THEN** `open` counts none of them, `needs_review` counts the last two and `proposed_corrections` the last, and each number is that of the rows of its list

### Requirement: Changed pages
A call SHALL be `conflict` and store nothing when the `auto` transactions of an acknowledged page are not the ones shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, what lies under a settlement, merchant, category, a mark, changed evidence, the hidden flag or `duplicate_of`. `details.stale_tokens` SHALL name every such token and no other, as `{ field, ack_token }`. A filter name that is gone SHALL make a page stale too.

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

#### Scenario: Hidden alert
- **WHEN** the only transaction that fits an entry is a hidden alert of a bank message
- **THEN** the entry is `prior_decision` with the reason `hidden`, the alert is no `ledger_only`, and an automatic addition of the entry is not allowed

### Requirement: Taking a settlement back
The operation `unset_settlement` SHALL take away only the settlement and an adopted original, of a transaction linked or not, with the actor `owner`. The link, the purchase date and the account SHALL stay, and the row SHALL show the value that its message, its addition or a rate gives by then. It SHALL be refused with `stale`, or `no_change` without a settlement. When nothing else lies over a transaction that is not linked, `evidence_changed` SHALL then be false, but for a hiding or a mark.

#### Scenario: Taken back
- **WHEN** a settled purchase with the value 3,485.00 under the settlement is taken back
- **THEN** its row has `base_amount: "3485.00"`, its rate, `settlement: null`, the link and the purchase day, and every total is as before the settlement

#### Scenario: Rate that came late
- **WHEN** a purchase without a value is settled and taken back, once with the rate arriving before and once after the undoing
- **THEN** it has the converted amount and the rate both times

#### Scenario: Nothing to take back
- **WHEN** `unset_settlement` names a transaction without a settlement
- **THEN** the answer is `conflict` with it in `details.no_change`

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

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, step 23 creates `ledger_message_evidence` and extends `ledger_decided_evidence`, `ledger_schema_steps` records all twenty-three steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 23 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 23 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 23 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 23 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 23 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 23 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 23 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 23 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 23 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 23 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 23 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 23 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 23 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 23 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 23 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 23 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 23 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 23 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 23 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 to 23 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only steps 22 and 23 run, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

#### Scenario: Database at step 22
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 22 with a linked, an assigned and a hidden added transaction, a marked alert and a marked added one
- **THEN** only step 23 runs, a copy `bank.db.before-step-23` with twenty-two steps exists, only the marked alert has a remembered message, no evidence counts as accepted, no transaction has changed evidence that had none, and the values and totals of all rows are unchanged
