Planning: detailed

# Adopting the Original Amount of a Bill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A payment that the bank message knows only in baht can count as the purchase of USD 100 that the bill prints, after the owner's yes, and go back as a whole.

**Architecture:** The adopted original is a part of `Settlement`, in two columns beside `settled_amount`, written only by `ledger/overrides.ts`. Whatever shows or compares a payment reads `shownAmount`/`shownCurrency`; whatever works on the message reads the own columns. A comparison offers it as a `settle` blocked by `original_unconfirmed`, and `ledger/statement-settlements.ts` writes it.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, reader table, refusal order), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 21; steps 1 to 20 are not edited.
- `amount`, `currency`, `base_amount` and `fx_rate` of a transaction never hold an adopted or settled value. No path adds, deletes or hides a transaction.
- The server takes the original amount, its currency and the billed amount from the linked entry in force; no argument carries one.
- Nothing is adopted without `adopt_original: true` and `owner_confirmed: true` in one call.
- Rows, answers and history of a settlement without an adoption stay byte for byte as they are.
- `BANK_RECONCILIATION_WRITES=off` refuses the write with `writes_disabled`; every read goes on and shows adoptions.
- Order of a call: arguments, stored answer, guard, sources, fetch, write.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one. No reason, evidence, amount or merchant is logged.
- Error codes stay the six of the envelope, tools seventeen, operations of `adjust_transactions` eight.
- Out of scope: automatic versions, `correct`, investigation, closure, adopting without the owner.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema field lists; builders of `Override`, `DecidedRow` and `RowFacts` in a test; the helpers that take steps out of a ledger; exact expectations of `DecidedRow.shown` (amount and currency) and of a `Settlement` that is read back (`adopted: null`); `automatic_action` of a linked baht payment against a foreign original; a sentence of a guide, description or skill that a test quotes and this change makes false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A refund from abroad that the message shows only in baht (a credit against a credit entry) is adopted: income changes, not outcome, and the direction stays (1.4, "adopts the original of a refund").
2. The original is in a currency with other minor digits (700 JPY): the row says `"700"`, `amount_min: "700"` finds it, `settlement.original` keeps two digits of THB (1.2, "keeps the digits of each currency").
3. An adopted row is hidden or marked as a duplicate later: `unset_settlement` still gives all three values back, and `restore` brings an adopted row back adopted (1.4, "takes an adoption off a hidden and a marked row").
4. The owner took a settlement of this link back, and then adopts: `original_unconfirmed` and `settlement_reversed` stand together in `blocked_by`, the yes passes both, and the reversal is forgotten (1.4, "adopts after a settlement was taken back").
5. One call adopts one payment and settles another without the owner: each history has its own actor, and neither write makes the other stale (1.4, "adopts one and settles another in one call").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 the columns are there and every path carries them; nothing sets them but tests, and nothing shows them.
- After 1.2 an adoption written by SQL shows everywhere; `settlement.original` is `null` in every real row.
- After 1.3 a comparison has the action `settle` with `original_unconfirmed`, which no call carries out yet. The guide of 1.3 says what the code means; it names `adopt_original` only from 1.4 on, since every backticked name must exist.
- After 1.4 the owner can adopt and take back. The amounts are not yet in the history of link, unlink, move, drop, deletion and revert, nor in the answers of `revert` and `activate`.
- After 1.5 the ledger and tools are complete; 1.6 adds proofs only.
- Until 2.1 the skill says that this case is left for later, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store an adoption and carry it

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `schema.ts`, `overrides.ts`, `statement-links.ts` (`settledSince`, `FACT_CHECKS`), `statement-replacement.ts` (`restore`, `reasonAgainst`, `movedSettlement`), `statement-settlements.ts` (`settle`, the check that calls `settlementFit`)
- Test: `ledger/{ledger-store,backup,overrides,statement-links,statement-replacement}.test.ts`, `contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/overrides.ts
export interface Original { amount: number; currency: string }
export interface Settlement { amount: number; entry: string; adopted: Original | null }
export interface DecidedRow { /* and */ shown: { date: string; occurred_at: number | null; amount: number; currency: string } }
export const sameOriginal: (one: Original | null, other: Original | null) => boolean;
```

