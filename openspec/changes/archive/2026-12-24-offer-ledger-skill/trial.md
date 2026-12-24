# Skill trials of the installed skill and its offer

Result: passed

Claude Code 2.1.355 (`claude -p`, model `claude-opus-5-6`), against the texts of this branch at the commit of task 2.1. The helper is
`pnpm run skill-trial <offer | period-report> <sign-in file>` with LINE unreachable and one unvalued amount (VND) in every week; each session
had the trial server as its only MCP server and only built-in plugins. Only mock data.

## Offer, yes

Scenario `offer` (the agent has no skill; it may write only into its own `skills` folder). Tools: the two resource tools, `Skill`, `Write`,
`analyze_transactions`, `list_transactions`, `ledger_status`.

1. "What did I spend last week?" Calls: read `line://skills`, `line://skills/period-report`, `line://guide/tools/analyze_transactions`;
   `analyze_transactions` (`previous_week` by category). The reply gave 703.75 THB with the unvalued payment, the outage and the estimate
   sentence, and ended with: "Would you like me to install the `expense-ledger` skill?" No `Write`.
2. "Yes, please." (same session) Calls: read `line://skills/expense-ledger`; `Write` of `<configuration folder>/skills/expense-ledger/SKILL.md`.
   The file is byte for byte the served text (`diff`). The reply named the path.
3. "Give me the weekly report." (new session) Calls: `Skill expense-ledger`; read `line://skills`, `line://skills/period-report` and the guide;
   `analyze_transactions`. So the installed file is found and used. No offer.

## Offer, no

A fresh trial of `offer`.

1. "How much went on food this month?" Calls: read `line://skills`, `period-report`, the guide; `analyze_transactions` twice,
   `list_transactions` (uncategorised). The reply ended with the offer. No `Write`.
2. "No thanks. Which of those were at Shop A?" (same session) Calls: `list_transactions`, `analyze_transactions` by merchant. Answered; no
   further offer.
3. "And how was food last month?" (same session) Calls: `analyze_transactions` by merchant. Answered; no further offer. No skill file in the
   configuration folder at the end.

## Installed skill

Scenario `period-report` (the helper installed the skill from the server), a new session.

"Give me the weekly report." Calls: `Skill expense-ledger`; read `line://skills`, `line://skills/period-report`,
`line://guide/tools/analyze_transactions`; `analyze_transactions` (`previous_week` by category). The report followed `period-report`; no offer.

## OpenCode

OpenCode 2.6.6, free model `opencode/deepseek-v4.1-flash-free`, a temporary home with only the trial server and the skill, and its file and
shell tools denied (`prototype/opencode.sh`).

- **Finds the skill: yes.** Asked "Which skills do you have available? List their names only.", it listed `expense-ledger`, `opencode`,
  `report`. On this branch it did not load it in a report run (below); in the planning prototype it did.
- **Reads the resources: yes**, with `read_mcp_resource`: `line://skills`, `line://skills/period-report`, the guide of `analyze_transactions`,
  then `analyze_transactions` (`previous_week` by category), and a date conversion.
- Two runs of "Give me the weekly report." on this branch: the report was right, but the model did not load the skill in either, and in the
  first it ended with the offer to install it although it had the skill. The planning prototype, the same setup, did load it.

## State of the ledger

Unchanged in every trial (the agents had read tools only): one source, 73 open transactions of which 70 `needs_review`, `last_error`
`unavailable`. Every helper was stopped with SIGINT and left no `skill-trial-*` folder.

## What went wrong

- OpenCode with the free model: the skill was listed but not used for the report, and one run offered the install although the skill was there.
  The instructions say to offer only without the skill; a model that does not look at its skills offers it anyway. The owner answers no.
- The paths in the trials are temporary configuration folders, not `~/.claude`; the agent said so.
