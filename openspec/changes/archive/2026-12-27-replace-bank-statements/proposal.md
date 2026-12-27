## Why

A bank sends a corrected bill, or the agent finds that it misread one. Today an open statement can only be deleted and saved again, which drops every link and decision and loses the protection against adding a purchase a second time. Two bills that share a day or a card block each other for good, although both are right. And a later bill that repeats a purchase for information, or posts a small adjustment of it, cannot be kept as what it is. The owner wants to put a corrected bill in place of the old one, see what changes before it happens, and have every purchase counted once.

## What Changes

- `reconcile_transactions` gets four actions: `stage` keeps a changed version of an open statement beside the one in force, `activate` shows what a switch would do and then does it, `discard` drops a staged version, `confirm_overlap` records that two overlapping statements are two bills.
- Each write needs a retry key and proof of what it was decided on: `stage` a token that `preview` now also gives for a changed open statement, `activate` the token of its own first call, `confirm_overlap` the token of the comparison; `stage`, `activate` and `discard` also the revision. A stale call changes nothing. No version switches without the owner.

**Replacing an open statement**
- From: an open statement can only be deleted and saved again.
- To: the changed bill is staged, the owner decides about every link whose entry changed, disappeared or cannot be told apart from equal ones, and the version and all links switch together. Links and rejected pairings of unchanged entries stay, and nothing that the owner undid is linked again without them. A dropped link leaves its payment in lists and totals. An unconfirmed overlap of the new version stops the switch.
- Impact: additive. `save` refuses a changed open statement as before.

**Overlapping statements**
- From: an overlap blocks links and additions of both statements until one is deleted.
- To: until the owner confirms that they are two bills. The confirmation holds only for the coverage it was given for.
- Impact: additive; without a confirmation nothing changes.

**Lines that a bill only repeats**
- From: every entry counts in the sums and can take or add a purchase.
- To: an entry with `informational: true` counts in no sum, is never added, and can only refer to a purchase, which stays with the bill that posted it.
- Impact: additive; entries without the field are as before.

**Adjustments posted by a later bill**
- From: an entry with the merchant and day of a purchase that is linked to another statement counts as decided, whatever its amount, and cannot be added.
- To: only when the amounts are equal, within a tenth, or cannot be compared because the purchase has another currency and no base amount. Another amount is a posting of its own. A hidden purchase that was added from a statement stands in the way only of an entry of its own card with exactly its amount, so a misread purchase can be hidden and the corrected entry added.
- Reason: a purchase has one active posting, which the other bill holds, and a corrected amount must not leave the real purchase out.
- Impact: such entries can become `statement_only`.

**Upgrade of a ledger**
- From: eighteen schema steps.
- To: step 19 adds the staged version of a statement, the kind of an entry and a table of confirmed overlaps, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes. An older version that opens the ledger ignores staged versions, shows overlaps as blocking and takes informational entries for posted ones: with writes on it could link or add them. So a rollback sets `BANK_RECONCILIATION_WRITES=off`, as before.

Not in this change: accepting a version without the owner, updating the base amount of a payment, investigation, closure, and the guided review conversation of the next task.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: staging, reviewing and activating a version of a statement; confirmed overlaps; informational entries; adjustments beside a purchase of another statement; the history, the write guard, the retry keys and schema step 19.
- `agent-skills`: `save-statement` replaces a wrong or reissued statement, asks about an overlap and sends informational lines as such.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, statement form, store, links, comparison, matching, two new modules) and `src/tools/reconcile-transactions.ts`.
- Texts: the guide and description of `reconcile_transactions`, the guides of `list_transactions` and `add_transactions` where they name links or overlaps, the skill `save-statement`, both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, dependency, error code or setting.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/7](https://github.com/raidenyn/line-mcp/issues/260)
- **Explicit owner decision:** Owner-approved exception to RFC What changes / Report calculation (2026-12-26): use the requested reporting period, independent of statement cycles. Persist a reversible owner-confirmed full refund link between separate original purchase and credit transaction IDs. If both fall in the requested period, neither contributes to income or outcome. If only one falls inside, count the purchase as outcome or the credit as income. Evaluate comparison periods independently, before grouping. Preserve both postings for reconciliation. Never use permanent exclusion marks for the linked pair. Keep unrelated legacy marks intact. Points income stays separate. Ask about ambiguous or partial refunds; no automatic pairing.
- **Decisions this task implements:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (provisional through M1), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Production and consumption as listed above.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