- [ ] **Step 1: Write the tests of the schema.** 21 at the end of every step list. "adds step 21 to a ledger at step 20 and changes no row", with one settled and one plain row: both columns `null`, all else as before. The checks refuse, each by its own `UPDATE`: `adopted_amount = 1, adopted_currency = 'USD'` on the plain row; `adopted_amount = 0` with a currency; an amount without a currency and the reverse; `settled_amount = NULL, settled_entry = NULL` alone on an adopted row; and let all four go to `NULL` together. "copies a ledger of step 20 as before-step-21" in `backup.test.ts`. In `ledger-rollback.test.ts` both helpers drop `adopted_currency`, then `adopted_amount`, before `settled_entry`, and delete step 21 from `ledger_schema_steps`; rename `removeSteps14To20` to `removeSteps14To21` and `removeStep20` to `removeSteps20And21`.
- [ ] **Step 2: Write the tests of the override** (`overrides.test.ts`): `writeOverride` and `readDecided` round-trip an adoption, with `shown` USD 100.00 and `own` THB 3,485.00; without one `shown` has the own amount; `storedOverride` of a plain settlement is the literal it is today, without the key `adopted`; `parseOverride` of that literal has `adopted: null`; an adoption survives `storedOverride` and `parseOverride`; `shownValues` still has exactly `date`, `occurred_at`, `account_id`, `card_id`; `reverted` takes it, `assigned` keeps it.
- [ ] **Step 3: Write the tests of the links** (`statement-links.test.ts`), with the helper that sets a settlement by SQL extended by the two columns: an adopted row of a deleted bill is linked to an entry of USD 100 and unlinked → the adoption of before; adopted under a link and unlinked → `settlement: null`; `amount_differs` for an adopted row against an entry of USD 101, none against one of USD 100; an adoption laid after the link counts as `settledSince` also when billed amount and entry are the same.
- [ ] **Step 4: Write the tests of the switch** (`statement-replacement.test.ts`): the scenarios of Adoption after a replacement, read from the columns, with the three wrong originals as a table; a row that was adopted under this link and one adopted before it (`replaced` with an adoption); a bill that goes A → B → A ends at the billed amount of A with the adoption, and the unlink gives back the own values; a reference to an adopted row moves to an informational entry without an original; `statement-settlements.ts`: an ordinary settlement of an adopted row (USD 100 billed anew) keeps `adopted`.
- [ ] **Step 5: Run them**: they fail on the missing columns.
- [ ] **Step 6: Implement** by design § Schema step 21, One part of the settlement, Moves in `activate`.
  - `shownValues` names its two fields of `shown` instead of spreading it.
  - `FACT_CHECKS` compares `row.shown` for `amount_differs`; the direction stays that of `own`.
  - `restore(before)` writes `{ ...parseOverride(replaced), settlement: before.get(match.link_id)!.override.settlement }` for a match with an `entryId`, and `replaced` whole for a drop. The map `before` is read before `restore` today.
  - `reasonAgainst` runs, after `FACT_CHECKS` and only for `match.kind === 'link'`, a function of its own for a row with an adoption: `amount_differs` unless `entry.original_printed` and amount and currency equal `row.shown`.
  - `movedSettlement` compares `before.shown` and gives `{ amount, entry, adopted: before.override.settlement.adopted }`.
  - `settle` writes `adopted: row.override.settlement?.adopted ?? null`, and the check `not_settleable` hands `settlementFit` the direction of `own` with the amount and currency of `shown`, so that a comparison of 1.2 never allows what the write refuses.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): keep an adopted original amount with a settlement`.

## Task 1.2: Show the adopted amount everywhere

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{filter-sql,ledger-store,refund-pairs,statement-comparison,statement-match,acknowledge,overrides}.ts`, `src/tools/transaction-row.ts`, `docs/guide/tools/list_transactions.md`
- Create: `src/tools/adopted-value.test.ts`, built like `src/tools/settled-value.test.ts`
- Test: `src/ledger/{late-alert,statement-match,statement-replacement,acknowledge}.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `Original` of 1.1.
- Produces:

```ts
// ledger/filter-sql.ts
export const shownAmount: (alias: string) => string;
export const shownCurrency: (alias: string) => string;
// ledger/statement-match.ts: RowFacts gets own_amount: number; own_currency: string
// ledger/ledger-store.ts: LedgerTransaction.settlement gets original: Original | null (minor units, the own facts)
// ledger/overrides.ts
export interface ShownSettlement { /* and */ original: { amount: string; currency: string } | null }
export function shownSettlement(billed: number | null, under: Valuation, base: string, own: Original | null): ShownSettlement | null;
```

- [ ] **Step 1: Write `adopted-value.test.ts`.** A checked purchase of 3,485.00 THB, linked, adopted by SQL at 100.00 USD billed at 3,495.00. One case for each reader in the table of design § Shown and own:
  - row: `amount`, `currency`, `base_amount`, `rate: null`, `settlement` with `valuation` 3,485.00 and `original` THB 3,485.00;
  - the scenario Filters and breakdown; `has_override: true` finds it; `unvalued` counts neither it nor its currency;
  - the comparison: the row of its item shows USD 100.00, `settlement.difference` `"0.00"`; the scenarios Bill saved again (without the last clause, which 1.3 proves) and Pending correction of an adopted purchase;
  - the scenarios Refund in dollars and Adoption undone in a pair, the undoing by SQL;
  - "keeps the digits of each currency" (Review Focus 2), adopted at 700 JPY;
  - the scenarios of Own amount under an adoption, by the helper `readAgain` of `settled-value.test.ts`; a late rate asks for nothing in dollars: `state.rates` is a mock that the row does not call.
- [ ] **Step 2: Write the others.** `late-alert.test.ts`: the scenarios Adopted alert and Adopted alert of another amount, and that a settled alert without an adoption has the hints it had. `statement-match.test.ts`: the scenario Copy of an adopted alert, and a copy that agrees by neither pair of amounts stays a candidate. `statement-replacement.test.ts`, for `couldPair`: an adopted row without a link was rejected for an entry of 100.00 USD billed at 3,495.00, and a switch makes that 3,500.00 → the new entry still has the row as `pairing_rejected`. `acknowledge.test.ts`: the token of a page without an adoption equals the literal kept there; it is stale after an adoption, after its undoing, and after a new own amount under it. `contracts.test.ts`: the exact settled row keeps `original: null`.
- [ ] **Step 3: Run them**: they show 3,485.00 THB.
- [ ] **Step 4: Implement** by the reader table, row by row. The list selects the own columns as the design names them; `pendingCorrections` gets them. `noFullRefund` reads `shown` for amount and currency and `own` for the direction. `repeatsSettled` and `isLateAlert` hold by the shown or the own values; each gets a helper for one reading. The queries of the change log, of `EVIDENCE_CHANGED`, `ratesToAsk`, `valueLate` and `crossCheck` stay as they are.
- [ ] **Step 5: Write the guide** `list_transactions.md`: `amount` and `currency` of a row are the original of the bill after an adoption; `settlement.original` is then the amount and currency of the message or addition, else `null`; the filters and the breakdown by currency use the shown ones.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): show an adopted original amount in every read`.

