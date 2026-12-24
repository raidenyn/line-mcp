## ADDED Requirements

### Requirement: Daily report
The skill `daily-report` SHALL tell the agent to read every page of what needs review with its summary, and to show the owner every row of these pages, with its direction, its marks and its value in the base currency when that differs. The summary SHALL be the one of the tool, worded by "Report wording" of `period-report`.

#### Scenario: Two pages
- **WHEN** an agent follows the skill and more than one page needs review
- **THEN** it reads all pages, shows every row of them, and every figure it shows stands in the summary of the tool

#### Scenario: Nothing needs review
- **WHEN** the list is empty
- **THEN** the agent says so, and writes nothing

### Requirement: Questions of the review
The skill `daily-report` SHALL tell the agent to ask only about the rows without a category, the proposed corrections with their old and new values, and the possible duplicates, and to ask for one yes to all other rows.

#### Scenario: List with open rows
- **WHEN** the list has rows with a category, one without and a proposed correction
- **THEN** the agent asks about the row without a category, about the correction, and with one question about all other rows

#### Scenario: Every row has a category
- **WHEN** every row that needs review has a category and none has a correction or a possible duplicate
- **THEN** the agent shows the list and the summary and asks for one yes, and nothing else

#### Scenario: Possible duplicate
- **WHEN** a row has `possible_duplicates`
- **THEN** the agent shows all of these rows, asks whether they are one payment and which one stays, and marks none without an answer

### Requirement: One write for the report
The skill `daily-report` SHALL tell the agent to store the answers, the decisions on corrections, the duplicates and the token of each page that the owner accepted in one call of `classify_transactions`, with an idempotency key, and only after the owner answered. A refund, a cancelled charge and a tag that the owner mentions SHALL go into the same call.

#### Scenario: Owner answers all questions
- **WHEN** the owner answers the questions and says yes to the rest
- **THEN** one call has all answers, decisions and page tokens and a key, and there was no write to a transaction before it

#### Scenario: Day without questions
- **WHEN** the owner says yes to a list on which every row has a category
- **THEN** one call with the page tokens and a key checks all rows

#### Scenario: Refund mentioned
- **WHEN** the owner says with the answers that a payment on the list was refunded in full
- **THEN** the same call marks this payment as refunded

### Requirement: Only what the owner decided
The skill `daily-report` SHALL NOT let the agent send a category that the owner did not name or accept, nor the token of a page with a categorised row that the owner left undecided.

#### Scenario: Categorised row left undecided
- **WHEN** the owner accepts a page except for one row with a category, about which they are not sure
- **THEN** the agent sends no token for this page, sends the shown category for the other rows, and says that this row stays open

### Requirement: Merchants before the review
The skill `daily-report` SHALL send the agent to `identify-merchant` for the `unidentified` rows before the write, and SHALL tell it to read the whole list again after a merchant was stored. When other rows changed than those the owner had just answered, or a row is new, the agent SHALL show them and ask again. The category that `identify-merchant` hands back SHALL be stored in the one write.

#### Scenario: Unknown merchant on the list
- **WHEN** a row has a code that no merchant matches, and the owner confirms the proposed merchant with two categories and the one of this payment
- **THEN** the merchant is stored first, the list is read again, and the category of the row is stored in the one call with the new page tokens

### Requirement: Refused write
The skill `daily-report` SHALL tell the agent, when the write is refused because a page or a correction changed, to read the named pages or the list again, to say that nothing was stored, to show what changed, and to ask again before it writes with the new tokens. It SHALL forbid leaving a page or a row out to get the rest stored.

#### Scenario: Page changed while LINE cannot be read
- **WHEN** a shown row lost its category before the owner said yes, and LINE cannot be read
- **THEN** the agent says that nothing was stored, shows the row as it was and as it is, says that the list may not be full, why, and when the messages were last fetched, asks about the row, and after the answer stores everything in one call

### Requirement: Final list
The skill `daily-report` SHALL tell the agent to read the days of the reviewed rows again after the write, whatever the state of the rows, and to show the rows with the summary of that answer and what is still open.

#### Scenario: After the write
- **WHEN** the write was stored
- **THEN** the agent lists the same days without `needs_review`, and the figures it shows are those of the summary of this answer

#### Scenario: Single old row
- **WHEN** a row is much older than the others, because of a correction or because its days were requested again
- **THEN** the days of the final list do not begin with it, and the agent shows this row beside the list

### Requirement: Questions about earlier reports
The skill `daily-report` SHALL tell the agent to explain a total that moved with the change log of the rows, and, when the owner misses a payment that is not stored, to request its days from LINE again and to review what that finds.

#### Scenario: Total moved
- **WHEN** the owner asks why a total is not what an earlier report said
- **THEN** the agent lists the rows of these days that changed since then with their changes, and names the old and the new amount and when it changed

#### Scenario: Missing payment
- **WHEN** the owner misses a payment that the ledger does not have
- **THEN** the agent calls `request_range` for its days, and says so when LINE cannot be read

#### Scenario: LINE does not have the days any more
- **WHEN** the request did not reach the first day
- **THEN** the agent says whether the payment was found and that the ledger may have a gap, offers the import of a chat export, and does not say that the bank sent no message

### Requirement: Steps of a trial
A scenario of the trial helper MAY have steps, which change the ledger or the reach of LINE between two messages of the owner. The helper SHALL run the next step at SIGUSR2 and print its name when it is done. `daily-report` SHALL be such a scenario.

#### Scenario: Trial of daily-report
- **WHEN** the helper is started with the scenario `daily-report`
- **THEN** more than 50 rows need review, all with a category but one of a merchant with two categories, and one checked row has a proposed correction

#### Scenario: Next step
- **WHEN** the helper runs the scenario `daily-report` and gets SIGUSR2
- **THEN** it runs the next step, prints its name, and goes on running

## MODIFIED Requirements

### Requirement: Web search in a trial
The agent of a trial SHALL be able to search the web only in a scenario that needs it. `identify-merchant` and `daily-report` SHALL be such scenarios.

#### Scenario: Scenario with web search
- **WHEN** the helper prints the command for the scenario `identify-merchant` or `daily-report`
- **THEN** the tools of the agent have `WebSearch`

#### Scenario: Scenario without web search
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `WebSearch`
