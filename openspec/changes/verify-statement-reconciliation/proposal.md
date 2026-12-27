## Why

The parts of the statement reconciliation were built and tested one by one. Nobody has yet shown that they work together where it matters: on a ledger that an older release wrote, with a server that dies in the middle of an import, and with a way back. A purchase counted twice or a lost comment would only show up in the owner's real ledger. The later milestones also need a tested baseline. A first run of the whole flow already found a defect: the review of a replaced bill shows amounts in internal units (`90000` for 900.00).

## What Changes

- **Proof of M1:** a new smoke file takes a ledger written by the released v1.1.0 through a whole review on the compiled server: upgrade, cash, a bill of two cards, links, additions, categories, a refund over two months, crashes inside writes and right after them, a replacement, a deletion and a second import. It also covers a LINE outage, a late alert, a second owner, an overlap of two bills, taking corrections back, the guard for new writes, and the return to the copy made before the upgrade.
- **Way back:** `README.md` says everything a restore loses, how to try it on a copy first, and what an older version shows without the restore.

**Transactions in the review of a replaced bill**
- From: `activate` shows the transaction of a link as the ledger stores it: `"amount": 90000`, with internal fields.
- To: it shows the row that `list_transactions` shows: `"amount": "900.00"`, `"base_amount"`, `"rate"`.
- Reason: the guide and the accepted RFC promise decimal amounts, and an agent would tell the owner a wrong amount.
- Impact: changes the answer of an action that no release has yet.

Not in this change: the settlement of foreign purchases (M2), investigation and closure (M3), messenger-only tools, live data, new dependencies.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: the review of a staged version shows each transaction as the list does; what an interrupted batch of links or additions leaves behind is stated.

## Impact

- Code: `packages/bank-mcp/src/tools/reconcile-transactions.ts`, types in `packages/bank-mcp/src/ledger/statement-replacement.ts`.
- Tests: new `tests/smoke/statement-reconciliation.test.ts`, `tests/support/ledger-v1.1.0.sql`, `tests/support/crash-in-write.cjs` and `tests/support/shifted-clock.cjs`; one new test in `packages/bank-mcp/src/contracts.test.ts`.
- Texts: `README.md`, `docs/ARCHITECTURE.md`, `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`.
- No new tool, argument, setting, schema step or dependency. The new smoke file takes about 55 s by itself; the suite, which runs its files in parallel, about 10 s longer.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/9](https://github.com/raidenyn/line-mcp/issues/262)
- **Explicit owner decision:** Owner-approved exception to RFC What changes / Report calculation (2026-12-26): use the requested reporting period, independent of statement cycles. Persist a reversible owner-confirmed full refund link between separate original purchase and credit transaction IDs. If both fall in the requested period, neither contributes to income or outcome. If only one falls inside, count the purchase as outcome or the credit as income. Evaluate comparison periods independently, before grouping. Preserve both postings for reconciliation. Never use permanent exclusion marks for the linked pair. Keep unrelated legacy marks intact. Points income stays separate. Ask about ambiguous or partial refunds; no automatic pairing.
- **Decisions this task implements:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope) (provisional through M1), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (provisional through M1), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Production and consumption as listed in the task.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
