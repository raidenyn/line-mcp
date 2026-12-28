Planning: detailed

# Correcting a Payment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner can correct the amount, currency, day or time of a payment of any origin, sees and counts it by the corrected values, links it by them, and takes the correction back.

**Architecture:** A correction is seven columns beside the override (schema step 24), written only by `writeCorrection` in `ledger/overrides.ts`. `ledger/filter-sql.ts` (SQL) and `readDecided` (one row) put it between the message's facts and what a bill lays over, so every reader follows. The new module `ledger/payment-correction.ts` judges and plans one `correct`; `LedgerStore.layOver` writes it.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (SQL, order of the shown values, table of readers, refusal order), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 24; steps 1 to 23 are not edited. `ledger_transactions_added_shown` of step 19 stays.
- Only `correct` lays a correction and only `correct` and `revert` end one, with the actor `owner`. No read, link, move, unlink, settlement, deletion, accepted proposal or assignment changes a corrected value.
- The columns `amount`, `currency`, `date`, `occurred_at`, `base_amount`, `fx_rate` keep what the message or addition says.
- `Override`, `writeOverride`, `parseOverride`, `storedOverride` and the stored `replaced` do not change.
- One definition of each shown value in `filter-sql.ts` and one in `readDecided`; no third.
- `correct` asks no source and no rate. It takes the stored rate or leaves the row unvalued.
- `EVIDENCE_CHANGED` stays the one meaning of `evidence_changed`; `overrides.ts` stays the only writer of both evidence tables.
- Tools stay seventeen, error codes six; operations of `adjust_transactions` become ten. Arguments and answers of `classify_transactions` stay.
- `BANK_RECONCILIATION_WRITES=off` refuses `correct` with `writes_disabled`; every read goes on.
- Every query has `owner = ?` or works on an id that was read with it. Another owner's id is `not_found`. No reason, evidence, message text, amount or merchant is logged.
- Out of scope: merchant text, category, direction, account or origin of a payment; linked rows; investigations; closing.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema and row field lists (`corrected: null`); builders of `DecidedRow` in a test (`corrected: null`, `own_value`); the helpers that take steps out of a ledger; the operation list and the cases that refuse `correct` as unknown (named in 1.2 and 2.2); a sentence of a guide, description or skill that a test quotes and this change makes false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Every backticked name in a guide or skill exists on the server. So no text names `correct` or `corrected` before 1.2.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A payment is corrected, then hidden, then reverted while hidden: the revert ends the correction and its remembered message only, and the row stays hidden with the remembered message of the hiding (1.2, "reverts a hidden corrected row and keeps the hiding").
2. The own amount comes back while the own value has no rate: `corrected` is `null` and the row is unvalued in its own currency again, not valued by the correction's rate (1.3, "gives an unvalued message back").
3. One call has a wrong day in one entry and an old revision in another: the answer is the `conflict`, and `invalid_argument` only once every entry fits (1.2, "answers refusals before faults that need the ledger").
4. The source has another timezone than the owner: `date` and `time` are read in that of the source, and tomorrow is its tomorrow (1.2, "reads the day and time in the timezone of the source").
5. Another row is marked as a duplicate of the corrected one: the correction is allowed, the mark stays, and only the corrected row counts (1.2, "corrects a payment that others are duplicates of").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 the columns are read everywhere through the shared expressions, but nothing writes them except tests. Every row has `corrected: null`.
- After 1.2 the owner can correct and revert. A corrected amount without a stored rate stays unvalued until 1.3. A comparison sees the corrected values already, but a pending proposal of the message can still stand in for them until 1.5, and a confirmed link does not renew the correction's message yet.
- After 1.3 a missing rate is asked for and the value arrives late.
- After 1.4 every reader is proved; a reader found wrong is fixed there.
- After 1.5 the ledger and tools are complete; 1.6 adds proofs only.
- Until 2.1 the skills still say to hide and add again, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store a correction and show it

