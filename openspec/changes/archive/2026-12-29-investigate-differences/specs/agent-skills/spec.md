## ADDED Requirements

### Requirement: Investigating a differing amount in a conversation
The skill `save-statement` SHALL tell the agent to open an investigation, without asking, for each entry whose `automatic_action` is an allowed `investigate`, with a reason and evidence that name both amounts, and to ask the owner first for any other. It SHALL then show both records and ask what happened. It SHALL say that the pair cannot be linked, settled or added until the outcome, and SHALL show executable calls of `investigate` and `resolve`.

#### Scenario: Bill and message differ
- **WHEN** a comparison has an entry `amount_difference` with an allowed `investigate`
- **THEN** the agent opens the investigation, shows the message and the entry with both amounts, and asks

#### Scenario: Offer is blocked
- **WHEN** the offer is blocked by `failed_read`
- **THEN** the agent names the gap, and opens the investigation only after the yes of the owner

#### Scenario: Alert that no bill has
- **WHEN** the owner doubts the amount of an alert that no bill names
- **THEN** the agent opens an investigation without an entry with `owner_confirmed: true`

#### Scenario: Other currencies
- **WHEN** the bill and the message have different currencies
- **THEN** the agent opens no investigation, shows both and asks the owner

### Requirement: Outcomes of an investigation in a conversation
The skill `save-statement` SHALL name for each outcome the step that comes first: `corrected` after `correct`, `hidden` after `hide`, `duplicate` after the duplicate mark, `different_payments` after an unlink where there is a link, and `confirmed` when the payment stands as it is shown. It SHALL tell the agent to resolve only with what the owner said, then to compare again and link the pair or add the entry, and on `not_resolved` to say what is missing.

#### Scenario: Bill is right
- **WHEN** the owner says that the amount of the bill was paid
- **THEN** the agent corrects the payment, resolves as `corrected`, compares and links the pair

#### Scenario: Message is right
- **WHEN** the owner says that the amount of the message was paid and the bill is wrong
- **THEN** the agent does not resolve as `confirmed`, says that the bank has to correct its bill, and leaves the investigation open

#### Scenario: Two payments
- **WHEN** the owner says that the entry and the message are two payments
- **THEN** the agent resolves as `different_payments`, and offers to add the entry at the word of the owner

#### Scenario: Owner does not know
- **WHEN** the owner cannot say what happened
- **THEN** the agent resolves nothing and reports the open investigation

#### Scenario: Step taken back
- **WHEN** a restore, a revert or a mark taken off opens an investigation again
- **THEN** the agent says so and asks for the outcome anew

#### Scenario: Message changed after the link
- **WHEN** the owner confirms the corrected amount of a linked payment whose message says another amount
- **THEN** the agent resolves as `confirmed`, and sends `accept_evidence` so that no new investigation is offered

### Requirement: Adding an entry at the word of the owner
The skill `save-statement` SHALL tell the agent, for an entry that is not added by itself, to show its candidates and the counts of unparsed, failed and deferred messages in `gaps`, to ask whether none of the payments in the ledger is this posting, and only after a yes to send the entry with `owner_confirmed: true` and the reason of the owner. It SHALL name what no yes passes, and SHALL show an executable call.

#### Scenario: Ambiguous entry
- **WHEN** an entry is `ambiguous` with two alerts, and the owner says that it is neither
- **THEN** the agent adds it with the reason, and says that the period now counts it beside the two

#### Scenario: Unsure owner
- **WHEN** the owner is not sure
- **THEN** the agent adds nothing and reports the entry as open

#### Scenario: Added before
- **WHEN** the answer is `added_before`
- **THEN** the agent shows the named payment, and links or hides it as the owner says, and sends the addition only after a hiding

#### Scenario: Messages are unread
- **WHEN** the answer is `not_addable` with `unread_messages`
- **THEN** the agent fetches the rest and compares again, and does not repeat the call as it is

## MODIFIED Requirements

