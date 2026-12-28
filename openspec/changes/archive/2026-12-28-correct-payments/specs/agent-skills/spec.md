## MODIFIED Requirements

### Requirement: Undoing a recorded payment
The skill `record-payment` SHALL tell the agent to undo an addition only when the owner says so, by hiding it with its current revision, a reason and the evidence, and to restore it in the same way. It SHALL say that a wrong amount, day or time is corrected with `correct`, that another wrong fact is hidden and added again, and that a row of a bank message is hidden only when the owner says that it is no payment. It SHALL show an executable call of `adjust_transactions`.

#### Scenario: Wrong amount
- **WHEN** the owner says that an added payment was 530 and not 350
- **THEN** the agent corrects the added row with this reason, hides nothing, and says what the payment counts now

#### Scenario: Refused as stale
- **WHEN** a hide is refused because the revision changed
- **THEN** the agent reads the row again, shows what differs, and asks again only when that matters to the owner

#### Scenario: Wrong account
- **WHEN** the owner says that an added payment was made with another card
- **THEN** the agent hides the added row and adds a new one with the right card, category, comment and tags

### Requirement: Payment left by a replacement
The skill `save-statement` SHALL tell the agent, when a dropped link leaves a payment with `still_counted: true`, to say that it still counts and ask whether it was wrong, and only after a yes to correct a wrong amount and then compare again and link it to the corrected entry, or to hide a payment with a wrong card or direction, or one never made, and then compare again and add the entry that is missing.

#### Scenario: Misread amount
- **WHEN** a purchase was added with a misread amount and the corrected version is in force
- **THEN** the agent asks, corrects the amount of the payment, compares, links it to the corrected entry with the owner's yes, and says that the purchase counts once

#### Scenario: Misread card
- **WHEN** a purchase was added under a misread card and the corrected version is in force
- **THEN** the agent asks, hides the wrong payment, compares and adds the corrected entry

### Requirement: Evidence of an amount conflict
The skill `save-statement` SHALL tell the agent to compare with `include_raw_text`, to show the original bank message beside the entry of the bill with both amounts for every `amount_difference`, to ask the owner, and to link, add, hide or correct nothing of this pair by itself. What the owner decides SHALL be done as "Correcting an amount conflict" says.

#### Scenario: Other original amount
- **WHEN** the bank message says 120.00 and the bill 125.00 for one purchase
- **THEN** the agent shows the text of the message and the entry, asks, and changes neither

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

### Requirement: Accepting a changed message
The skills `save-statement` and `daily-report` SHALL tell the agent to show, for a row with changed evidence, what its message says now beside what was decided, and to send `accept_evidence` only after the owner said that the decision still holds. When it does not hold, or on a refusal as `wrong_account`, `direction_differs` or `amount_differs`, they SHALL tell it to offer the undoing: unlink, correct again, revert, restore or take the mark off. `save-statement` SHALL show an executable call.

#### Scenario: Decision still right
- **WHEN** the owner says that a linked payment whose message names another day is right as it is linked
- **THEN** the agent accepts the evidence, and the row no longer needs review for its message

#### Scenario: Refused acceptance
- **WHEN** the acceptance is refused as `amount_differs`
- **THEN** the agent says that the message now says another amount than the entry, and offers to unlink

#### Scenario: Hidden row in a daily report
- **WHEN** the review list has a row with `hidden: true`, `evidence_changed: true` and no `corrected`
- **THEN** the agent says that it is hidden and in no total, what its message says now, and asks whether it stays hidden, which is `accept_evidence`, or comes back, which is `restore`

#### Scenario: Correction first
- **WHEN** a hidden or marked row has a pending `correction`
- **THEN** the agent asks about the correction first, and says that after its acceptance the row still needs one of `accept_evidence`, `restore` or taking the mark off

### Requirement: Taking a wrong link back
The skill `save-statement` SHALL tell the agent to unlink only when the owner says that a match is wrong, with the current token, the link's id and revision and the owner's reason, and to say that the pair is not linked by itself again. After a deletion it SHALL offer `revert` of `adjust_transactions` for a date, account or settlement that stayed, which takes a correction away too. It SHALL say that an unlink also takes the settlement away. It SHALL show an executable call of `unlink`.

#### Scenario: Wrong match
- **WHEN** the owner says that an entry was linked to the wrong purchase
- **THEN** the agent compares, unlinks that link with the reason, and compares again to show what the entry has now

#### Scenario: Corrected payment after a deletion
- **WHEN** the owner wants the day of a deleted statement gone from a payment that has `corrected`
- **THEN** the agent says that `revert` ends the correction too, and after a yes reverts and, when the correction is still right, corrects the payment again

## ADDED Requirements

### Requirement: Correcting an amount conflict
The skill `save-statement` SHALL tell the agent, when the owner says after seeing both records that the amount or day of a payment is wrong and the bill is right, to correct it with `correct`, then to compare again, link the pair, and tell the total before and after. Without a yes it SHALL correct nothing. It SHALL say that a linked payment is unlinked first and how a correction is taken back, and SHALL show executable calls of `correct`, `compare` and `link`.

#### Scenario: Bill is right
- **WHEN** the message says 120.00, the bill 125.00, and the owner says that 125.00 was paid
- **THEN** the agent corrects the payment to 125.00, compares, links the pair, and says that the period now counts 5.00 more

#### Scenario: Owner does not know
- **WHEN** the owner cannot say which amount is right
- **THEN** the agent corrects and links nothing, and reports the amount to investigate as left for later

#### Scenario: Taken back
- **WHEN** the owner says later that the correction was wrong
- **THEN** the agent reverts it, after an unlink when the payment is linked
