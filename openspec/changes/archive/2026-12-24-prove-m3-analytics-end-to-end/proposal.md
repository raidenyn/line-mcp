## Why

Three tasks built `analyze_transactions`, and each proved its own part. Nothing shows the whole: that the weekly report, a category by
month and the cost of a trip come from the compiled server without the agent calculating anything, that every filter field works
with every breakdown, and that the figures hold on real bank messages. M4 writes its skills from the nine tools as built, and the Filter set stays
provisional until it is tested on real data.

## What Changes

- **A smoke scenario of the figures**: the weekly report beside the week before, a category by month, a tagged trip by category, the running
  week beside the same days of the week before, the rows behind a figure, an outage and a restart. Every expected figure is made in the test from the bank messages.
- **Contract tests in their M3 shape**: the arguments and the fields of an answer of `analyze_transactions`, every filter field with every
  breakdown, and the rows behind every group.
- **The Filter set tested on real data**: a script outside the product compares the figures with the listed rows on a data root made from
  the owner's export. The result is proposed as a clarification in the RFC's Amendments.
- **Documentation**: both overviews, the guide of `manage_categories` and the README name `analyze_transactions` where only
  `list_transactions` stood, and `docs/ARCHITECTURE.md` describes the new tests.

No product code changes. Not in this change: agent skills, the live checks carried to M4, a faster query, a release.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds a requirement that the same analysis gives the same figures again, also after a restart and while LINE cannot be read. The server already does this and no requirement says it.

## Impact

- **Changed tests**: `packages/bank-mcp/src/contracts.test.ts`, `tests/smoke/mock-line-smoke.test.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`, both `docs/guide/overview.md`, the guide of `manage_categories`, and the RFC (only `## Amendments`).
- **Unchanged**: product code, dependencies, the messenger tools, OAuth and the cache schema.
- **Differs from the task**: the branch is `fix/226-…`, given by the conductor; the data root kept from #199 was gone and is built again from the same export; no temporary scaffolding of M3 was found.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M3 Analytics
- **Task:** https://github.com/raidenyn/line-mcp/issues/226
- **Decisions this task implements:** One analytics tool, Analytics-limits, Filter set, Repeatable reads, Single release ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed, complete M3 shape checked and tested on real data; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
