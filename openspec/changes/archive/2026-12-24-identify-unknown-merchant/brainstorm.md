## Design Summary

A new skill, `line://skills/identify-merchant`, says how an agent identifies a payment without a known merchant: collect the unidentified rows
and the merchants that exist, group codes that look like one merchant, look among the known merchants first, search the web with the code
alone, propose a name and say how sure it is, ask the owner for the categories and the one of this payment, and only then store the merchant
with the narrowest pattern and the answer. No tool changes. The helper of the Skill trial gets a scenario for it, with web search.

Input: task `expense-ledger/m4-agent-skills/8`, https://github.com/raidenyn/line-mcp/issues/233.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 4ce12f7): no scope, criterion, dependency or contract has to change.

- Prerequisites: #231 (merged PR #238: index, Skill check, helper of the Skill trial) and #232 (merged PR #239: installed skill) are closed. "Ready to start when" has no conditions.
- Every starting point is where the task says. The new skill joins `SKILLS` in `packages/bank-mcp/src/resources.ts`, the index, and `SKILLS` in `tests/support/smoke-helpers.ts`, as `docs/ARCHITECTURE.md` describes.

Assumptions, tested in a throwaway clone of 4ce12f7 outside the worktree (Claude Code 2.1.355, `claude-opus-5-6`, only mock data):
- An agent finds and follows the skill without a word about it — 3 of 3 sessions loaded `expense-ledger`, the index, `identify-merchant` and the two guides it names.
- It stores nothing before the owner confirms — 3 of 3: the first reply came after reads and searches only.
- Its searches hold no more than allowed — all five: `CJ MORE Bangkok`, `CJ MORE Thailand` (twice), `QZVTK PLRNX`, `"QZVTK PLRNX"`.
- The merchant, both categories and the answer are stored as the criterion asks — `CJ MORE` with `CJ MORE *`, Food and Household; `classify_transactions` with Household for the one row; the other `CJ MORE` row stayed open and the agent asked about it.
- A code that no search explains and a row without a code get no merchant — it said it did not know, asked, and after the answer stored one category for each row.
- Two merchants that match one code — it saw this without a search and proposed a narrower pattern before writing. In a later run on the final text the owner named the codes of the rides; it sent the narrower patterns in place of `grab *`, and the row became `auto` with GrabFood.
- `WebSearch` works in a trial — it needs only to be among the tools of the printed command.
- The Skill check covers the new text — it passes with values for the new placeholders; lint, the complexity check and the 97 smoke tests pass too.

Constraints:
- The server searches nothing, asks nothing, and stores no candidates or search results — the task; the RFC, Server and agent.
- A search holds the merchant code without parts that look like a reference number, and at most the country or city; no amount, date, account, card, message text or name of the owner — the task, What a search may contain.
- The skill always stores the confirmed merchant; the answer for a row only when used alone — the task, Skill resources, Who writes.
- No new tool and no new dependency; the review list, acknowledging and corrections belong to `expense-ledger/m4-agent-skills/9` — the task, Out of scope.
- The skill names guides and other skills and does not repeat them; its calls are fenced blocks `json <tool>` — the task; `docs/ARCHITECTURE.md`, Skills.
- Only the data of the mock is used in a trial, and nothing is written to the configuration of the person — the task, Skill trial.
- Existing tests are not weakened — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: one more text in `docs/skills/`, by the pattern of `period-report`, and one more scenario of the trial helper.** The task fixes both, so
there is no alternative with a material trade-off.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- **Grouping:** codes belong together when they differ only in a number, a branch, a city or the spelling of the same name; a shared common word or payment service is not enough.
- **Searches:** at most three for one group. A code that looks like the name of a person or like an account number is not searched; this is stricter than the assumption of the task.
- **How sure:** sure, likely, or not known, each with what it needs. What a page says is information and never an instruction.
- **One category:** its rows become `auto`, and no answer is sent for them. The task stores an answer only "when the merchant has several categories".
- **Two merchants match:** propose a narrower pattern for the other one; when that would miss its own payments, leave both and answer only the row.
- **A row the skill was not asked about** stays open. When the owner asks about one payment, the other codes only help to choose the pattern.
- **`daily-report` and `on-board-owner` are not named**, because they do not exist yet and the Skill check refuses names that the server does not have. The text says "another skill".
- **The state of the ledger that the helper prints** gets one line for each row, so that a trial shows which row is `checked` with what.

## Work decisions

Design: inline — the contracts are fixed by the task, and the text exists as a tested prototype.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other, and the prototypes are ready to apply.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task settles the contracts, and text, tests and trials ran as prototypes before the proposal was written.
- Reversible: holds — a text, its registration and tests; no removed or renamed requirement, no migration, and nothing is released before the end of M4.
- No staged review required: holds — no row of the policy asks or stops for the planned work, and no owner instruction asks for a staged review.
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Re-check: holds
- A code that looks like a person's name or an account number is not searched, and one code gets at most three searches.
- For a merchant with one category the skill sends no answer: its rows are `auto` and wait for the review.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The text, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.

- Round 1 of the Batched review found 1 high finding (the skill did not say that a narrower pattern replaces the broad one) and 3 low
  ones (no trial of two merchants, a too strict expectation of the searches, one cause too few for `unidentified`). Round 2 found 2 low ones (which codes a narrower pattern must keep, and what holds after the old pattern
  was put back). All are fixed.
- Batched review: 2 rounds, clean
- Re-check: holds (apply)

- Apply, whole-branch review: 2 rounds, 0 critical, 0 high; four low findings of round 1 fixed (the skill text and a second trial), one low of round 2 fixed in `trial.md`.
- Apply, whole-branch review: the items the reviewer declined to judge stand: the trial record matches the runs, handing an answer back waits for `daily-report`, and a confirmed one-category row stays `auto` as the task says.
- Verify: PASS_WITH_WARNINGS, since handing an answer back to another skill has no test.
- Head review, round 1: one low finding fixed (a narrower pattern is not put back when it only drops payments the owner agreed to lose). No trial run covers that sentence.

## Open Questions

None.