**Files:**
- Modify in `packages/bank-mcp/src/`: `ledger/{schema,overrides,filter-sql,ledger-store,acknowledge}.ts`, `tools/transaction-row.ts`
- Test: `ledger/{ledger-store,backup,overrides,acknowledge,late-alert}.test.ts`, `contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces, in `ledger/overrides.ts`:

```ts
export interface Correction {
  money: { amount: number; currency: string; value_date: string; base_amount: number | null; fx_rate: number | null } | null;
  day: { date: string; occurred_at: number | null } | null;
}
export interface DecidedRow { /* and */ corrected: Correction | null; own_value: Valuation }
// `value` is now the value that shows without a settlement: of the corrected amount, else the own one.
export function writeCorrection(prepared: Prepared, owner: string, id: string, corrected: Correction | null): void;
export type MessageDecision = 'hidden' | 'duplicate' | 'corrected';
export const MESSAGE_DECISIONS: readonly MessageDecision[]; // 'corrected', 'duplicate', 'hidden'
/** What the message or addition of a corrected row says, in minor units. */
export type OwnValues = Original & { date: string; occurred_at: number | null } & Valuation;
/** `corrected` of a row and of an answer: `null`, or `{ original }` with texts. */
export function shownCorrection(own: OwnValues | null, base: string): ShownCorrection | null;
export interface ShownCorrection {
  original: { amount: string; currency: string; date: string; occurred_at: number | null; base_amount: string | null; rate: string | null };
}
```

- Produces, in `ledger/ledger-store.ts`: `LedgerTransaction.corrected: { original: OwnValues } | null`.

- [ ] **Step 1: Write the tests of the schema.** 24 at the end of every step list. "adds step 24 to a ledger at step 23 and changes no row" in `ledger-store.test.ts`: the rows that the scenario "Database at step 23" names; after the step each of the seven columns is `NULL`, all other columns are as before, and the three indexes of design 1 exist beside `ledger_transactions_added_shown`. The `CHECK`s refuse an amount of 0, an amount without a currency or value day, a base without an amount, a rate without a base and an instant without a day. "copies a ledger of step 23 as before-step-24" in `backup.test.ts`. `contracts.test.ts`: the seven columns, and `corrected: null` in the row after `settlement`.
- [ ] **Step 2: Change the helpers** of `ledger-rollback.test.ts`: a constant `WITHOUT_STEP_24` that drops the three indexes, then `corrected_at`, `corrected_date`, `corrected_rate`, `corrected_base`, `corrected_value_date`, `corrected_currency`, `corrected_amount` (this order was tried against SQLite), then the row of `ledger_schema_steps`. It goes in front of the SQL of every helper, `WITHOUT_STEP_23` included. Rename them to `removeSteps14To24`, `removeSteps20To24`, `removeSteps21To24`, `removeSteps22To24` and `removeSteps23And24`, with their comments.
- [ ] **Step 3: Write the tests of one row** (`overrides.test.ts`):
  - `writeCorrection` and `readDecided` round-trip both parts, each alone, an amount without a value, a day without an instant, and `null`; `replaced` JSON of a corrected row is the literal it is without one;
  - the order of design 3, an `it.each` over purchase date, corrected day and own day, and over adopted, corrected and own amount, each with what `shown` has; `value` is that of the corrected amount, also when it is `null` over a valued message; `own_value` is always the message's;
  - `writeCorrection` on an alert remembers its message as `corrected`, on `null` forgets that one only, and writes none for an added payment;
  - `EVIDENCE_CHANGED` of a corrected alert, an `it.each`: amount, currency, direction, date by one day, another account → true each; nothing changed → false; all seven columns set to `NULL` in one `UPDATE` → false. `renewMessages` ends each.
- [ ] **Step 4: Write the tests of the lists.** `late-alert.test.ts`, corrections by `writeCorrection`: the scenarios Corrected alert, Alert corrected away, Day of the alert corrected away and Corrected added purchase of "Late alert of an added purchase"; in the review an unanswered alert corrected to such a purchase has `needs_review`. `ledger-store.test.ts`: a list, its order by date, `figures`, `unvalued`, `firstDay` and the filters `currency`, `amount_min`, `date_from` and `has_override` use the corrected values; `settlement.valuation` has the value of the corrected amount and `corrected.original` the message's (scenario Settled later, laid by SQL); `corrected.original` has all six values when only the day is corrected. `acknowledge.test.ts`: the fingerprint of rows without a correction stays the literal kept there; a corrected row gives another one, and so does each of its six own values.
- [ ] **Step 5: Run them**: they fail on the missing columns.
- [ ] **Step 6: Implement.** Step 24 is the SQL of design 1. In `filter-sql.ts`:

```ts
export const shownDate = (a: string): string => `COALESCE(${a}.purchase_date, ${a}.corrected_date, ${a}.date)`;
export const shownAt = (a: string): string => `CASE WHEN ${a}.purchase_date IS NOT NULL THEN ${a}.purchase_at
  WHEN ${a}.corrected_date IS NOT NULL THEN ${a}.corrected_at ELSE ${a}.occurred_at END`;
