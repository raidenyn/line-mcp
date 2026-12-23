## Design Summary

M1 is built; this change proves it. One new smoke scenario walks the whole M1 flow over the compiled composed server and the LINE mock.
One new test in `packages/server` proves that release v0.2.0 can run again on a data root the M1 server has used. One new test file in
`packages/bank-mcp` checks the four RFC contracts in their complete M1 shape. The cost of the compare step is measured, and the RFC and
`docs/ARCHITECTURE.md` record the result, together with the state of the other three assumptions M1 owns. No product code changes.

Input: task `expense-ledger/m1-ledger/13`, https://github.com/raidenyn/line-mcp/issues/144.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles; and the owner's decision of 2026-12-23 on the
two live LINE checks, recorded under "Questions to the owner".

Reconcile of the task with the merged code (`origin/main` at 1395690): no scope, criterion, dependency or contract has to change.

- Prerequisites #131 to #143 are closed, merged as PRs #163, #168, #176 to #186.
- `npm run …` in the task is `pnpm run …` since the move to pnpm.
- The task names `fx_rates`; the table is `ledger_fx_rates`, as all tables of the ledger carry the prefix.
- `request_range` refuses the write keys. This is merged behaviour of the main spec (#139), so the contract test lists it as a read.
- `sample_messages` answers a LINE outage with `internal_error` and `details.reason: line_unavailable`; the six codes stay six.
- The branch is `fix/…`, given by the conductor, not `feat/…`.
- The main spec has requirements for template files and the legacy categories after a rollback, and none for the LINE cache schema.

Assumptions, each tested on 2026-12-23 in a scratch copy of the repository:
- The whole flow runs in one smoke scenario over the existing mock and TCP gate — holds: passes in about 6.5 s, without a change to the mock.
- The real `createServer` can be driven through M1 use in process and leaves both databases with the v0.2.0 definitions — holds.
- `tests/support/template-store-v0.2.0.ts`, the loader of that release, reads the saved templates and aliases — holds.
- All four contracts can be checked through an MCP client in one file — holds: 17 tests pass.
- The new tests catch a defect — holds: ignoring the account or the category filter, a source port that ignores its range, and
  another default order each fail a contract test; never revising a transaction fails the smoke scenario; an extra index in the message
  cache fails the rollback test.
- Compare cost — measured with half of the messages read by one template, 11 refreshes with nothing new, Node 26.15.1 on the
  development container: median 12 ms for 1,000 cached messages, 110 ms for 10,000, 647 ms for 50,000. It grows linearly.
  The first read of the same chat takes 0.5 s, 4.2 s and 19.4 s.
- FX coverage — measured in PR #181: the provider has THB, USD, EUR, GBP, JPY, HUF, IDR, KRW and ISK; it has no KWD, CLF, BHD or VND,
  and a transaction in one of those is stored without a value in the base currency, unless the message states one.
- Session error and Hourly fetch need a real account and were not observed. In the code only HTTP 401 and the local sign-in state give
  `line_session_expired`; every LINE business code gives `unavailable`.

Constraints:
- No undone feature work, no faster compare, no M2 behaviour, no new dependency — the task, Out of scope.
- Existing tests are not changed or removed to make them pass — the task, If it does not fit.
- The four contracts are consumed as frozen; a wrong one means stop and propose an RFC amendment — the task, Rule.
- After acceptance only status, clarifications and amendments of the RFC change — RFC, Review log, 2026-11-24, acceptance.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- `pnpm run verify:all` runs — the task, Conditions.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.
- Never two servers on one data root — `AGENTS.md`.

## Approach and alternatives

**Chosen: three tests at the boundary each claim is about**: the compiled server for the flow, the server package for the data root,
the MCP client of the bank package for the contracts.

- Running the published v0.2.0 image on the data root would prove the rollback more directly. It needs Docker and the network in a
  unit suite. The repository already has that release's template loader as a fixture, and its two schemas are three statements.
- Checking the contracts over the existing test files leaves no one place that a later milestone can compare itself with.
- A benchmark kept in the repository would need a time limit, and a time limit fails on a slow machine. The script is in `plan.md`.

## Key Decisions

- **Owner, 2026-12-23: "Defer both checks"** for Session error and Hourly fetch. They are due before the M4 release.
- The remaining decisions are the agent's calls inside the open choices of the task:
  - The contract lists hold at least the M1 shape for the fields and columns that later milestones extend, and exactly the M1 shape for
    port members and tool actions, where an addition must be sorted into reads, lists and writes.
  - The rollback test compares definitions copied from tag v0.2.0, and leaves out the `ledger_` tables, which v0.2.0 never opens.
  - The RFC records the four results under `## Amendments`; the Open questions table keeps its text.
  - One new requirement in `expense-ledger`, "Databases after a rollback", states what no main requirement says.
  - The guide overview of the composed server names the ledger and the present place of the message cache.

## Work decisions

Design: inline — the tests exist as prototypes that pass, and the decisions above fix what they check.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.

Execution: direct — four small tasks whose code is written in the plan; a split would save nothing.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the change adds tests and text, and every material assumption was tested with a prototype.
- Reversible: holds — no product code, data or requirement is changed or removed; a revert removes the tests.
- No staged review required: holds — no Stop or Ask row of the policy names the planned work, and the owner answered the one question.
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The batched review found two gaps in the contract tests (list order with a stable cursor, and the ranges of the source port); both are tested now, and the low findings are fixed.
- The compare measurement is a script in `plan.md`, not a file of the repository.
- The rollback is proved with the loader and the schemas of v0.2.0, not by running that release.
- The main spec gains one requirement for the two databases after a rollback.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 2 low. Deferred: `contracts.test.ts` does not compare the lists of `manage_templates` with its action table, nor require a table for every tool with an `action` argument; the RFC's FX coverage sentence names no date or source (rates to THB for 2026-12-01, PR #181).
- The composed server's guide overview keeps the words "bank transaction", which `composition.test.ts` asserts; the planned wording dropped them.

## Open Questions

None.

## Questions to the owner

### 2026-12-23: Live LINE checks

Question: two assumptions of M1 need a real LINE account. Session error: which code LINE answers when another device displaced the
session. Hourly fetch: whether LINE tolerates a fetch each hour. No account was opened or signed in.
Should they be observed now, or deferred?

Answer: **"Defer both checks"**. The option read: "I record your approved deferral of both as a clarification in the RFC, naming the M4
release as the point where they are due. The pull request can merge without them. Risk: a displaced session may show as 'unavailable'
instead of 'sign in again' until it is checked."
