## Context

`adjust_transactions` hides and restores added payments. One check in `ledger-store.ts` refuses a row of a bank message as `not_added`; every reader of the hidden flag works for any origin already.

What a link, an assignment or a deleted statement rests on is one row of `ledger_decided_evidence` for each transaction, written only by `overrides.ts`. The SQL expression `EVIDENCE_CHANGED` compares it with the message of now. Nothing but undoing the decision ends a change that the owner knows about, except `owner_confirmed` of a settlement, which leaves the account out. A hiding and a duplicate mark keep no evidence at all, and `NEEDS_REVIEW` leaves hidden rows out.

Constraints: `brainstorm.md`, Outcome, and the Design constraints of `proposal.md`.

## Goals / Non-Goals

**Goals:**
- `hide` and `restore` for a row of any origin.
- A hidden or marked LINE row is found again when its message changes.
- One operation that ends changed evidence without undoing a decision, and that later tasks can extend to a correction.

**Non-Goals:**
- `correct` (`m3/6`), investigations (`m3/7`), deferring, closing and reopening (`m3/8`).
- Any automatic hiding, any deletion, any change of the arguments or answers of `classify_transactions`.

## Decisions

### 1. Storage: schema step 23

```sql
CREATE TABLE ledger_message_evidence (
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
  decision TEXT NOT NULL,          -- 'hidden' or 'duplicate'
  owner TEXT NOT NULL,
  amount INTEGER NOT NULL, currency TEXT NOT NULL, direction TEXT NOT NULL, date TEXT NOT NULL,
  identifier TEXT NULL,            -- the account identifier of the message
  record TEXT NULL,                -- the account or card that it named then
  PRIMARY KEY (transaction_id, decision)
);
ALTER TABLE ledger_decided_evidence ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0 CHECK (accepted IN (0, 1));
ALTER TABLE ledger_decided_evidence ADD COLUMN accepted_identifier TEXT NULL;
ALTER TABLE ledger_decided_evidence ADD COLUMN accepted_record TEXT NULL;
```

The step then inserts a `duplicate` row for each transaction of origin `line` with a `duplicate_of`, from its present facts. No hidden LINE row can exist before it.

`decision` has no `CHECK`, since `m3/6` can add a value. `overrides.ts` stays the only writer of both tables.

An evidence of a decision counts only while the decision stands: a `hidden` row only with `hidden = 1`, a `duplicate` row only with a `duplicate_of`. So a mark that an older build took off leaves nothing that is reported.

### 2. When evidence has changed

`EVIDENCE_CHANGED` is true when one of these holds for a transaction `t`. NAMED is the record of its source that holds its account identifier.

| Evidence | Facts | Account or card |
| --- | --- | --- |
| link or left by a deleted statement, not accepted | amount, currency, direction differ, or the day differs and is outside the days of the pair | as today: NAMED is another record, or the row has not the record of then |
| the same, accepted | the same rule, over the accepted facts | when there is a NAMED: it is neither the record of the tie nor the accepted record; when there is none: the identifier is not the accepted one, where a missing identifier is a value too |
| only assigned | no rule | not accepted: NAMED is another record; accepted: as in the row above |
| hiding, mark | amount, currency, direction or day differ, exactly | the identifier is another one, and names no record or not the record of then |

An identifier that stays the same is no other message after a hiding or a mark, also when the owner gives it to a card later. For a link that case is reported as today: it is about the card of the tie.

`evidence_changed` has this one meaning wherever it is read: the row of a list, the filter, the review, the fingerprint of a page, a comparison and the review of a newer bill. A linked row that is also hidden or marked can therefore have the reason `evidence_changed` for the day of its message alone. That is stricter than the link needs, asks the owner once, and `accept_evidence` ends it.

Alternative: a second expression for the statement code that reads only the evidence of the link. Rejected: a row would show `evidence_changed: true` in a list and `false` in a comparison.

### 3. The accepted message in the evidence

`Evidence` in `overrides.ts` gets `accepted: { identifier: string | null; record: string | null } | null`.

- `evidenceOf(account, own, days, accepted)` takes it. A confirmed settlement passes what the old evidence of the row has. A link through `laidOver` passes it only while the message still names that account; else the link takes the present message as its evidence, as a link does without an acceptance. So an accepted account is not reported again. `assigned` keeps it by the same rule, so that an assignment is not reported for a message that the owner saw when they made it.
- A move of a link in `statement-replacement.ts` first puts back what the row had before the old link, so `laidOver` cannot see what was accepted on that link. The move takes it from the row as it was before, by the same rule, as `movedSettlement` does for the settlement.
- A deleted statement whose link laid nothing over the row gives the evidence from before the link back, as today, unless the present evidence holds an accepted message: then the present evidence stays, whether the message was accepted before the link or since. In the first case it is only stricter. `withoutTrace` still drops it when nothing lies over the row.
- `storedOverride` leaves the key out when it is `null`, and `parseOverride` reads a missing key as `null`, so JSON that is stored already, and JSON of rows without an acceptance, keep their form.
- `replaced` of an active link is not touched by an acceptance. An unlink gives back exactly what the row had before the link, so it can report an old assignment again.

