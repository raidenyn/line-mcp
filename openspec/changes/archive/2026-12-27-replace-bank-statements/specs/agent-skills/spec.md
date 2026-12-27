## MODIFIED Requirements

### Requirement: Resuming and deleting a saved statement
The skill `save-statement` SHALL tell the agent to go on with an interrupted statement by `list` and `get`, to complete a draft with its `statement_id` and revision, to replace an open statement as "Replacing an open statement" says, and to delete a statement only when the owner says so after hearing the warnings of the first call, and what links left behind when there were any. It SHALL show executable calls of `list`, `get` and `delete`.

#### Scenario: Next session
- **WHEN** the owner sends the missing page of a draft in a new session
- **THEN** the agent finds the draft, previews the whole statement with its id, and saves it as the next version

#### Scenario: Wrong open statement
- **WHEN** an open statement turns out to have a wrong entry
- **THEN** the agent offers to replace it by a corrected version, and does not delete it for that

## ADDED Requirements

### Requirement: Replacing an open statement
The skill `save-statement` SHALL tell the agent, when an open statement was misread or the bank sent a corrected one, to preview and stage the whole corrected statement, to call `activate` with the `statement_id` only and read all pages, to show the owner what stays, changes and disappears, to ask about each link that needs a decision, and to confirm with the decisions and the owner's reason. It SHALL show executable calls of `stage`, `activate` and `discard`.

#### Scenario: Corrected bill
- **WHEN** the owner gives a corrected bill in which one linked entry has another day and one is missing
- **THEN** the agent stages it, shows both, asks which entry each payment belongs to or whether its link is dropped, and switches only after the answers

#### Scenario: Owner says no
- **WHEN** the owner does not want the corrected version
- **THEN** the agent discards it and says that the saved statement is as before

### Requirement: Decisions belong to the owner
The skill `save-statement` SHALL tell the agent never to choose by itself which entry a payment moves to or whether its link is dropped, and to begin the review again when an answer is stale.

#### Scenario: Stale answer
- **WHEN** the confirming call is answered with `stale_token`
- **THEN** the agent reads the review again, shows what differs, and asks again before it confirms

### Requirement: Payment left by a replacement
The skill `save-statement` SHALL tell the agent, when a dropped link leaves a payment with `still_counted: true`, to say that it still counts and ask whether it was wrong, to hide it with `adjust_transactions` only after a yes, and only then to compare again and add the corrected entry.

#### Scenario: Misread amount
- **WHEN** a purchase was added with a misread amount and the corrected version is in force
- **THEN** the agent asks, hides the wrong payment, compares, adds the corrected entry, and says that the purchase counts once

### Requirement: Overlap in a conversation
The skill `save-statement` SHALL tell the agent, when a statement is blocked by `overlap`, to show the owner both statements with their dates and cards, and to call `confirm_overlap` only when the owner says that they are two bills, with their reason. When they are one bill saved twice, it SHALL offer to delete one. It SHALL show an executable call of `confirm_overlap`.

#### Scenario: Two bills that share a day
- **WHEN** the owner says that both bills are right
- **THEN** the agent confirms the overlap, compares again and goes on

### Requirement: Lines that a bill only repeats
The skill `save-statement` SHALL tell the agent to send a line that the bill prints for information and does not post, such as a purchase of an earlier bill named beside its adjustment, with `informational: true`, to send an amount that the bill posts by itself as an entry of its own, and to ask the owner when the bill does not tell the two apart. A reference to the purchase SHALL be linked only after the owner's yes.

#### Scenario: Adjustment with its purchase
- **WHEN** a bill prints a purchase of the last bill for information and posts an adjustment of 10.00
- **THEN** the agent sends the first with `informational: true` and the second as a posted entry, and the balances fit
