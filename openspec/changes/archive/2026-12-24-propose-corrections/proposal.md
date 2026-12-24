## Why

When the message of a checked transaction changes, or a repaired template reads it differently, the ledger ignores that in
silence. The owner was promised two things: an amount they confirmed does not move without them, and they are told when
the bank message now says something else. Only the first holds today. This change adds the second.

## What Changes

- **A read of a checked transaction**
  - From: nothing happens.
  - To: other facts become a proposed correction. The transaction, its state and every figure stay as they are. The latest
    read counts: other facts replace the proposal under a new id; the stored facts, facts the owner rejected, or no
    template that reads the message withdraw it; a template that failed to run leaves it.
- **`list_transactions`**: a row has `correction`, `null` or the id, the time and both sets of facts. `needs_review`
  includes such a row whatever its date, also on a marked duplicate. The change log has the kind `correction_proposed`,
  which `changed_since` finds.
- **`ledger_status`**: `transactions.proposed_corrections` per source; `needs_review` includes these.
- **`manage_templates`**: `changed_transactions` also lists the corrections a write would propose, each entry with its
  `kind`, and counts them in `proposed_corrections`. A new proposal or a decision between the two calls makes the
  confirmation a `conflict`.
- **Schema step 12** creates `ledger_corrections`.

Not in this change: accepting or rejecting (#197), so a proposal waits on the list; proposals for the reversal mark, a
merchant or a category; editing an amount by hand. Late valuation is unchanged.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for proposed corrections, the latest read, rejected facts, the correction in the
  row and in the effect, and corrections beside an acknowledgement; the schema steps, the status counts, the transaction
  row, the review filter, the revised transaction, the unreadable message, the re-read after a template change, the
  imported message, the changed transactions of an effect and the refused confirmations change accordingly.

## Impact

- **`packages/bank-mcp`**: new module `src/ledger/corrections.ts`; `ledger/schema.ts` (step 12), `ledger-store.ts`,
  `filter-sql.ts`, `filter.ts`, `template-check.ts`; the tools `list_transactions`, `ledger_status`, `manage_templates`.
- **Existing tests**: the tests that a checked transaction gets no log entry and is not in the effect state the rule this
  task replaces, and change. Others gain the new field, table or step.
- **Documentation**: the guides of `list_transactions`, `ledger_status`, `manage_templates` and `classify_transactions`,
  the overviews of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the number of tools and guides, the fetch, the source port, the LINE cache, `ack_token`, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/196
- **Decisions this task implements:** Corrections need the owner, Checked-is-final (facts), Template rescan (proposals), Repeatable reads ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

