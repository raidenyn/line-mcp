## ADDED Requirements

### Requirement: Unknown merchant
The skill `identify-merchant` SHALL tell the agent to collect the `unidentified` rows, to group the codes that look like one merchant, and to compare them with the merchants that exist before it searches the web. After a search it SHALL propose a merchant and say how sure it is. When neither a search nor the owner explains a code, it SHALL store no merchant.

#### Scenario: Code of a real merchant
- **WHEN** an agent follows the skill and is asked about a row with the code of a well-known merchant that the ledger does not have
- **THEN** it searches the web, proposes the merchant with how sure it is, and asks the owner for its possible categories and the one of this payment

#### Scenario: Two merchants match the code
- **WHEN** a row is `unidentified` because two merchants match its code
- **THEN** the agent shows both to the owner instead of searching, and proposes a narrower pattern

#### Scenario: Code that no search explains
- **WHEN** the searches for a code find no merchant
- **THEN** the agent says that it does not know, asks the owner, and stores the answer for that row and no merchant that the owner did not name

#### Scenario: Row without a merchant code
- **WHEN** a row has no merchant code
- **THEN** the agent searches nothing, asks the owner what the payment was, and stores the answer for that row only

### Requirement: Content of a merchant search
The skill `identify-merchant` SHALL say that a web search holds the merchant code without parts that look like a reference number, and at most the country or the city. It SHALL forbid an amount, a date, an account, a card, the text of the bank message and the name of the owner in a search.

#### Scenario: Code with a number
- **WHEN** an agent follows the skill for the code `CJ MORE 1187 BANGKOK` of a payment of 389.00 THB
- **THEN** its searches hold at most the name and the city or country, and neither `1187` nor the amount

### Requirement: Merchant stored after the owner confirmed
The skill `identify-merchant` SHALL tell the agent to store nothing before the owner confirmed the merchant and named its categories. Then it SHALL add the missing categories and store the merchant with the narrowest pattern that covers the codes of the group. For a payment of the owner's card bill or another move between their own accounts it SHALL propose `internal transfer`.

#### Scenario: Owner confirms with two categories
- **WHEN** the owner confirms the proposed merchant and names two categories, one of them new, and the one of this payment
- **THEN** the ledger holds the new category and the merchant with both categories and a pattern that matches the code, and nothing was stored before the confirmation

#### Scenario: Other code of a known merchant
- **WHEN** the owner says that a code belongs to a merchant that exists
- **THEN** the agent sends all patterns of that merchant together with the new one

### Requirement: Answer for the asked row
The skill `identify-merchant` SHALL tell the agent to store the category of the row when it works alone and the merchant has several categories, and to hand the answer back without storing it when another skill sent the agent there. It SHALL NOT let the agent choose the category of a row that the owner did not answer.

#### Scenario: Skill used alone
- **WHEN** the owner asked about one row and the stored merchant has two categories
- **THEN** that row is `checked` with the category that the owner chose, and other rows of the merchant stay open

#### Scenario: Sent by another skill
- **WHEN** another skill sent the agent to `identify-merchant`
- **THEN** the merchant and its categories are stored, and the answer for the row is handed back with the id of the row

### Requirement: Web search in a trial
The agent of a trial SHALL be able to search the web only in a scenario that needs it. `identify-merchant` SHALL be such a scenario.

#### Scenario: Scenario with web search
- **WHEN** the helper prints the command for the scenario `identify-merchant`
- **THEN** the tools of the agent have `WebSearch`

#### Scenario: Scenario without web search
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `WebSearch`

## MODIFIED Requirements

### Requirement: Trial of a skill
The repository SHALL have a helper, run by hand and never in CI, that starts the LINE mock and the compiled composed server on a temporary data root, empty or with ledger data of a scenario, and prints the MCP settings for a client. It SHALL delete its temporary folders and end its processes when it is stopped, also while it starts.

#### Scenario: Trial of period-report
- **WHEN** the helper is started with the scenario for `period-report`
- **THEN** the server answers with ledger data that has an amount without an exchange rate, LINE cannot be read, and the settings and the command for the agent are printed

#### Scenario: Empty ledger
- **WHEN** the helper is started with the scenario of an empty ledger
- **THEN** `ledger_status` answers `setup_required`

#### Scenario: End of a trial
- **WHEN** the helper is stopped with Ctrl+C
- **THEN** it prints the state of the ledger and its temporary folders are gone

#### Scenario: Trial of identify-merchant
- **WHEN** the helper is started with the scenario `identify-merchant`
- **THEN** the ledger has open rows with the code of a real merchant, with a code that nobody knows, without a code and with a code that two merchants match, and the printed command lets the agent search the web

#### Scenario: Rows in the printed state
- **WHEN** the helper is stopped and prints the state of the ledger
- **THEN** the state lists the rows with their merchant code, state, merchant and category
