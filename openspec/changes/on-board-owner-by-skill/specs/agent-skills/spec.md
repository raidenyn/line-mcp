## ADDED Requirements

### Requirement: Questions before the set-up
The skill `on-board-owner` SHALL tell the agent to find the chats of the banks with the owner, and to ask for the base currency, saying that it can never be changed, and for the timezone, before it adds the first source. It SHALL forbid guessing either, also from the messages, and reading chats of people.

#### Scenario: Empty ledger
- **WHEN** an agent follows the skill on a ledger that answers `setup_required`
- **THEN** it names the bank chats that it found, asks for the base currency, the timezone and whether older history is wanted, and stores nothing before the answer

#### Scenario: Answer without a currency
- **WHEN** the owner answers and leaves out the base currency
- **THEN** the agent asks for it again and adds no source

### Requirement: Start of the review
The skill `on-board-owner` SHALL let the review of a source start three months back, and SHALL tell the agent to move it to the first day of an imported history when that day is later and the chat has no message of the bank before it since the start. The day SHALL be the one in the timezone of the source.

#### Scenario: No export
- **WHEN** the owner has no export
- **THEN** the source is added without `review_from`, and the agent tells the owner the date that it got

#### Scenario: Export of one month
- **WHEN** an export is imported whose first message was written one month ago, at half past midnight in the timezone of the owner
- **THEN** `review_from` of the source is the day of this message in that timezone

#### Scenario: Export that fills a gap
- **WHEN** an export is imported for a chat that has messages of the bank between `review_from` and the first day of the export
- **THEN** `review_from` does not change

#### Scenario: Older export later
- **WHEN** an import had moved `review_from`, and a second export begins earlier
- **THEN** the agent offers to set `review_from` back to that day, but to no more than three months ago, and never to a later day than it has

### Requirement: Import with the timezone of the owner
The skill `on-board-owner` SHALL offer the import of a chat export for older history, and SHALL tell the agent to ask for the timezone of its dates before `complete_import`, apart from the timezone of the owner. It SHALL say what to do when the agent cannot run the upload command, and when the file is of another chat.

#### Scenario: Phone in another timezone
- **WHEN** the owner lives in Bangkok and says that the phone was on Tokyo time
- **THEN** `complete_import` is called after that answer, with `Asia/Tokyo`

#### Scenario: Agent without a shell
- **WHEN** the agent cannot run the upload command
- **THEN** it gives the command to the owner, asks for the answer that it prints, and imports nothing before

### Requirement: Templates shown before they are saved
The skill `on-board-owner` SHALL tell the agent to set up the templates of a chat from a preset or from samples, and to show the owner for each template examples of the text of the bank with what the ledger reads from it, before it confirms a write. It SHALL look at every message from the review start on, and account for the ones that no template reads. When the effect of a template differs from the one shown, the agent SHALL show it again.

#### Scenario: First templates
- **WHEN** the agent has the effect of the templates of a chat
- **THEN** it shows the examples with day, amount, direction, merchant and account, says which messages are not read, and confirms no write before the owner said yes

#### Scenario: Seldom form
- **WHEN** a form of messages occurs only in the middle of the months to review
- **THEN** the agent finds it and proposes a template for it, or tells the owner that it is not read

#### Scenario: Chat with templates
- **WHEN** the ledger is new, and the chat has templates already
- **THEN** the agent shows what they read, and writes templates only for forms that they do not read

#### Scenario: Two templates
- **WHEN** the owner said yes to two templates, and the first is saved
- **THEN** the agent asks for the effect of the second again, and confirms it without a question when it reads what the owner saw

### Requirement: New form of the messages of a bank
The skill `on-board-owner` SHALL tell the agent to add a new template with `valid_from` at the first message of a new form and to leave the old template as it is, and to change a template only to repair a mistake in it.

#### Scenario: Bank changes the form
- **WHEN** the owner misses payments, and the messages of the bank have another form since a day
- **THEN** the agent proposes a further template that is valid from the first of these messages, shows what it reads, and does not change the old one