export const shownBase = (a: string): string => `CASE WHEN ${a}.settled_amount IS NOT NULL THEN ${a}.settled_amount
  WHEN ${a}.corrected_amount IS NOT NULL THEN ${a}.corrected_base ELSE ${a}.base_amount END`;
export const shownAmount = (a: string): string => `COALESCE(${a}.adopted_amount, ${a}.corrected_amount, ${a}.amount)`;
export const shownCurrency = (a: string): string => `COALESCE(${a}.adopted_currency, ${a}.corrected_currency, ${a}.currency)`;
export const SHOWN_RATE = `CASE WHEN t.settled_amount IS NULL THEN
  CASE WHEN t.corrected_amount IS NOT NULL THEN t.corrected_rate ELSE t.fx_rate END END`;
```

  - `shownDate` has to stay this three-argument `COALESCE`, since the index `ledger_transactions_added_corrected` holds the same expression. `shownBase` becomes a `CASE`, so put it in parentheses where it stands in an arithmetic or comparison.
  - `agrees` reads `shownCurrency(a)` and `shownAmount(a)` of the added side. `ALERTS_AROUND` becomes two searches joined by `UNION ALL` in `LATE_ALERTS`: `o.corrected_date IS NULL` with `around('o.date', …)`, and `around('o.corrected_date', …)`. `ADDED_AROUND` looks from `COALESCE(t.corrected_date, t.date)`.
  - `MESSAGE_CHANGED` counts `corrected` while `t.corrected_amount IS NOT NULL OR t.corrected_date IS NOT NULL`; `HAS_OVERRIDE` counts the same two columns.
  - `DECIDED` selects the seven columns; `shownDay`, `shownFacts` and the value follow the order of design 3.
  - `listTransactions` selects the seven columns, builds `corrected` from the own columns, and `settlementOf` takes the value without the settlement. `pendingCorrections` keeps getting the own values.
  - `fingerprint` ends a corrected row with `'corrected'` and its six own values.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): store corrected values of a payment and show them`.

## Task 1.2: Correct and revert

**Files:**
- Create: `packages/bank-mcp/src/ledger/payment-correction.ts`, `src/ledger/payment-correction.test.ts`, `src/tools/corrected-payments.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{adjustments,additions,overrides,ledger-store,filter}.ts`, `src/tools/adjust-transactions.ts`, `docs/guide/tools/{adjust_transactions,list_transactions,add_transactions,analyze_transactions,classify_transactions}.md`
- Test: `src/contracts.test.ts`, `src/tools/added-transactions.test.ts`, `src/tools/settlement-test-support.ts`

**Interfaces**

- Consumes: `Correction`, `writeCorrection`, `shownCorrection`, `DecidedRow.corrected`, `own_value` of 1.1.
- Produces:

