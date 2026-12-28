## Context

What lies over a transaction today is a purchase date, a direct account and a settlement with an adopted original. `overrides.ts` is their only writer, `filter-sql.ts` has the SQL of the shown values, and `readDecided` gives one row with its own and its shown facts. A link keeps in `replaced` what lay there before it, and an unlink writes that back.

A correction is one more value over the row, but it is different in two ways: only the owner makes it, never with a link active; and it changes the amount without a bill, so it needs a value of its own.

Constraints: `brainstorm.md`, Outcome, and the Design constraints of `proposal.md`.

## Goals / Non-Goals

**Goals:**
- `correct` and its undoing for a row of any origin.
- One rule for all readers: shown values for the payment, own values for the message.
- Contracts that `m3/7` and `m3/8` build on: a value apart from the message facts, its undoing, and history with the values before and after.

**Non-Goals:**
- Merchant text, category, direction, account, origin; linked rows; investigations; closing.
- Any change of the proposed corrections and of `classify_transactions`.

## Decisions

### 1. Storage: schema step 24

```sql
ALTER TABLE ledger_transactions ADD COLUMN corrected_amount INTEGER NULL CHECK (corrected_amount > 0);
ALTER TABLE ledger_transactions ADD COLUMN corrected_currency TEXT NULL CHECK ((corrected_currency IS NULL) = (corrected_amount IS NULL));
ALTER TABLE ledger_transactions ADD COLUMN corrected_value_date TEXT NULL CHECK ((corrected_value_date IS NULL) = (corrected_amount IS NULL));
ALTER TABLE ledger_transactions ADD COLUMN corrected_base INTEGER NULL CHECK (corrected_base IS NULL OR corrected_amount IS NOT NULL);
ALTER TABLE ledger_transactions ADD COLUMN corrected_rate REAL NULL CHECK (corrected_rate IS NULL OR corrected_base IS NOT NULL);
ALTER TABLE ledger_transactions ADD COLUMN corrected_date TEXT NULL;
ALTER TABLE ledger_transactions ADD COLUMN corrected_at INTEGER NULL CHECK (corrected_at IS NULL OR corrected_date IS NOT NULL);
CREATE INDEX ledger_transactions_corrected_day ON ledger_transactions (owner, source, corrected_date) WHERE corrected_date IS NOT NULL;
CREATE INDEX ledger_transactions_corrected_unvalued ON ledger_transactions (owner, source)
  WHERE corrected_amount IS NOT NULL AND corrected_base IS NULL;
CREATE INDEX ledger_transactions_added_corrected ON ledger_transactions (owner, source, COALESCE(purchase_date, corrected_date, date))
  WHERE origin = 'statement';
```

`corrected_value_date` is the day whose rate values the amount. The index `ledger_transactions_added_shown` of step 19 stays for older builds.

`overrides.ts` stays the only writer of what lies over a row, with one exception that exists today for the own value too: late valuation in `ledger-store.ts` sets `corrected_base` and `corrected_rate`.

### 2. A correction beside the override

`Override`, `writeOverride`, `parseOverride` and `storedOverride` do not change, so `replaced` keeps its form and no link, move, unlink, assignment, settlement or deletion touches the corrected values. `DecidedRow` gets:

```ts
export interface Correction {
  money: { amount: number; currency: string; value_date: string; base_amount: number | null; fx_rate: number | null } | null;
  day: { date: string; occurred_at: number | null } | null;
}
// DecidedRow
corrected: Correction | null;   // null when both parts are null
value: Valuation;               // what shows without a settlement: of the corrected amount, else the own one
own_value: Valuation;           // that of the message, the addition or a rate
```

`writeCorrection(prepared, owner, id, corrected)` sets all seven columns; for a row of a bank message it also remembers the message as the decision `corrected`, or forgets it when `corrected` is `null`.

`DecidedRow.correction` is the pending LINE correction and keeps its name.

### 3. Shown values

From top to bottom, the first that is there:

| Value | Order |
| --- | --- |
| day and instant | purchase date, corrected day, own |
| amount and currency | adopted, corrected, own |
| base amount | settled, value of the corrected amount (also when it is missing), own |
| rate | none under a settlement, else that of the value shown |

An adoption and a corrected amount never lie on one row together, since each refuses the other; only an older build could store both, and then the adoption shows.

