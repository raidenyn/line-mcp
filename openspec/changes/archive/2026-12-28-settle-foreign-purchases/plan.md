Planning: detailed

# Settlement of Foreign Purchases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A linked purchase counts at the amount the bank billed, everywhere at once, and the value under it comes back when the settlement is taken away.

**Architecture:** A settlement is one more part of the override of a transaction: two columns beside `purchase_date`, written only by `ledger/overrides.ts`. Every reader that shows a value goes over to `SHOWN_BASE`/`SHOWN_RATE`; everything that works on what a message says keeps the stored columns. A comparison offers `settle`, and `ledger/statement-settlements.ts` accepts exactly what the comparison offers, plus the owner's cases.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, refusal order, shapes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 20; steps 1 to 19 are not edited.
- `base_amount` and `fx_rate` of a transaction never hold a settlement. No path adds, deletes or hides a transaction.
- The server takes the amount from the linked entry in force; no argument carries one.
- `set_settlement` without `owner_confirmed` is stored exactly when the comparison has `settle` with `allowed: true`. Nothing is decided for the owner.
- `BANK_RECONCILIATION_WRITES=off` refuses both operations with `writes_disabled`; every read goes on and shows settlements.
- Order of a call: arguments, stored answer, guard, sources, fetch, write. A call without `set_settlement` asks LINE for nothing.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one, and no refusal repeats a sent `link_id`; `transaction_id` is named as in every other adjustment. No reason, evidence, amount or merchant is logged.
- Error codes stay the six of the envelope; the number of tools stays seventeen.
- Out of scope: `adopt_original` (`original` is always `null`), automatic versions, investigation, closure, `correct`, naming a fee.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; the row field list and exact rows, which get `settlement: null`; lists of operations; builders of `Override`, `DecidedRow`, `EntryFacts` and `RowFacts` in a test; the helper that takes steps out of a ledger; `automatic_action` of a linked entry whose row is not at the billed amount; a sentence of a guide, description or skill that a test quotes and this change makes false; and the two M1 tests about `set_settlement` that the task names (1.4).
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A refund from abroad (a credit) is settled: income changes, not outcome, and the direction stays (1.4, "settles a refund from abroad").
2. A bill goes A → B → A: the settlement follows each move at the billed amount of the entry then, and an unlink after it gives back the value from before the first link (1.1, "follows a bill there and back").
3. The billed amount is lower than the value: the total falls, and an analysis with a compared period shows it (1.2, "shows a lower billed amount").
4. A settled row is hidden or marked as a duplicate later: it leaves the totals, `unset_settlement` still works on it, and `restore` brings it back with the settlement (1.4, "takes a settlement off a hidden and a marked row").
5. Two entries of one bill are settled in one call, one by the agent's right and one with the owner's yes: each history has its own actor, and neither write makes the other stale (1.4, "settles two of one bill with different actors").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 the columns are there and carried by every path; nothing sets them but tests, and nothing shows them.
- After 1.2 a settlement written by SQL shows everywhere; `settlement` is `null` in every real row.
- After 1.3 a comparison offers `settle`, which no tool carries out yet. The guide of 1.3 says what the action means; it names `set_settlement` only from 1.4 on, since every backticked name must exist.
- After 1.4 the operations work. The history of link, unlink, move and deletion does not name the money values yet, nor do the answers of `revert` and `activate`.
- After 1.5 the ledger and tools are complete; 1.6 adds proofs only.
- Until 2.1 the skill says that a settlement is left for later, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store a settlement and carry it

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `schema.ts`, `overrides.ts`, `statement-links.ts`, `statement-replacement.ts`, `statement-additions.ts`, `statement-match.ts` (`EntryFacts`), `statement-comparison.ts` (`factsOf` only)
- Test: `ledger/{ledger-store,backup,overrides,statement-links,statement-replacement}.test.ts`, `contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/overrides.ts
export interface Settlement { amount: number; entry: string }
export interface Override { /* and */ settlement: Settlement | null }
export interface Valuation { base_amount: number | null; fx_rate: number | null }
export interface DecidedRow { /* and */ value: Valuation }        // stored, under the settlement
// DecidedRow.link gets settlement_reversed: boolean
export function parseOverride(stored: string): Override;
export function withoutTrace(origin: DecidedRow['origin'], override: Override): Override;
// ledger/statement-match.ts
export interface EntryFacts { /* and */ original_printed: boolean }
// ledger/statement-links.ts
export function writeMatch(host, owner, entry, id, replaced, state?: MatchState, reversed?: boolean): { link_id: string; revision: number };
```

