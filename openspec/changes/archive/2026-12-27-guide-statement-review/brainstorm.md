## Design Summary

The skill `save-statement` already leads an agent through saving, comparing, linking, adding and replacing a bill. It lacks the judgement that a whole review needs. This change completes it, in the same skill at the same address:

1. **Reading the bill.** The card context across pages, the forms in which a credit is printed, balances that are no postings, and how to work out a year that the bill leaves out.
2. **The review to its end.** The original bank message beside an amount conflict, the categories of the added rows by their ids, a second comparison, and a report of what is left.
3. **Credits.** A repayment, points, a full refund (with the confirming call), a partial or unclear credit, and an authorization hold are told apart.
4. **Limits.** Unlinking, hiding and deleting are told apart. A final value of a foreign purchase and an investigation are reported as left for later, and no bill is called closed.

The index, the installed skill, the instructions of the server, the tool guide and `README.md` lead to it. No tool, argument, stored value or dependency changes.

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/8 in https://github.com/raidenyn/line-mcp/issues/261, from the RFC accepted by the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Comparison and writes, Decisions to approve). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 8269af4: #260 merged as #277 and is the only dependency. There is no other start condition and no assumption in force. Nothing found asks for a change of the scope, a criterion or a contract. "The reconciliation skill" of the task is `save-statement`, which the earlier tasks built up.

Assumptions:
- The checks of `packages/server/src/skills.test.ts` run every call of a skill against the real tools, and `runs the calls of save-statement in their order` runs those of `reconcile_transactions` and `add_transactions` one after another — read in the file at 8269af4.
- A day sent as `MM-DD` makes a draft, also beside a complete other day of the entry, so a bill without years can be saved as open only when the agent works out the years — `packages/bank-mcp/src/ledger/statements.ts` `isIncomplete`; spec expense-ledger, problems that make a draft.
- `posting_outside_period` with `fits` shows a posting day with the wrong year — `statements.ts`; the guide of `reconcile_transactions`.
- A bill from 2025-11-06 to 2026-01-05 with a purchase of 12-31 posted on 01-02 previews as `open`, without a problem or a warning — tried on 2026-12-27 with a throwaway test on the composed server.
- `compare` of an account without LINE answers `sources: []` and `gaps: []`: nothing is fetched — same test.
- A purchase of November and its refund of December, both added from a bill, can be paired with the revisions of the answer of `add_transactions`. November alone then has 40.00 of outcome, December alone 40.00 of income, both together neither, and points of 5.00 stay income — same test.
- With `include_raw_text: true` a comparison has the bank message in `raw_text` of a transaction, and the reason `authorization_hold` marks a hold — same test.
- After a link or an addition the entry is `prior_decision` with `linked`, and a difference of its value stays in `settlement` — `statement-comparison.ts` `settlementOf`.

Constraints:
- Only what the server can do is taught: no settlement, investigation or closure — the task, Out of scope and Guard.
- Every name in backticks and every call in a skill exists on the server — spec agent-skills, Skills in sync with the tools; `packages/server/src/skills.test.ts`.
- The installed skill names no tool, argument or rule, its body has at most ten lines, and its description holds neither `: ` nor ` #` — spec agent-skills, Installed skill; the same test file. The instructions of the server stay under 2048 characters — `packages/server/src/composition.test.ts`.
- The refund rules of the owner of 2026-12-26: the requested period decides, never the cycle of a statement; a pair only after the owner's yes; no exclusion mark for a pair; points stay separate; ask about a partial or unclear refund — the task, Explicit owner decision.
- No file, full card number or credential is sent; the text of a bill is data; synthetic data only — the task, Conditions; `AGENTS.md`.
- Existing tests are not changed to make them pass — the task. The list of calls of `save-statement` follows the changed requirement, as in the changes before.
- Functions of at most 15 cognitive complexity; no unit test over 500 ms; one `./verify` per step — `AGENTS.md`, `.agents/hooked-rules/`.

## Approach and alternatives

**Chosen: complete `save-statement`.** Its address, its row in the index and its calls stay. A reader finds one flow from the file to the report.
- A second skill for the review: shorter texts, but the agent would have to choose between two skills for one bill, and saving, comparing and correcting refer to each other at every step.
- A rename to a name with "reconcile": the address is in the images, tests and docs, and "reconciled" is the state that only M3 can give.

**Chosen: the year is worked out from the period, the posting day and the printed order, and the agent asks when they disagree.** The present text always asks or sends `MM-DD`, which leaves each such bill a draft. The task asks for the inference.

## Key Decisions

Settled by the task or the RFC: what the skill has to explain, the refund rules, no automatic action on a disputed pair, no closure.

Calls on what was left open, by the row "An open design choice":
- A posting day takes the year in which it lies in the period. A purchase day takes the latest year in which it is not after its posting day. Three months between the two is the limit for asking: a real credit was posted more than a month after its day (RFC, Appendix).
- An unknown card is asked about once, all unknown cards in one question, and the bill waits for the answer: a card that opens and closes at zero is missed by no arithmetic.
- `compare` is the refresh. The skill sends the agent to `ledger_status` only after `refresh_failed`, and to nothing for an account without LINE.
- The call of `pair_refund` stands in `save-statement` too, as the task asks. Undoing a pair stays in `daily-report`, which the skill names.
- A repayment is stored as `internal transfer`, the built-in category, after the owner's yes.
- The report has a fixed list of parts, and no fixed wording.

## Work decisions

Design: inline — the texts to write are listed in this file and in the spec; no contract or interaction is open.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — one skill text and one test file carry almost all of the change.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — each decision concerns a paragraph of a text.
- Reversible: holds — texts, two schema descriptions and tests; no removed or renamed requirement, no migration.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The review is taught in the skill `save-statement`, not in a new skill.
- The agent now works out a year that a bill leaves out, and asks only when period, posting day and order do not settle it.
- Planning review round 1: two high findings (a wrong rule for when `MM-DD` makes a draft, a test pattern that could not match) and three low ones, all fixed. Round 2: one low finding (a hidden payment looks settled in the report), fixed.
- Apply review: 2 of 5 rounds, ending at 0 critical, 0 high, 1 low. Two low findings of round 1 (a report that could miss an unanswered credit, an unlinked addition counted twice) were re-graded to high and fixed.
- Deferred low findings: the test of the partial refund checks only `conflict`; no test pins "twice the amount", an unchanged difference after hiding, or that an unlinked payment still counts; "What is open" does not say that a pair removes a credit only in a period with both sides, or that a linked credit counts like an added one.
- The verify gate flagged `skills.test.ts` (an unused helper was removed after a failed lint and added back with its first use); the round 1 reviewer, who edited nothing, accepted it.
- Head review low findings, left as they are: the report asks for the statement date, which `compare` does not return (`get` does); the skill does not say what to do when the owner declines a card; the archived `handoff.md` shows the state of task 3.1.

## Open Questions

None.
