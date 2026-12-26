## Why

The ledger knows only accounts whose bank writes to a LINE chat. Cash and banks without LINE cannot be recorded, so monthly spending is understated. The accepted statement reconciliation RFC starts with a place for such accounts: later tasks add entries and statements to it. This change provides the accounts, their cards and the switch that turns the new writes off again.

## What Changes

- `manage_accounts` `add_account` accepts `provider: "standalone"`: it creates an account without a chat, with a source of its own, also as the first record of a ledger.
- `add_card` puts cards under a standalone account; there an identifier is optional.
- `get_source` and `update_source` accept a standalone source; label, timezone and review start can be changed. `list_sources`, `list_accounts`, `list_cards` and `ledger_status` show standalone records.
- A refresh fetches LINE sources only. Late valuation covers standalone sources too.
- `request_range`, `sample_messages` and `manage_templates` refuse a standalone source.
- Duplicate names of standalone records, cross-owner and inconsistent parents, and full card numbers in standalone records are refused.

**Rollback guard**
- From: no switch; new writes can only be stopped with an older binary.
- To: `BANK_RECONCILIATION_WRITES=off` refuses the new writes and keeps all reads. Default `on`.
- Reason: the RFC asks for new writes to be disabled on a rollback while compatible reads stay.
- Impact: non-breaking; later tasks of the milestone extend it.

Not in this change: transactions on standalone accounts (#255), statements, and any change to messenger tools, LINE matching or stored rows.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: sources of a second provider, `standalone`, with their accounts and cards; what a refresh and the LINE-only operations do with them; the setup by a standalone account; the rollback guard.

## Impact

- `packages/bank-mcp`: `ledger/` (store, refresh, source port types, validation), `tools/` (`manage-accounts`, `sample-messages`, `manage-templates`, texts of `ledger-status`, `list-transactions` and `analyze-transactions`), tests.
- `packages/server`: `cli.ts` reads the new variable, `server.ts` passes it on; a composed test.
- `tests/smoke/mock-line-smoke.test.ts`: standalone account and guard on the compiled server.
- Docs: the guides `manage_accounts`, `ledger_status`, `list_transactions`, `analyze_transactions`, `sample_messages`, `manage_templates`, both `overview.md`, the skill `on-board-owner`, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, dependency, schema step or migration. `AGENTS.md` needs no change: neither the tool count nor a command changes.

## Design constraints

Copied from the task [statement-reconciliation/m1/1](https://github.com/raidenyn/line-mcp/issues/254).

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Decisions this task implements:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope) (provisional through M1). Produces "standalone source": stable owner account/card IDs with standalone source, timezone and review_from; LINE keeps identifier fallback; shared rollback guard for new mutation paths, extended on registration. Consumes the existing expense-ledger.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