- [ ] **Step 1: Write the tests of the schema.** 20 at the end of every step list; "adds step 20 to a ledger at step 19 and changes no row": the columns are `null`, `null` and `0`, every other value is as before; "copies a ledger of step 19 as before-step-20"; `CHECK`s refuse an amount of 0, an amount without an entry and the reverse. In `ledger-rollback.test.ts` the helper becomes `removeSteps14To20` and drops the two columns of `ledger_transactions` first (`settled_entry` before `settled_amount`, since its check names both); the column of the matches goes with its table.
- [ ] **Step 2: Write the tests of the override** (`overrides.test.ts`): `writeOverride` and `readDecided` round-trip a settlement; `parseOverride` of a JSON without `settlement` gives `null`; `withoutTrace` as a table:

| Origin | Purchase date | Direct account | Settlement | Evidence after |
|---|---|---|---|---|
| line | no | no | no | `null` |
| line | no | yes | no | kept |
| line | yes | no | no | kept |
| line | no | no | yes | kept |
| manual | no | yes | no | `null` |
| statement | no | yes | yes | kept |

  "what counts as an override" gets: only a settlement, for each origin, is one, and `refuseRevert` lets it pass; `reverted` takes it away; `assigned` keeps it.
- [ ] **Step 3: Write the tests of the links** (`statement-links.test.ts`), with a helper `settle(id, amount, entry)` that sets the two columns by SQL:
  - "keeps a settlement through a link and gives back that of before": settled row of a deleted bill, linked, unlinked → the settlement of before;
  - "takes the settlement of this link away with it": linked, settled, unlinked → `null`, and evidence as before the link;
  - "keeps the evidence of a settlement after a deletion": entry with a posting day only, card known, settled, deleted → evidence kept; the same without a settlement → evidence of before, as today;
  - "begins a new link without a reversal": flag 1, unlinked, linked again → 0;
  - an override stored without `settlement` (by SQL) can be unlinked.
- [ ] **Step 4: Write the tests of the switch** (`statement-replacement.test.ts`): the scenarios of Settlement of a moved link, with the shown value read from the columns; a move to an entry that prints another currency than the row → `null`; one that prints another amount of the same currency is still refused with `amount_differs`, and the settlement stays; a row without a settlement whose `replaced` has one → `null` after the move; `keep` and `move` hand the flag on; "follows a bill there and back" (Review Focus 2).
- [ ] **Step 5: Run them**: they fail on the missing columns.
- [ ] **Step 6: Implement** by design § Schema step 20, The override, Reversal and matches, Moves. `writeOverride` binds `settled_amount` and `settled_entry` from `settlement`. Every `JSON.parse(...) as Override` becomes `parseOverride`. In `statement-replacement.ts` a pure `movedSettlement(before: DecidedRow, entry: EntryFacts): Settlement | null` decides by `original_printed`, amount, currency and direction of `before.own`; `move` spreads it into what `laidOver` gives. `OLD_MATCHES` also selects `settlement_reversed`. `release` compares amount and entry of the two settlements.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): keep a settled amount over a transaction`.

## Task 1.2: Show the settled value everywhere

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{filter-sql,ledger-store,acknowledge,statement-comparison}.ts`, `src/tools/transaction-row.ts`, `docs/guide/tools/list_transactions.md`
- Create: `src/ledger/settled-value.test.ts`
- Test: `src/ledger/{late-alert,acknowledge}.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/filter-sql.ts
export const shownBase: (alias: string) => string;
export const SHOWN_BASE: string;
export const SHOWN_RATE: string;
// ledger/ledger-store.ts
export interface LedgerTransaction { /* and */ settlement: { billed_amount: number; valuation: { base_amount: number | null; fx_rate: number | null } } | null }
```

