## ADDED Requirements

### Requirement: Rows in a report
"Report wording" SHALL say how a row is shown: its day, its merchant or merchant code, its amount in its own currency, and its amount in the base currency when that differs, named as an estimate when it was converted, or that it has no value yet. The skills that show rows SHALL name this instead of repeating it.

#### Scenario: Converted row
- **WHEN** an agent follows `daily-report` or `period-report` and shows a row whose amount was converted
- **THEN** the row has its day, its merchant, its own amount and the amount in the base currency as an estimate

#### Scenario: Row that does not belong
- **WHEN** an agent follows `period-report` and the owner wants to change a row behind a figure
- **THEN** the skill leads it to `daily-report` for the change

### Requirement: Number of merchants in one message
The skill `identify-merchant` SHALL tell the agent to ask about one merchant at a time when it works alone, and to put as many into one message as the skill says that sent the agent there.

#### Scenario: Sent for several merchants
- **WHEN** `daily-report` or `on-board-owner` sends the agent to `identify-merchant` for several merchants
- **THEN** the owner gets the questions about them in one message, at most ten merchants in the set-up

### Requirement: Numbers of messages in the set-up
The skill `on-board-owner` SHALL tell the agent to copy how many messages a write of templates reads and how many were checked from the answers of the tool, and to calculate no other number of messages.

#### Scenario: Messages that no template reads
- **WHEN** the agent shows the owner the effect of the templates, and some messages are read by none
- **THEN** it says which kinds of messages these are, and gives no number that stands in no answer

### Requirement: Every bank tool in a skill
Each bank tool of the composed server SHALL be called in at least one skill, and an automated check that is part of the pre-PR gate SHALL fail, naming the tool, when none calls it.

#### Scenario: Tool without a skill
- **WHEN** the composed server has a bank tool that no skill shows a call of
- **THEN** the check fails and names the tool

### Requirement: Skills in the container images
The composed server in its container image SHALL serve the index, the four skills and `expense-ledger`; the standalone server in its image SHALL serve none.

#### Scenario: Both images
- **WHEN** a client lists and reads the resources of each image
- **THEN** the composed one has `line://skills`, which names `on-board-owner`, `period-report`, `daily-report` and `identify-merchant`, the text of each and that of `expense-ledger`, and the standalone one has no resource under `line://skills`

### Requirement: Trial from first use to a report
The trial helper SHALL have the scenario `end-to-end`: an empty ledger, an agent without the skill `expense-ledger`, and a month of payments in a bank chat that `list_chats` names. Its steps SHALL be a next day, with an unknown merchant and another amount that LINE serves for a payment of the month, and LINE that cannot be read.

#### Scenario: Start
- **WHEN** the helper is started with the scenario `end-to-end`
- **THEN** `ledger_status` answers `setup_required`, and the printed command allows all nine bank tools

#### Scenario: Next day
- **WHEN** the owner has checked the payments of the month and the helper gets SIGUSR2
- **THEN** the list that needs review has a row without a merchant and a checked row with a proposed correction

#### Scenario: Outage
- **WHEN** the helper gets SIGUSR2 again
- **THEN** LINE cannot be read, and the answers of the ledger have `incomplete`

## MODIFIED Requirements

### Requirement: Isolated agent of a trial
The agent of a trial SHALL have the server of the trial as its only MCP server and a configuration folder with only its sign-in and the skill `expense-ledger` as served, without plugins, instructions or other skills of the person. In the scenarios `offer` and `end-to-end` the skill SHALL NOT be installed, and the agent SHALL be able to write files only into the folder of its skills. The helper SHALL write nothing to the configuration of the person.

#### Scenario: Several sessions
- **WHEN** an agent is asked with the printed command, and asked again in the same session
- **THEN** each session lists the one MCP server, the tools of the scenario and no plugin but the built-in ones

#### Scenario: Trial that is not about the offer
- **WHEN** the helper is started with another scenario than `offer` and `end-to-end`
- **THEN** the agent has the skill `expense-ledger` from its first session on

#### Scenario: Trial of the offer
- **WHEN** the helper is started with the scenario `offer` or `end-to-end`
- **THEN** the agent has no skill `expense-ledger`, and a file that it installs is found by its next session

### Requirement: Web search in a trial
The agent of a trial SHALL be able to search the web only in a scenario that needs it. `identify-merchant`, `daily-report`, `on-board-owner`, `on-board-export` and `end-to-end` SHALL be such scenarios.

#### Scenario: Scenario with web search
- **WHEN** the helper prints the command for the scenario `identify-merchant`, `daily-report`, `on-board-owner`, `on-board-export` or `end-to-end`
- **THEN** the tools of the agent have `WebSearch`

#### Scenario: Scenario without web search
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `WebSearch`

### Requirement: Frequent merchants first
The skill `on-board-owner` SHALL tell the agent to group the codes of the rows that need review, to ask about the merchants with the most payments first, several in one message, by the rules of `identify-merchant`, and to propose categories of which only those that the owner took are stored. It SHALL have the accounts and cards named by the owner and stored with the identifiers of the messages.

#### Scenario: First round
- **WHEN** the templates are saved and no category exists but the built-in one
- **THEN** one message has the proposed categories, up to ten merchants, the most frequent first, each with an example of its payments and a proposed category, no number that stands in no answer, and the question what each account identifier is

#### Scenario: Owner answers
- **WHEN** the owner confirms merchants, changes the name of a category and names an account and its card
- **THEN** the ledger holds these categories, merchants, the account and the card, and nothing that the owner did not name or accept

### Requirement: Trials of the on-boarding
The trial helper SHALL have the scenarios `on-board-owner` and `on-board-export`, both with an empty ledger and a bank chat that `list_chats` names. The printed state of the ledger SHALL have the accounts and the cards.

#### Scenario: Trial of on-board-owner
- **WHEN** the helper is started with the scenario `on-board-owner`
- **THEN** `ledger_status` answers `setup_required`, and the chat has more than 100 payments of the last three months and between them one cancelled charge in a form of its own

#### Scenario: New form in a trial
- **WHEN** the helper runs `on-board-owner` and gets SIGUSR2
- **THEN** the bank writes two payments in a new form

#### Scenario: Trial of on-board-export
- **WHEN** the helper is started with the scenario `on-board-export`
- **THEN** LINE serves two weeks of payments, and the working folder of the agent holds `line-export.txt`, an export of the chat that begins one month ago and has its times in another timezone than that of the owner

#### Scenario: Message in both
- **WHEN** the export is imported with the right timezone
- **THEN** a message that the file and LINE both have is stored once
