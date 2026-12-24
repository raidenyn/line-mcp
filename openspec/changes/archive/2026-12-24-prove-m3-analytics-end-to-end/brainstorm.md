## Design Summary

Tests and documents only, no product code. A smoke scenario asks the compiled server for the weekly report, a category by month
and a tagged trip and compares every figure with sums made from the bank messages. `contracts.test.ts` combines every filter field with
every breakdown. A script outside the product compares the figures with the listed rows on a data root made from the owner's real
export, and only counts, durations and pass or fail leave that test. The guides are corrected where they name one tool too few.

Input: task `expense-ledger/m3-analytics/6`, https://github.com/raidenyn/line-mcp/issues/226.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles; and the owner's decisions of 2026-12-24 on the real
data, in Key Decisions.

Reconcile of the task with the merged code (`origin/main` at 4fca988): no scope, criterion, dependency or contract has to change.

- Prerequisites: #223, #224 and #225 are closed by the merged PRs #227, #228 and #229. "Ready to start when" has no conditions.
- Facts filled in: the branch is `fix/226-…`, given by the conductor, not `feat/…`. The fields that key 5 added are `previous`, `previous_period`, `previous_same_span` and `daily_average` with `days`; the number of groups in `other` is `group_count`.
- One assumption proved wrong, with a fix inside scope: the data root kept from #199 no longer exists, because it was under `/tmp`, which is held in memory. The owner gave the export again; a new data root holds the same 1,387 transactions.
- A search for temporary scaffolding of M3 found none, so nothing is removed.

Assumptions, tested in a throwaway clone of 4fca988 outside the worktree and on a copy of the new data root:
- The figures are right on real data — `prototype/real-data.mjs.txt` compared 1,551 answers with sums of listed rows, and 45,512 group filters with the rows they select: no difference.
- The three flows work on the compiled server without a change to product code — the scenario passes, with sums made from the texts of the messages.
- Every filter field combines with every breakdown — 37 new contract tests pass.
- The tests notice a break — a truncated share failed the smoke scenario and the real-data test; a wrong filter for transactions without a card failed the contract tests.
- The LINE mock delivers only messages newer than its last one — so the months of the scenario are July to September 2026.

Constraints:
- No product code, no new dependency, no agent skill, no faster query, no release; work that an earlier task left undone is reported and not finished — the task, Out of scope.
- Existing tests are not weakened; those the task names as unstable are run alone when they fail — the task, last acceptance criterion.
- Of the owner's data only counts, durations and pass or fail are written down: no message text, amount, merchant or account — the task, Test on the owner's data.
- The contracts are consumed as they are — the task, Rule.
- The accepted RFC changes under `## Amendments` only — the task, third acceptance criterion.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function in `tests/` has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: prove each claim at its own boundary**, as the last tasks of M1 and M2 did: the flow through the compiled CLI and the LINE
mock, the contracts through an MCP client on the real tools, the real data with a script that computes every figure a second time.

Rejected:
- A command of the product for the test on real data: it is needed once, and the script can be kept in the change folder.
- Several smoke scenarios: each would repeat the on-boarding and start a server.
- Timing during the comparison: four processes run at once there, so the times are taken afterwards with nothing else running.

## Key Decisions

- **2026-12-24, owner, on the data:** "I don't have the data. I ca provide you line chat export again. Please find a good persistent place for the data to reuse in the future. tmp is bed choice as it could be easily erased." The export, its templates and the data root are now in a private folder on a persistent volume, outside every repository. The agent memory note `owner-bank-data` has the place.
- **2026-12-24, owner, on the export:** "Use the attached file (Recommended)". The option read: "You send nothing. I copy that file to the new place, check that it is the bank chat export, and use Bangkok time and THB as you confirmed for #199. If it is something else, I stop reading it and ask again." The owner also attached the export once more; both files are identical.
- **2026-12-24, owner, on the labels:** "Test labels by me (Recommended)". The option read: "I group real transactions into merchants, categories, tags and cards, and mark a few as checked, refunded or duplicate, on the test copy only. You answer nothing more. The report says that the transactions are real and the labels are not yours. The arithmetic is tested just as well."

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- The smoke scenario is one test. The weekly report asks for a finished week by its days, so its answer is the same whenever the test runs; the running week is one more request.
- The test on real data uses invented exchange rates, because the server may reach nothing but the machine it runs on.
- In the comparison the compiled tools run on the ledger without a catch-up before each answer: the messages do not change there, and the catch-up took most of the time. The timing uses the whole server.

## Work decisions

Design: inline — no product code, and the tests exist as prototypes.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks are small and the prototypes are ready to apply.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task and the RFC settle what is proved, and all tests, documents and the real-data test ran as prototypes before the proposal was written.
- Reversible: holds — tests, documents and one added requirement; no product code, no schema step, no migration.
- No staged review required: holds — the one point the task gives to the owner, the data and the consent, is answered; no owner instruction asks for a staged review.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The kept data root of #199 was gone; a new one was built from the same export and is kept in a persistent private folder.
- The smoke scenario is one test, for a finished week given by its days.
- The test on real data uses invented exchange rates and, for the comparison, no catch-up before each answer.
- The tests and documents were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- First round of the batched review: two high findings (the script named the currencies of the owner's data; the clean-up of the copy could do nothing without a sign) and five low ones, all fixed.

## Open Questions

None.

## Questions to the owner

### 2026-12-24: The data root and the consent

Question: may the test use the data root kept from #199, on a copy, with LINE and the rate service blocked and only counts, durations and pass or fail written down; and where is it? Options: the owner gives the path, the agent looks for it, another data root, defer the test.

Answer: see Key Decisions, "on the data".

### 2026-12-24: Which export, and who makes the labels

Question: use the export that was still attached to the thread of #199, that file and more chats, or a new one; and are merchants, categories, tags, cards and marks made by the agent for the test, confirmed by the owner, or left out.

Answer: "Use the attached file (Recommended)" and "Test labels by me (Recommended)".