- [ ] **Step 1: Write `settled-value.test.ts`.** A purchase of 100.00 USD at 3,485.00, checked, linked, settled by SQL at 3,495.00, and one of 10.00 USD without a value settled at 351.00. One case for each reader of the table in design § Shown value and value under it:
  - row: `base_amount`, `fx_rate` null, `settlement` with the valuation;
  - `unvalued` counts neither; the summary, `analyze` by category, by month, with a compared period and with an average each have 3,846.00;
  - comparison: `settlement.difference` 0, `arithmetic.linked` and `unvalued: 0`;
  - "shows a lower billed amount" (Review Focus 3), settled at 3,400.00, with the compared period;
  - a refund pair in both periods, scenario Refund pair;
  - under it: the scenarios of New reads of a settled transaction; `loggedValues` and the balance cross-check with the stored value.
- [ ] **Step 2: Write the others.** `late-alert.test.ts`: the scenario Late alert after a settlement, and none at the first billed amount any more. `acknowledge.test.ts`: the token of a page without a settlement equals one computed before the change (a literal kept in the test); it is stale after a settlement, after its undoing, and after a new value under it. `contracts.test.ts`: `settlement` after `converted` in the field list, and the shape of the scenario Converted before through `toRow`.
- [ ] **Step 3: Run them**: they show 3,485.00.
- [ ] **Step 4: Implement** by the design section. The list query selects `${SHOWN_BASE} AS base_amount`, `${SHOWN_RATE} AS fx_rate`, `t.base_amount AS own_base`, `t.fx_rate AS own_rate`, `t.settled_amount`; `pendingCorrections` gets the values under the settlement. `unvalued`, `figures`, `ROWS` and both sides of the late alert use the shown value. The query of the change log (`t.base_amount, t.fx_rate` near line 2024) stays. `HAS_OVERRIDE` gets `OR t.settled_amount IS NOT NULL`. A function that builds the row and would pass its limit is split.
- [ ] **Step 5: Write the guide**: `settlement` in the fields of a row, that `base_amount` is then the billed amount and `rate` `null`, and that figures use it.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): count a settled purchase at its billed amount`.

## Task 1.3: Offer `settle` in a comparison

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `settlement-fit.ts`, `settlement-fit.test.ts`
- Modify: `src/ledger/{statement-comparison,statement-match}.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: `src/ledger/statement-comparison.test.ts`, `src/tools/{linked-purchases,compare-statements}.test.ts`, others whose linked entry now has the action

**Interfaces**

- Consumes: `EntryFacts.original_printed` and `link.settlement_reversed` of 1.1, shown `base_amount` of 1.2.
- Produces: `SettlementFit` and `settlementFit` as in design § When a settlement fits; `Action` gets `'settle'`; `BlockCode` gets `correction_pending`, `original_in_base`, `original_missing`, `settlement_reversed`; `RowFacts` gets `own_date: string`.

- [ ] **Step 1: Write `settlement-fit.test.ts`**, base THB, a table of the entry, the row and the result:

| Entry (printed original; billed) | Row | Result |
|---|---|---|
| 100.00 USD; 3,495.00 | 100.00 USD | fits, asks `null` |
| 700 JPY; 160.00 | 700 JPY | fits, asks `null` |
| 100.00 USD; 3,495.00 | 101.00 USD | `amount_differs` |
| 90.00 EUR; 3,495.00 | 100.00 USD | `currency_differs` |
| 100.00 USD; 3,495.00 | 3,480.00 THB | `currency_differs` |
| 100.00 USD debit | 101.00 EUR in | `direction_differs` |
| 1,000.00 THB; 1,010.00 | 1,000.00 THB | fits, asks `original_in_base` |
| 1,000.00 THB; 1,010.00 | 1,010.00 THB | `amount_differs` |
| 1,000.00 THB; 1,010.00 | 100.00 USD | fits, asks `original_in_base` |
| none; 3,495.00 | 100.00 USD | fits, asks `original_missing` |
| none; 3,495.00 | 3,495.00 THB | fits, asks `original_missing` |
| none; 3,495.00 | 3,480.00 THB | `amount_differs` |

