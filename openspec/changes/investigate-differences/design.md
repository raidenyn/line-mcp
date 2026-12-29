## Context

A comparison reports `amount_difference` and gives no action. Four writers can pair a transaction with an entry: `StatementLinks`, `StatementAdditions`, `StatementSettlements` and the `Switch` of `StatementReplacement`. Each judges its pairs with a list of checks, whose first hit is the reason. `LedgerStore.adjustTransactions` and `classify` hold what the owner decides about a row. `ledger_adjustments` is the history of a transaction, and `adjusted()` is its only writer.

An investigation has to be known to all of these, survive the end of a statement, and be judged by what the ledger shows.

Constraints: `brainstorm.md`, Outcome, and the Design constraints of `proposal.md`.

## Goals / Non-Goals

**Goals:**
- One store of investigations that every writer of a pair asks first.
- Outcomes that hold in the ledger, and that open again when they stop to hold by the owner's own step.
- A way to add an entry that only looks like other payments.
- Contracts for `m3/8`: an open state apart from the category, true outcomes, a way to resolve every entry.

**Non-Goals:**
- Closing, reopening or deferring a statement; an investigation of an entry alone; billed amounts; other currencies.
- Any change of a row by `investigate` or `resolve` other than its revision and history.

## Decisions

### 1. Storage: schema step 25

```sql
CREATE TABLE ledger_investigations (
  id                TEXT PRIMARY KEY,
  owner             TEXT NOT NULL,
  transaction_id    TEXT NOT NULL REFERENCES ledger_transactions(id),
  entry             TEXT NULL REFERENCES ledger_statement_entries(id) ON DELETE SET NULL,
  revision          INTEGER NOT NULL DEFAULT 1,
  reason            TEXT NOT NULL,
  evidence          TEXT NOT NULL,
  message_id        TEXT NULL,
  opened_at         INTEGER NOT NULL,
  opened_by         TEXT NOT NULL,
  outcome           TEXT NULL,
  resolved_at       INTEGER NULL CHECK ((resolved_at IS NULL) = (outcome IS NULL)),
  resolved_amount   INTEGER NULL,
  resolved_currency TEXT NULL
);
CREATE UNIQUE INDEX ledger_investigations_open ON ledger_investigations (transaction_id) WHERE outcome IS NULL;
CREATE UNIQUE INDEX ledger_investigations_open_entry ON ledger_investigations (entry) WHERE outcome IS NULL;
CREATE INDEX ledger_investigations_transaction ON ledger_investigations (transaction_id);
CREATE INDEX ledger_investigations_entry ON ledger_investigations (entry) WHERE entry IS NOT NULL;
CREATE TABLE ledger_distinct_payments (
  added TEXT NOT NULL REFERENCES ledger_transactions(id),
  other TEXT NOT NULL REFERENCES ledger_transactions(id),
  owner TEXT NOT NULL,
  PRIMARY KEY (added, other)
) WITHOUT ROWID;
ALTER TABLE ledger_statement_matches ADD COLUMN added INTEGER NOT NULL DEFAULT 0 CHECK (added IN (0, 1));
UPDATE ledger_statement_matches SET added = 1
  WHERE transaction_id IN (SELECT id FROM ledger_transactions WHERE origin = 'statement');
```

An investigation is open while `outcome` is `NULL`. A transaction and an entry are each in at most one open investigation; those without an entry do not collide, since SQLite holds `NULL`s apart. The statement is not stored: it follows from the entry. `message_id` is the id that the bank message of the row has in LINE, `NULL` for an added row. `ON DELETE SET NULL` lets an older build delete a statement.

Reopening sets `outcome` and the three `resolved_` columns to `NULL`; the earlier outcome stays in the history of the transaction.

### 2. The modules `ledger/open-investigations.ts` and `ledger/investigations.ts`

The first has the types, `openInvestigations`, `investigationsOf` and `amountChanged`, and imports no `statement-*` module, since most of those import it. The second has the class.

`StatementInvestigations`, offered as `bankStatements.investigations`, is the only writer of `ledger_investigations`:

