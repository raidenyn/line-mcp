## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Index of the skills
The composed server SHALL serve the resource `line://skills`, a Markdown text with one row for each skill that it serves, except `expense-ledger`, which only leads to the index: its name, when to use it and its address. The overview at `line://guide` SHALL name this address.

#### Scenario: Index
- **WHEN** a client lists the resources of the composed server and reads `line://skills`
- **THEN** the resource is listed, and its text has exactly one row for each other resource under `line://skills/` but `line://skills/expense-ledger`, with the name, when to use the skill and the address

#### Scenario: Way to the index
- **WHEN** a client reads `line://guide` of the composed server
- **THEN** the text names `line://skills`

### Requirement: Skills only in the composed server
The standalone messenger server SHALL NOT serve a resource under `line://skills`, its overview SHALL NOT name one, and it SHALL NOT send instructions about the ledger or its skills.

#### Scenario: Standalone server
- **WHEN** a client connects to the standalone server, lists its resources and reads its overview
- **THEN** it gets no instructions, no resource begins with `line://skills` and the overview does not name that address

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
