## Why

A stored transaction is never deleted, and since #140 a template write reaches the whole recorded history of a chat. Today
`manage_templates` saves at once, so a wrong pattern, or one that competes with another template, is noticed only after it has added
or changed transactions. The agent has to see what a write would do before it is saved. This is the last piece of the
template rules of M1 and moves the tool to the structured answers of the other ledger tools.

## What Changes

- **Template writes** (**BREAKING** for callers of the tool)
  - From: `upsert`, `deactivate`, `reactivate`, `delete`, `upsert_alias`, `delete_alias` and `apply_preset` save on the first call.
  - To: the first call returns the effect and a `confirm_token` and saves nothing; the same call with the token saves.
  - Reason: the RFC's Template rescan.
  - Impact: every caller makes a second call. No release is dispatched before the end of M4.
- **The effect** is computed from the messages the writer's own ledger has recorded for the chat: overlaps with other active templates,
  examples of newly read messages with their text and the values read, the open transactions whose values would change with old and new ones,
  and the number of transactions no template would read any more. An alias write has no overlap part.
- **Refused confirmations**: when a written template overlaps an active one, or fails to run on recorded messages; when the templates or
  the recorded messages changed since the effect was shown; when `expected_revision` is not the current revision of the chat's templates.
- **Envelope**: every answer of the tool is structured, every error typed. A field that the action does not use is refused; before, it was ignored.
  `list`, `list_aliases` and `list_presets` are paged. The confirming call takes `idempotency_key` and `expected_revision`.
- **Guidance**: the answers, not only the description, tell the agent to add a new template for a new message format and to edit only to repair.

Not in this change: proposed corrections of checked transactions (M2), the re-read after the save (#140), another owner's messages in the check.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the two calls of a template write, its effect, refused confirmations and the lists of `manage_templates`;
  the envelope, idempotent writes and the guidance for a new message format now cover this tool.

## Impact

- **`packages/bank-mcp`**: `src/tools/manage-templates.ts` (rewritten on the envelope), new `src/ledger/template-check.ts`, `src/ledger/refresh.ts`
  (runs and keeps the check), `src/ledger/ledger-store.ts` (read of the record, shared comparison, idempotency per tool), `src/template-store.ts` (a whole set is saved at once).
- **Existing tests** that save through the tool make the second call: `register-tools.test.ts`, `ledger-isolation.test.ts`, `trusted-tenant.test.ts`,
  the smoke helpers and the mock LINE smoke test. Assertions on the old answer texts change with the answers; the pull request lists them.
- **Documentation**: the guide of `manage_templates`, the overviews, `manage_accounts` and `sample_messages` guides where they describe a save, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the template file format, the ledger schema, the source port, presets, dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/141
- **Decisions this task implements:** Template rescan, New template for a new format, Templates stay shared, Corrections need the owner (the part for open transactions), Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed. [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
