## Why

An agent that is asked what was spent this month, with which card or on a trip has only a summary by category in
`list_transactions`; for anything else it would have to add rows up itself, which is where figures go wrong. The ledger now
holds categories, merchants, accounts, cards and tags, so the server can answer these questions. This is the first tool of
the analytics milestone, and the later ones (time buckets, comparison) add to it.

## What Changes

- **`analyze_transactions`**, the ninth bank tool, returns figures and no transactions:
  - `filter`: the filter set exactly as `list_transactions` takes it. `group_by`: a list with none or one of `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag`. `limit`: the groups to name, 20 by default, 100 at most.
  - `total` and `left_out` as in the summary of the list; `groups` with `income`, `outcome`, `net`, `count` and `share` of the total; `other` for the groups beyond the limit. The transactions without a value are always a group of their own.
  - `filter` in the answer and in each group: together they list exactly the transactions behind a figure.
  - `base_currency`, `unvalued`, `period`, `sources` and `incomplete` as in `list_transactions`.
- **Filter set**: four new boolean fields, `has_account`, `has_card`, `has_merchant`, `has_tag`, for lists, tagging by filter and figures. No field is renamed.
- **Figures code**: generalised from categories to any breakdown. The answer of `include_summary` does not change.
- **Descriptions, guides, overviews**: tell the agent that `analyze_transactions` answers how much and `list_transactions` which; every count of tools and guides is brought up to date.

Non-breaking. Not in this change: time buckets and a second breakdown, comparison with the previous period, daily averages, transactions in the answer, agent skills.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: a tool for figures with one breakdown; four more filter fields; the tool and guide counts; which tools carry `incomplete` and answer `setup_required`.

## Impact

- `packages/bank-mcp`: new `tools/analyze-transactions.ts`, `tools/query.ts` and a guide; `ledger/figures.ts`, `ledger/filter.ts`, `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `tools/list-transactions.ts`, registration and guides.
- `packages/server`, `packages/line-mcp`: overviews and comments. `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `Dockerfile`, `docker-compose.yml`, `ci.yml`: names and counts of tools, in text and comments only.
- No schema step, no stored data, no new dependency, no change of an existing answer field.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M3 Analytics
- **Task:** https://github.com/raidenyn/line-mcp/issues/223
- **Decisions this task implements:** One analytics tool, Analytics-limits (figures only), Filter set, General tags, Transaction-level consistency, Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed and extended by four fields; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