```ts
export type Outcome = 'corrected' | 'hidden' | 'duplicate' | 'different_payments' | 'confirmed';
export interface InvestigationRecord {
  investigation_id: string; revision: number; statement_id: string | null; entry_id: string | null;
  reason: string; evidence: string; message_id: string | null; opened_at: number; opened_by: 'agent' | 'owner';
}
/** The open investigations by transaction and by entry: what every writer of a pair asks. */
export interface OpenInvestigations { rows: ReadonlyMap<string, string>; entries: ReadonlyMap<string, string> }
```

- `openInvestigations(sql, owner)` is a function, not a method, so that the comparison, the links, the additions, the settlements and the switch read it without depending on the class. The values are the investigation ids.
- `investigationsOf(sql, owner, ids)`, a function too, gives the open `InvestigationRecord` of listed rows.
- `open`, `resolve`: sections 4 and 7. `reopen`: section 8. `carry`, `release`: section 9.

`StatementStore` builds it after the comparison and gives it to the switch and to `delete`.

### 3. The row, the filter and the review

- `LedgerTransaction.investigation: InvestigationRecord | null`, filled in `listTransactions` from `investigationsOf`, as `statement_links` is. `toRow` shows it after `corrected`. A new or added row has `null`.
- `UNDER_INVESTIGATION` in `filter-sql.ts`: `EXISTS (SELECT 1 FROM ledger_investigations n WHERE n.transaction_id = t.id AND n.outcome IS NULL)`. It becomes the field `under_investigation` of `HAS` and one more part of `NEEDS_REVIEW` beside `EVIDENCE_CHANGED`. So `needs_review: true` finds the row whatever its day and state, also hidden or marked, and `visibilityConditions` does not change.
- `fingerprint` ends the part of a row under investigation with the word `under_investigation`, the id and the revision; other rows keep their fingerprint.
- Totals, state, category and `counts_in_totals` do not read it.

### 4. `investigate`

Arguments: `transaction_id`, `expected_revision`, `reason`, `evidence`, `idempotency_key`; `statement_id`, `entry_id` and `comparison_token` together or not at all; `owner_confirmed`. The tool works in the order of `link`: arguments, stored answer, guard, fetch (only with an entry), write.

In the write, `not_found` answers an unknown statement before the token is judged, and an unknown entry or transaction after `blocked`, as `link` does. Each refusal is `conflict` with `details.reason`, the first that holds:

| Order | Reason | Holds when | More details |
| --- | --- | --- | --- |
| 1 | `stale_comparison` | the token is not that of now | |
| 2 | `blocked` | the statement is a draft or has an unconfirmed overlap | `blocked_by` |
| 3 | `stale` | another revision of the transaction | `current_revision` |
| 4 | `under_investigation` | the row or the entry has an open one | `investigation_id` |
| 5 | `hidden` | | |
| 6 | `marked_duplicate` | | `duplicate_of` |
| 7 | `not_posted` | the entry is informational | |
| 8 | `entry_linked` | the entry is linked to another row | `link_id` |
| 9 | `transaction_linked` | the row is linked to another entry | `link_id`, `statement_id` |
| 10 | `wrong_source` | | |
| 11 | `wrong_account` | the check of `link` | |
| 12 | `direction_differs` | the check of `link` | |
| 13 | `currency_differs` | `shown.currency` is not that of the entry, or the pair is linked and the message now says another currency than the entry | |
| 14 | `no_difference` | the row shows the amount of the entry, and the message of a linked pair does not say another (below) | |
| 15 | `needs_owner` | no `owner_confirmed`, and it is not offered; it is offered when the item of the entry has the allowed action `investigate` and this transaction as its only one | with an entry `result`, `reasons`, `blocked_by` |

1, 2 and 7 to 14 are asked only with an entry. The amount and currency of an entry are those of `EntryFacts`: the original ones, else the billed ones.

**Another amount in the message** (`amountChanged`, pure, in `open-investigations.ts`): the row is linked to this entry; the evidence of the link has an amount; the own currency of the row is the currency of that evidence and of the entry; the own amount is neither that of the evidence nor that of the entry. Row 13 does not apply to an adopted original, whose own currency differs by design: there only `shown.currency` is asked.

