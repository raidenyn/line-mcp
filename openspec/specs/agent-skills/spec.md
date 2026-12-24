# agent-skills Specification

## Purpose

The skills the composed server serves to agents under `line://skills`: what each says, how the served texts are held against the tools, and how a skill is tried with a real agent.

## Requirements

### Requirement: Index of the skills
The composed server SHALL serve the resource `line://skills`, a Markdown text with one row for each skill that it serves: its name, when to use it and its address. The overview at `line://guide` SHALL name this address.

#### Scenario: Index
- **WHEN** a client lists the resources of the composed server and reads `line://skills`
- **THEN** the resource is listed, and its text has exactly one row for each other resource under `line://skills/`, with the name, when to use the skill and the address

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
The standalone messenger server SHALL NOT serve a resource under `line://skills`, and its overview SHALL NOT name one.

#### Scenario: Standalone server
- **WHEN** a client lists the resources of the standalone server and reads its overview
- **THEN** no resource begins with `line://skills` and the overview does not name that address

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

### Requirement: Isolated agent of a trial
The agent of a trial SHALL have the server of the trial as its only MCP server, an empty working folder, and a configuration folder that holds only its sign-in, without plugins, skills or instructions of the person. The helper SHALL write nothing to the configuration of the person.

#### Scenario: Several sessions
- **WHEN** an agent is asked with the printed command, and asked again in the same session
- **THEN** each session lists the one MCP server, the tools of the scenario and no plugin but the built-in ones