### Requirement: Frequent merchants first
The skill `on-board-owner` SHALL tell the agent to group the codes of the rows that need review, to ask about the merchants with the most payments first, several in one message, by the rules of `identify-merchant`, and to propose categories of which only those that the owner took are stored. It SHALL have the accounts and cards named by the owner and stored with the identifiers of the messages.

#### Scenario: First round
- **WHEN** the templates are saved and no category exists but the built-in one
- **THEN** one message has the proposed categories, up to ten merchants with the number of their payments and a proposed category, and the question what each account identifier is

#### Scenario: Owner answers
- **WHEN** the owner confirms merchants, changes the name of a category and names an account and its card
- **THEN** the ledger holds these categories, merchants, the account and the card, and nothing that the owner did not name or accept

### Requirement: First review
The skill `on-board-owner` SHALL do the first review by the steps of `daily-report` over everything that needs review. When more than 100 rows need review, it SHALL be done month by month, and a month with more than 100 rows in parts of at most 100, each with its own questions and its own write, and the list without days SHALL be read at the end.

#### Scenario: Three months of payments
- **WHEN** more than 100 rows need review
- **THEN** the agent shows one month with every row, stores it after the yes, and goes on with the next one

#### Scenario: End of the on-boarding
- **WHEN** the owner answered everything
- **THEN** no row needs review any more, and the agent says what the ledger has and from which day on it was reviewed

### Requirement: On-boarding that goes on later
The skill `on-board-owner` SHALL let the owner stop after any step, and SHALL tell the agent of a later session to read from the ledger what is stored, to ask for none of it, and to go on with the first step that is not done.

#### Scenario: Stopped after the templates
- **WHEN** a new session is asked to go on with a ledger that has a source and templates but no merchant
- **THEN** the agent asks for neither the chat, the currency, the timezone nor the templates, and goes on with the merchants and the review

#### Scenario: Accounts left open
- **WHEN** a new session finds merchants, and rows whose account identifier no account or card holds
- **THEN** it asks what these identifiers are, and nothing else about the set-up

### Requirement: Trials of the on-boarding
The trial helper SHALL have the scenarios `on-board-owner` and `on-board-export`, both with an empty ledger and a bank chat that `list_chats` names. The printed state of the ledger SHALL have the accounts.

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

### Requirement: File and shell in a trial
The working folder of the agent SHALL be empty at the start of a trial, and the agent SHALL have no shell, except in the scenario `on-board-export`: there the folder SHALL hold only the export, and the agent SHALL be allowed to run `curl`.

#### Scenario: Scenario with an export
- **WHEN** the helper prints the command for the scenario `on-board-export`
- **THEN** the tools of the agent have `Bash`, allowed for `curl`

#### Scenario: Scenario without a shell
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `Bash`

## MODIFIED Requirements

### Requirement: Isolated agent of a trial
The agent of a trial SHALL have the server of the trial as its only MCP server and a configuration folder with only its sign-in and the skill `expense-ledger` as served, without plugins, instructions or other skills of the person. In a trial of the offer the skill SHALL NOT be installed, and the agent SHALL be able to write files only into the folder of its skills. The helper SHALL write nothing to the configuration of the person.

#### Scenario: Several sessions
- **WHEN** an agent is asked with the printed command, and asked again in the same session
- **THEN** each session lists the one MCP server, the tools of the scenario and no plugin but the built-in ones

#### Scenario: Trial that is not about the offer
- **WHEN** the helper is started with another scenario than `offer`
- **THEN** the agent has the skill `expense-ledger` from its first session on

#### Scenario: Trial of the offer
- **WHEN** the helper is started with the scenario `offer`
- **THEN** the agent has no skill `expense-ledger`, and a file that it installs is found by its next session

### Requirement: Web search in a trial
The agent of a trial SHALL be able to search the web only in a scenario that needs it. `identify-merchant`, `daily-report`, `on-board-owner` and `on-board-export` SHALL be such scenarios.

#### Scenario: Scenario with web search
- **WHEN** the helper prints the command for the scenario `identify-merchant`, `daily-report`, `on-board-owner` or `on-board-export`
- **THEN** the tools of the agent have `WebSearch`

#### Scenario: Scenario without web search
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `WebSearch`