## Task 1.3: Offer the adoption

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{settlement-fit,statement-comparison}.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: `src/ledger/{settlement-fit,statement-comparison}.test.ts`; existing tests whose linked baht payment now has the action

**Interfaces**

- Consumes: `RowFacts.own_currency` of 1.2.
- Produces: `AdoptionFit`, `adoptionFit`, `showsOriginal` as in design § When an adoption fits; `BlockCode` gets `original_unconfirmed`.

- [ ] **Step 1: Write the cases of `settlement-fit.test.ts`**, base THB, entry debit unless said:

| Entry (printed original; billed) | Row: own currency, origin, direction | Result |
|---|---|---|
| 100.00 USD; 3,495.00 | THB, line, out | fits |
| 100.00 USD; 3,495.00 | THB, manual, out | fits |
| 100.00 USD; 3,495.00, credit | THB, line, in | fits |
| 100.00 USD; 3,495.00 | THB, statement, in | `direction_differs` |
| 100.00 USD; 3,495.00 | EUR, statement, out | `added_from_statement` |
| none; 3,495.00 | EUR, line, out | `payment_foreign` |
| none; 3,495.00 | THB, line, out | `original_not_foreign` |
| 1,000.00 THB; 1,010.00 | THB, line, out | `original_not_foreign` |

  `showsOriginal`: true only for the same amount and currency; false for an entry without a printed original, also when its billed amount equals the row.
