## Context

A settlement (`m2/5`) lays the billed amount of a linked entry over the value of a transaction. It lives in `settled_amount` and `settled_entry`, is a part of `Override`, and goes with every path that lays something over a transaction or takes it away. This change nests the adopted original in it. `brainstorm.md` has the decisions, assumptions and constraints; the task (issue #282) has the contract. This file adds the internal contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

Words: the **own** amount and currency are those of the message, or of the addition for a manual payment (`t.amount`, `t.currency`). The **shown** ones are the adopted ones when there is an adoption, else the own ones.

## Goals / Non-Goals

**Goals:** original amount, currency and settlement are taken and given back as one; every reader of a payment uses the shown amount and currency, everything about the message uses the own ones; what `m2/5` does for other rows does not change, its answers and history included.

**Non-Goals:** adopting without the owner; other foreign currencies or amounts; automatic versions (`m2/7`); `correct` and investigation (M3); any change to `link` beyond the amounts it compares.

## Decisions

### Schema step 21

```sql
ALTER TABLE ledger_transactions ADD COLUMN adopted_amount INTEGER NULL
  CHECK (adopted_amount IS NULL OR (adopted_amount > 0 AND settled_amount IS NOT NULL));
ALTER TABLE ledger_transactions ADD COLUMN adopted_currency TEXT NULL
  CHECK ((adopted_currency IS NULL) = (adopted_amount IS NULL));
```

`adopted_amount` is in minor units of `adopted_currency`. The database itself refuses an adoption without a settlement. The first check is written with `IS NULL OR`, since `NULL AND 0` is false in SQLite and would refuse every existing row.

### One part of the settlement

```ts
export interface Original { amount: number; currency: string }
export interface Settlement { amount: number; entry: string; adopted: Original | null }
```

`writeOverride` sets all four columns in its one `UPDATE`. `storedOverride` leaves the key `adopted` out when it is `null`, and `parseOverride` reads an absent one as `null`, so the stored form of a plain settlement stays. No other path needs a rule of its own for giving back: `unlink`, `drop`, `withoutLink`, `reverted` and `takeBack` handle the settlement whole. `settledSince` in `statement-links.ts` compares the adoption too.

`DecidedRow.shown` gets `amount` and `currency`. `shownValues` spreads `row.shown` today; it must go on giving only `date`, `occurred_at`, `account_id` and `card_id`.

### Shown and own

`filter-sql.ts` gets, beside `shownBase`:

```ts
export const shownAmount = (alias: string): string => `COALESCE(${alias}.adopted_amount, ${alias}.amount)`;
export const shownCurrency = (alias: string): string => `COALESCE(${alias}.adopted_currency, ${alias}.currency)`;
```

| Reader | Values |
|---|---|
| `listTransactions`: `amount`, `currency` of the row | shown |
| filters `currency`, `amount_min`, `amount_max` (with the minor digits of the shown currency) | shown |
| `BREAKDOWN_VALUES.currency` | shown |
| `unvalued` of the store (sums and groups); `unvaluedOf` of `transaction-row.ts` reads the row | shown |
| `STILL_FITS`, so `CANCELLED` and `refund_pair.fits`; `noFullRefund` | shown |
| `ROWS` of the comparison (`amount`, `currency`), so matching, candidates, answered rows and its token | shown |
| `ROWS`: `next_amount`, `next_currency` of a pending correction | the adopted ones when there are, else the proposed ones, as `next_date` does with a printed day |
| `FACT_CHECKS` (amounts of one currency), `couldPair`, `settlementFit`, `movedSettlement` | shown |
| `repeatsSettled` of `statement-match.ts` (a marked duplicate against the settled row it repeats) | shown or own, see below |
| `isLateAlert` | shown or own, see below |
| `fingerprint` of a page token | shown, and the own ones under an adoption |
| `EVIDENCE_CHANGED`, `evidenceOf` | own |
| `pendingCorrections`, `replaceFacts`, `applyCorrection`, `checkedRecords`, `loggedValues`, the change log | own |
| `ratesToAsk`, `valueLate`, `crossCheck` | own |

`listTransactions` also selects `t.amount AS own_amount, t.currency AS own_currency, t.adopted_amount`, and hands `pendingCorrections` the own ones, as it does with the day and the value.

**Marked duplicates.** `repeatsSettled` compares two transactions, not an entry with one. A copy of an alert has the baht of the message, while the row it repeats may show the adopted dollars. So the copy repeats the settled row when the direction is the same and amount and currency agree by the shown values of both or by the own values of both. Without this the copy of an adopted purchase would become a candidate of another entry of the same amount, and take its `add` away. `RowFacts` gets `own_amount` and `own_currency` for it.

**Late alerts.** `isLateAlert(a, l)` compares an added row `a` with an alert `l`. `a` never has an adoption, since a payment added from a statement is refused one. For `l` the amounts agree when they do by its shown currency, amount and value, or, with an adoption, by its own currency, amount and `base_amount`. So neither the adoption of an alert nor its undoing hides that it may be the message of an added row. A settled alert without an adoption is compared as before.

### When an adoption fits (`ledger/settlement-fit.ts`, pure)

```ts
export type AdoptionFit =
  | { fits: true }
  | { fits: false; because: 'direction_differs' | 'added_from_statement' | 'payment_foreign' | 'original_not_foreign' };
export function adoptionFit(
  entry: EntryFacts, row: { direction: 'in' | 'out'; origin: RowFacts['origin']; own_currency: string }, base: string,
): AdoptionFit;
/** The row shows the original of the entry already. */
export function showsOriginal(entry: EntryFacts, row: { amount: number; currency: string }): boolean;
```

The reasons are checked in the order of the type. `payment_foreign`: the own currency is not the base currency. `original_not_foreign`: the entry prints no original, or one in the base currency. The amounts are not compared: the owner says that the two are one payment, and has said so for the link before.

`settlementFit` does not change. It gets the shown amount and currency of the row, so an adopted row is an ordinary foreign purchase for it.

### The action `settle`

`CODES` gets `original_unconfirmed` between `original_missing` and `settlement_reversed`; it is also in `OF_ONE_PAIR`, so it applies to `settle` and no gap lists it.

`settlementOffer` for a posted entry with an active link, whose row is neither hidden nor marked:

1. `adoptionFit` fits and the row does not show the original of the entry: the action is `settle`, with `original_unconfirmed` in `blocked_by` beside every other code of a `settle`. This holds also when the value is the billed amount already.
2. Else the rules of `m2/5`: nothing at the billed amount, else `settlementFit`.

So `allowed` is false for every adoption. Step 1 uses `own_currency` of `RowFacts`. A row in a refund pair has the action too: the pair is not known to the comparison, and the write refuses it with `paired`.

After an adoption the row shows the original and the billed amount, so nothing is offered. An adopted row that is linked again to an entry with the same original and another billed amount is settled by rule 2, without a question when nothing blocks it. The original was confirmed before.

### Writing it (`ledger/statement-settlements.ts`)

`Adjustment` gets `adopt_original: boolean`. `set_settlement` with it is refused by the first that holds:

| List | Holds when | `more` |
|---|---|---|
| `stale`, `not_linked`, `hidden`, `marked_duplicate` | as without it | as without it |
| `no_change` | the row has an adoption that is the original of the entry, and the billed amount | `billed_amount` |
| `not_adoptable` | `adoptionFit` does not fit | `because` |
| `paired` | the row is in a refund pair | `refund_pair`: the id of the other side |
| `blocked` | as without it (`draft`, `overlap`, `correction_pending`) | as without it |

`needs_owner` cannot hold, since `owner_confirmed` is required. Without `adopt_original` the list of `m2/5` applies unchanged: a payment in the base currency against a foreign original is `not_settleable` with `currency_differs`, or `no_change` at the billed amount.

`StatementSettlements` asks `RefundPairs` for the other side through a function that `LedgerStore` hands over (`otherSideOf(id): string | undefined`); `RefundPairs.otherSide` becomes public for it. `AdjustmentRefusals` has `paired` already and gets `not_adoptable`.

`settle` writes `settlement: { amount: facts.billed, entry: facts.entry_id, adopted }`. `adopted` is the original of the entry with `adopt_original`, else that which the row has, so that an ordinary settlement of an adopted row keeps it. Evidence, `settlement_reversed` and the actor `owner` follow the rules of a confirmed settlement; the evidence holds the own facts.

### Arguments

`adjust_transactions` gets the boolean field `adopt_original` in an entry. Checked before anything is fetched or written, each `invalid_argument` with its place: with an operation other than `set_settlement` (`adopt_original`), not a boolean (`adopt_original`), `true` without `owner_confirmed: true` (`owner_confirmed`). With `set_settlement`, `false` is as absent; another operation refuses any given value, as it does for `owner_confirmed`. The rest of the call, its fetch and its retry key are those of `set_settlement`.

### Rows, answers and history

`settlement.original` of a row is `{ amount: string, currency: string }`, the own facts, or `null` without an adoption. `LedgerTransaction.settlement` holds it in minor units.

`moneyOf` and `settledValues` get `amount` and `currency` as shown, only when an adoption lies on one of the two sides of the change. So these stay as they are for every other settlement:

- `old_values` and `new_values` of `set_settlement`, `unset_settlement`, `link`, `unlink`, `relink`, `statement_deleted` and `revert`;
- the elements of `adjusted`, `moved` and `dropped`.

With an adoption `old_values` has THB 3,485.00 and `new_values` USD 100.00, beside base amount, rate and entry.

### Moves in `activate`

`Switch.restore` puts back what lay over a row before its first link, and `requireFitting` then checks each move. For an adopted row that would compare the amount of the message. So for a move of a link:

- `restore` puts back `replaced` with the settlement that the row had before the switch, adoption included. `FACT_CHECKS` then judge the amount that the owner saw. For a row without an adoption the amounts are the same with either settlement.
- After `FACT_CHECKS`, a row with an adoption is refused with `amount_differs` unless the new entry prints an original of the shown amount and currency. This also covers an entry in another currency and one without an original, which `FACT_CHECKS` let pass.
- `movedSettlement` compares the shown amount and currency and keeps `adopted`.

A drop restores `replaced` whole, as today. `keep` changes nothing over the row. `replaced` of the new match stays that of the first link, so an unlink after a move gives back the message facts, or an earlier adoption that lay there before that link.

### The skill

"Settle foreign purchases" of `save-statement` gets a part for `original_unconfirmed`, after the settlements that need no question. The agent shows both records (the text of the message or the payment as entered, and the entry with its original and billed amount) and how the total of the period and the spending by currency change, asks, sends the call after a yes, and reads the row again to say what counts now. The undoing is the `unset_settlement` that is there; the text says that it takes all three back. A row in a refund pair: say so and unpair only when the owner wants it. "Two things are left for later" keeps only the investigation.

## Risks / Trade-offs

- [A reader of `t.amount` or `t.currency` is missed] → the table is the complete list of today, made from every read of `ledger_transactions`; one test reads an adopted row through every reader in it, as `tools/settled-value.test.ts` does for the value.
- [The adoption is proposed as a correction, or a rate values the dollars] → own columns are never written; tests read an unchanged and a changed message again, accept a correction and value a row late.
- [A refund pair made with the adopted amount stops to cancel when the adoption is taken back] → the existing rule of a pair that no longer fits; `refund_pair.fits` is `false`, and the guide says so.
- [An older version changes an adopted row] → taking its settlement away fails in the database, and nothing of that call is stored; settling again keeps the adoption; the documented rollback turns the writes off.
- [An older version puts back an adoption that lay under a link] → it writes only the settlement of it; the same rollback rule.
- [Hot queries get two more `COALESCE`] → no index is on amount or currency today, and none is lost.
- [Functions near the complexity limit: `filterConditions` (25) and those of `ledger-store.ts` (23)] → only the text of expressions changes there; new branches go into functions of their own.

## Migration Plan

Step 21 runs when the ledger opens, after the copy `bank.db.before-step-21`. Two nullable columns; no stored value changes. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older version. It ignores both columns and shows the amount of the message with the billed value. After going forward again every adoption is there. The round trip is in `packages/server/src/ledger-rollback.test.ts`. The implementing session also runs a real older build, that of the merge base, on copies of a ledger with an adopted row (list; `unset_settlement` with the writes on; deletion of the statement) and reports it in the pull request.

## Open Questions

None.
