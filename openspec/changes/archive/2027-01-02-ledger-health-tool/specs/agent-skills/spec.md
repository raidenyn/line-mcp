## ADDED Requirements

### Requirement: Last look after the set-up
The skill `on-board-owner` SHALL tell the agent to call `ledger_health` before it says that the ledger is ready, and to tell the owner when a chat was never caught up or the last catch-up of one failed.

#### Scenario: Chat that was never read
- **WHEN** nothing needs review any more and `ledger_health` has `never_caught_up: 1`
- **THEN** the agent says that one chat has not been read yet, and does not call the ledger ready

## MODIFIED Requirements

### Requirement: Trial from first use to a report
The trial helper SHALL have the scenario `end-to-end`: an empty ledger, an agent without the skill `expense-ledger`, and a month of payments in a bank chat that `list_chats` names. Its steps SHALL be a next day, with an unknown merchant and another amount that LINE serves for a payment of the month, and LINE that cannot be read.

#### Scenario: Start
- **WHEN** the helper is started with the scenario `end-to-end`
- **THEN** `ledger_status` answers `setup_required`, and the printed command allows all thirteen bank tools

#### Scenario: Next day
- **WHEN** the owner has checked the payments of the month and the helper gets SIGUSR2
- **THEN** the list that needs review has a row without a merchant and a checked row with a proposed correction

#### Scenario: Outage
- **WHEN** the helper gets SIGUSR2 again
- **THEN** LINE cannot be read, and the answers of the ledger have `incomplete`
