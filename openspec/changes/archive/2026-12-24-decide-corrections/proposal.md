## Why

Since #196 a checked transaction whose bank message now says something else waits on the review list with a proposed
correction, and nothing can decide it. After a template repair that can be every checked transaction the template read.
This change closes the loop: the owner accepts or rejects any number of proposals in one call.

## What Changes

- **`classify_transactions`** takes `corrections`, a list of `{ correction_id, decision: "accept" | "reject" }`, alone or
  beside `answers`, `acknowledge` and `tags`.
  - Accept: the transaction gets the proposed facts and a base amount for them: its own amount in the base currency, else
    the amount the message states, else a conversion at the stored rate. With none of these it is unvalued until a later
    refresh finds the rate.
  - Reject: the stored facts stay, and the same facts are not proposed again.
  - Both keep merchant, category, marks, tags and state, take the transaction off the review list, and raise the
    classification revision.
- **Refusals**: a proposal that was replaced, withdrawn or decided is `conflict`, an unknown one or another owner's is
  `not_found`. Either refuses the whole call.
- **Change log**: the kinds `correction_accepted` and `correction_rejected`, with old and new values.
- **Base amount of a checked transaction**
  - From: changes by late valuation only.
  - To: changes by late valuation or when the owner accepts a correction.

Not in this change: accepting by a token, by a filter or automatically; a new category because the merchant code changed;
undoing a decision.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for decisions on corrections, accepted corrections, their base amount, their result
  and their refusals; the lists of a classify call, the invalid arguments and the base amount of a checked transaction
  change accordingly.

## Impact

- **`packages/bank-mcp`**: `ledger/corrections.ts`, `ledger/answers.ts`, `ledger/ledger-store.ts`,
  `tools/classify-transactions.ts`; the description in `tools/list-transactions.ts`.
- **Existing tests**: one stops naming `corrections` as an unknown argument; the refresh tests decide through the store.
- **Documentation**: the guides of `classify_transactions`, `list_transactions` and `manage_templates`, the overviews of
  `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the schema, the refresh, the effect of a template write, the number of tools and guides, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/197
- **Decisions this task implements:** Corrections need the owner, Checked-is-final, Bulk confirm (any number of corrections) ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