```ts
// ledger/adjustments.ts
export interface CorrectionInput { amount: string | null; currency: string | null; date: string | null; time: string | null }
export interface Adjustment { /* and */ correction: CorrectionInput | null } // null for every other operation
// AdjustmentValues needs no new field. The element of `adjusted` gets corrected?: ShownCorrection | null
// ledger/payment-correction.ts
export type CorrectionRefusal = [
  list: 'stale' | 'linked' | 'hidden' | 'marked_duplicate' | 'correction_pending' | 'settled' | 'paired' | 'no_change',
  more: Record<string, unknown>,
];
export interface CorrectionContext {
  timezone: string; lastDay: string; base: string;
  storedRate(date: string, currency: string): number | null;
}
export interface PlannedCorrection { corrected: Correction | null; override: Override }
export function refuseCorrection(row: DecidedRow, expected: number, otherSide: () => string | undefined): CorrectionRefusal | undefined;
/** `field` is the place of `correction`; a value that does not fit the ledger throws `invalid_argument` below it. */
export function plannedCorrection(row: DecidedRow, input: CorrectionInput, context: CorrectionContext, field: string): PlannedCorrection | 'no_change';
// tools/settlement-test-support.ts
export const correct = (id: string, correction: Args): Promise<Body>; // `adjust(id, 'correct', { correction })`
```

- [ ] **Step 1: Write `payment-correction.test.ts`** on plain `DecidedRow` literals, Asia/Bangkok, base THB, the rate 33.835 for USD of one day and 34 of another:

| Row | Input | Result |
|---|---|---|
| own 120.00 THB | `125.00` | money 125.00 THB, base 125.00, no rate |
| the same | `10.00`, `USD` | base 338.35, rate 33.835, `value_date` the shown day |
| the same | `10.00`, `USD`, another day | the rate and `value_date` of the new day |
| 10.00 USD corrected, valued | another day only | money unchanged |
| 10.00 USD corrected, no value | another day only, with a stored rate | `value_date` the new day, valued |
| the same | `10.00`, `USD`, another day with a stored rate | `value_date` the new day, valued |
| corrected to 125.00 THB, own 120.00 | `120.00` | `corrected: null` |
| own 10.00 USD, corrected to 350.00 THB | `360` | 360.00 THB |
| own 14:32:27 on 10 December | the day, `14:32` | `no_change` |
| the same | the day, `14:32:00` | that instant |
| the same, corrected to 9 December | 10 December without a time | `day: null` |
| the same | 9 December without a time | that day, `occurred_at: null` |
| with a purchase date over it | its own day | `day: null`, `purchase_date: null`, not `no_change` |
| corrected | its corrected values | `no_change` |
| shows JPY | `10.5` | `invalid_argument` at `….amount` |
| any | 1999-12-31; the day after `lastDay` | `invalid_argument` at `….date` |

  `refuseCorrection`: a row with every reason at once gives them in the order of design 4 as each is taken away, with their details.
- [ ] **Step 2: Write `corrected-payments.test.ts`** on `statement-test-support.ts` and `settlement-test-support.ts`:
  - the scenarios of Correcting a transaction, Fields of a correction, Value of a corrected amount and Refused corrections; of Corrected row the first; of Own values under a correction the first three; of Message of a corrected alert all but Unlinked; of History of a correction. "Each fact" reads the change by `changing` and `retemplate(SECOND)` where it can, and by `change` for currency and direction. In each refusal `everything()` is as before. The calls ask no source and no rate: `state.asked` stays as it was after the last list;
  - Reverting what lies over a transaction, Accepting changed evidence, Changed pages and Revision of a transaction: the scenarios that the delta adds;
  - the five of Review Focus that name 1.2, with the names given there. For the timezone add a source with `timezone: 'America/New_York'` and correct one of its rows to a `date` and `time`.