The answer is `{ transaction_id, revision, investigation }`, with the new revision of the transaction and the record of the row. The actor is `owner` with `owner_confirmed`, else `agent`; it is also `opened_by`.

### 5. The offer and the reason in a comparison

- `Action` gets `investigate`. `offerOf` asks in this order: nothing for an entry under investigation; `investigate` for a linked entry whose message says another amount, unless its row is hidden or marked; `settle`; `investigate` for `amount_difference`, with its one candidate as the row; then `link` or `add` as today.
- `APPLIES.investigate` is `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff`: that of `link` without `evidence_changed`. The codes of the statement and the source stand before them, as for every action. `near_cutoff` judges the day of the candidate, and for a linked row the day under the link, as for a settlement.
- `ROWS` also reads the amount and currency of `ledger_decided_evidence`, and `RowFacts` gets them as `decided`, `null` without an amount. The open investigations are read beside the rows; `matchStatement` does not learn of them.
- After the matching, a pure step `markInvestigated` appends `under_investigation` as the last reason of each entry whose own investigation is open or whose rows hold one under investigation, and of each such row without an entry. The result, the counts and the rows stay. An entry so marked has `action: null`, and `gaps` lists no code of its linked row.
- The token follows by itself: reasons, actions and row revisions are in it. A row's revision rises with each step of an investigation.

### 6. What an open investigation stops

Each writer reads `openInvestigations` once per call, inside its write.

| Write | Place of the check | Asked of |
| --- | --- | --- |
| `link` | first of `CHECKS` | the row and the entry, also of an informational entry |
| `add_transactions` with `entries` | first of `CHECKS`, after the answer for entries that were all added before | the entry and every row that its item names |
| `set_settlement`, with and without `adopt_original` | after `stale`, before `not_linked` | the row |
| a move by `activate` | first of `reasonAgainst` | the row, and the target entry when it is the partner of an investigated one |
| automatic `activate` | code `under_investigation`, last of `AUTOMATIC_BLOCKS` | row and entry of each link whose entry is billed anew |

Each refusal has `investigation_id`. An addition and a link name the entry or the pair as their other refusals do. `AdjustmentRefusals` gets the list `under_investigation`.

`unlink`, a dropped link, `unset_settlement`, `delete`, `revert`, refund pairs and every other adjustment and classification ask nothing.

**Blocks of a settlement.** `StatementSettlements` reads the blocks from `automatic_action.blocked_by`, which is right only while the action is `settle`. An item can now have the action `investigate` or `null` for a linked row that still could be settled: a corrected amount equals that of the entry and the message changed. So `StatementComparison.settleCodes(owner, statementId)` gives, for each linked entry that `settlementOffer` has an offer for, its codes with those of the statement and the source, whatever action the item shows, and none for any other entry; `blocked` is always taken from there. For an item whose action is `settle` they are the same as today.

**The token of a review** gets a part with the open investigations of the entries of the version in force and of their linked rows, only when there is one, so other tokens stay.

### 7. `resolve`

Arguments: `investigation_id`, `expected_revision` (of the investigation), `outcome`, `reason`, `evidence`, `idempotency_key`. No token and no fetch. The first that holds: `not_found` for an id that the owner does not have; `already_resolved` with `outcome` and `current_revision`; `stale` with `current_revision`; `not_resolved` with `outcome`, `missing`, `shown: { amount, currency }` and, with an entry, `entry: { amount, currency }`:

| Outcome | `missing` when |
| --- | --- |
| `corrected` | `correction`: nothing is corrected; `amount`: with an entry, the shown amount or currency is not that of the entry |
| `hidden` | `hidden`: the row is not hidden |
| `duplicate` | `duplicate_mark`: the row is not marked |
| `different_payments` | `entry`: the investigation has no entry; `unlink`: the row is linked to this entry |
| `confirmed` | `restore`: the row is hidden; `unmark`: it is marked; `amount`: with an entry, as for `corrected` |