### 4. Keeping and forgetting the message

Two functions of `overrides.ts`: `rememberMessage(prepared, owner, id, decision)` inserts or replaces the evidence of a decision from the present facts of a row of origin `line`, and does nothing for another origin; `forgetMessage(prepared, owner, id, decision)` deletes it.

- `hide` remembers, `restore` forgets.
- `classify` calls one of them for each mark that it changed, after the decisions on corrections of the same call are applied, so that the mark rests on the accepted facts. An entry that repeats the stored mark is no change, as today.

### 5. `accept_evidence`

`Adjustment.operation` gets the value `accept_evidence`, with no field of its own. Refusals, first match:

1. `stale` with `current_revision`
2. `correction_pending`, for a pending correction
3. `no_change`, when the row has no changed evidence
4. on a linked row, `wrong_account`, `direction_differs` or `amount_differs`, with `link_id`

The three reasons of a link are taken out of `FACT_CHECKS` of `statement-links.ts` into a list of their own, which `FACT_CHECKS` uses in the same order. Both ask the row as it is, with its link: a row that the link tied to its card has that card whatever its message names, so only a row that its message alone ties can be a `wrong_account`. The facts of the entry are those that `link` reads: `entryFactsOf` over `statements.current` of the statement of the link, read before the call writes anything. No comparison runs. A message that names no account that the ledger knows is not refused, as `link` does not refuse it.

The write:

- `ledger_decided_evidence`, when the row has one: `accepted` becomes the identifier and record of now. When it holds facts, they become those of now, and the days of the pair stay. `account` becomes the card or account that the row is tied to, or stays when it is tied to none, so that a message naming the card of the decision again is not reported (head review).
- `ledger_message_evidence`: each row that is there is written anew by `rememberMessage`.
- Revision and history as for every adjustment: actor `owner`, `old_values: { "evidence_changed": true }`, `new_values: { "evidence_changed": false }`.
- The answer has `transaction_id`, `revision`, `hidden` and `evidence_changed: false`.

It reads no source. The guard and the retry key are those of `adjustTransactions`, unchanged.

`m3/6` extends step 3 and the write with the evidence of a correction.

### 6. Review, lists and counts

- `NEEDS_REVIEW` loses its outer `NOT HIDDEN`. Its two parts about open rows and late alerts exclude hidden rows themselves, so a hidden row has only a pending correction or changed evidence as a reason.
- `visibilityConditions` leaves out hidden rows unless `hidden` is given, the rows are named by id, or `needs_review` is `true`.
- `proposed_corrections` of `transactionCounts` counts every pending correction. `open` stays without hidden rows.
- `COUNTS_IN_TOTALS`, `LEFT_OUT_REASON`, refund pairs, late alerts and the candidates of a comparison do not change; tests cover them for a LINE row.
- `MESSAGE_COPIES` leaves hidden other rows out.
- `fingerprint` adds the word `hidden` for a hidden row only, so tokens of pages without one stay valid over the upgrade.
- An acknowledged page checks its `auto` rows, hidden or not, as it does for marked ones.

### 7. Refusal lists and errors

`AdjustmentRefusals` loses `not_added` and gets `correction_pending`, `wrong_account`, `direction_differs` and `amount_differs`. Its message and action stay.

### 8. Texts

- Tool descriptions: `adjust_transactions`, the fields `needs_review`, `hidden`, `marked_duplicate`, `evidence_changed` of the filter, `ledger_status`.
- Guides: `adjust_transactions` (hide any row, the new operation and its refusals), `list_transactions`, `ledger_status`, `classify_transactions`, `analyze_transactions`, `reconcile_transactions`, and both overviews.
- `save-statement`: an alert without an entry is shown with its text. The agent says that it may be on the next bill, and offers to hide it only as no payment and only after a yes. Then the calls for `hide`, `restore` and `accept_evidence`.
- `daily-report`: when the owner says that a tie is still right, the agent sends `accept_evidence`. `record-payment`: its undo is for added payments; the sentence that a bank payment cannot be hidden goes.
- `README.md`, `docs/ARCHITECTURE.md`.

## Risks / Trade-offs

- [The owner hides a real payment because it is on no bill] → hiding needs a yes, the skill names the next bill as the likely reason, `restore` brings all back, and an entry of a later bill that finds the row says `hidden` and is not added.
- [An older build writes over an accepted message: it deletes and inserts the evidence without the new columns] → the row is reported again, which is the safe side.
- [A mark set by an older build remembers nothing] → its message change is not reported, as before this change. The guard does not cover `classify_transactions`; pointing the mark anew remembers the message.
- [`EVIDENCE_CHANGED` reads one more table for each row] → a lookup by primary key that finds nothing for nearly every row.
- [A hidden or marked linked row asks about its day though the link fits] → one question, ended by `accept_evidence`.

## Migration Plan

Step 23 runs at the first start after `bank.db.before-step-23` was written. It adds a table and three columns and inserts one row for each marked LINE transaction; no stored value changes. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older build on the same file, or put the copy back. Hidden alerts stay hidden in the older build, since the flag is the same; it cannot restore them.

## Open Questions

None.
