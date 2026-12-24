## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints, and the task fixes the contracts Skill
resources, Report wording, Skill check and Skill trial. Text, tests and helper exist as a prototype that passes against `origin/main` at
f9c718c (`prototype/`).

## Goals / Non-Goals

**Goals:**
- What cannot be repaired later (base currency, timezone of an export) comes from the owner.
- One answer covers many rows, and the owner can stop after any step without answering anything twice.

**Non-Goals:**
- To repeat how a merchant is identified, a list is reviewed or a pattern is written.
- To store progress: the ledger itself shows which step is next.

## Decisions

- **The text follows the other skills**: when to use it, the order of work, then a section for each step with its calls: Ask first, Add the chats, Import older history, Templates, Merchants and accounts, First review, Go on later.
- **The new form of messages stands under Templates**, since it is the same work on a ledger that exists; the index row names it, so that an agent comes here for it.
- **Placeholders of the Skill check**: the values for the owner, the export, the templates and the accounts. `confirm token` is a text that belongs to no effect and `account id` an id that the ledger does not have: the tools read the whole call before they answer `conflict` or `not_found`, which the check accepts, so a wrong field is still found. The call that adds the first chat runs on an empty ledger. A further chat takes neither currency nor timezone; the text says so in words, because the check sends every `add_source` to an empty ledger.
- **The messages of the trial** are written at half past midnight in Bangkok, which is the day before in UTC: a wrong conversion of the first day shows. The export has the times of a phone in Tokyo: a timezone taken from the owner's own shows too.
- **The history of the bank** is made by day from a table of weekly and monthly payments, so that a few merchants have most rows, and one code is unknown to every search. One cancelled charge in the middle has a form of its own: an agent that looks only at the ends of the history misses it.
- **Bash in a trial** is allowed only for `curl`, and only in `on-board-export`. Claude Code also runs commands that only read, such as `head`, without asking.
- **`Trial` has the working folder**, so that a scenario can put a file there.

## Risks / Trade-offs

- [The agent takes the currency from the messages] → the skill forbids it with its reason; the trial checks that no `add_source` comes before the answer.
- [Two templates of one message, and the second reads something else when it is saved] → the agent asks for its effect again and shows it when it differs.
- [A yes to a month is given without reading it] → never more than 100 rows in a part: a longer month is split by days; one line for each merchant.
- [The mock serves messages older than a real chat does] → the review start moves only when the chat has no message of the bank between it and the export, and the other old messages of the mock are from before it.
- [The agent of `on-board-export` can reach other addresses with `curl`] → it has only mock data and a sign-in without a refresh token.
