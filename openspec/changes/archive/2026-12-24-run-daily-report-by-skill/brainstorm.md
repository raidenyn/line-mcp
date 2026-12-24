## Design Summary

A new skill, `line://skills/daily-report`, says how an agent runs the daily report: read every page of what needs review with its summary and
tokens, show every row, ask only about what is open, store everything in one call, and show the same days again. Unknown merchants come first,
by `identify-merchant`. A refused write is read again, shown and asked again. No tool changes. The helper of the Skill trial gets a scenario
whose ledger changes between the messages of the owner.

Input: task `expense-ledger/m4-agent-skills/9`, https://github.com/raidenyn/line-mcp/issues/234.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 5822dfe): no scope, criterion, dependency or contract has to change.

- Prerequisites: #231 (merged PR #238: index, Report wording, Skill check, helper of the Skill trial) and #233 (merged PR #240: `identify-merchant`) are closed. "Ready to start when" has no conditions.
- Every starting point is where the task says. The new skill joins `SKILLS` in `packages/bank-mcp/src/resources.ts`, the index, and `SKILLS` in `tests/support/smoke-helpers.ts`, as `docs/ARCHITECTURE.md` describes.

Assumptions, tested in a throwaway clone of 5822dfe outside the worktree (Claude Code 2.1.355, `claude-opus-5-6`, only mock data). Session 1
ran the whole scenario on the first text of the skill; sessions 2 and 3 ran the first report on later
texts, 3 on the one after round 1 of the planning review:
- An agent finds and follows the skill without a word about it — 3 of 3 sessions loaded `expense-ledger`, the index, `daily-report`, the two guides and `period-report`.
- It reads both pages, asks only about the row without a category and the corrections, and stores all in one call — sessions 1 and 2, with two tokens, one answer and every decision; the figures it showed are those of `summary`.
- A day on which every row has a category needs one yes and one write with only the token and the key — session 1.
- `identify-merchant` hands its answer back — session 1: one search, one message with all questions, `add_merchant`, the list again, and one `classify_transactions` with the category of the row, a refund the owner mentioned, and the new token.
- A refused write is shown and asked again, and the outage is named — session 1: it said that nothing was stored, showed the changed row before and after, said that the list may miss payments with the time of the last fetch, asked, and wrote with a new token and a new key.
- A row with a category that the owner left for tomorrow stays open — session 3: no token for its page, answers for the other seven `auto` rows of it, and the token of the other page.
- A total that moved and a missing payment — session 1: it explained the total from the change log, and asked LINE again with `request_range`, which failed in the outage; it said so.
- A page of 50 rows fits into one answer of the client; the two pages of 58 rows were read and shown in full.
- The Skill check covers the new text — it passes with values for the new placeholders; lint, the complexity check, `tests/release` and the 97 smoke tests pass too.

Not tried, and left to the trial of the implementation: the final wording of "Merchants first" and of the refusal (changed after session 1), and what round 2 of the planning review added (a page read again before a write without its token, a gap in LINE, a row that moved to another day).

Constraints:
- The server keeps no report position, asks nothing and schedules nothing — the task; the RFC, No report state and Server-agent scope.
- Never a guessed category, and no token for a page that the owner did not see — `classify_transactions` guide; the RFC, Acknowledge to check.
- `identify-merchant` stores the merchant; this skill stores the answers in its one write — the task, Skill resources, Who writes.
- No change of `classify_transactions` or its guide except a mistake; where the skill now says it, the guide may name the skill — the task.
- The skill names guides and other skills and does not repeat them; its calls are fenced blocks `json <tool>` — the task; `docs/ARCHITECTURE.md`, Skills.
- No new tool and no new dependency — the task, Out of scope.
- Setting up the ledger and the first review of old history belong to `expense-ledger/m4-agent-skills/10` — the task, Out of scope.
- Only the data of the mock is used in a trial, and nothing is written to the configuration of the person — the task, Skill trial.
- Existing tests are not weakened — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: one more text in `docs/skills/`, by the pattern of `period-report` and `identify-merchant`, and one more scenario of the trial
helper.** The task fixes both, so there is no alternative with a material trade-off.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- **A long list** is shown in full: one short line for each row, grouped by category, the rows of one merchant on one line with the day and amount of each. A yes checks exactly what was shown, so nothing is shortened to "and 20 more".
- **Pages of 50 rows**, so that one answer stays small enough for a client to show the agent.
- **One message has all questions**, those of `identify-merchant` included, and a last one about all other rows.
- **After a merchant was stored** the whole list is read again. The yes still holds when only rows changed that the owner has just answered, as they said; otherwise the changed rows are shown and the yes is asked again.
- **The days of the final list** are those of the rows of the list. A single much older row, there for its correction or found by a new request, does not stretch them and is read by its id.
- **A categorised row that the owner leaves undecided**: no token for its page, since the token would check it for good; the other rows of the page get answers with the category that was shown and accepted.
- **A key for each new call**, and the same one only for a repeat of the same call.
- **The guide of `classify_transactions`** gets one sentence that names the skill; its steps stay, since they are the side of the tool.
- **Steps in a trial:** a scenario can have steps, which SIGUSR2 runs one after the other. A page has to change between the answer of the agent and that of the owner, which a ledger prepared once cannot show.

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
- Every row of a long list is shown, and the yes of the owner is asked again after a merchant write only when other rows changed than those they answered.
- The text, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Round 1 of the Batched review found 3 high findings, all in the text of the skill (a categorised row that the owner leaves undecided, facts missing in the line of a row, days that LINE does not have any more) and 4 low ones. Round 2 found 4 low ones, also in the text. All are fixed.
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 3 rounds, no critical or high finding; three low findings fixed in the text of the skill, one low finding left: the example `until` of a missing payment (23:59:59) does not cover the last 999 ms of the day.
- Head review: one round, no critical or high finding. Its three low findings are fixed: a page read again that ends with other rows makes the agent read the whole list; the example `until` covers the whole day (the low finding left after apply); two stale notes of the change folder.

## Open Questions

None.