- [ ] **Step 3: Write the others.** `contracts.test.ts`: ten operations; the element of `adjusted` is exactly `transaction_id`, `revision`, `hidden`, `amount`, `currency`, `date`, `occurred_at`, `account_id`, `card_id`, `base_amount`, `rate`, `converted`, `settlement`, `corrected`; the history entry of `correct` without `settled_entry` and that of `revert` with it; the details of each refusal; each fault of Invalid corrections with its field, and `correction` with `hide`. "has no operation correct yet" becomes "has no operation investigate" with `investigate`, and so does the case `the operation correct` of `added-transactions.test.ts`; its list of nine operations becomes ten.
- [ ] **Step 4: Run them**: the operation is unknown.
- [ ] **Step 5: Implement** by design 4.
  - `additions.ts` exports `parseAmount` and `parseTime`; `adjustments.ts` uses them with `parseDay` and `normalizeCurrency`. `correction` keeps the checked texts. Without `currency`, the amount needs only an exact decimal above zero with at most four digits. `parseCorrection(input, operation, place)` stands beside `parseRefund`; `ADJUSTMENTS_SCHEMA` gets `correction` as an object with `additionalProperties: false`.
  - `plannedCorrection` is made of one function for the money, one for the day and one that compares. The day is planned first, since the money needs the shown day after the call. The instant of `HH:MM` is the own one, else the shown one, when it lies in that minute. `corrected` is `null` when both parts are.
  - `Judged` gets `plans: Map<string, PlannedCorrection>`. `requireAdjustable` calls `refuseCorrection`, then the plan; it keeps the first `invalid_argument` that a plan throws and throws it only when no entry was refused. `adjust` reads the plan.
  - `layOver` gets a last parameter `corrected?: Correction | null`; `undefined` leaves the correction as it is, which an `assign` passes, so that an assignment does not renew the remembered message. `correct` passes `withoutTrace(row.origin, plan.override)` and `plan.corrected`; `revert` passes `null`.
  - The money values of history and answer, with amount and currency, are there for a `correct` and for the `revert` of a corrected row; decide that in `layOver`. `eitherSettled` and `eitherAdopted` stay as they are, since an `assign`, a link and an unlink of a corrected row without a settlement get no money values. For `correct`, `settled_entry` is left out.
  - `refuseRevert` also takes a row with `corrected`. `AdjustmentRefusals` and the literal of `requireAdjustable` get `settled`.
- [ ] **Step 6: Write the texts** by design 8. `DESCRIPTION` and `operation`: "correct" lays another amount, currency, day or time over a payment whose message or addition is wrong, only when the owner says so after seeing both; what the message says is kept; `revert` takes it back; a linked payment is unlinked first. "There is no editor" goes. `ledger/filter.ts`: `has_override` and `evidence_changed` name a correction. Guides: `adjust_transactions.md` has the operation, the field, an example, the result, every refusal and what `revert` takes away together; `list_transactions.md` has `corrected`, `has_override`, `evidence_changed` and `valued`; `add_transactions.md` under Undo points to `correct` for an amount, day or time and to `hide` for another account, direction or description; `analyze_transactions.md` counts the corrected value; `classify_transactions.md` names a correction where it lists what `evidence_changed` is about.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): correct the amount or day of a payment and take it back`.

## Task 1.3: Value a corrected amount late

**Files:** modify `packages/bank-mcp/src/ledger/ledger-store.ts` (`ratesToAsk`, `valueLate`); test `src/ledger/ledger-store.test.ts`, `src/tools/corrected-payments.test.ts`

- [ ] **Step 1: Write the tests.** `ledger-store.test.ts`: `ratesToAsk` names the value day and currency of a corrected amount without a value, once when a message needs the same, not again within `RATE_RETRY_MS`, and not for another owner or source; not for a corrected amount in the base currency. `corrected-payments.test.ts`: the scenarios of Late rate of a corrected amount, with `state.rates` a mock that gives `null` first; the revision rises by one for each value; "gives an unvalued message back" (Review Focus 2); a day corrected while the amount has no value changes the day that is asked for.
- [ ] **Step 2: Run them**: the rate is not asked for.
- [ ] **Step 3: Implement** by design 5. `ratesToAsk` adds `corrected_value_date AS date, corrected_currency AS currency` of the rows with `corrected_amount IS NOT NULL AND corrected_base IS NULL`, the predicate of the index `ledger_transactions_corrected_unvalued`. `valueLate` runs a second loop over the same rows, in a method of its own: `valueOf` with no stated amount, `corrected_base` and `corrected_rate`, `revision + 1`, and a `valued` entry whose facts have the corrected amount, currency and shown day.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): value a corrected amount when its rate arrives`.