- [ ] **Step 2: Write the tests of the comparison**: the scenarios of Settling action of a comparison, Blocked settlements, and Boundary and gaps of a settlement; one case for each code in `blocked_by` alone, and all that can hold together in the order of `CODES`; `gaps` names none of the four new codes, and names `near_cutoff` and `evidence_changed` of a linked entry only while `settle` is offered; the token changes with the flag; an entry that is not linked has the action and codes it had.
- [ ] **Step 3: Run them**: the module is missing, and the action is `null`.
- [ ] **Step 4: Implement** by design § When a settlement fits and The action `settle`. `actionOf(read, entry, outcome)` gives `settle` or that of `ACTIONS`; `APPLIES.settle` has the codes of `link` and the four new ones; `entryBlockers` takes its row as an argument. `ROWS` selects `t.date AS own_date`; `decided()` fills a set `reversed` of entry ids in `Read`, and `link` of an item keeps its two fields.
- [ ] **Step 5: Write the guide**: the action, its codes with what each asks of the owner, and that a `settle` that is not allowed changes nothing. Update the existing tests that have such a linked entry.
- [ ] **Step 6: Run Verify.** All pass; when a smoke test has an exact action of a linked entry, update that value.
- [ ] **Step 7: Commit** `feat(bank-mcp): offer the settlement of a linked purchase`.

## Task 1.4: Settle and take back

**Files:**
- Create in `packages/bank-mcp/src/`: `ledger/statement-settlements.ts`, `tools/settled-purchases.test.ts`
- Modify: `src/ledger/{overrides,adjustments,ledger-store,statement-store}.ts`, `src/tools/adjust-transactions.ts`, `docs/guide/tools/{adjust_transactions,reconcile_transactions}.md`
- Test: `src/tools/added-transactions.test.ts`, `src/contracts.test.ts`, `tests/smoke/statement-reconciliation.test.ts`

**Interfaces**

- Consumes: `settlementFit`, `Settlement`, `parseOverride`, `withoutTrace`, `evidenceOf`, `StatementComparison.compare`, `LedgerStore.replayed`, `requireReconciliationWrites`, `refresher.refresh`.
- Produces:

```ts
// ledger/adjustments.ts
export interface Adjustment { /* and */ link_id: string | null; owner_confirmed: boolean }   // null and false for every other operation
// operations: 'set_settlement' | 'unset_settlement'
// ledger/overrides.ts
export interface MoneyValues { base_amount: string | null; rate: string | null; settled_entry: string | null }
export function moneyOf(row: Pick<DecidedRow, 'value' | 'override'>, base: string): MoneyValues;
/** The four fields of an answer: base_amount, rate, converted, settlement, as in the row. */
export function settledValues(row: Pick<DecidedRow, 'value' | 'override'>, base: string): SettledValues;
// ledger/statement-settlements.ts: StatementSettlements, SettlementRefusal, Offers, as in the design
// ledger/ledger-store.ts
class LedgerStore { settlementSources(owner: string, adjustments: readonly Adjustment[]): LedgerSource[] }
```

- [ ] **Step 1: Write `settled-purchases.test.ts`** on `statement-test-support.ts`, with `alert('100.00', { currency: 'USD' })`, `line('3495.00', 'Starbucks', { original_amount: '100.00', original_currency: 'USD' })` and the rate mock at 34.85. Split over tests, so that each stays under 500 ms:
  - the scenarios of Settling a linked purchase, Settlement without the owner, Settlements that need the owner, Evidence of a confirmed settlement, Links that no settlement fits, Taking a settlement back, Remembered reversal of a settlement but the replacement (1.5), Answer of a settlement but `revert`, and Settled and taken back of History of a settlement;
  - the scenarios of Refused settlements; "refuses in order": one case for each neighbouring pair of the refusal table that can hold together, and the first is answered; after each refusal the whole ledger is as before;
  - the scenarios of Settlement with another link, each answer compared with that for an id that nobody has;
  - the scenarios of Messages before a settlement, by `state.asked`; `state.lineDown` with `refresh_failed`; a call of two sources asks each once;
  - the scenarios of Invalid settlements and Settlements are private to their owner, with `state.asked` empty; the guard off refuses both with `writes_disabled` before a fetch, and returns the stored answer of a repeated key;
  - the three tests of Review Focus 1, 4 and 5 by their names.