`filter-sql.ts` has these as `shownDate`, `shownAt`, `shownAmount`, `shownCurrency`, `shownBase` and `SHOWN_RATE`, so lists, order, cursor, filters, the unvalued filter and figure, summaries, breakdowns, buckets, compared periods, refund pairs and the first day of a period follow. `readDecided` has the same order. The places that do not read them, or need more:

| Reader | Change |
| --- | --- |
| hints of late alerts (`agrees`, `ALERTS_AROUND`, `ADDED_AROUND`) | the added side by its shown amount and currency; the alert by `COALESCE(corrected_date, date)`; the search by day is split into alerts without a corrected day, by the index of step 2, and those with one, by the new index |
| `listTransactions` | `settlement.valuation` from the value without the settlement; `corrected.original` from the own columns; pending corrections go on with the own ones |
| `ROWS` of `statement-comparison.ts` | the `own_date` that `near_cutoff` of a settlement reads is the corrected day, else the own one; `next_date`, `next_amount` and `next_currency` put the corrected fields before the proposed ones; `corrected_amount` tells `adoptionFit` that the amount is corrected |
| `ratesToAsk`, `valueLate` | section 5 |
| `fingerprint` | section 7 |

These stay on the own values, and a test holds each: `applyReread`, `replaceFacts`, `applyCorrection`, `pendingCorrections`, `checkedRecords`, `DECIDED_CHANGED`, `MESSAGE_CHANGED`, `rememberMessage`, `evidenceOf` of a link, `crossCheck`, and the comparison of two messages in `repeatsSettled`.

### 4. The operation `correct`

`Adjustment` gets `correction: CorrectionInput | null`, `{ amount, currency, date, time }`, each a text or `null`. `adjustments.ts` checks what needs no ledger: the object with only these fields and at least one; `currency` only with `amount`; `time` only with `date`; a known form of each; an amount above zero with at most the digits of `currency`, or, without one, at most four. Other operations refuse the field.

A new module `payment-correction.ts` holds the rest. `refuseCorrection` gives the first of:

1. `stale` with `current_revision`
2. `linked` with `link_id` and `statement_id`
3. `hidden`
4. `marked_duplicate` with `duplicate_of`
5. `correction_pending`
6. `settled`
7. `paired` with `refund_pair`

`plannedCorrection(row, input, context)` is pure and gives the new `Correction | null` and the `Override` to write:

- **Money.** Without `amount` it stays. Else the amount is read with the digits of `currency`, or of the shown currency; too many digits are `invalid_argument` at `correction.amount`. The own amount and currency give `null`. The same pair as before stays. Another pair is valued by `valueOf` with no stated amount and the stored rate of the day that the row shows after this call, which becomes `value_date`.
- **Day.** Without `date` it stays. Else the day is checked against 2000-01-01 and tomorrow in the source's timezone (`invalid_argument` at `correction.date`). With `time` the instant is `instantAt`, or the own or shown one of that day when only the minute is given and it lies in it. Without `time` there is no instant; but the own day without `time` gives `null`. A pair equal to the own day and instant gives `null`. The purchase date of the override goes.
- **An amount without a value.** When the amount and currency stay, named again or not, and have no value, a changed day values them anew by the new day.
- The result equal to the row as it is, with no purchase date taken away, is `no_change`, a refusal like the seven above.

The context has the timezone, the last day, the base currency and `storedRate`, which `LedgerStore` has already. A call judges all entries on the state before it. `requireAdjustable` collects every refusal of the call, `no_change` included, into one `conflict`; only when there is none, the first `invalid_argument` of a plan is thrown.

The write is `layOver` of `ledger-store.ts` with the correction beside the override: `writeOverride` with `withoutTrace`, `writeCorrection`, then the history. `revert` uses the same path with `reverted(row)` and no correction, and `refuseRevert` and `HAS_OVERRIDE` count a correction as something that lies over the row.

**History and answer.** For `correct`, and for `revert` of a corrected row, `old_values` and `new_values` have `amount`, `currency`, `date`, `occurred_at`, `account_id`, `card_id`, `base_amount` and `rate` as shown before and after; a `revert` also has `settled_entry`, `null` without a settlement. The actor is `owner`. The answer has the same shown values with `converted`, `settlement` and `corrected`.

The call asks no source and no rate, so it works offline, and the guard and the retry key are those of `adjustTransactions`.

### 5. Late valuation