## Task 1.4: Prove every reader

**Files:** create `packages/bank-mcp/src/tools/corrected-readers.test.ts`; modify the module of a reader that fails

- [ ] **Step 1: Write the readers of the shown values**, one case each, on a payment of 120.00 THB of 28 November corrected to 10.00 USD and 2 December at the stored rate 33.835 (338.35), beside one other payment on each of the two days: a list by ingest order and by date, the date list in pages of one with its cursor, `currency`, `amount_min` and `amount_max`, `date_from` and `date_to`, `include_summary`, `analyze_transactions` in total, by `currency`, by month, with a compared period and its average, the unvalued remainder without a rate, the review start (`review_from` 1 December), `ledger_status`. Then the scenario Refund of the corrected amount, and possible duplicates of an added purchase.
- [ ] **Step 2: Write the readers of the own values**, one case each: an unchanged message read again proposes nothing; both sets of values of a proposed correction; the change log of a read; the scenario Checks of the account and the template; a second message of one payment is still grouped by what the messages say; the evidence of an assignment after a correction.
- [ ] **Step 3: Write the scenarios that the delta adds** to Shown amount and currency, Shown date of a transaction and Reconciliation filters, where 1.1 has not proved them through the tools.
- [ ] **Step 4: Run the file.** A case that passes at once is proof; for a case that fails, fix the reader in its module by the table of design 3, never with a second expression for a shown value.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `test(bank-mcp): prove every reader of a corrected payment`, or `fix(bank-mcp): …` when a reader changed.

## Task 1.5: Compare, link and settle

**Files:**
- Create: `packages/bank-mcp/src/tools/corrected-links.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-comparison,statement-match,settlement-fit,statement-settlements,statement-links,statement-replacement}.ts`, `docs/guide/tools/{reconcile_transactions,adjust_transactions}.md`
- Test: `src/ledger/settlement-fit.test.ts`

**Interfaces**

- Consumes: `rememberMessage(…, 'corrected')`, `DecidedRow.corrected` of 1.1; `correct` of the test support of 1.2.
- Produces:

```ts
// ledger/settlement-fit.ts: `because` gets 'corrected_amount', after 'added_from_statement'
export function adoptionFit(entry: EntryFacts, row: {
  direction: 'in' | 'out'; origin: RowFacts['origin']; own_currency: string; corrected_amount: boolean;
}, base: string): AdoptionFit;
// ledger/statement-match.ts: RowFacts.corrected_amount: boolean
// ledger/overrides.ts
/** Takes the present message for a correction, when the row has one. */
export function renewCorrection(prepared: Prepared, owner: string, row: Pick<DecidedRow, 'id' | 'corrected'>): void;
```

- [ ] **Step 1: Write `corrected-links.test.ts`** through the tools:
  - the scenarios of Corrected transaction in a comparison, Pending correction of the message, and Unlinked of Message of a corrected alert;
  - the scenarios that the delta adds to Refused adoptions, Boundary and gaps of a settlement, Changed evidence and automatic links, Taking a settlement back and History of a settlement;
  - a confirmed link, a move that the owner decided (`corrected(...)` stages the newer bill; import `correct` under its own name beside it) and a confirmed settlement each end `evidence_changed` of a corrected row whose message had changed, and change no corrected value; an automatic link and a settlement without `owner_confirmed` are blocked by `evidence_changed` there;
  - an `assign`, a link and an unlink of a corrected row without a settlement have no money values in their history and answer;
  - a deleted statement leaves the correction, and `correct` of a row with the settlement it left is refused as `settled` and allowed after `unset_settlement`.