### Requirement: Evidence of an amount conflict
The skill `save-statement` SHALL tell the agent to compare with `include_raw_text`, to show the original bank message beside the entry of the bill with both amounts for every `amount_difference`, to ask the owner, and to link, add, hide or correct nothing of this pair by itself; it opens only the investigation. What the owner decides SHALL be done as "Outcomes of an investigation in a conversation" says.

#### Scenario: Other original amount
- **WHEN** the bank message says 120.00 and the bill 125.00 for one purchase
- **THEN** the agent shows the text of the message and the entry, asks, and changes the amount of neither

### Requirement: Correcting an amount conflict
The skill `save-statement` SHALL tell the agent, when the owner says after seeing both records that the amount or day of a payment is wrong and the bill is right, to correct it with `correct`, then to resolve an open investigation, compare again, link the pair, and tell the total before and after. Without a yes it SHALL correct nothing. It SHALL say that a linked payment is unlinked first and how a correction is taken back, and SHALL show executable calls of `correct`, `compare` and `link`.

#### Scenario: Bill is right
- **WHEN** the message says 120.00, the bill 125.00, and the owner says that 125.00 was paid
- **THEN** the agent corrects the payment to 125.00, resolves the investigation as `corrected`, compares, links the pair, and says that the period now counts 5.00 more

#### Scenario: Owner does not know
- **WHEN** the owner cannot say which amount is right
- **THEN** the agent corrects and links nothing, and reports the investigation as open

#### Scenario: Taken back
- **WHEN** the owner says later that the correction was wrong
- **THEN** the agent reverts it, after an unlink when the payment is linked, and says that the investigation is open again

### Requirement: Adding missing postings
The skill `save-statement` SHALL tell the agent to link first, compare again, and then add every entry whose `add` is allowed without asking, at most 100 in a call and with a new comparison before each call; to add another only as "Adding an entry at the word of the owner" says; and to say what was added, with day, description and amount, and which rows still need a category. It SHALL show an executable call of `add_transactions` with entries.

#### Scenario: Certain and uncertain entries
- **WHEN** a comparison has two entries with an allowed `add`, one blocked by `overlap` and one `ambiguous`
- **THEN** the agent adds the two in one call, and tells the owner about the other two with the reason and adds neither without a yes

#### Scenario: Entry without a purchase day
- **WHEN** an entry with an allowed `add` prints only a posting day
- **THEN** the agent asks the owner for the day of the purchase and does not take the posting day

#### Scenario: Answer was lost
- **WHEN** the agent does not know whether an addition arrived
- **THEN** it sends the same call again, and the ledger has each posting once

### Requirement: Work left for later
The skill `save-statement` SHALL tell the agent that only closing a statement is left for later, to offer no other way round it, and never to call a statement closed or reconciled.

#### Scenario: Everything is linked
- **WHEN** all entries are linked and every difference is zero
- **THEN** the agent says so, and does not say that the statement is closed

#### Scenario: Foreign purchase settled at another value
- **WHEN** a linked purchase of USD 100 has 3,485.00 in the ledger and 3,495.00 on the bill, which prints USD 100
- **THEN** the agent settles it as "Settling linked purchases" says, and does not report it as left for later

#### Scenario: Baht message of a foreign purchase
- **WHEN** a linked purchase has 3,485.00 THB in its message, and the bill prints USD 100 billed at 3,495.00 THB
- **THEN** the agent asks as "Asking before an original is adopted" says, and does not report it as left for later

### Requirement: Report of what is left
The skill `save-statement` SHALL tell the agent to end a review with a report from the last comparison: the statement with its revision, the `counts`, the difference between the bill and the linked payments for each card and the whole, each open entry or payment with its reason, each open investigation, each linked entry whose payment is hidden, each alert hidden in this review, and each difference of a value that is left, also one of a linked entry, with the reason why it is not settled.

#### Scenario: Blocked addition
- **WHEN** the last comparison has one entry whose `add` is blocked by `unparsed_message`
- **THEN** the report names its day, description and amount with this reason, and the difference that it leaves

#### Scenario: Open investigation
- **WHEN** an investigation of the bill, or one of an alert of its period, is open at the end
- **THEN** the report names it with its reason, both amounts and that the pair waits for the owner

