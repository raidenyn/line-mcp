## Why

The ledger reads each bank message with the templates of the moment. When a template is added, repaired or switched off
later, the messages already recorded are not read again, so the ledger stays wrong or incomplete and there is no way to fix
it. This change makes the next refresh apply a template change to the whole recorded history. It comes now because it settles
how templates are stored, the one M1 choice that touches rollback, and because the check of a template write before it is saved (#141) needs the template revision.

## What Changes

- **Template change**
  - From: a saved template, alias or preset affects only messages that are new or that change later.
  - To: the next refresh of a source reads every recorded message of it again, from the ledger's own copy. An open transaction
    takes the new facts (`revised`), a message that now produces a transaction gets one (`new`), and one that no template reads
    any more keeps its facts (`unreadable`). Every owner who follows the chat gets this in their own next refresh.
  - Reason: a template repair must reach what is stored.
  - Impact: stored facts of open transactions can change after a template write, and once in the first refresh after the upgrade,
    which has no revision to compare with; the id, the ingest order and the time first seen do not.
- **`manage_templates`** gains the actions `deactivate` and `reactivate`, and a template gains `timezone`, for dates the message
  writes without an offset. The description tells the agent to add a new template for a new message format.
- **Template files** keep their place and format; new fields are additive, and release v0.2.0 still reads them. A template that
  is deactivated stays off after a rollback too. `get_transactions` and `summarize_transactions` do not use a deactivated template
  either, through the filter they share with the ledger; `sample_messages` still counts it as saved.
- **Template revision**, the contract for #141: it identifies the content of a chat's template set, so a write that leaves the
  set as it was does not change it, and nothing is read again.
- **`unreadable`** is logged when a transaction becomes unreadable, and not again while it stays so.

Not in this change: showing the effect of a template write before it is saved (#141), proposed corrections for checked
transactions and the reversal hint (M2), templates per owner, the dates of `get_transactions` and `summarize_transactions`.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the template revision, reading again after a template change, its interruption, deactivated
  templates, the timezone of a template and the template file after a rollback; the schema steps, the ingest record, bounded retries,
  unloadable templates, the date of a transaction and the `unreadable` entry change accordingly.

## Impact

- **`packages/bank-mcp`**: `src/template-store.ts` (revision, deactivation, file format), `src/tools/manage-templates.ts`,
  `src/ledger/refresh.ts` (`LedgerRefresher`, `readSource`), `src/ledger/ledger-store.ts`, `src/ledger/dates.ts` and `facts.ts`,
  schema step 6 in `src/ledger/schema.ts` (one column on `ledger_sources`, two on `ledger_messages`).
- **Existing tests**: the assertions in `ledger-store.test.ts` that list the schema steps and columns change with step 6; the pull request lists them.
- **New tests**: among them one that runs the loader of v0.2.0, kept in `tests/support/`, on a file written now, and one with two principals in `packages/server`.
- **Documentation**: the guides of `manage_templates`, `ledger_status` and `list_transactions`, `README.md`, `docs/ARCHITECTURE.md`,
  and the decision record `openspec/archived/design/expense-ledger/adr-template-storage.md`.
- **Unchanged**: the LINE cache, the source port, the presets, the dependencies, and the other tools except for the filter named above.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/140
- **Decisions this task implements:** Templates stay shared, Template rescan, Checked-is-final, New template for a new format, Publish-whole ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed; the `sources` column for the template revision last applied is filled.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns): after a format change the previous release must still be able to read the template files, or an old-format copy is kept.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