- [ ] **Step 2: Write in `settlement-fit.test.ts`** the case of a corrected baht payment: `corrected_amount`; an added one that is corrected too: `added_from_statement`.
- [ ] **Step 3: Run them.** They fail on the proposed values, the adoption offer and the evidence.
- [ ] **Step 4: Implement** by design 3 and 6.
  - `ROWS`: `COALESCE(t.corrected_date, t.date) AS own_date`; `COALESCE(t.purchase_date, t.corrected_date, c.date)` for `next_date` and in the `WHERE`; `COALESCE(t.adopted_amount, t.corrected_amount, c.amount)` and the same for the currency; `t.corrected_amount IS NOT NULL AS corrected_amount`. The comment of `RowFacts.own_date` says "the corrected day, else that of the message". `own_amount` and `own_currency` stay the message's.
  - `renewCorrection` is called where the present message becomes the evidence of the owner's decision: after `laidOver` in the link and in `Switch.move`, and in `settle` when `owner_confirmed`.
  - The two callers of `adoptionFit` pass `corrected_amount`; `DecidedRow` has it as `row.corrected?.money != null`.
- [ ] **Step 5: Write the guides.** `reconcile_transactions.md`: an `amount_difference` whose bill is right is corrected with `adjust_transactions` after the owner's yes, compared again and linked; the paragraph on `still_counted` corrects a wrong amount or day in place of hiding it. `adjust_transactions.md`: `corrected_amount` among the reasons of `not_adoptable`.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): compare, link and settle a payment by its corrected values`.

## Task 1.6: Prove the edges

**Files:** test `packages/server/src/{ledger-rollback,ledger-isolation}.test.ts`, `packages/bank-mcp/src/tools/corrected-payments.test.ts`

- [ ] **Step 1: The upgrade** (`ledger-rollback.test.ts`): `lineLedger()` with the settings of step 23, and a helper `removeStep24` that runs `WITHOUT_STEP_24`. Opened again: `before-step-24` exists, and rows but for `corrected`, links, marks, history and totals are as before.
- [ ] **Step 2: The round trip**, beside "keeps hidden alerts and accepted messages while v0.2.0 uses the root": a corrected alert, a corrected added payment and a corrected, linked alert. While v0.2.0 uses the root the seven columns and the remembered messages stay, and `amount`, `date` and `base_amount` hold the facts of the message; afterwards rows, history and totals are as before.
- [ ] **Step 3: The guard**: on that ledger `restart(false)`: `correct` and `revert` are `writes_disabled`, a repeated key gives its stored answer, and lists and totals show the corrected values.
- [ ] **Step 4: The other owner** (`ledger-isolation.test.ts`): the scenario Other owner, with `'correct'` in the list of operations there; the entry of `correct` needs its `correction`.
- [ ] **Step 5: Keys and logs** (`corrected-payments.test.ts`): a repeated `correct` gives the stored answer and one history entry; the key with another amount is refused; `process.stderr.write`, spied on as in `hidden-alerts.test.ts`, gets no merchant, amount, reason or evidence.
- [ ] **Step 6: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 7: Commit** `test(bank-mcp): prove corrections across upgrades, owners and the guard`.

## Task 2.1: The skills