### Requirement: Limits of a comparison
The skill `save-statement` SHALL say that a comparison changes nothing, that only entries whose `add` is allowed are added from the bill without the yes of the owner, and that an entry that is not clear is never settled by guessing.

#### Scenario: Missing purchase
- **WHEN** the comparison has one entry `statement_only` and the owner asks what is missing
- **THEN** the agent names its day, description and amount, says that spending does not have it, and why when its `add` is not allowed

#### Scenario: Two equal purchases
- **WHEN** two equal entries are `ambiguous`
- **THEN** the agent shows both and their candidates, and does not say which belongs to which

### Requirement: Questions of the review
The skill `daily-report` SHALL tell the agent to ask only about the rows without a category, the proposed corrections with their old and new values, the possible duplicates, the rows with changed evidence and the rows under investigation, and to ask for one yes to all other rows.

#### Scenario: List with open rows
- **WHEN** the list has rows with a category, one without and a proposed correction
- **THEN** the agent asks about the row without a category, about the correction, and with one question about all other rows

#### Scenario: Every row has a category
- **WHEN** every row that needs review has a category and none has a correction, a possible duplicate, changed evidence or an investigation
- **THEN** the agent shows the list and the summary and asks for one yes, and nothing else

#### Scenario: Possible duplicate
- **WHEN** a row has `possible_duplicates`
- **THEN** the agent shows all of these rows, asks whether they are one payment and which one stays, and marks none without an answer

#### Scenario: Changed evidence
- **WHEN** a row that is neither hidden nor marked, has no `corrected`, and has a link, an assignment or a day of a deleted statement has `evidence_changed: true`
- **THEN** the agent says that its bank message no longer fits the bill or account it was tied to, shows what the row and its message say, asks whether the tie is still right, and after a no, after the one write of the report and before the final list, takes the link back as `save-statement` says, or without a link reverts it

#### Scenario: Changed evidence that the owner accepts
- **WHEN** the owner says that the tie of such a row without `corrected` is still right
- **THEN** the agent takes back and reverts nothing, and sends `accept_evidence` after the one write of the report and before the final list, so that the row no longer needs review for its message

#### Scenario: Changed evidence of a marked duplicate
- **WHEN** a row with a `duplicate_of` and no `corrected` has `evidence_changed: true`
- **THEN** the agent shows both rows with what the message says now, asks whether they are still one payment and, when the row is linked or assigned too, whether that tie is still right, and sends `accept_evidence` only after a yes to all of it, or undoes what no longer holds

#### Scenario: Changed evidence of a correction
- **WHEN** a row whose `corrected` is not `null` has `evidence_changed: true`, alone or beside a link, an assignment, a hiding or a mark
- **THEN** the agent shows the corrected values, the earlier ones and what the message says now, asks whether the correction still holds and whether each of the others does, and sends `accept_evidence` only after a yes to all of it

#### Scenario: Correction that no longer holds
- **WHEN** the owner says that the correction of such a row is wrong
- **THEN** the agent first undoes the link, settlement, hiding, mark or refund pair under which `correct` is refused, then sends another `correct` with the right values, or a `revert` when neither the correction nor an assignment or a day of a deleted statement is to stay, offers to bring back what is still right, and then sends `accept_evidence` for what the owner confirmed when the row still has `evidence_changed: true`

#### Scenario: Tie that no longer holds under a right correction
- **WHEN** the owner says that the correction of such a row is right and its link, hiding or mark is wrong
- **THEN** the agent undoes only that, and then sends `accept_evidence` for the confirmed correction when the row still has `evidence_changed: true`

#### Scenario: Wrong assignment under a right correction
- **WHEN** the owner says that the correction of such a row is right and its assignment or day of a deleted statement is wrong
- **THEN** the agent says that `revert` takes the correction away too, undoes first a link, a hiding, a mark or a pair, reverts, sends `correct` again with the same values, and offers to bring back what is still right

#### Scenario: Row under investigation
- **WHEN** a row has an `investigation`
- **THEN** the agent shows its reason, evidence and amount, asks what happened, and goes on as `save-statement` says after the one write of the report and before the final list; without an answer the row stays on the review list