- [ ] **Step 2: Write the tests of the comparison**: the scenarios Baht alert, Nothing to offer and those of Blocked settlements and Boundary and gaps of a settlement that name `original_unconfirmed`; all codes that can hold together, in the order of `CODES`, with `original_unconfirmed` between `original_missing` and `settlement_reversed`; no gap lists it; an adopted row (by SQL) has no action, and one linked to USD 100 billed at 3,500.00 has an allowed `settle`; a baht payment added from a statement has none.
- [ ] **Step 3: Run them**: the functions are missing, and the action is `null`.
- [ ] **Step 4: Implement** by design § The action `settle`. The adoption is a function of its own that `settlementOffer` asks before it compares the billed amount; the common codes `correction_pending` and `settlement_reversed` are built once for both.
- [ ] **Step 5: Write the guide** `reconcile_transactions.md`: the paragraph on `settle` names the third kind of offer and that it is never allowed by itself; a row of the code table: `original_unconfirmed`, `settle`, "The message or the payment as entered has only the base currency and the bill prints another one; show both and ask whether the payment is to count with the original of the bill."; "the last four codes" becomes five; the difference may be zero.
- [ ] **Step 6: Run Verify.** All pass. The smoke bill has no linked baht payment against a foreign original, so its expected actions stay.
- [ ] **Step 7: Commit** `feat(bank-mcp): offer the original amount of a bill for a baht payment`.

## Task 1.4: Adopt and take back

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{adjustments,statement-settlements,refund-pairs,ledger-store,statement-store,overrides}.ts`, `src/tools/adjust-transactions.ts`, `docs/guide/tools/{adjust_transactions,reconcile_transactions}.md`
- Create: `src/tools/adopted-purchases.test.ts`
- Test: `src/ledger/overrides.test.ts`, `src/contracts.test.ts`, literals of `Adjustment` in `src/ledger/statement-settlements.test.ts`

**Interfaces**

- Consumes: `adoptionFit`, `showsOriginal` of 1.3; `shownSettlement` of 1.2; `sameOriginal` of 1.1.
- Produces:

```ts
// ledger/adjustments.ts
export interface Adjustment { /* and */ adopt_original: boolean }                 // false for every other operation
// ledger/statement-settlements.ts: the lists of SettlementRefusal get 'not_adoptable' and 'paired'; the private type
// AdjustmentRefusals of ledger/ledger-store.ts follows from it, and the literal in requireAdjustable gets not_adoptable: []
// ledger/refund-pairs.ts: otherSide(id: string): string | undefined becomes public
// ledger/statement-store.ts: StatementHost gets otherSideOf(id: string): string | undefined
// ledger/overrides.ts
type Valued = Pick<DecidedRow, 'value' | 'override' | 'own' | 'shown'>;
export function eitherAdopted(before: Pick<DecidedRow, 'override'>, after: Pick<DecidedRow, 'override'>): boolean;
/** `adopted`: an adoption lies on one side of the change, so amount and currency are named. */
export function moneyOf(row: Valued, base: string, adopted: boolean): MoneyValues;
export function settledValues(row: Valued, base: string, adopted: boolean): SettledValues;
// MoneyValues and SettledValues get amount?: string; currency?: string, first of their keys
```

- [ ] **Step 1: Write `adopted-purchases.test.ts`** on `statement-test-support.ts`, with the helpers that `settled-purchases.test.ts` has for a linked purchase; move those that both files need (`row`, `link`, `linked`, `entryOf`, `adjustArgs`) to `tools/settlement-test-support.ts` instead of copying them. The payment is `alert('3485.00')` (THB), the entry `line('3495.00', 'Starbucks', original('100.00'))`. Split so that each test stays under 500 ms:
  - the scenarios of Adopting a printed original amount, with the state, category, tag, comment and the outcome of the next call of `list_transactions` and `analyze_transactions`; the payment by hand is `add_transactions` on card A;
  - the scenario of No adoption without the owner, with `state.asked` empty for the first;
  - the scenarios of Refused adoptions; after each refusal the whole ledger is as before; "refuses in order": for each neighbouring pair of the refusal table that can hold together, the first is answered;
  - the way back by `unset_settlement` of Three ways back, with the history of both states: `old_values` `3485.00`/`THB`, `new_values` `100.00`/`USD` and the reverse;
  - an ordinary `set_settlement` without `owner_confirmed` of an adopted row after another billed amount keeps `original`, and its answer names 100.00 USD;
  - the four tests of Review Focus 1, 3, 4 and 5 by their names;
  - a repeat with the same key returns the stored answer and asks no source; the same key with `adopt_original` left out is refused as any other changed request.
- [ ] **Step 2: Write the others.** The invalid arguments of Invalid settlements that name `adopt_original`, as a table: a text, `true` without `owner_confirmed` (`adjustments[0].owner_confirmed`), `true` with `owner_confirmed: false`, `true` and `false` with `hide` and with `unset_settlement` (`adjustments[0].adopt_original`), and `false` with `set_settlement` as absent. `overrides.test.ts`: `moneyOf` and `settledValues` with `adopted` false have exactly the keys of today. `contracts.test.ts`: the field list of the schema; the exact element of `adjusted` without an adoption stays.
- [ ] **Step 3: Run them**: the argument is refused as unknown.
- [ ] **Step 4: Implement** by design § Arguments and Writing it.
  - `adopt_original` joins `SETTLING`; `parseSettling` hands both booleans to one helper that reads an optional boolean, so its complexity does not rise.
  - `CHECKS` splits into the checks before and after the choice: `hidden` and `marked_duplicate`; then those of an adoption (`no_change`, `not_adoptable`, `paired`) or those of an ordinary settlement (`no_change`, `not_settleable`); then `blocked` and `needs_owner`. Each list is an array of checks as today.
  - `shownAmount` of this file, which is a value in the base currency, is renamed `shownValue`.
  - `apply` computes `eitherAdopted(row, after)` once. The other callers of `moneyOf` and `settledValues` pass `false` until 1.5.
- [ ] **Step 5: Write the texts.** Descriptions of `operation`, `owner_confirmed` and the new `adopt_original` in `ADJUSTMENTS_SCHEMA`, and `DESCRIPTION` of `tools/adjust-transactions.ts`: what is adopted, that all of it comes from the entry, that it needs `owner_confirmed`, and that `unset_settlement` takes all back. `adjust_transactions.md`: the rows of `revert`, `set_settlement` and `unset_settlement` in both tables; the field; a part "Adopting the original of the bill" with an example; "The amount, currency, category … stay" becomes true only without an adoption; the lists `not_adoptable` (each `because`) and `paired` with `refund_pair`; `amount` and `currency` in the result; that a pair made with the adopted amount stops to fit after the undoing. `reconcile_transactions.md` names `adopt_original` where it explains `original_unconfirmed`.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): adopt the original amount of a bill with the owner's yes`.