`different_payments` also inserts a `rejected` match of the pair, `ON CONFLICT DO NOTHING`. The write keeps the outcome, the time and the shown amount and currency, and raises the revision of the investigation. The answer is `{ transaction_id, revision, investigation_id, investigation_revision, outcome, resolved_at, statement_id, entry_id }`.

### 8. Opening again

`reopen(owner, before, after, step)` is called with the row before and after the step, inside the same write, by `restore`, `revert` and `correct` in `LedgerStore.adjust` and for each mark that `classify` takes off a marked row. It does nothing while the transaction has an open investigation. Else it judges the latest resolved one among the outcomes that the step can break:

| Step | Outcomes | Broken when |
| --- | --- | --- |
| `restore` | `hidden` | always |
| mark taken off | `duplicate` | always |
| `correct`, `revert` | `corrected`, `confirmed` | the step changed the shown amount or currency, and it is not the one kept at the outcome; or it is `corrected` without an entry and no correction is left |

"Latest" is by `resolved_at`, then by the order of the rows in the table. The investigation keeps its id, reason, evidence, message and opening; its revision rises. When its entry is linked to another transaction by now, or is in another open investigation, it opens without the entry: that posting has its payment or its own question, and an entry under investigation is never linked to another row. An answer of `adjust_transactions` then has the last revision of the transaction and `investigation: { investigation_id, revision }`; without a reopening it has no such field. The answer of `classify_transactions` does not change.

`classify` is not stopped by the rollback guard, so neither is the reopening in it.

### 9. Replacement and deletion

- `Switch.run` calls `carry(owner, partner, entries)` after the moves: every investigation, open or resolved, of an entry of the version that was in force gets the partner entry, or `NULL`, and its revision rises. An automatic activation has a partner for every entry.
- `delete` calls `release(owner, statementId)` before the matches and entries go: the entry becomes `NULL` and the revision rises.
- Neither is an entry of the history and neither changes the revision of the transaction.

Without its entry an investigation is resolved by the rules without an entry, and so is one whose entry is of a version that is not in force, as an older build leaves it after a replacement: `confirmed` holds for a payment that is shown, and `different_payments` misses `entry`.

### 10. Confirmed addition

`AddedEntry` gets `owner_confirmed: boolean` and `reason: string | null`; each needs the other (`invalid_argument` at `entries[i].reason`). The checks of one entry, in order:

1. `under_investigation` with `investigation_id`
2. `entry_linked`, as today
3. `added_before` with `transaction_id`, only when confirmed: a match of this entry with `added = 1` whose row is not hidden, not marked and has no active link
4. `not_addable`: without a yes as today; with it for an informational entry, and when a code is left that no yes lifts, with `result`, `reasons` and those codes in `blocked_by`
5. `date_missing`, `date_printed`, `date_outside`, as today

`StatementComparison.addingBlocks(owner, statementId, entryIds)` gives the codes of `add` for entries of any result, as `settlingBlocks` does for `settle`. The yes lifts `outside_period`, `unparsed_message`, `failed_read` and `deferred_read`. A posted entry without any complete day makes its statement a draft (`incompleteDates` in `statements.ts`), so it is always `not_addable` with `draft`, and every entry that gets past check 4 has days to search.

A comparison lists messages only for an entry with an action. For any other entry the agent tells the owner the counts of `unparsed_message`, `failed_read` and `deferred_read` in `gaps` before it asks for the yes, and shows such messages with `sample_messages` where the owner wants to see them; guide and skill say so.

For a confirmed entry the write also, for every row that the item names, those beyond the ten shown included: inserts a `rejected` match (`ON CONFLICT DO NOTHING`) and a row of `ledger_distinct_payments`. Then `adjusted()` keeps the operation `add_confirmed` with the actor `owner`, the reason, `Statement entry <id>`, `old_values: { linked: false }` and `new_values: { linked: true }`, so the row starts with revision 2.

A repeat whose entries are all added and linked answers their rows, as today, also with `owner_confirmed`.

