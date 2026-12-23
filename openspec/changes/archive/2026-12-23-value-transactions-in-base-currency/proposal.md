## Why

The ledger stores a foreign purchase only in its own currency, so nothing can compare or total it with the rest. Agents
converted on their own side with two methods and reported one charge as about 3,600 THB and an hour later as about 2,140 THB.
This change gives every transaction one amount in the owner's base currency at a stored rate, and reports openly the ones
that have none. It comes now because the analytics of M3 total these amounts.

## What Changes

- **Base amount**
  - From: a transaction has its original amount only.
  - To: it also has an amount in the base currency: its own amount, the amount the message states in that currency, or a
    conversion at the provider's rate for its date. A conversion stores its rate and is marked `converted`.
  - Impact: a refresh can call the rate provider, within a time limit; each rate is stored and asked for once per owner.
- **No rate or unknown currency**: the transaction has no base amount. A later refresh fills it in when the rate arrives and
  logs `valued`, also for a checked transaction.
- **Revised message**: the base amount is worked out again, also when only the amount stated in the base currency changed, and is
  logged as `revised`.
- **Balance cross-check**: a converted transaction that names its account and is stored as the newest of it is compared once
  with the difference of the two last balances, only when these are known to be in the base currency, and marked `balance_mismatch` when they differ by more than 15%. The difference is
  never used as an amount.
- **`list_transactions`**: rows gain `base_amount`, `rate`, `converted` and `balance_mismatch`; the answer gains
  `base_currency` and `unvalued`, the count and the totals per original currency of all unvalued transactions the filter
  matches. The values in the change log gain `base_amount` and `rate`.

Not in this change: a second rate provider, another base currency, correcting an amount, totals in the base currency, and any
change to `get_transactions`.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the base amount, stored rates, the bounded rate lookup, late valuation, the balance
  cross-check and the unvalued remainder; the schema steps, the stored
  transaction and its `new` entry, the revised transaction, the transaction list, its row and the change log in the list change accordingly.

## Impact

- **`packages/bank-mcp`**: new `src/ledger/valuation.ts` and `src/ledger/rates.ts`; schema step 4 (five columns on
  `ledger_transactions`, the table `ledger_fx_rates`, two indexes, and base amounts for stored base-currency rows); the facts,
  the money helpers, the refresh, the store, `list_transactions`, the envelope helper, and an optional signal for `getHistoricalRate`.
- **`LedgerRefresher`** gains the required option `rates`. `packages/server` passes `getHistoricalRate`; tests pass a stub. The mock-LINE smoke
  test, which runs the compiled server and stores a JPY payment, preloads a stub of the provider so that it stays offline.
- **Existing tests**: assertions that pin the old requirements change with them, and the pull request lists them: the schema
  step lists in `ledger-store.test.ts`, the `new` values in `refresh.test.ts`, and the exact answer and log values in `list-transactions.test.ts`.
- **Outside service**: `api.frankfurter.dev`, already used by `get_transactions`; it receives a date and two currency codes.
- **Documentation**: the guides of `list_transactions` and `manage_templates`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the source port, the filter set, the LINE cache, the other tools, the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/137
- **Decisions this task implements:** Balance amounts, Repeatable reads, Checked-is-final, Ledger data model, Publish-whole ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), produced in part. [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - The rate lookup calls an outside service: tests stub it, and no test depends on the network.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
