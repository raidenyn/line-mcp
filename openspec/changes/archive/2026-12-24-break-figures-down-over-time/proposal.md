## Why

`analyze_transactions` breaks figures down by one thing and not over time. To compare months, or to see the categories of
each month, an agent has to make one call per month and line the answers up itself, which is the arithmetic the ledger is
meant to take away. The weekly report and the next task (comparison with the previous period) need time breakdowns now.
With this change the category Car&Bike by month, or everything tagged "AI" by quarter, is one request.

## What Changes

- `group_by` also takes the time buckets `day`, `week`, `month`, `quarter` and `year`. Every bucket of the period is returned in time order, with its first and last day, cut to the period, with zeros when it has no transaction.
- `group_by` takes two breakdowns, the first one outside, at most one of them a time bucket. Each outer group holds `groups` and `other` of its own.
- Within time buckets the same inner groups are named in every bucket.
- The `filter` of an inner group holds the fields of its outer group too, and that of a bucket its days, so `list_transactions` still returns exactly the rows behind each group.
- An answer holds at most 1,000 groups. A request that would give more is `invalid_argument` and says what helps.
- The tool description, its guide, the overviews, `README.md` and `docs/ARCHITECTURE.md` describe this, with both examples of the RFC and the rule that the bucket before is the comparison.

**Refused requests**
- From: a time bucket or a second breakdown is `invalid_argument`
- To: only two time buckets, the same breakdown twice, or three breakdowns are
- Reason: this change adds them
- Impact: non-breaking; the answers to the seven single breakdowns stay as they are

Not in this change: figures of the previous period, a same-span total, a daily average, a configurable week start.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: time buckets, two breakdowns and the size of an answer are added to the requirements of `analyze_transactions`; the requirements on breakdowns, group values, number of groups, rows behind a figure, nothing that counts, arguments and descriptions are extended.

## Impact

- `packages/bank-mcp`: `ledger/dates.ts`, `ledger/period.ts`, `ledger/figures.ts`, a new `ledger/buckets.ts`, `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `tools/analyze-transactions.ts`; one call in `tools/list-transactions.ts`, whose answer stays the same.
- Documents: the guide of the tool, the overviews of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- No schema step, no new dependency, no change in the filter set or the tool envelope.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M3 Analytics
- **Task:** https://github.com/raidenyn/line-mcp/issues/224
- **Decisions this task implements:** One analytics tool, Analytics-limits (no previous-period figure in a time breakdown), Product rules (Saturday-to-Friday weeks) ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
