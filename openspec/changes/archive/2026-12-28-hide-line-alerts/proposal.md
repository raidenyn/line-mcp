## Why

Some bank alerts are no payment: a card check, a declined purchase, a notice that reads like one. They sit in lists and totals and the owner cannot take them out, since only an added payment can be hidden. A second gap is as old as the links: when the message of a linked payment changes, the payment waits for review for ever, though the owner knows the message and the link is right. The only way out today is to undo the link. The owner wants to take such an alert out and bring it back, and to say once that a changed message is fine. The correction of an amount, the investigation and the closing of a statement, which come next, rest on both.

## What Changes

**Hiding a LINE alert**
- From: `hide` and `restore` of `adjust_transactions` refuse a row of a bank message as `not_added`.
- To: they take a row of any origin. `not_added` is gone; `stale`, `no_change` and `pointed_to` stay. The row keeps its id, message, category, tags, comment and link, and `restore` puts it back as it was. A linked row can be hidden, and its entry stays linked. Only the owner hides, and nothing offers it as an automatic action.
- Impact: additive. A caller that relied on the refusal gets the write.

**A hidden alert whose message changes**
- From: a hidden row never needs review.
- To: new reads never show it again. When its message says another amount, currency, direction, day, account or card than at the hiding, it has `evidence_changed: true`, or its pending correction when it is checked, and `needs_review: true` finds it although it is hidden. It stays out of the totals. A row that has a pending correction or changed evidence already when it is hidden stays in review in the same way, until that is answered or accepted.
- Impact: `needs_review` and `proposed_corrections` of `ledger_status` count such rows, so each count stays the size of its list.

**A duplicate mark on a LINE alert**
- From: a mark remembers nothing of the message.
- To: it remembers what the message says, and the row needs review when that changes. Marks that are stored already take the facts of the upgrade, so the upgrade puts no row in review. Taking the mark off forgets them.
- Impact: the interface of `classify_transactions` does not change. `evidence_changed` has one meaning everywhere: a linked row that is also hidden or marked has it as a reason in a comparison and in the review of a newer bill too, when only the evidence of the hiding or the mark no longer fits.

**Accepting a changed message**
- New operation `accept_evidence` of `adjust_transactions`, with only the fields that every operation has. It makes the present message the evidence of what was decided: a link, an assignment, what a deleted statement left, a hiding, a mark. It changes no shown value, link, settlement, account, category or total, and the next change is reported again.
- Refused as `stale`, `correction_pending` or `no_change`, and on a linked row as `wrong_account`, `direction_differs` or `amount_differs` where `link` with `owner_confirmed` would refuse the pair now.

**Possible duplicates**
- A hidden row is no longer named in `possible_duplicates` of another row as a copy of its message; as a late alert it is not named today either.

**Skill `save-statement`**
- It shows each alert without an entry with its text, offers to hide it only after a yes, and shows how to restore it and how to accept a changed message. It says that a missing entry alone is no reason to hide. Investigating and closing are still left for later.

**Upgrade of a ledger**
- Step 23 adds one table and three columns, after the usual copy of `bank.db`. No stored value changes. An older version reads the ledger as before; what it writes forgets an accepted message, so the row is reported again, and a mark that it sets remembers nothing.

Not in this change: hiding by itself, deleting, `correct`, investigations, deferring an alert to a later bill, closing and reopening.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: `hide` and `restore` for rows of any origin; the operation `accept_evidence` with its refusals; changed evidence of a hiding and of a duplicate mark; hidden rows in review, filters, status counts and possible duplicates; page tokens; what links, settlements, assignments and deletions do with an accepted message; history, write guard and schema step 23.
- `agent-skills`: `save-statement` offers to hide an alert that is no payment, to restore it and to accept a changed message; `daily-report` and `record-payment` say what is possible now.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, overrides, SQL of the filters, store, links, page token, adjustments, filter descriptions) and `src/tools` (descriptions).
- Texts: the guides of `adjust_transactions`, `list_transactions`, `ledger_status`, `classify_transactions`, `analyze_transactions` and `reconcile_transactions`, the skills `save-statement`, `daily-report` and `record-payment`, both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses the new writes; what was stored is still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M3 Investigation and exact closure](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m3/5](https://github.com/raidenyn/line-mcp/issues/287)
- **Decisions this task implements:** [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (M3 extends visibility controls to LINE; incompatible new evidence reopens review), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (highlight LINE-only alerts, offer reversible soft deletion), [Goals](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#goals-and-non-goals) (never hide an alert automatically)
- **Contracts:** alert visibility and accepted evidence, produced, parts of [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments): their consumers `statement-reconciliation/m3/6`, `statement-reconciliation/m3/7` and `statement-reconciliation/m3/8` rely on a hiding that is the owner's, can be taken back and outlives rereads, and on one way to say that a changed message is fine. Consumed: [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (unlink restores what lay below) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (retry key, nothing written on a conflict).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
