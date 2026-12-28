## ADDED Requirements

### Requirement: Accepting a newer bill in a conversation
The skill `save-statement` SHALL tell the agent to read `automatic` of the review, and when it is allowed and the order is known, to activate the staged bill with `automatic: true` without a question about its links. When it is not allowed, the agent SHALL say why in plain words and, but for a reason that may pass, go on with the review by the owner. It SHALL never change what a bill prints so that it is allowed. The skill SHALL show an executable call.

#### Scenario: Bill with new rates
- **WHEN** the owner gives a revised bill that differs only in what two dollar purchases were billed at, and "revised" is printed on it
- **THEN** the agent stages it and activates it with `order_basis: "printed"`, and asks nothing about the two purchases

#### Scenario: Another difference
- **WHEN** the review has `automatic.allowed: false` with `entries_changed`
- **THEN** the agent says that the bill differs in more than foreign amounts, and asks about each link as before

### Requirement: Asking which bill is newer
The skill `save-statement` SHALL tell the agent to send `order_basis: "printed"` only when the bill itself shows that it is the newer one, and else to ask the owner once which bill is newer, and to send `owner` after their answer. When the staged bill is the older one, the agent SHALL discard it.

#### Scenario: Not shown
- **WHEN** nothing on two bills says which one is newer
- **THEN** the agent asks the owner that one question before it activates, and sends `order_basis: "owner"` after they say that the staged one is

#### Scenario: Older bill
- **WHEN** the owner says that the staged bill is the older one
- **THEN** the agent discards it, and says that the saved statement is as before

### Requirement: Report of a newer bill
After an automatic activation the skill `save-statement` SHALL tell the agent to report each purchase of `settled` with its old and new amount, and the total of the period before and after, and to say that a single amount can be taken back.

#### Scenario: Two amounts changed
- **WHEN** a newer bill changes two purchases by 10.00 and 5.00 THB
- **THEN** the agent names both with their amounts before and after, and the total of the period before and after, which is higher by 15.00

### Requirement: Automatic activation that is refused or has to wait
When only `refresh_failed`, `not_caught_up`, `unread_messages` or `deferred_read` stand against a newer bill, the skill `save-statement` SHALL tell the agent to say so and to review it again later, before it asks about any link. After `stale_token` or `not_automatic` it SHALL tell the agent to review again, and to activate automatically only when that review still allows it.

#### Scenario: LINE cannot be read
- **WHEN** the review of a bill with new rates has `blocked_by: ["refresh_failed"]`
- **THEN** the agent says that the bank messages could not be read and that the bill waits, and asks about no link unless the owner does not want to wait

#### Scenario: Message between review and call
- **WHEN** the automatic call is answered with `stale_token`
- **THEN** the agent reads the review again, and sends the call with the new token when it is still allowed

## MODIFIED Requirements

### Requirement: Replacing an open statement
For an open statement that was misread or corrected by the bank, the skill `save-statement` SHALL tell the agent to preview and stage the whole statement and to read the whole review of `activate`. Unless "Accepting a newer bill in a conversation" applies, it SHALL show the owner what stays, changes and disappears, ask about each link that needs a decision, and confirm with the decisions and the owner's reason. It SHALL show executable calls of `stage`, `activate` and `discard`.

#### Scenario: Corrected bill
- **WHEN** the owner gives a corrected bill in which one linked entry has another day and one is missing
- **THEN** the agent stages it, shows both, asks which entry each payment belongs to or whether its link is dropped, and switches only after the answers

#### Scenario: Owner says no
- **WHEN** the owner does not want the corrected version
- **THEN** the agent discards it and says that the saved statement is as before

### Requirement: Decisions belong to the owner
The skill `save-statement` SHALL tell the agent never to choose by itself which entry a payment moves to or whether its link is dropped, and to begin the review again when an answer is stale.

#### Scenario: Stale answer
- **WHEN** a confirming call with the decisions of the owner is answered with `stale_token`
- **THEN** the agent reads the review again, shows what differs, and asks again before it confirms
