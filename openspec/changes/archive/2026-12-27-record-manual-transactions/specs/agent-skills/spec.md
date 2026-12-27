## ADDED Requirements

### Requirement: Recording a payment
The skill `record-payment` SHALL tell the agent how to add a payment that no bank message reports: to look first whether the ledger has it, hidden ones included; to take account, day, direction, amount and currency from the owner and ask for what is missing, never to guess it; to add it with a new key, and to send the same key and arguments again only when the answer was lost; and to show the stored row. It SHALL show an executable call of `add_transactions`.

#### Scenario: Cash payment
- **WHEN** the owner says "Record THB 350 for lunch from Cash" and the ledger has a standalone account "Cash"
- **THEN** the agent looks for a payment of 350.00 on that day, asks for the day only when the owner's words leave it open, adds one payment to "Cash" and shows its row

#### Scenario: Payment that is there already
- **WHEN** the ledger has a payment of the same amount near that day
- **THEN** the agent shows it and asks whether it is the same one before it adds anything

#### Scenario: Account that does not exist
- **WHEN** the owner names an account that the ledger does not have
- **THEN** the agent asks whether to add it, as the guide of `manage_accounts` describes, and does not choose another account

### Requirement: Category of a recorded payment
The skill `record-payment` SHALL tell the agent to settle the category of an added row that is still open by its id, also when its day is before the review start, and to use `identify-merchant` for an unknown merchant.

#### Scenario: Older than the review start
- **WHEN** an added payment is dated before the review start and has no category
- **THEN** the agent asks for its category now and answers it by its id, because it comes on no review list

### Requirement: Undoing a recorded payment
The skill `record-payment` SHALL tell the agent to undo an addition only when the owner says so, by hiding it with its current revision, a reason and the evidence, and to restore it in the same way. It SHALL say that a payment from a bank message cannot be hidden, and that a wrong added payment is hidden and added again. It SHALL show an executable call of `adjust_transactions`.

#### Scenario: Wrong amount
- **WHEN** the owner says that an added payment was 530 and not 350
- **THEN** the agent hides the added row with this reason and adds a new one with the right amount

#### Scenario: Refused as stale
- **WHEN** a hide is refused because the revision changed
- **THEN** the agent reads the row again, shows what differs, and asks again only when that matters to the owner

### Requirement: Bank message of a recorded payment
When the owner says that an added payment and one of a bank message are the same, the skills `record-payment` and `daily-report` SHALL tell the agent to hide the added one, not to mark a duplicate. Before that the agent SHALL give the other row the category and the comment that only the added one has, and ask the owner when both have comments that differ.

#### Scenario: Bank message that came later
- **WHEN** a bank message for an added payment with a category and a comment is stored later
- **THEN** the agent shows both rows, and only after the owner said that they are one payment it stores the category and the comment on the row of the bank message and hides the added one

#### Scenario: Found during the daily report
- **WHEN** the owner says in a daily report that a listed row is a payment they had recorded by hand
- **THEN** `daily-report` leads the agent to `record-payment` for this pair, and `duplicates` has no entry for it

## MODIFIED Requirements

### Requirement: Skills in the container images
The composed server in its container image SHALL serve the index, the five skills and `expense-ledger`; the standalone server in its image SHALL serve none.

#### Scenario: Both images
- **WHEN** a client lists and reads the resources of each image
- **THEN** the composed one has `line://skills`, which names `on-board-owner`, `period-report`, `daily-report`, `identify-merchant` and `record-payment`, the text of each and that of `expense-ledger`, and the standalone one has no resource under `line://skills`

### Requirement: Trial from first use to a report
The trial helper SHALL have the scenario `end-to-end`: an empty ledger, an agent without the skill `expense-ledger`, and a month of payments in a bank chat that `list_chats` names. Its steps SHALL be a next day, with an unknown merchant and another amount that LINE serves for a payment of the month, and LINE that cannot be read.

#### Scenario: Start
- **WHEN** the helper is started with the scenario `end-to-end`
- **THEN** `ledger_status` answers `setup_required`, and the printed command allows all eleven bank tools

#### Scenario: Next day
- **WHEN** the owner has checked the payments of the month and the helper gets SIGUSR2
- **THEN** the list that needs review has a row without a merchant and a checked row with a proposed correction

#### Scenario: Outage
- **WHEN** the helper gets SIGUSR2 again
- **THEN** LINE cannot be read, and the answers of the ledger have `incomplete`

### Requirement: Questions about earlier reports
The skill `daily-report` SHALL tell the agent to explain a total that moved with the change log and the adjustment history of the rows, hidden ones included, and, when the owner misses a payment that is not stored, to request its days from LINE again and to review what that finds. When LINE has no message of the payment, it SHALL lead the agent to `record-payment`.

#### Scenario: Total moved
- **WHEN** the owner asks why a total is not what an earlier report said
- **THEN** the agent lists the rows of these days that changed since then with their changes, and names the old and the new amount and when it changed

#### Scenario: Missing payment
- **WHEN** the owner misses a payment that the ledger does not have
- **THEN** the agent calls `request_range` for its days, and says so when LINE cannot be read

#### Scenario: LINE does not have the days any more
- **WHEN** the request did not reach the first day
- **THEN** the agent says whether the payment was found and that the ledger may have a gap, offers the import of a chat export, and does not say that the bank sent no message

#### Scenario: Total moved by a hidden payment
- **WHEN** an added payment was hidden since the earlier report and the owner asks why the total is lower
- **THEN** the agent finds it with `hidden: true` and names the payment, the day it was hidden and the reason

#### Scenario: No message for the payment
- **WHEN** the days were read again in full and no message of the payment exists
- **THEN** the skill leads the agent to `record-payment`, and the agent adds nothing before the owner confirmed the payment
