## Why

When a bill and a bank message disagree about the original amount, the ledger only reports the difference. Nothing says that somebody is looking into it, nothing keeps the pair apart until the owner has decided, and the decision is written down nowhere. An entry with a similar payment beside it can neither be linked nor added, so a bill with such an entry could never be closed. Closing comes next and needs three things: an open question that survives a restart, an outcome that holds in the ledger and not only in a note, and a way to resolve every entry.

## What Changes

**Investigating a differing amount**
- From: an entry with `amount_difference` has no action; the skill leaves the investigation for later.
- To: `reconcile_transactions` gets the action `investigate`. It opens one investigation of a transaction, with a reason, evidence and, when there is one, the entry of the bill. The agent opens one by itself only where the comparison offers it: an entry that is `amount_difference`, or a linked entry whose message now says another amount in the same currency. Any other one, such as that of an alert that no bill has, needs `owner_confirmed: true`.
- It is refused, and stores nothing, for a stale comparison or revision, a statement that is a draft or has an unconfirmed overlap, a second investigation of the transaction or the entry, a hidden or marked row, a pair in another currency, a pair that shows the same amount unless it is linked and its message now says another one, and a pair that can never be one (another account or direction, a partner linked elsewhere, an informational entry).
- Impact: additive. Category, state and totals of the payment stay as they are.

**Seeing it**
- A row has `investigation`: the ids of the investigation, the statement, the entry and the message, the revision, reason, evidence, time and who opened it, else `null`. `under_investigation` is a filter, and `needs_review: true` finds such a row whatever its day and state. A comparison gives the entry and the row the reason `under_investigation` and no action.

**While it is open**
- `link` of the row or the entry, `set_settlement` of the row, an addition of the entry or beside a candidate under investigation, and a link that `activate` moves to either are refused as `under_investigation`, also with `owner_confirmed`. An automatic activation that would settle the pair is blocked by the same code. Everything the owner decides about the row stays possible: unlinking, correcting, hiding, restoring, assigning, accepting evidence, a duplicate mark, category, tags and comment.

**Resolving it**
- The action `resolve` (owner) stores one of the outcomes `corrected`, `hidden`, `duplicate`, `different_payments` and `confirmed` with a reason and evidence, and only when the ledger shows it. Otherwise it is `not_resolved` and names what is missing. It changes no amount and hides nothing. `different_payments` remembers the pairing as rejected.
- When the owner takes back the step that an outcome rests on, by `restore`, `revert`, another `correct` or taking a duplicate mark off, the same write opens the investigation again, unless another one of the transaction is open.
- The history of the transaction shows each opening, outcome and reopening with its reason.

**A bill that is replaced or deleted**
- The investigation goes with an entry that is kept. When the entry is gone, it stays open on the transaction without an entry and is resolved like one of an alert alone.

**Adding an entry at the owner's word**
- From: only an entry whose `automatic_action` is an allowed `add` can be added.
- To: an element of `entries` of `add_transactions` can have `owner_confirmed: true` with a `reason`: the owner says that no payment in the ledger is this posting. It passes every result but a linked or informational entry, and the codes `outside_period`, `unparsed_message`, `failed_read` and `deferred_read`. It never passes a draft, an unconfirmed overlap, a failed or incomplete fetch, unread messages, an unidentified card, or a candidate under investigation.
- The candidates that the comparison names are remembered as rejected for the entry, and they and the added payment do not name each other as a possible double.
- While a payment that was added from this entry before still counts without a link, the addition is refused as `added_before`.
- Without `owner_confirmed` nothing changes, but for the refusal `under_investigation`.

**Upgrade of a ledger**
- Step 25 adds two tables and one column, after the usual copy of `bank.db`. No row, link, override or total changes. An older version does not know the investigations: it leaves them as they are and does not stop a write because of them.

Not in this change: closing, reopening and deferring a statement; an investigation of an entry without a transaction; a difference of the billed amount alone, which is settled; missing or different currencies, which are cleared up with the owner first.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the actions `investigate` and `resolve` with their arguments, offers, refusals, outcomes, reopening and history; `investigation` in a row; the filter `under_investigation` and the review; the reason and the blocks in comparisons, links, settlements, additions and activations; investigations over a replacement and a deletion; the confirmed addition; late alerts of payments said to be different; page tokens; write guard and schema step 25.
- `agent-skills`: `save-statement` opens the investigation of an amount conflict, shows both records, leads the owner to an outcome, links the pair afterwards and adds an entry at the owner's word; the report names open investigations and leaves only the closing for later; `daily-report` meets rows under investigation on the review list.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, a new module for investigations, SQL of the filters, store, comparison, links, additions, settlements, replacement, automatic activation, page token) and `src/tools` (`reconcile_transactions`, `add_transactions`, `list_transactions`, the row).
- Texts: the guides of `reconcile_transactions`, `add_transactions`, `list_transactions`, `adjust_transactions`, `classify_transactions`, `analyze_transactions` and `ledger_status` where they speak of review, refusals or links, both overviews, the skills `save-statement` and `daily-report`, `README.md`, `docs/ARCHITECTURE.md`.
- The tests that say that no investigation is offered (`tests/smoke/statement-reconciliation.test.ts`, `packages/server/src/skills.test.ts`) are changed; what they say about closure stays. `investigate` stays an unknown operation of `adjust_transactions`.
- No new tool, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses both actions and the confirmed addition; what was stored is still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M3 Investigation and exact closure](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m3/7](https://github.com/raidenyn/line-mcp/issues/289)
- **Decisions this task implements:** [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (agreed: investigate original amounts), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve) (Comparison and writes: investigate amount conflicts)
- **Contracts:** investigation and confirmed addition, produced, parts of [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes): their consumer `statement-reconciliation/m3/8` relies on a durable open state independent of the category, on outcomes that hold in the ledger, and on a way to resolve every entry. Consumed: alert visibility, accepted evidence and corrected facts, and [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (rejected pairings are remembered, one posting for each entry).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
