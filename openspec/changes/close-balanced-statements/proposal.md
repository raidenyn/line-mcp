## Why

The owner can link, settle, add, hide, correct and investigate, but the ledger never says that a bill is done. A bill with every entry linked looks the same as one with a forgotten payment, and nobody hears when a finished month changes afterwards. A payment that belongs to the next bill stays an open item of this one for good. The three changes before this one gave every kind of open item a way out, so the last step of the feature can be built: a bill is closed only when all of it is resolved and exact, and it is opened again, with the reason, as soon as that stops being true.

## What Changes

**Closing a bill**
- `reconcile_transactions` gets the action `close`. It fetches first, as `link` does, and sets the state `reconciled` with `closed_at` when every condition holds. It takes no amount, tolerance, explanation or confirmation. The agent may close without asking when the comparison says `closable: true`.
- The conditions: the bill is complete, has no unconfirmed overlap and no staged version; the source was fetched and every message of the window was read; every posted entry has an active link to a visible payment at the billed amount without an unanswered double; every payment of the cycle without an entry is linked to another bill, hidden, a marked duplicate or deferred; no changed evidence, pending correction or open investigation; and the balances of each section and the whole are exact, for the entries and for the linked payments.
- A close that does not hold is `conflict` with `not_closable`, the codes and the ids. Nothing is stored.

**Seeing what is left**
- A comparison answers `closure: { closable, unresolved }`, and each item has `resolved`.
- From: a comparison lists payments without an entry only from the days of the period, and late alerts of linked ones.
- To: it also lists every unassigned payment of the whole window, payments deferred to this bill, and payments that were added from this bill and lost their link, the last two whatever their day.

**Deferring a payment**
- The actions `defer` and `undefer` (owner) take 1 to 100 payments that the comparison gives as `ledger_only`, with a reason. `to: "next_bill"` says that the payment will be on a later bill of this account, `to: "elsewhere"` that it belongs to another card, another account or an earlier bill.
- A deferred payment stays listed and counted, and is resolved for this bill (`deferred`). The next saved bill of the account that could hold it lists it with `deferred_here` and cannot be closed before it is resolved there.
- A deferral ends with `undefer`, with a link on the deferring bill, with that bill, or when the payment shows another amount, currency, day, direction, account or card than when it was deferred, whatever a link, a settlement or a deleted statement laid over it.
- A payment has `deferrals`, with the statement, the kind, the reason and the time.

**Opening again**
- The state goes back to `open` in the write that causes it, with `reopened: { reasons, at }`, and stays so until the bill is closed again. The rule: a write after which the conditions no longer hold, those about fetching and reading messages and that of a staged version left aside, or after which a linked payment, the coverage or the version in force is another one, or a deferral of this bill has ended. Changed evidence of a payment in scope is such a cause.
- Category, tags, comment, refund pairs, a failed fetch, an unreadable message, a staged version and payments out of scope open nothing. The one exception is a deferral that ends: it opens its bill also when the payment is out of scope by then.
- It also works while `BANK_RECONCILIATION_WRITES=off`, and it finds what an older version of the server changed.

**A closed bill elsewhere**
- `list` and `get` show `closed_at` and `reopened`. Preview, save, stage, activate, discard, compare and delete treat a closed bill as an open one.

**The skill**
- From: `save-statement` leaves closing for later and never calls a bill closed.
- To: it closes a bill that is `closable`, reports each open item with what the owner can do, asks before each deferral and shows how to take it back, and says when and why a bill was opened again.

**Upgrade of a ledger**
- Step 26 adds four columns to the statements and one table, after the usual copy of `bank.db`. No row, link, override or total changes.

Closing changes no total and no report. Not in this change: a tolerance or an explained difference, closing without a call, an action that opens a bill, deferring an entry or a payment to a bill of another account.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the actions `close`, `defer` and `undefer` with their conditions, refusals and answers; the state `reconciled` with `closed_at` and `reopened`; the causes of reopening; `closure` and `resolved` in a comparison; the wider list of payments without an entry and its new reasons; `deferrals` in a row; what an open or draft statement means for the other actions; retry keys, write guard, interrupted work and schema step 26.
- `agent-skills`: `save-statement` leads a review to the closing, defers payments at the owner's word and reports reopened bills; the requirement that work is left for later goes.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, new modules for the judgement, the closing and the deferrals, matcher, comparison, statement store, ledger store with the refresh) and `src/tools` (`reconcile_transactions`, the row).
- Speed: a write that changes something judges each closed bill of the owner again, about 14 ms for a bill of 100 entries. A refresh that stores no message and changes no payment judges nothing.
- Texts: the guides of `reconcile_transactions`, `list_transactions`, `add_transactions` and `adjust_transactions`, both overviews, the skill `save-statement`, `README.md`, `docs/ARCHITECTURE.md`.
- The tests that say that no closure is offered (`tests/smoke/statement-reconciliation.test.ts`, `packages/server/src/skills.test.ts`, `packages/bank-mcp/src/tools/reconcile-transactions.test.ts`) are changed.
- No new tool, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses the three actions; what was stored is still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M3 Investigation and exact closure](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m3/8](https://github.com/raidenyn/line-mcp/issues/290)
- **Decisions this task implements:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (agreed: exact closure), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (scope, unassigned alerts, deferral), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve) (Comparison and writes: require exact closure)
- **Contracts:** deferral and closure, produced, parts of [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes), which complete the final exception workflow. No later milestone consumes them: the owner relies on `reconciled` meaning that everything is resolved and exact, and on hearing when it no longer is. Consumed: every contract of `statement-reconciliation/m3/5`, `statement-reconciliation/m3/6` and `statement-reconciliation/m3/7`, settlement of M2, and the comparison token and retry key of M1.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
