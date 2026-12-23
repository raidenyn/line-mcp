## Why

The ledger stores each bank message as a transaction since #133, but no tool shows the rows. The agent sees only counts
per source and cannot answer "what did I spend this week?" or show what needs review. This change adds the list. It comes
now because it settles the filter set, which tagging (M2) and figures (M3) reuse, and because six of the remaining M1
tasks build on its rows.

## What Changes

- **`list_transactions` (new tool).** After a refresh of the queried sources it returns one page of stored transactions:
  both times, exact amount, currency, direction, merchant code, state, `needs_review` and `counts_in_totals`, plus the
  last successful catch-up per source. It returns rows, never totals.
- **Filter set (new).** Period (preset or dates), sources, state, needs review, "uncategorised", currency, direction,
  amount range and `counts_in_totals`. Accounts, cards, merchants, tags, named categories and "changed since" are
  declared; the first five answer `not_found`, because nothing with a name exists yet, and "changed since" answers
  `invalid_argument` until its task lands.
- **Cursor (new).** Pages continue after the last row returned. In ingest order no row is repeated, also when new
  messages arrive between pages.
- **Raw message text** only on request, shortened by one shared rule.
- **Source lists of `ledger_status` and `manage_accounts`**
  - From: all sources in one answer.
  - To: pages of 50 by default, 200 at most, with `limit`, `cursor` and `next_cursor`.
  - Reason: every list of the bank tools is bounded.
  - Impact: additive for owners with up to 50 sources. A call without arguments still works.

Not in this change: the `incomplete` entry after a failed catch-up, change-log entries, base amounts, matching by account,
card, merchant, tag or named category, suggested categories, a summary, `ack_token`. Each has its own task.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the transaction list, the filter set, periods, the cursor, raw text and paged
  source lists; the envelope, the setup answer and the composed tool surface now include `list_transactions`.

## Impact

- **`packages/bank-mcp`**: new modules in `src/ledger/` (filter, period, cursor, SQL conditions) and `src/tools/`
  (the tool, paging, raw text); additions to the store, dates, money and validation; the two existing ledger tools.
- **`packages/server`, `tests/`**: tool and resource lists (thirteen tools, fourteen resources), the two-owner test, the
  smoke scenarios with new pinned LINE route counts.
- **Documentation**: a guide for the tool, the guides of the two paged tools and of `manage_templates`, both overviews, `README.md`, `AGENTS.md`,
  `docs/ARCHITECTURE.md`, and the tool count in comments of `Dockerfile`, `docker-compose.yml` and `ci.yml`.
- **Unchanged**: the database schema, the refresh, the LINE cache, the five older bank tools, the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/134
- **Decisions this task implements:** Filter set, Tool envelope, No report state, Review start, Product rules, Internal-transfer-shape (the field `counts_in_totals`) ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional; values are added, not renamed), produced. [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed. [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