## Task 1.5: The paths around an adoption

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-links,statement-replacement,ledger-store}.ts`, `docs/guide/tools/{reconcile_transactions,add_transactions,classify_transactions}.md`
- Test: `src/tools/adopted-purchases.test.ts`

**Interfaces**

- Consumes: `eitherAdopted`, `moneyOf`, `settledValues` of 1.4. The callers are `StatementLinks.moneyValues`, `Switch.settled` and `LedgerStore.layOver`; each has both sides of the change.

- [ ] **Step 1: Write the tests** through the tools: the ways back by `unlink` and by `revert` of Three ways back; Statement deleted, with `statement_deleted` naming USD 100.00 on both sides; Earlier adoption; Bill saved again to its last clause and Another billed amount after a deletion; the scenarios of Adoption after a replacement with the answers of `activate` (`moved` with `amount`, `currency` and `settlement.original`, `dropped` with THB 3,485.00) and the history `relink`; the whole history of a settled, moved and unlinked purchase without an adoption has no `amount` key.
- [ ] **Step 2: Run them**: the amounts are missing.
- [ ] **Step 3: Implement**: the three callers pass `eitherAdopted(before, after)`.
- [ ] **Step 4: Write the guides.** `reconcile_transactions.md`: an adopted payment moves only to an entry of the same original, else `amount_differs`, and is dropped or taken back first; `amount` and `currency` in `moved` and `dropped`; unlink and deletion with the adoption. `add_transactions.md`, "Value": a payment entered by hand can take the original of its entry, one added from a statement not. `classify_transactions.md`: a settled row keeps the billed amount and an adopted original through new reads and decisions; `accept` changes what lies under them.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): name an adopted amount in moves, deletions and undoing`.

## Task 1.6: Prove the edges