- [ ] **Step 2: Change the tests that this makes untrue.** `added-transactions.test.ts`: `the operation set_settlement` becomes `set_settlement without link_id` → `adjustments[0].link_id`; new cases `hide with link_id`, `unset_settlement with owner_confirmed`, `owner_confirmed that is a text`; the case `correct` stays; "requires a key and shows six operations" expects the eight, with that number in its title. Smoke: `scenario 3: offers no settlement and no closure` becomes `scenario 3: offers no correction, investigation or closure`; `set_settlement` leaves the pattern and the loop of operations, and everything else stays. `contracts.test.ts`: the operations and fields of the schema.
- [ ] **Step 3: Run them**: the operations are refused as invalid.
- [ ] **Step 4: Implement** the arguments, then `StatementSettlements`, by design § Settling and taking back, then the store. `refusalOf` is a list of checks in the order of the table, like `CHECKS` in `statement-links.ts`. `AdjustmentRefusals` gets `not_linked`, `hidden`, `marked_duplicate`, `not_settleable`, `blocked` and `needs_owner`. The comparisons are read once before any refusal, one for each statement. The `action` text of the error gets its second sentence only with `needs_owner`.
- [ ] **Step 5: Make the handler asynchronous** by design § The tool, in the way `link` of `tools/reconcile-transactions.ts` does it. The part from the stored answer to the fetch is a function of its own, `prepareSettlements`. The description names both operations, that the server takes the amount from the entry, and when it asks LINE; the sentence "does not ask LINE" becomes true only for the others.
- [ ] **Step 6: Write the guide** `adjust_transactions.md`: both operations with one example each, the refusal table, `owner_confirmed`, the evidence of a confirmed settlement, undo. `reconcile_transactions.md` names `set_settlement` where it explains `settle`.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): settle a linked purchase at the billed amount`.

## Task 1.5: The paths around a settlement

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-links,statement-replacement,ledger-store,statement-store}.ts`, `docs/guide/tools/{reconcile_transactions,add_transactions,classify_transactions}.md`
- Test: `src/tools/settled-purchases.test.ts`, `src/ledger/{statement-links,statement-replacement}.test.ts`

**Interfaces**

- Consumes: `moneyOf`, `settledValues` of 1.4.
- Produces: `eitherSettled(before: DecidedRow, after: DecidedRow): boolean` in `overrides.ts`; `MovedMatch`, `DroppedMatch` and the element of `revert` get the optional four fields of `settledValues`.

