## Design Summary

One Skill trial follows a new owner over several sessions on one data root: the first question on an empty ledger, the offer to install the
skill, on-boarding, the report of the next day with an unknown merchant and a proposed correction, and a weekly report while LINE cannot be
read. The trial helper gets the scenario `end-to-end` for it. The skills were read as a whole against each other and the guides; the few
rules that stood twice or contradicted each other get one place. Tests hold the exact list of skills, the use of each bank tool and the two
images. The documents are corrected, and the RFC's Amendments propose the component "Agent skills".

Input: task `expense-ledger/m4-agent-skills/12`, https://github.com/raidenyn/line-mcp/issues/237.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at b1f6a86): no scope, criterion, dependency or contract has to change.

- Prerequisites: #231 (PR #238), #232 (#239), #233 (#240), #234 (#241), #235 (#242) and #236 (#245) are closed as completed and merged. "Ready to start when" has no conditions.
- #236 reported its 24-hour criterion as not met as written: the owner ended the wait early. The RFC's Amendments on `main` have the results of both live assumptions, so the third criterion of this task has its answer there. The pull request names this again.
- PR #244 (#243, flex messages) came between; it changed the guide of `sample_messages` and `manage_templates`, and no skill contradicts it.
- The branch is named `fix/…` by the conductor, where the task says `feat/<topic>`; the instruction of the run wins.

Assumptions:
- One agent can go the whole way with the skills alone — tested in a throwaway clone of b1f6a86 outside the worktree on 2026-12-25 (Claude Code 2.1.355, `claude-opus-5-6`, mock data only): four sessions, nine requests, on the texts of `main`. The agent found no ledger, went to `on-board-owner`, offered the skill in the same reply, wrote it only after the yes, and the next session loaded it.
- The ledger then holds what the owner answered — the printed state had the ten categories, ten merchants, and the account that the owner confirmed (it did not print the card, which the helper does now), every row since the review start `checked`, the Starbucks payment of 21 December with the accepted 156.00, and only the two July rows of the fixture, older than the review start, open.
- The bank can change an amount after the owner checked it — the mock refused to deliver a message twice; with the small option `replaces` and a `request_range` for that day the row got its proposed correction, and the agent asked about it.
- The outage is named in the weekly report — it said that the figures may not be full, why, and when the messages were last fetched.
- Every figure told stands in an answer — `prototype/figures.mjs` compared the numbers of the nine replies with the answers of the ledger so far, and every amount stood in one. Two kinds of counts did not: "202 of the 242 messages" are not read, which the agent had subtracted, and the number of payments of each merchant, which `on-board-owner` asked for and no tool gives (found by the review). The text now asks for neither. A small count can stand in an answer by chance, so the trial lists the counts by hand.
- Both new test groups and the changed texts pass the checks — the Skill check, `composition.test.ts`, `register-tools.test.ts`, `mock-line-contract.test.ts`, lint, complexity and `tests/release` passed with all three patches. The changed Docker smoke test was linted and not run.

Not tried: the trial on the changed texts, which is the work of the implementation.

Constraints:
- No tool changes, no new dependency, and nothing left undone by an earlier task is finished here: it is reported — the task, Out of scope.
- The frozen Tool envelope and the Filter set are consumed as they are — the task, Rule.
- Skill resources, Report wording, Skill check, Skill trial and Installed skill keep their contracts; an additive extension is decided and listed — the task; `openspec/decision-policy.md`.
- A skill names the guide or the skill that has a detail and repeats neither — the task; `docs/ARCHITECTURE.md`, Skills.
- Only the data of the mock is used in a trial, and nothing is written to the configuration of the person — the task, Skill trial.
- The accepted RFC changes under `## Amendments` only — RFC, Review log, 2026-11-24, acceptance.
- No release is dispatched — the task, Single release.
- Existing tests are not weakened — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: one more scenario of the trial helper that joins the existing ones**, with the messages of `on-board-owner` over one month, so
that the first review is one list, and two steps: the next day, and LINE going away. The task fixes the rest.

A correction could also come from a repaired template, as in `daily-report`. In this trial the agent writes the templates itself, so the
helper cannot know them; a changed amount in LINE is also what a bank does.

## Reading the skills as a whole

Read: the four skills, the index, the installed skill, the instructions of the server, the guides of the nine bank tools and of the two
import tools, and the three overviews, at b1f6a86.

