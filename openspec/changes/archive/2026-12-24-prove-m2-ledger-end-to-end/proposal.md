## Why

Ten tasks built the classification, tags and review of M2, and each proved its own part. Nothing shows the whole: that a new owner can be
on-boarded and get four daily-report steps on the compiled server without the agent adding anything up, that one call of
`classify_transactions` with every argument is applied whole or not at all, and that v0.2.0 can use a data root with M2 decisions in between.
The question rate, which the RFC assigned to M2, is unmeasured. M3 and M4 build on this shape.

## What Changes

- **A smoke scenario of the daily report**: on-board a source, read the review list with its summary, add merchants and categories, read again,
  answer, decide a correction, mark a duplicate, tag and acknowledge in one call, list the same days, restart, and list the next day.
  The LINE mock can now deliver messages while it runs.
- **Contract tests in their M2 shape**: every argument of Classify request in one call, one bad part of each kind, every filter field with real
  names for the list, the summary and tagging alike, and the fields of a row.
- **A rollback test with M2 decisions**: v0.2.0 finds its definitions and templates, writes as it does, and this build finds every decision again.
- **The question rate**, measured on the owner's exports: counts per month in the pull request and as a clarification in the RFC's Amendments.
- **Documentation**: the guides and the README put `add_source` before the templates, the daily report names `duplicates`, and
  `docs/ARCHITECTURE.md` describes the new tests.

No product code changes. Not in this change: `analyze_transactions`, agent skills, the live checks carried to M4, a release.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds a requirement that the owner's decisions survive a rollback to v0.2.0, which the server already does and no requirement says.

## Impact

- **Changed tests**: `packages/bank-mcp/src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`, `tests/smoke/mock-line-smoke.test.ts`.
- **Test support**: `tests/support/mock-line-server/` and `tests/support/process-harness.ts` get the delivery of messages.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`, both `docs/guide/overview.md`, the guides of `ledger_status` and `manage_templates`,
  and the RFC (only `## Amendments`).
- **Unchanged**: product code, dependencies, the messenger tools, OAuth and the cache schema.
- **Facts filled in for the task**: the branch is `fix/199-…`, given by the conductor; no temporary scaffolding of M2 was found.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/199
- **Decisions this task implements:** No report state, One analytics tool (the summary's code), Repeatable reads, Single release ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed, complete M2 shape checked; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