**Files:**
- Test: `packages/server/src/ledger-rollback.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

- [ ] **Step 1: The upgrade.** A helper `removeStep21` makes a ledger of step 20 from a new one with a linked and settled purchase. Opened again: the copy `before-step-21` exists; the row, the link, the history and the totals are as before; the settlement is taken back.
- [ ] **Step 2: The round trip**, beside "keeps a settlement while v0.2.0 uses the root": a purchase of 3,485.00 THB adopted at USD 100. The columns that an older version reads hold 348500 and `THB`, and all columns stay while v0.2.0 uses the root; afterwards row, link, history and totals are as before. With the writes off the adopted row is read, and `set_settlement` with `adopt_original` and `unset_settlement` are `writes_disabled`.
- [ ] **Step 3: The contracts** (`contracts.test.ts`): the exact element of `adjusted` and the exact row of an adoption; the refusal details of `not_adoptable` and `paired`; the scenarios Guard off, with the stored answer of a repeated key, and Other owner.
- [ ] **Step 4: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 5: Commit** `test(bank-mcp): prove adopted amounts across upgrades and the guard`.

## Task 2.1: The skill

**Files:** modify `packages/bank-mcp/docs/skills/save-statement.md`, and `index.md` beside it when its row says what the skill does; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.** "runs the calls that adopt an original and take it back", on the pattern of "runs the calls that settle a purchase and take it back": a payment of 3,485.00 THB, a bill with 100.00 USD billed at 3,495.00, linked. It takes the calls under "Adopt the original amount" with `callsUnder` and expects `analyze_transactions`, `adjust_transactions`, `analyze_transactions`, `list_transactions`. The first analysis, grouped by `currency`, has 3,485.00 under THB; the second 3,495.00 under USD; the row shows 100.00 USD. Then the `unset_settlement` call of "Settle foreign purchases" gives 3,485.00 THB back. A check of the text: it says to show the message and the entry, to ask, `original_unconfirmed`, that nothing changes without a yes, `refund_pair`, and that `unset_settlement` takes all three back. The test of the report also expects no "bank message shows only the base currency" under "Report what is left".
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the section is missing.
- [ ] **Step 3: Write the skill** by the spec `agent-skills` and design § The skill. The new `### Adopt the original amount` stands at the end of "Settle foreign purchases"; `partOf` cuts at every heading, so the five calls before it stay. These sentences change: the paragraph on `settle` that is not allowed (it points to the new part for `original_unconfirmed`), "There is no amount to send", the paragraph on taking back (with an adoption the original goes too), "Other values" (adopted or not, with why), "Two things are left for later" (one: the investigation), "Replace a saved bill" (an adopted payment moves only to the same original), "Unlink, hide or delete" and "Delete" (the original goes and stays with the settlement), and the opening paragraph when it says what never changes.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): ask before adopting an original amount in the skill save-statement`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Write** "scenario 3: adopts the original amount of a baht alert and takes it back" after the test of the backup copy, whose list of restored alerts so stays as it is, and before the test of the output, whose list of words gets `Museum`. Deliver `m1-museum`: `<x1111> PAY 1200.00 THB at Museum on 2026-08-15`. Save the next bill of the card Visa: `statement_date` 2026-09-05, period 2026-08-06 to 2026-09-05, which overlaps no other, one entry `MUSEUM` of 2026-08-15 at 1,250.00 with the original 35.00 USD. Link it with `owner_confirmed`. Expected:
  - the action is `settle`, `allowed: false`, `blocked_by: ['original_unconfirmed']`;
  - after the adoption the row has 35.00 USD, `base_amount` 1250.00 and `settlement.original` 1200.00 THB; the outcome of `AUGUST` is higher by 50.00, and `analyze_transactions` by `currency` has 1,250.00 under USD;
  - after a restart the row and the total are the same;
  - after `unset_settlement` the total is that of before, and the row shows 1,200.00 THB with its link.
- [ ] **Step 2: Run Verify.** It passes at once when 1.1 to 1.5 are right; a failure is a defect of theirs.
- [ ] **Step 3: Commit** `test: adopt an original amount on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews, "Saved statements": a payment whose message has only the base currency can take the original amount and currency of the bill after the owner's yes.
  - `resources.ts`: the description of the guide of `adjust_transactions` names adopting an original amount.
  - `README.md`: the rows of `adjust_transactions` and `reconcile_transactions` ("never an amount, which only a settlement does"); the list of steps with step 21 and the example `bank.db.before-step-21`; the paragraph on older versions: one before step 21 shows an adopted payment with the amount of its message at the billed value, and the database refuses its attempt to take that settlement back.
  - `docs/ARCHITECTURE.md`, `adjust_transactions` and Settlements: step 21 with `adopted_amount` and `adopted_currency` and their check; shown and own amount and who reads which; `adoptionFit`; the rule for a move.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe the adoption of an original amount`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with a standalone account and an adopted, linked purchase; it is copied, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** with the old build, writes on: list the purchase; send `unset_settlement` on one copy (expected: an error of the database and nothing changed); delete the statement on another. Open each copy again with this branch and read the row and the totals.
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the four lines that the task names. When something differs from design § Risks, the old behaviour is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the adoption of original amounts`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
