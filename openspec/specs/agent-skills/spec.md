# agent-skills Specification

## Purpose

The skills the composed server serves to agents under `line://skills`: what each says, how the served texts are held against the tools, and how a skill is tried with a real agent.

## Requirements

### Requirement: Index of the skills
The composed server SHALL serve the resource `line://skills`, a Markdown text with one row for each skill that it serves, except `expense-ledger`, which only leads to the index: its name, when to use it and its address. The overview at `line://guide` SHALL name this address.

#### Scenario: Index
- **WHEN** a client lists the resources of the composed server and reads `line://skills`
- **THEN** the resource is listed, and its text has exactly one row for each other resource under `line://skills/` but `line://skills/expense-ledger`, with the name, when to use the skill and the address

#### Scenario: Way to the index
- **WHEN** a client reads `line://guide` of the composed server
- **THEN** the text names `line://skills`

### Requirement: Text of a skill
The composed server SHALL serve the whole text of a skill as the Markdown resource `line://skills/<name>`. A skill SHALL say in which order to work, what to ask the owner and what never to do. For the arguments and fields of a tool it SHALL name the guide of the tool, and for work that another skill describes that skill.

#### Scenario: Skill for period questions
- **WHEN** a client reads `line://skills/period-report` on the composed server
- **THEN** it gets the whole text as `text/markdown`

#### Scenario: Container image
- **WHEN** a client reads the index and a skill from the composed server in its container image
- **THEN** it gets the same texts

### Requirement: Skills only in the composed server
The standalone messenger server SHALL NOT serve a resource under `line://skills`, its overview SHALL NOT name one, and it SHALL NOT send instructions about the ledger or its skills.

#### Scenario: Standalone server
- **WHEN** a client connects to the standalone server, lists its resources and reads its overview
- **THEN** it gets no instructions, no resource begins with `line://skills` and the overview does not name that address

### Requirement: Period questions
The skill `period-report` SHALL show the call for each of these questions: the weekly report over a week from Saturday to Friday, a period by category, a category over time, and a trip or another tag. It SHALL say where the answer has the comparison with the period before. It SHALL tell the agent to ask the owner only when the words fit more than one period, category or tag.

#### Scenario: Weekly report
- **WHEN** an agent follows the skill and is asked for the weekly report without a date
- **THEN** it asks `analyze_transactions` once for the last finished week by category and reports the week with its first and last day

#### Scenario: Category over time
- **WHEN** an agent follows the skill and is asked how one category went month by month
- **THEN** it asks `analyze_transactions` once with the category in the filter and a breakdown by month

#### Scenario: Trip
- **WHEN** an agent follows the skill and is asked what a trip cost, and the answer for its tag has no period
- **THEN** the report has the days of the first and the last transaction of the trip and no figure per day

### Requirement: Rows behind a reported figure
The skill `period-report` SHALL tell the agent to list the rows behind a doubted figure with `list_transactions` and the filter of the answer that has the figure, completed by the filter of the group.

#### Scenario: Doubted figure
- **WHEN** an agent follows the skill and the owner says that the figure of a category looks wrong
- **THEN** it calls `list_transactions` with the days and `counts_in_totals` of that answer and the category, shows the rows, and changes nothing in the ledger

### Requirement: Report wording
The skill `period-report` SHALL have a section "Report wording" that every report follows. It SHALL require that every figure is copied from an answer of a tool and none is calculated or converted by the agent, that the report states its first and last day, and that it is in the language of the owner.

#### Scenario: Figures of a report
- **WHEN** an agent follows the skill and reports a period
- **THEN** every figure of the report stands in an answer of `analyze_transactions` or `list_transactions`, and the report has the first and the last day

#### Scenario: Language
- **WHEN** the owner asks in another language than English
- **THEN** the report is in that language, with the owner's names of categories, merchants and tags unchanged

### Requirement: Limits named in a report
"Report wording" SHALL require that a report names the unvalued transactions with their number and their totals per currency, says that converted amounts are estimates, and tells what was left out of the totals apart from income and spending. When an answer has `incomplete`, the report SHALL say that the list or the figures may not be full, why, and the time of the last successful fetch.

#### Scenario: Report during an outage with an amount without a rate
- **WHEN** an agent follows the skill while LINE cannot be read and the week has a transaction without an exchange rate and an internal transfer
- **THEN** the report has the unvalued total per currency, the sentence on estimates, the warning with its reason and the time of the last fetch, and the transfer apart from income and spending

### Requirement: Running period in a report
"Report wording" SHALL require that a period that is still running is compared with the same number of days of the period before, and that the report says so.

#### Scenario: Running period
- **WHEN** an agent follows the skill and is asked to compare the running month with the one before
- **THEN** it compares the total with that of `previous_same_span`, states the days of both and says that the month has not ended

