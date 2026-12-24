## Design Summary

Tests and documents only, no product code. A smoke scenario walks the on-boarding and the four steps of the daily report on
the compiled server, `contracts.test.ts` checks the M2 shape of the contracts, and the rollback test uses a data root with M2
decisions as v0.2.0 does and opens it again. The guides are corrected where they contradict the tools. The question rate is
measured on chat exports the owner provides, and only counts leave that measurement.

Input: task `expense-ledger/m2-classification/20`, https://github.com/raidenyn/line-mcp/issues/199.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles; and the owner's decision of 2026-12-24
on the question rate, in Key Decisions.

Reconcile of the task with the merged code (`origin/main` at 6a0ec91): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #189 to #198 are closed by the merged PRs #201, #203 to #210 and #212. "Ready to start when" has no conditions.
- The previous release is v0.2.0, the latest tag.
- Facts filled in: the branch is `fix/199-…`, given by the conductor, not `feat/…`; the summary is the argument `include_summary` of `list_transactions`; the state before the owner's answer is the last entry of `ledger_classification_trace` whose state is not `checked`.
- A search for temporary scaffolding of M2 found none, so nothing is removed.
- The LINE mock could not add a message while it runs, which "the next day" needs. The test support gets a control route for it.

Assumptions, tested in a throwaway clone of 6a0ec91 outside the worktree:
- The whole flow works on the compiled server without a change to product code — the scenario passes there, and its sums are made from the texts of the messages.
- One call with every argument is applied whole or not at all — tested there with one bad part of each kind and a dump of every ledger table.
- v0.2.0 works on a data root with M2 decisions — run there with the real release, built from its tag: `get_transactions`, `summarize_transactions`, `manage_categories` and `manage_templates` answered, and this build then listed the same transactions and summary. `prototype/old-release.test.ts.txt` is that run.
- The tests notice a break — six breaks of product code, one at a time (merchant condition, tag condition, stale tokens accepted, marked duplicates shown and counted, acknowledge without effect, duplicate marks removed at a start), each failed one of them.
- The question rate can be read from the trace of a data root made from exports, without LINE — a trial with an invented export gave the expected counts.
- Nothing else breaks — lint, `openspec validate`, the 2065 unit tests and the 96 smoke tests pass there.

Constraints:
- No product code, no new dependency, no agent skill, nothing of M3 or M4; work that an earlier task left undone is reported and not finished — the task, Out of scope.
- Existing tests are not weakened; the three tests the task names as unstable are run alone when they fail — the task, last acceptance criterion.
- Only counts per month of the owner's data are written down, without message text, merchants or amounts — the task, Rate on the owner's data, and Key Decisions.
- The contracts are frozen or provisional and are consumed as they are — RFC, Contracts.
- The accepted RFC changes under `## Amendments` only — the task, fourth acceptance criterion.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: prove each claim at its own boundary**, as the last task of M1 did: the flow through the compiled CLI and the LINE mock,
the contracts through an MCP client on the real tools, the rollback through `createServer` on one data root with what v0.2.0
defines and writes.

Rejected:
- Running the real v0.2.0 in the suite: it needs a second checkout, an install and a build in every run. It was run once by hand during planning.
- Several smoke scenarios: each would repeat the on-boarding and start a server; the steps build on each other.
- A measuring command in the product: the RFC gives the trace no reader, and the number is needed once.

## Key Decisions

- **2026-12-24, owner, on how the question rate is measured:** "Exports only (Recommended)". The option read: "You provide exports of a few bank chats and their timezone. No LINE sign-in, so none of your LINE sessions can be affected. The counts cover the period of the exports. The pull request waits for your files and your one round of answers."

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- The daily report is one scenario. It registers the source before the templates, the order in which the effect of a template write can check anything.
- The measurement is a script and one query outside the product, on a temporary data root outside the repository.
- "Just before the owner's answer" is the state of the last trace entry before the transaction became `checked`; an open one counts by its state now; one without an entry is `unidentified`.
- The guides told the agent to save templates before `add_source`, where the write checks no message (`source_registered: false`). Both overviews, two tool guides and the README now give the order that `manage_accounts` already gives.
- The daily report of both overviews names `duplicates`, which the guide of `classify_transactions` already has.

## Work decisions

Design: inline — no product code, and the tests exist as prototypes.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tests share support files, the measurement needs this thread's owner, and each task is small.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task and the RFC settle what is proved, and all tests and documents ran as a prototype before the proposal was written.
- Reversible: holds — tests, documents and one added requirement; no product code, no schema step, no migration.
- No staged review required: holds — the one point a policy row gives to the owner, the data for the measurement, is answered; no owner instruction asks for a staged review.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The daily report is one smoke scenario, and the LINE mock can deliver messages while it runs.
- The guides now put `add_source` before the templates.
- The real v0.2.0 was run once by hand on a data root with M2 decisions and is not part of the suite.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- First round of the batched review: two high findings (the measurement relied on tools that need LINE or do not show unread messages; the rollback test had no decision on a correction) and one low (order of two steps), all fixed.
- The tests and documents were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- `origin/main` was merged into the branch before the first task (#213 and #214).
- The question rate covers one bank chat, the one the owner provided; the data root was kept outside the repository because the owner asked for it.

## Open Questions

None. The exports and the owner's round of answers are a step of the plan.

## Questions to the owner

### 2026-12-24: Measure the question rate now, or defer it?

Question: "Should I measure now, or defer it?" Options: defer to M4 (recommended), defer to M3, measure now on a data root the owner names.

Answer: "What could be the data root for you? I can auth my line account on your session and provide you export from a few bank chats for historical data (line servers expose only last 7 days messages). Can it work?"

### 2026-12-24: How should it be measured?

Question: exports with a LINE sign-in, or exports only. The thread also said: the data root is temporary and outside the repository; text of bank messages may enter the session; the pull request and the RFC get only counts per month; the data root and the copies of the exports are deleted afterwards, unless the owner wants to keep them.

Answer: "Exports only (Recommended)".

### 2026-12-24: The exports for the measurement

Question: exports of the bank chats, best three months or more, the timezone of the device and the base currency; options: files attached or path given, later, or defer the measurement.

Answer: "Files attached/path given", with one export of a bank chat.

### 2026-12-24: The owner's round of answers

Question: is the proposal of merchants and categories (shown in the thread, not recorded here) right; were the device on Bangkok time and the base currency THB; what happens to the data root and the working copy afterwards.

Answer: "Right as proposed (Recommended)"; "Yes, Bangkok and THB"; "Keep them". The data root stays outside the repository.
