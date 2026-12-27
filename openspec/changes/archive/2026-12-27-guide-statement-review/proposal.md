## Why

An agent can save a bill, compare it, link it and add what is missing, but the skill stops there. A bill that prints no years always stays a draft. A repayment, points, a refund and a hold all look like "a credit" to the agent, and nothing tells it how to end: what to show beside an amount conflict, how to settle the added payments, what is still open. The owner wants to hand over a bill and get a safe review with a clear list of what is left. All tools for that exist since the last task.

## What Changes

The skill `save-statement` leads through the whole review:

- **Reading:** the heading of a card holds across pages; the printed forms of a credit; balances, subtotals and limits are no postings.
- **Cards and refresh:** all unknown cards are asked about once; a comparison fetches by itself, and an account without LINE has nothing to fetch.
- **Review:** the original bank message beside an amount conflict, the categories of the added payments by their ids, a second comparison, and a report with counts, revision and open differences.
- **Credits:** repayment, points, full refund with its confirming call, partial or unclear credit, and hold are told apart, and a refund is explained for one month and for both.
- **Limits:** unlinking, hiding and deleting are told apart; a final foreign value or an investigation is reported as left for later, and no bill is called closed.

**Days without a year**
- From: a day without a year is sent as printed, and the statement stays a draft.
- To: the agent works out the year from the period, the posting day and the printed order, and asks when they do not settle it.
- Reason: bills that print no years are usual.
- Impact: non-breaking; `MM-DD` is still accepted for a day that is not settled.

The index, the installed skill `expense-ledger`, the instructions of the server, the guide and descriptions of `reconcile_transactions`, `README.md` and `docs/ARCHITECTURE.md` say the same.

Not in this change: new tools, arguments or stored values; taking over a final foreign value (M2); investigation and closure (M3); the upgrade and interruption checks of m1/9.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `agent-skills`: `save-statement` works out missing years, asks once about unknown cards, settles added payments, tells credits apart, and reports what is left; the installed skill and the instructions name bank statements.

## Impact

- Texts: `packages/bank-mcp/docs/skills/{save-statement,index,expense-ledger}.md`, `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`, `README.md`, `docs/ARCHITECTURE.md`.
- Code: descriptions only, in `packages/bank-mcp/src/{resources,skill-offer}.ts` and `src/ledger/statements.ts`.
- Tests: `packages/server/src/skills.test.ts`.
- No new tool, dependency, setting or schema step.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/8](https://github.com/raidenyn/line-mcp/issues/261)
- **Explicit owner decision:** Owner-approved exception to RFC What changes / Report calculation (2026-12-26): use the requested reporting period, independent of statement cycles. Persist a reversible owner-confirmed full refund link between separate original purchase and credit transaction IDs. If both fall in the requested period, neither contributes to income or outcome. If only one falls inside, count the purchase as outcome or the credit as income. Evaluate comparison periods independently, before grouping. Preserve both postings for reconciliation. Never use permanent exclusion marks for the linked pair. Keep unrelated legacy marks intact. Points income stays separate. Ask about ambiguous or partial refunds; no automatic pairing.
- **Decisions this task implements:** [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope) (provisional through M1), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (provisional through M1), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Production and consumption as listed in the task.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