### Requirement: Skills in sync with the tools
An automated check that is part of the pre-PR gate SHALL hold every text served under `line://skills` against the composed server, and SHALL fail, naming the skill and the word, for a call that a tool refuses and for a name in backticks or a `line://` address that does not exist. A new skill SHALL be covered without a change of the check, apart from values for its placeholders.

#### Scenario: Texts as delivered
- **WHEN** the check runs on the skills of the server
- **THEN** it passes

#### Scenario: Call that the tool refuses
- **WHEN** a call in a skill uses an argument, a filter field or an action that the tool does not have
- **THEN** the check fails and names the skill and the word

#### Scenario: Code block that is no call
- **WHEN** a skill has a code block that is neither a call with the name of its tool nor marked as text, or that is not closed
- **THEN** the check fails and names the skill and the block

#### Scenario: Name or address that does not exist
- **WHEN** a skill names a tool, a field or a `line://` address that does not exist
- **THEN** the check fails and names the skill and the word

#### Scenario: Call that sets the ledger up
- **WHEN** a skill shows the call that adds the first source
- **THEN** the check sends it on an empty ledger, and every other call on a ledger with a transaction

#### Scenario: Call of a messenger tool
- **WHEN** a skill shows a call of a messenger tool
- **THEN** the check holds it against the input that the tool declares and does not send it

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

### Requirement: Isolated agent of a trial
The agent of a trial SHALL have the server of the trial as its only MCP server, an empty working folder, and a configuration folder that holds only its sign-in and the skill `expense-ledger` as the server serves it, without plugins, instructions or other skills of the person. In a trial of the offer the skill SHALL NOT be installed, and the agent SHALL be able to write files only into the folder of its skills. The helper SHALL write nothing to the configuration of the person.

#### Scenario: Several sessions
- **WHEN** an agent is asked with the printed command, and asked again in the same session
- **THEN** each session lists the one MCP server, the tools of the scenario and no plugin but the built-in ones

#### Scenario: Trial that is not about the offer
- **WHEN** the helper is started with another scenario than `offer`
- **THEN** the agent has the skill `expense-ledger` from its first session on

#### Scenario: Trial of the offer
- **WHEN** the helper is started with the scenario `offer`
- **THEN** the agent has no skill `expense-ledger`, and a file that it installs is found by its next session

### Requirement: Installed skill
The composed server SHALL serve the resource `line://skills/expense-ledger`: the exact text of the `SKILL.md` that an agent installs for its owner, with the name `expense-ledger` and a description that says when to use it. Its body SHALL have at most ten lines, and SHALL say to read `line://skills`, to follow the skill that fits, and what to tell the owner when the server is not connected. It SHALL NOT name a tool, an argument or a rule of the ledger.

#### Scenario: Text to install
- **WHEN** a client reads `line://skills/expense-ledger`
- **THEN** it gets a valid `SKILL.md` with the name `expense-ledger`, a body of at most ten lines, and no name of a tool

#### Scenario: Session with the installed skill
- **WHEN** an agent has the skill installed and is asked for the weekly report without a word about skills
- **THEN** it reads `line://skills` and follows `period-report`

### Requirement: Offer to install the skill
The composed server SHALL send instructions when a client connects. They SHALL name `line://skills`, and SHALL say that an agent which has no skill `expense-ledger` offers the owner to install it from `line://skills/expense-ledger` the first time it uses the ledger in a conversation. The description of `ledger_status` SHALL say the same in one sentence.

#### Scenario: Client connects
- **WHEN** a client connects to the composed server
- **THEN** the instructions name `line://skills`, `line://skills/expense-ledger` and the offer, and the description of `ledger_status` names the offer

#### Scenario: First question about expenses
- **WHEN** an agent without the skill is first asked about the owner's expenses
- **THEN** it answers and offers the install, and has written no file

### Requirement: Install only after a yes
The instructions SHALL say that the agent writes the file, unchanged, only after the owner said yes, and that after a no it does not offer it again in the same conversation. The server SHALL store nothing about the offer.

#### Scenario: Owner says yes
- **WHEN** the owner accepts the offer
- **THEN** the agent writes the text of `line://skills/expense-ledger`, unchanged, to the folder of its skills

#### Scenario: Owner says no
- **WHEN** the owner declines the offer and asks more questions in the same conversation
- **THEN** the agent answers them, writes no file and does not offer it again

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
The agent of a trial SHALL be able to search the web only in a scenario that needs it. `identify-merchant` and `daily-report` SHALL be such scenarios.

#### Scenario: Scenario with web search
- **WHEN** the helper prints the command for the scenario `identify-merchant` or `daily-report`
- **THEN** the tools of the agent have `WebSearch`

#### Scenario: Scenario without web search
- **WHEN** the helper prints the command for another scenario
- **THEN** the tools of the agent do not have `WebSearch`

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
