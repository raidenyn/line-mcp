## Why

A bank sometimes issues a bill again only because purchases abroad were converted at another rate. Every such purchase is already linked and settled, and nothing about which payment is which has changed. Today the owner still has to decide about each of these links, one by one, before the corrected bill counts, and is asked the same question for every purchase of a trip. The owner agreed in the RFC that such a bill may be accepted without them, as long as the server finds that nothing else differs and it is known which bill is the newer one. This change finishes the settlement rules of milestone M2, and with them the adjustments contract that M3 builds on.

## What Changes

**Review of a staged version**
- From: it says what differs and which links the owner must decide about.
- To: it also has `automatic: { allowed, blocked_by }`, which says whether the version can be put in force without the owner, and names every reason against it.
- Impact: additive.

**Putting a newer bill in force**
- From: `activate` needs the owner's decision for every link whose entry changed in any way.
- To: `activate` with `automatic: true` and `order_basis: "printed" | "owner"` puts the version in force, keeps every link and settles each changed linked purchase at its new billed amount, in one write, by the actor `agent`. Checked rows are included; category, state, tags, comment and purchase date stay. An adopted original stays adopted.
- Allowed only when the bill differs in nothing but the billed amounts of posted entries, purchases or refunds, that print an original in another currency, and the closing balances by exactly those differences. Opening balances are equal; page numbers, page count and order are no difference. Every other difference, a gap in the evidence, a purchase that is hidden, marked, has a pending correction, shows another original amount than its entry, or had its settlement taken back by the owner, and a bill that was in force before all go to the owner.
- Refused as `conflict` with `not_automatic` and the reasons, after the refusals that hold for every activation (guard, revision, nothing staged, draft, statement exists, stale token). The refusals about decisions, overlaps and moves are of the owner's call only.
- Impact: a new way in. The owner's review, decisions and answer stay as they are.

**Which bill is newer**
- The server cannot know it. `order_basis` says how the agent does: the bill shows it, or the owner said so. It is kept in the history of each settled purchase and in the answer.
- A bill that says what a version before the one in force says is refused as a stale replay, page numbers aside. One that was only staged and discarded is not.

**With `BANK_RECONCILIATION_WRITES=off`**
- From: both calls of `activate` are refused.
- To: the review is read, as `compare` is, and only the activation is refused.
- Reason: the task asks that reads go on. Impact: a call that was refused now answers; nothing is written that `compare` does not write.

**Later bills**
- A later bill that repeats a settled purchase for information changes neither its settlement nor the totals of the earlier period, and an adjustment that a later bill posts is a payment of its own. Both hold today and become requirements.

**Upgrade of a ledger**
- From: twenty-one schema steps.
- To: step 22 marks versions that were staged and taken away, and gives history entries an optional `order_basis`, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes. A version staged before the upgrade can be accepted after it. An old version of which it is not known whether it was in force counts as if it was.

**The skill `save-statement`**
- To: it accepts such a bill without a question about its links, asks which bill is newer when the bill does not show it, and reports each changed amount with the totals before and after.

Not in this change: accepting any other difference without the owner, bills of different cycles, undoing an activation as a whole, closing or reopening a statement, investigation, hiding of bank alerts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: `automatic` in the review; `activate` with `automatic` and `order_basis`, its refusals, answer and history; the comparison of two versions apart from billed amounts; stale replays and which versions were in force; the write guard of the review; settlements and later bills; schema step 22.
- `agent-skills`: `save-statement` accepts a bill that differs only in what foreign purchases and refunds were billed at, asks about the order when it is not shown, and reports what changed.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, statement store, comparison, replacement, history, one new pure module that compares two versions) and `src/tools/reconcile-transactions.ts`.
- Texts: the description and arguments of the tool `reconcile_transactions`, the guides of `reconcile_transactions` and `list_transactions`, both overviews, the skill `save-statement`, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, action, operation, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses the activation.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M2 FX settlement](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m2/7](https://github.com/raidenyn/line-mcp/issues/283)
- **Decisions this task implements:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (newer versions from M2), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (agreed: settlement updates), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve) (Adjustments)
- **Contracts:** automatic replacement, produced, part of [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) and the last part of [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments): M3 relies on one version in force, on links and decisions kept for unchanged evidence, and on every settlement being reversible with its history. Consumed: settlement, adopted original, and the active version of M1.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