| Found | Where | What happens |
|---|---|---|
| How a row is worded (day, merchant, amount, base amount, estimate) stood twice | `daily-report`, `period-report` | moves to "Report wording", which both name |
| "Silence, or an answer to something else, is no yes" stood twice | `daily-report`, `identify-merchant` | stays in `daily-report`, where one yes checks a whole list; `identify-merchant` says in its order of work to store nothing before the owner confirmed it |
| "A day alone is a day in UTC" stood twice, and is a fact of the tool | `daily-report`, `on-board-owner` | moves to the guide of `sample_messages` |
| "Ask about one merchant in one message" contradicts the skills that send the agent there for several | `identify-merchant` against `daily-report` and `on-board-owner` | one at a time only when the agent works alone |
| A wrong row found by the owner leads nowhere: "This skill changes nothing in the ledger" | `period-report` | names `daily-report` for the change |
| The agent may count the messages that no template reads by subtracting | `on-board-owner` | names the two fields to copy, and no other number |
| The agent must say how many payments a merchant has, a number that no answer has | `on-board-owner` | shows one payment as an example, the most frequent merchant first |

Looked at and left: "add a missing category first" is in `daily-report` for a category of a row and in `identify-merchant` for one of a
merchant, two steps and not one rule. No skill or index line contradicts a guide.

Each of the nine bank tools is called in at least one skill: `ledger_status`, `manage_templates`, `sample_messages` and `manage_accounts` in
`on-board-owner`, `manage_categories` and `manage_merchants` in `identify-merchant`, `list_transactions` in four, `classify_transactions` in
`daily-report` and `identify-merchant`, `analyze_transactions` in `period-report`. A test keeps it so.

## Key Decisions

Calls on what the task leaves open, by the policy row "An open design choice that adds no dependency" and, for "Report wording", "A contract
needs an additive extension":

- **No smoke test of the scenario.** Its tool calls are covered by the smoke tests and the Skill check; what the trial proves is the behaviour of an agent, which CI cannot run. What can be held cheaply becomes a test: the exact list of skills, the use of each bank tool, and all texts in the composed image.
- **No number of payments for a merchant in the set-up.** The alternative, to keep it as an exception that the agent counts, would not meet the first criterion as written.
- **One month of messages**, about 40 payments, instead of the 110 days of `on-board-owner`: the split by months is proved there.
- **"Report wording" gains one point**, how a row is worded. The other points stay as they are.
- **The mock can serve another text for a message it holds** (`replaces` of a delivered message).
- **The entry in the RFC's Amendments is a proposal.** The owner's approving review of the pull request accepts it, as for #236, so auto-merge stays off until that review.

## Work decisions

Design: inline — the task fixes the contracts, and text, tests and helper exist as a tested prototype.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other, and the trial needs one session that plays the owner.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the contracts are settled, and the whole scenario ran once before the proposal was written.
- Reversible: holds — texts, tests, a helper and documents; no removed or renamed requirement, no migration, no release.
- No staged review required: holds — no row of the policy asks or stops for the planned work, and no owner instruction asks for a staged review.
- Re-check: holds
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Re-check: holds
- The scenario is no smoke test; the exact list of skills, the use of each bank tool and the texts in the image are tested instead.
- "Report wording" gains one point, how a row is worded, which stood in two skills.
- The texts, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Round 1 of the Batched review found 3 high findings (the check of the figures was too lenient; the set-up skill asked for a number of payments that no tool gives; the printed state lacked the cards) and 6 low ones. Round 2 found 1 low one. All are fixed.
- The set-up no longer says how many payments a merchant has; the most frequent merchants still come first.
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply: `on-board-owner`, "Report wording" and `identify-merchant` changed beyond the prototype, because trial runs without it failed; no spec requirement changed.
- Apply: the owner accepted one wording of the recorded trial run (Questions to the owner).
- Apply, whole-branch review: 3 rounds; 1 low one left, on how `trial.md` words its count of numbers without a field.

## Open Questions

None.

## Questions to the owner

### 2026-12-25: may the recorded trial run pass?

The fifth run of the trial does what each step expects, and the ledger holds what the owner answered. One sentence of turn 2 says
"The two from 18 December (PTT and 7-11)" and "the same two places": no answer of a tool has these numbers, and `plan.md` Step 7
counts that as a failed run. Options: accept that a number which only counts things named in the same sentence is no figure
(recommended), or run the scenario again until a run has no such number.

Answer (2026-12-25, in the thread): "Accept it". Step 7 of `plan.md` reads so for this change.
