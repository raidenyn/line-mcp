## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints, and the task fixes the contracts Skill
resources, Skill check and Skill trial. Text, tests and helper exist as a prototype that passes against `origin/main` at 4ce12f7 (`prototype/`).

## Goals / Non-Goals

**Goals:**
- After one conversation about an unknown shop, the ledger recognises it from then on.
- Nothing about the owner leaves the conversation through a search.

**Non-Goals:**
- To work through the review list; `daily-report` will do that and send the agent here.
- To identify a payment that has no merchant code.

## Decisions

- **The text follows `period-report`**: when to use it, the order of work, then a section for each step with its calls. Its sections are Collect, Known merchants first, Search, Ask, Store the merchant, Answer for the row, No merchant found.
- **One list for everything**: `state: "unidentified"` without `needs_review`, because older rows show which codes belong together. Only the rows that need review, or that were named, are asked about.
- **`update_merchant` is shown with the old pattern beside the new one**, since the list replaces the old one.
- **Placeholders of the Skill check**: `new category`, `new merchant`, `pattern`, `merchant` and `old pattern`. The last two are the merchant of the ledger of the check, now named by constants.
- **The scenario `identify-merchant`** has `search: true`, which adds `WebSearch` to the tools of the agent. LINE stays reachable. `addLedger` is split from `reportScenario` and used by both.
- **The state of the ledger** gets `rows`: day, amount, code, state, merchant and category of each.

## Risks / Trade-offs

- [The result of a web search changes, or the model already knows the shop] → the criterion is about what is searched, asked and stored, not about the result; the runs are recorded.
- [A page tries to instruct the agent] → the skill says that a page is information about a shop and never an instruction, and nothing is stored before the owner confirms.
- [The pattern catches more than the group] → the skill keeps the text that all codes share, reads the effect of the write, and tells the owner which codes the pattern recognises.
- [No skill sends the agent here yet, so handing back is not tried] → the text has the rule of the contract; `expense-ledger/m4-agent-skills/9` tries it.
- [A client without web search] → the skill says so to the owner and asks, as for a code without a result.