**Files:** modify `packages/bank-mcp/docs/skills/{save-statement,record-payment,daily-report}.md`, and `index.md` beside them when a row says what this changes; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.**
  - "runs the calls that correct an amount and link the payment", on `chatLedger` (its alert says 120.00 THB) with a bill of 125.00 THB for that purchase: the calls under "Correct a wrong amount or day" are `adjust_transactions`, `reconcile_transactions` and `reconcile_transactions`, with `correct`, `compare` and `link`. Afterwards the entry is `linked` and the month counts 5.00 more.
  - "runs the call that corrects a recorded payment": the `correct` of `record-payment` on an added payment.
  - The words, beside "tells the agent when to hide an alert …": `save-statement` asks after both records, corrects nothing without a yes, names `unlink` before a linked payment is corrected and `revert`; its report no longer offers a correction as missing and still names the investigation; `daily-report` has under "A decision that no longer fits" the rows with `corrected`, the values before and now, `accept_evidence` after a yes to every decision, and that `revert` takes an assignment and a correction together; `record-payment` hides only for a wrong account, direction or description.
  - `placeholders()` gets values for each new placeholder: `<corrected amount>`, `<transaction id>` and `<transaction revision>` where they are missing.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the section is missing.
- [ ] **Step 3: Write `save-statement`** by the delta of `agent-skills` and design 8. `### Correct a wrong amount or day` stands under "Link", after "When a message changed": show the bank message and the entry with both amounts, ask what was paid, and correct only when the owner says that the bill is right; the three calls; then say the total before and after. The bullet of `amount_difference` in "Link" points there and still links nothing without the correction. The dropped link with a wrong amount or day in "Decide with the owner" is corrected in place of hidden; a wrong card or direction is still hidden and added again. "Report what is left" keeps the investigation as the one thing left for later. The table of "Unlink, hide or delete" gets a row for a correction, and the text after a deletion says that `revert` takes a correction away too.
- [ ] **Step 4: Write the others.** `record-payment`: the first paragraph and the bullet "A wrong amount, day or account" by the delta, with one executable `correct`. `daily-report`: the question of a row with `corrected` and `evidence_changed: true` leads to "A decision that no longer fits", which gets the scenarios Changed evidence of a correction, Correction that no longer holds, Tie that no longer holds under a right correction and Wrong assignment under a right correction; the question about a tie leaves out the rows with `corrected`; "Why did the total change?" says that a `correct` and its `revert` move a total too and stand in `adjustment_history`, not in `changes`.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): teach the skills to correct a payment`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Change** "scenario 3: offers no correction, investigation or closure": its name loses "correction" and its last loop tries `investigate` in place of `correct`; all else stays.
- [ ] **Step 2: Write** "scenario 3: corrects a payment and takes it back" after it, on `world.cash`: `correct` to an amount 5.00 higher; the total of its month and its row have it, with `corrected.original`; both are the same after `stop()` and `start()`; after `revert` the total is that of before and `corrected` is `null`. It leaves the ledger as the later tests expect it but for the revision and the history.
- [ ] **Step 3: Run Verify.** It passes at once when 1.1 to 1.5 are right; a failure is a defect of theirs.
- [ ] **Step 4: Commit** `test: correct a payment on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews: beside "An alert that is no payment is hidden, never deleted", that a wrong amount, day or time is corrected with `adjust_transactions` when the owner says so, that the message's values are kept in `corrected`, and that `revert` takes it back.
  - `resources.ts`: the guide of `adjust_transactions` is also about correcting the amount or day of a payment.
  - `README.md`: the row of `adjust_transactions`; step 24 in the list of steps with the example `bank.db.before-step-24`; the paragraph on older versions: one before step 24 shows and counts what the messages and additions say, and the corrections are there again when this version opens the file.
  - `docs/ARCHITECTURE.md`: the operation; a bullet "Corrected values" with step 24, `corrected_amount` and the other columns, the order of the shown values, own values for reads, proposals and evidence, `payment-correction.ts`, and the late value; "Changed evidence" with the decision `corrected` and what renews it.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe corrected payments`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with the three payments that the task names; it is copied, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** with the old build and `BANK_RECONCILIATION_WRITES=off`: list the rows and the totals. Open the copy again with this branch and read rows, history and totals.
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the three lines that the task names. Expected: the old build shows and counts the amounts of the messages and the addition; reopened, all is as before the copy. When something else differs from design, Risks, the old behaviour is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off corrected payments`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
