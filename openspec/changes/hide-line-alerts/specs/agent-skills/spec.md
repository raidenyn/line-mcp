## ADDED Requirements

### Requirement: Hiding an alert that is no payment
The skill `save-statement` SHALL tell the agent to show every alert that the statement does not have, with its day, amount and message text, to say that it may be on the next bill, and that a missing entry alone is no reason to hide it. It SHALL offer to hide one only as no payment, and hide it only after the owner's yes to this alert, and show how to restore it. It SHALL show executable calls of `hide` and `restore`.

#### Scenario: Alert that is no payment
- **WHEN** the owner says that an alert without an entry was a check of the card and no payment
- **THEN** the agent hides it with its current revision, a reason and what the owner said, compares again, and says that it can be restored

#### Scenario: Alert at the end of the period
- **WHEN** an alert of the last days of the period has no entry and the owner says nothing about it
- **THEN** the agent hides nothing and reports the alert as open

### Requirement: Accepting a changed message
The skills `save-statement` and `daily-report` SHALL tell the agent to show, for a row with changed evidence, what its message says now beside what was decided, and to send `accept_evidence` only after the owner said that the decision still holds. When it does not hold, or on a refusal as `wrong_account`, `direction_differs` or `amount_differs`, they SHALL tell it to offer the undoing: unlink, revert, restore or take the mark off. `save-statement` SHALL show an executable call.

#### Scenario: Decision still right
- **WHEN** the owner says that a linked payment whose message names another day is right as it is linked
- **THEN** the agent accepts the evidence, and the row no longer needs review for its message

#### Scenario: Refused acceptance
- **WHEN** the acceptance is refused as `amount_differs`
- **THEN** the agent says that the message now says another amount than the entry, and offers to unlink

#### Scenario: Hidden row in a daily report
- **WHEN** the review list has a row with `hidden: true` and `evidence_changed: true`
- **THEN** the agent says that it is hidden and in no total, what its message says now, and asks whether it stays hidden, which is `accept_evidence`, or comes back, which is `restore`

#### Scenario: Correction first
- **WHEN** a hidden or marked row has a pending `correction`
- **THEN** the agent asks about the correction first, and says that after its acceptance the row still needs one of `accept_evidence`, `restore` or taking the mark off

## MODIFIED Requirements

### Requirement: Questions of the review
The skill `daily-report` SHALL tell the agent to ask only about the rows without a category, the proposed corrections with their old and new values, the possible duplicates, and the rows with changed evidence, and to ask for one yes to all other rows.

#### Scenario: List with open rows
- **WHEN** the list has rows with a category, one without and a proposed correction
- **THEN** the agent asks about the row without a category, about the correction, and with one question about all other rows

#### Scenario: Every row has a category
- **WHEN** every row that needs review has a category and none has a correction, a possible duplicate or changed evidence
- **THEN** the agent shows the list and the summary and asks for one yes, and nothing else

#### Scenario: Possible duplicate
- **WHEN** a row has `possible_duplicates`
- **THEN** the agent shows all of these rows, asks whether they are one payment and which one stays, and marks none without an answer

#### Scenario: Changed evidence
- **WHEN** a row that is neither hidden nor marked has `evidence_changed: true`
- **THEN** the agent says that its bank message no longer fits the bill or account it was tied to, shows what the row and its message say, asks whether the tie is still right, and after a no, after the one write of the report and before the final list, takes the link back as `save-statement` says, or without a link reverts it

#### Scenario: Changed evidence that the owner accepts
- **WHEN** the owner says that the tie of such a row is still right
- **THEN** the agent takes back and reverts nothing, and sends `accept_evidence` after the one write of the report and before the final list, so that the row no longer needs review for its message

#### Scenario: Changed evidence of a marked duplicate
- **WHEN** a row with a `duplicate_of` has `evidence_changed: true`
- **THEN** the agent shows both rows with what the message says now, asks whether they are still one payment and, when the row is linked or assigned too, whether that tie is still right, and sends `accept_evidence` only after a yes to all of it, or undoes what no longer holds

### Requirement: Undoing a recorded payment
The skill `record-payment` SHALL tell the agent to undo an addition only when the owner says so, by hiding it with its current revision, a reason and the evidence, and to restore it in the same way. It SHALL say that a wrong added payment is hidden and added again, and that a row of a bank message is hidden only when the owner says that it is no payment. It SHALL show an executable call of `adjust_transactions`.

#### Scenario: Wrong amount
- **WHEN** the owner says that an added payment was 530 and not 350
- **THEN** the agent hides the added row with this reason and adds a new one with the right amount

#### Scenario: Refused as stale
- **WHEN** a hide is refused because the revision changed
- **THEN** the agent reads the row again, shows what differs, and asks again only when that matters to the owner

### Requirement: Unlinking, hiding and deleting
The skill `save-statement` SHALL tell apart what each does: unlinking takes one tie and its settlement back, with an adopted original, leaves the payment counted and the entry open, and the pair is not linked by itself again; hiding takes a payment or an alert out of lists and totals, can be restored, and leaves its entry linked when it has one; deleting removes the statement with its entries and links, leaves every payment and settlement, and loses the protection against adding a bill twice.

#### Scenario: Owner wants a payment gone
- **WHEN** the owner says that a payment added from the bill was never made
- **THEN** the agent hides it, and neither only unlinks it nor deletes the statement

### Requirement: Report of what is left
The skill `save-statement` SHALL tell the agent to end a review with a report from the last comparison: the statement with its revision, the `counts`, the difference between the bill and the linked payments for each card and the whole, each open entry or payment with its reason, each linked entry whose payment is hidden, each alert that was hidden in this review, and each difference of a value that is left, also one of a linked entry, with the reason why it is not settled.

#### Scenario: Blocked addition
- **WHEN** the last comparison has one entry whose `add` is blocked by `unparsed_message`
- **THEN** the report names its day, description and amount with this reason, and the difference that it leaves