`ratesToAsk` also takes `corrected_value_date` and `corrected_currency` of the rows of these sources whose corrected amount has no value. `valueLate` then values them: `corrected_base` and `corrected_rate` are set, the revision rises, and `ledger_changes` gets a `valued` entry whose values are those of the row with the corrected amount, currency and day. The own value under it is valued as before, with its own entry.

`base_currency` cannot change once it is set, so no stored value gets old.

### 6. Evidence

`MessageDecision` and the constant `MESSAGE_DECISIONS`, over which `renewMessages` loops, get `'corrected'`, and `MESSAGE_CHANGED` counts it while `corrected_amount` or `corrected_date` is set. So `accept_evidence` renews it. `accept_evidence` of a linked, corrected row asks `amount_differs` of the shown amount, which is right, since the link holds for that one.

A link, a move by the owner's decision and a confirmed settlement take the present message as the evidence of the link (`evidenceOf`). They call `rememberMessage(…, 'corrected')` for a corrected row too, as the spec says that a confirmed link ends changed evidence. An automatic link or settlement is blocked by `evidence_changed`, so there the message is the remembered one already. This writes evidence only; the corrected values stay untouched.

An accepted LINE correction changes the own facts, so the row then has `evidence_changed: true`, as a linked one has today.

### 7. Rows, tokens and tools

- `toRow` adds `corrected` after `settlement`: `null`, or `{ original }` with the own amount, currency, day, instant, base amount and rate.
- `fingerprint` adds one more part, the word `corrected` with these six values, for a corrected row only.
- `adoptionFit` gets the reason `corrected_amount` after `added_from_statement`; the comparison then offers no adoption.
- `AdjustmentRefusals` gets `settled`.
- `OPERATIONS` has ten names; the description loses "There is no editor".

### 8. Texts

- Guide `adjust_transactions`: the operation, its field, its refusals, an example, and the row of `not_adoptable`; the sentence about hiding and adding again goes.
- Guides `list_transactions` (`corrected`, `has_override`, `evidence_changed`, `valued`), `add_transactions` (undo), `analyze_transactions` and `reconcile_transactions` (an amount difference, and the payment of a dropped link with a wrong amount: correct, then compare and link).
- `save-statement`: a section "Correct a wrong amount or day": both records with both amounts, the question, the call after a yes, then `compare` and `link`. The dropped link with a wrong amount uses it too. The last section keeps only the investigation as left for later.
- `record-payment`: a wrong amount, day or time is corrected; a wrong account, direction or description is hidden and added again.
- Guide `classify_transactions`: a correction among what `evidence_changed` can be about and what ends it.
- `daily-report`: every row with `corrected` and `evidence_changed: true` names the correction, also beside a link, an assignment, a hiding or a mark, since `accept_evidence` accepts all of them at once: the corrected values, the earlier ones, what the message says now, and the question whether the correction still holds. "Why did the total change?" names a `correct` and its `revert`, which are in `adjustment_history` only. Without any of the others: `accept_evidence` on a yes, `revert` or another `correct` on a no. A wrong correction under a link, a hiding or a mark: undo that first, since `correct` is refused under each. `revert` takes an assignment and a correction away together, so for a wrong correction of an assigned row the agent offers another `correct`, and for a wrong assignment under a right correction `revert` and then the same `correct` again. A wrong link, hiding or mark under a right correction is undone, and then `accept_evidence` renews what the correction still remembers.
- `save-statement`, unlink and deletion: `revert` takes a correction away too.
- Both overviews, `README.md`, `docs/ARCHITECTURE.md`.

## Risks / Trade-offs

- [A reader of the amount or day is forgotten and shows the own value] → one definition in `filter-sql.ts` and one in `readDecided`, the table of section 3, and one test that corrects a payment and asks every reader of the task's list.
- [The owner corrects a payment to make a bill fit] → the skill shows both records and asks what happened; the row keeps the earlier values, the history keeps reason and evidence, and `revert` undoes it.
- [An older build stores an adoption over a corrected amount] → the guard is off there by the runbook; if it happens, the adoption shows and taking it back shows the correction again.
- [An older build shows other totals, since it reads the own values] → named in `README.md` beside the other steps.
- [Two `valued` entries for one row whose own and corrected amounts both lacked a rate] → each names its amount and currency; the revision rises twice, which only asks a stale caller to read again.

## Migration Plan

Step 24 runs at the first start after `bank.db.before-step-24` was written. It adds columns and indexes and changes no stored value. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older build on the same file, or put the copy back. The older build shows what the messages say; the corrections are there again when this version opens the file.

## Open Questions

None.