- [ ] **Step 1: Write the tests** through the tools: the scenarios of Settlement of a moved link with the answer of `activate` and its `relink` entry; After a replacement of Remembered reversal; Settlement after a deletion with all three scenarios and the warning of the first `delete` call; Revert of a settled purchase; Link without a settlement of History of a settlement, comparing the whole history with the one of before this change; a dropped settled link: value of before in the answer, `unlink` with the money values.
- [ ] **Step 2: Run them**: the values are missing.
- [ ] **Step 3: Implement** by design § History and answers and Deleting a statement. `StatementLinks.history` adds `moneyOf` to both sides when `eitherSettled`; `layOver` of the store does the same and adds the four fields to the answer. The base currency comes from the settings of the owner.
- [ ] **Step 4: Write the guides**: `reconcile_transactions.md` on moves, deletion and unlink; `add_transactions.md` where it says how a value changes; `classify_transactions.md` where it explains `evidence_changed`, that a settlement keeps the billed amount and a confirmed one takes new evidence.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): carry a settlement through moves and deletions`.

## Task 1.6: Prove the edges

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-settlements.test.ts`
- Test: `packages/server/src/ledger-rollback.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

- [ ] **Step 1: The upgrade.** In `ledger-rollback.test.ts` a ledger at step 19 with a linked foreign purchase, whose stored `replaced` has no `settlement`, is opened. A second helper, `removeStep20`, makes it from a new ledger: it drops `settled_entry`, `settled_amount` and `settlement_reversed` in this order, deletes step 20 from `ledger_schema_steps` and takes `settlement` out of the JSON in `replaced`. Expected: the copy `before-step-20` exists; links, overrides and totals are as before; the link is settled and taken back.
- [ ] **Step 2: The round trip.** A settled, linked purchase: `base_amount` and `fx_rate` in the file hold the value under the settlement. The records and columns stay while the version that the test loads uses the root, and after it the settlement, its history and the totals are as before. With the writes off the settled row is read and both operations are `writes_disabled`.
- [ ] **Step 3: The contracts.** Guard cases for both operations; the exact element of `adjusted`; an exact settled row; the refusal details of `needs_owner` and `not_settleable`.
- [ ] **Step 4: The load.** `statement-settlements.test.ts`, laid out like "takes the longest call" in `statement-links.test.ts`: `beforeAll` publishes 5,000 transactions and links the 500 of a bill; the test settles 100 in one call and reads the 100 billed amounts. It asserts no duration.
- [ ] **Step 5: Run Verify.** All pass. A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 6: Commit** `test(bank-mcp): prove settlements across upgrades and the largest call`.

## Task 2.1: The skill

**Files:** modify `packages/bank-mcp/docs/skills/save-statement.md`, `packages/bank-mcp/docs/skills/index.md` when its row names what the skill does; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Extend the tests.** The list of "runs the calls of save-statement in their order" gets one more `compare`, that of the new section, after `unlink`. A new test "runs the calls that settle a purchase and take it back": a standalone account with a bill of one entry of 100.00 USD billed at 3,495.00 THB, linked to a purchase of 100.00 USD; it takes the fences of the section "Settle foreign purchases" in their order with `fillIn` and expects the tools `analyze_transactions`, `adjust_transactions`, `analyze_transactions`, `reconcile_transactions`, `adjust_transactions`, the outcome after the settlement at 3,495.00, and after the last call the link still there and the value of before. `placeholders()` gets the names that the examples use.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the section is missing.
- [ ] **Step 3: Write the skill** by the spec `agent-skills` and design § The skill. The section "Settle foreign purchases" stands between "Link" and "Add what is missing" and in the order of work, whose numbers move. These sentences change: the opening ("never an amount"), "its amount never changes" in "Link" (a link alone changes none), "Other values" of the report, "Two things are left for later" (the baht alert of a foreign purchase, and the investigation), "tell the owner about a `settlement` difference" in "Replace a saved bill" (compare, say what the switch changed, settle what is allowed), and "Unlink, hide or delete" (an unlink takes the settlement of its link away, a deletion leaves it, `revert` takes it).
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): settle foreign purchases in the skill save-statement`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Write** "scenario 3: settles the foreign purchases at the billed amounts and takes one back" before the test of the backup copy. BOOKSHOP (35.00 USD, 7.53, billed 1,250.00) and KIOSK (700 JPY, 150.50, billed 160.00) are linked since the bill was imported again; the comparison allows `settle` for exactly these two, and one call settles both without `owner_confirmed`. The outcome of `analyze_transactions` for July is higher by 1,251.97; after a restart the rows and the report are the same; after `unset_settlement` of BOOKSHOP it is higher by 9.50 and the link is still there; the next comparison has `settle` blocked by `settlement_reversed`.
- [ ] **Step 2: Run Verify.** It passes at once when 1.1 to 1.5 are right; a failure is a defect of theirs. The later tests of the file pass unchanged.
- [ ] **Step 3: Commit** `test: settle foreign purchases on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.** Overviews and `README.md`: a purchase from abroad can count at the billed amount and be taken back, and the guard refuses it. `resources.ts`: the descriptions of the guides of `adjust_transactions` and `reconcile_transactions` name settling. `docs/ARCHITECTURE.md`: step 20 and its three columns; the shown value and who reads the one under it; `settlement-fit.ts` and `statement-settlements.ts`; that `adjust_transactions` fetches before a settlement; what an older version does with such a file. `docs/guide/tools/manage_accounts.md` only when it lists the writes that the guard refuses.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe the settlement of foreign purchases`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with a settled, linked purchase; it is copied, and only the copy is opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** with the old build on a copy, writes on: list the purchase (the value under the settlement), unlink it on one copy, delete the statement on another. Open each copy again with this branch and read the row and the totals.
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the four lines that the task names. When something differs from design § Risks, the old behaviour is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the settlement of foreign purchases`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