**`added`.** An addition writes its match with `added = 1`; `writeMatch` gets the flag and does not clear it on a conflict. A kept and a moved match take it over. A rejected pairing, and a dropped link whose entry has a partner, take it to the partner, also when the pair is there already, whose state stays. A pairing that is carried to merely similar entries gets 0.

**Late alerts.** `isLateAlert(a, l)` also asks `NOT EXISTS (SELECT 1 FROM ledger_distinct_payments z WHERE z.added = a.id AND z.other = l.id)`. So `possible_duplicates`, the review and the reason `possible_double` follow.

### 11. History

`AdjustmentValues` gets `under_investigation`, `investigation_id`, `entry_id` and `outcome`.

| Operation | Actor | Reason, evidence | Values |
| --- | --- | --- | --- |
| `investigate` | `agent` or `owner` | those sent | `under_investigation` false → true, `investigation_id`, `entry_id` |
| `resolve` | `owner` | those sent | `under_investigation` true → false, `investigation_id`, `entry_id`, `outcome` |
| `reopen_investigation` | `owner` | a fixed text that names the step; `Investigation <id>` | `under_investigation` false → true, `investigation_id`, `entry_id`, old `outcome` |
| `add_confirmed` | `owner` | that sent; `Statement entry <id>` | `linked` false → true |

### 12. Tools and texts

- `reconcile_transactions` gets the fourteen actions, the arguments `transaction_id`, `entry_id`, `evidence`, `owner_confirmed`, `investigation_id` and `outcome`, and a description of both actions. `adjust_transactions` keeps ten operations.
- `reason`, `evidence` go through `parseProof`: 1 to 500 characters and no full card number. No refusal repeats a sent text, and nothing is logged.
- The guard name of both actions is `Investigating differences`.
- Guides: `reconcile_transactions` (both actions, their refusals, the reason, the offer, the automatic block, what a replacement and a deletion do), `add_transactions` (confirmed addition, new refusals), `list_transactions` (`investigation`, the filter, the review, the history), `adjust_transactions` (refusal, reopening), `classify_transactions` (review, a mark taken off), `ledger_status` and `analyze_transactions` where they say what needs review.
- `save-statement`: a section "Investigate a differing amount" that opens the investigation, shows the bank message beside the entry, names the five outcomes with the step of each, resolves, compares and links; an addition at the owner's word in "Add what is missing"; the report names open investigations and leaves only closing for later. `daily-report`: what a row under investigation is and that it goes on with `save-statement`, or with `resolve` when no bill is involved.
- Both overviews, `README.md`, `docs/ARCHITECTURE.md`.

## Risks / Trade-offs

- [A new writer of pairs forgets to ask] → one function gives the open investigations; one test table sends every write of section 6 against an open investigation of the row and of the entry.
- [An action other than `settle` hides that a settlement needs the owner] → section 6, with a test of the corrected and linked row, and one of a row restored after its entry was linked to another.
- [The upgrade marks pairs of added rows that were only candidates] → at worst a confirmed addition is `added_before` for a payment that counts and has no link; the owner links or hides it. Before this version such pairs came only from an unlink, a drop or a carried rejection of the added payment.
- [After `confirmed` on a linked, corrected row whose message changed, the comparison offers `investigate` again, since the link still remembers the old message] → guide and skill say to accept the message with `accept_evidence`, which fits then, and which ends the offer.
- [After `confirmed`, a reread changes the amount] → the comparison offers a new investigation; the old outcome stays in the history. Reopening is tied to the owner's steps by the task.
- [An older build links a pair under investigation] → the runbook keeps the guard off there. When it happens, the row is linked and still under investigation, and the owner resolves it.
- [More work in every list for one more `EXISTS`] → it reads the partial unique index, which holds only open investigations.

## Migration Plan

Step 25 runs at the first start after `bank.db.before-step-25` was written. It adds two tables, four indexes, and one column with its first values; it changes no row, link, override or total. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older build on the same file, or put the copy back. The older build ignores the investigations, and they are there again when this version opens the file.

## Open Questions

None.
