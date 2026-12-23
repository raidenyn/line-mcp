## Why

`list_transactions` returns rows and no totals, so an agent that reports the day by category has to add amounts up itself,
which is where figures go wrong. The daily report of the expense ledger needs one summary by category over the whole
filter, computed by the server. It is the first figure of the ledger, and the analytics of M3 extends its code.

## What Changes

- **`list_transactions`** gets the optional argument `include_summary`. With `true`, the answer has `summary`:
  - `groups`: `income`, `outcome`, `net` and `count` per category in the base currency, over everything the query matches. `uncategorised` is its own group.
  - `other`: the sum of the categories beyond the 20 largest, or `null`.
  - `total`: the sum of all groups.
  - `left_out`: the same figures for what is no income or spending, by reason: `duplicate`, `reversal`, `refunded`, `internal_transfer`. Each transaction is there once.
- **Unvalued transactions** are in the counts and in no amount; `unvalued`, which every answer has, holds their amounts.
- **The tool description**
  - From: the answer has rows and no totals; do not add amounts up.
  - To: never add amounts up; `include_summary` gives the figures.
- Without the argument, the answer is as before. Non-breaking.
- The guides, `README.md` and `docs/ARCHITECTURE.md` are updated.

Not in this change: `analyze_transactions`, shares, averages, other dimensions, a stored report, the acknowledgement.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the transaction list can carry a summary by category; the argument may change between pages.

## Impact

- `packages/bank-mcp`: new `ledger/figures.ts`; `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `ledger/money.ts`, `tools/list-transactions.ts`; guides.
- `packages/server`: the overview guide. `tests/smoke`: one assertion on the compiled server.
- No schema step, no stored data, no new dependency, no change of an existing field.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/194
- **Decisions this task implements:** One analytics tool, No report state, Manual refund mark (listed separately), Repeatable reads ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
