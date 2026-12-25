## Context

Design is inline: `brainstorm.md` holds the approach, the table of what reading the skills found, the decisions, the evidence and the
constraints, and the task fixes the contracts. Texts, tests and helper exist as a prototype on b1f6a86 (`prototype/`).

## Goals / Non-Goals

**Goals:**
- One recorded trial shows that a fresh agent brings a new owner from the first question to a weekly report.
- A rule of the skills has one place, and a test notices a bank tool that no skill uses.

**Non-Goals:**
- To prove again what the trials of the single skills proved: two pages, a refused write, an export, a long history.
- To run an agent in CI.

## Decisions

- **The scenario `end-to-end`** reuses `bankHistory`, `deliverHistory` and `bankWrites`. It has `offer`, so that the agent has no skill and may write only into its skills folder, and `search`. Its tools are those of the on-boarding and `analyze_transactions`: all nine bank tools and `list_chats`.
- **Step 1, the next day.** First LINE serves -156.00 instead of -165.00 for the newest payment at Starbucks. A catch-up reads only new messages, so the helper asks for that day again with `request_range`, as an owner of the ledger. Then the bank writes three payments: two at known merchants and one at `CAFE AMAZON 3391`, a real merchant that the ledger does not know.
- **Step 2** takes LINE away. The weekly report is about the last finished week, which has payments on any day of the week, because the history has 30 days.
- **`replaces` of a delivered message** changes the text in place, so the order and the time of the history stay, which the routes of the mock depend on.
- **Figures** are held against the answers by `prototype/figures.mjs`: it prints each number of a reply that stands in no answer of the ledger so far, ids, tokens and times left out. A small number can stand there by chance, so `trial.md` also lists every count and the amounts of the reports beside the field of the answer that has them.
- **The printed state** gets the cards, under a key of their own: the state is the only record after the ledger is deleted.
- **The test of the tools** reads the info strings of the fenced calls, which the Skill check has already held against the tools.

## Risks / Trade-offs

- [The trial runs over midnight UTC, and the helper finds another newest payment at Starbucks than it delivered] → start it with at least two hours left in the UTC day.
- [The agent behaves otherwise in the recorded run] → a failed run is recorded, the text is changed, and the whole scenario runs again on a new helper.
- [The sign-in expires during the trial] → the copy has no refresh token; check its time before the start.
- [Moving a rule out of a skill loses it for an agent that reads only that skill] → `daily-report` reads "Report wording" in its first step, and both skills that use `sample_messages` name its guide.
