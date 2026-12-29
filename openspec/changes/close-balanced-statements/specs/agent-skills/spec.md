## ADDED Requirements

### Requirement: Closing a bill in a conversation
The skill `save-statement` SHALL tell the agent to send `close` without asking when the last comparison has `closable: true`, and to tell the owner that the bill is closed and what that means. It SHALL call no other bill closed, settled or reconciled, and SHALL offer no way round a condition. It SHALL say that closing changes no figure, and what to do on `stale_comparison` and `not_closable`. It SHALL show an executable call of `close`.

#### Scenario: Everything is resolved
- **WHEN** the last comparison of a review has `closable: true`
- **THEN** the agent closes the bill and says that every entry and payment is resolved and both sums are exact

#### Scenario: One entry open
- **WHEN** all differences are zero but one alert without an entry is open
- **THEN** the agent does not say that the bill is closed, and asks about the alert

### Requirement: Open items of a bill
The skill `save-statement` SHALL say for each code of `closure.unresolved` what it means and what the owner can do, among them: link, add, hide, mark, defer, accept a message, answer a correction, resolve an investigation, settle, unlink, assign an unassigned payment, complete a draft, confirm an overlap, and activate or discard a staged version. For a late message of an earlier bill it SHALL name `correct` of the day.

#### Scenario: Message sent a day late
- **WHEN** an alert dated the first day of the period is a purchase of the last day of the earlier bill
- **THEN** the agent offers to correct its day when the owner agrees, or to save the earlier bill and link it there, and does not defer it `elsewhere`

### Requirement: Closure in the report
The report of the skill `save-statement` at the end of a review SHALL say whether the bill is closed. When it is not, it SHALL name each code of `closure.unresolved` with its number and what the owner can do, and it SHALL always name each payment that this bill deferred and to where.

#### Scenario: Bill with a deferred payment
- **WHEN** a bill was closed after one payment was deferred to the next bill
- **THEN** the report says that the bill is closed and that this payment waits for the next one

### Requirement: Deferring a payment in a conversation
The skill `save-statement` SHALL tell the agent to show each payment that may be of the next bill or of another card, account or earlier bill, to ask before each deferral, and to defer only after a yes, with the owner's reason. It SHALL say that the payment stays counted and that the next bill will ask for it, and how a deferral is taken back. It SHALL show executable calls of `defer` and `undefer`.

#### Scenario: Purchase of the last day
- **WHEN** an alert with the reason `near_cutoff` is on no entry
- **THEN** the agent asks whether it is expected on the next bill, defers it after the yes, and says how to take that back

#### Scenario: On the next bill
- **WHEN** the next bill has a payment with the reason `deferred_here`
- **THEN** the agent says that the earlier bill left it to this one, and links, adds nothing for it or asks as for every other payment

### Requirement: Bill that was opened again
The skill `save-statement` SHALL tell the agent, when `list`, `get` or `compare` shows `reopened`, to tell the owner that the bill was closed, when and why it was opened again in plain words, to compare it and resolve what is open, and to close it again when it is `closable`.

#### Scenario: Late alert after the closing
- **WHEN** `list` shows a bill with `reopened.reasons` of `transaction_open`
- **THEN** the agent says that a payment has turned up since the closing, compares, and shows it

## MODIFIED Requirements

### Requirement: Limits of a comparison
The skill `save-statement` SHALL say that a comparison changes nothing, that only entries whose `add` is allowed are added from the bill without the yes of the owner, that an entry that is not clear is never settled by guessing, and that only `close` closes a bill.

#### Scenario: Missing purchase
- **WHEN** the comparison has one entry `statement_only` and the owner asks what is missing
- **THEN** the agent names its day, description and amount, says that spending does not have it, and why when its `add` is not allowed

#### Scenario: Two equal purchases
- **WHEN** two equal entries are `ambiguous`
- **THEN** the agent shows both and their candidates, and does not say which belongs to which

## REMOVED Requirements

### Requirement: Work left for later

**Reason**: Closing a statement, the last thing that was left for later, is there now.

**Migration**: "Closing a bill in a conversation" says when a bill is closed and when it is not called so. Settlements of foreign purchases stay in "Settling linked purchases" and "Asking before an original is adopted".
