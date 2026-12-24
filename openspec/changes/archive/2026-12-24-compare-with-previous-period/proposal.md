## Why

The weekly report says how a period compares with the one before and what it costs per day. Today an agent has to make a
second call, line up the groups of two answers, pick the right days for a month that is still running, and divide by days
itself. These are the last figures of the report, and the last arithmetic, that the ledger does not do.

## What Changes

- Without a time bucket, `total`, every group at both levels and `other` carry `previous`: the figures of the previous period for the same filter. `previous_period` states its days and has its own `unvalued`.
- A calendar month, quarter or year is compared with the one before it, any other closed period with the same number of days just before it. A period with an open end is not compared.
- A group with transactions only in the previous period is returned too, with zeros for this one. Limit and order follow this period first, then the previous one.
- While a period lasts, `previous_same_span` has the total of the first days of the previous period, as many as have passed, with its days and its own `unvalued`, with and without a time bucket.
- `total`, every group and `other` carry `daily_average`, the figures per calendar day passed, with the number of days.
- The tool description, its guide, the overviews, `README.md` and `docs/ARCHITECTURE.md` describe this.

**Groups of an answer without a time bucket**
- From: the values with transactions in the period
- To: also those with transactions only in the previous period
- Reason: a category that fell to nothing is visible
- Impact: non-breaking; the tool is not released yet, and `total`, `left_out` and shares stay as they are

Not in this change: a previous-period figure in a time breakdown, a comparison with another period, a change in percent, new breakdowns or filter fields, budgets and forecasts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the previous period, its figures, the same-span total and the daily average are added to the requirements of `analyze_transactions`; the requirements on the fields of an answer, breakdowns, number of groups and descriptions are extended.

## Impact

- `packages/bank-mcp`: a new `ledger/comparison.ts`; `ledger/buckets.ts`, `ledger/figures.ts`, `ledger/money.ts`, `ledger/ledger-store.ts`, `tools/analyze-transactions.ts`, `tools/envelope.ts`. `list_transactions` answers as before.
- Tests: `tests/smoke/mock-line-smoke.test.ts` compares one total without the new fields.
- Documents: the guide of the tool, the overviews of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- No schema step, no new dependency, no change in the filter set or the tool envelope.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M3 Analytics
- **Task:** https://github.com/raidenyn/line-mcp/issues/225
- **Decisions this task implements:** Analytics-limits, One analytics tool, Repeatable reads, Product rules ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

