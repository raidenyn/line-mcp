Planning: detailed

# Investigating Differences Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A payment whose amount differs from the bill is put under investigation, stays apart from every write of the pair until the owner's outcome holds in the ledger, and an entry that only looks like other payments is added at the owner's word.

**Architecture:** One table of investigations (schema step 25) is written only by the new module `ledger/investigations.ts`. The function `openInvestigations` of `ledger/open-investigations.ts` is read by the comparison and by every writer of a pair. `LedgerStore` calls `reopen` where the owner takes a step back. A confirmed addition remembers its candidates as rejected and, for good, as other payments.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (SQL, orders of refusals, tables), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement in the delta, with its values.

## Global Constraints

- One additive schema step, 25; steps 1 to 24 are not edited. It changes no row, link, override or total.
- `ledger/investigations.ts` is the only writer of `ledger_investigations`; `ledger/statement-additions.ts` the only one of `ledger_distinct_payments`.
- `resolve` changes no amount and hides nothing. Only the agent's `investigate` of an allowed offer needs no yes. Outcomes come from the owner.
- An investigation changes of its row only `revision` and history: not state, category, link, override, amount or `counts_in_totals`.
- `under_investigation` always has the `investigation_id`, and no yes passes it.
- Tools stay seventeen, error codes six, the operations of `adjust_transactions` ten; `reconcile_transactions` gets fourteen actions. `investigate` stays an unknown operation of `adjust_transactions`. The answer of `classify_transactions` stays.
- `BANK_RECONCILIATION_WRITES=off` refuses `investigate`, `resolve` and a confirmed addition with `writes_disabled` before any fetch; a stored key gets its answer; every read goes on.
- Every query has `owner = ?` or works on an id that was read with it. Another owner's id is `not_found`. No reason, evidence, message text, amount or merchant is logged or repeated in a refusal.
- Out of scope: closing, reopening or deferring a statement; an investigation of an entry alone; a difference of billed amounts; other currencies.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema and row field lists (`investigation: null`); builders of `RowFacts`, `AddedEntry` or `MatchRow` in a test; the helpers that take steps out of a ledger; the action list; the cases that expect no action for an `amount_difference`, no investigation, or an amount left for later, and the headings that the walk of the skill leaves out (named in 1.2, 2.1 and 2.2); the calls of `automaticOf` and the case that names every code (1.4).
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. While an investigation is open the message is read again with the amount of the entry: the comparison shows the pair as `matched`, still without an action, and `confirmed` is accepted (1.5, "resolves a difference that the message itself took back").
2. The `revision` in the answer of a `restore` that opened an investigation is the one to send next: another adjustment with it is not `stale` (1.5, "answers the revision after the reopening").
3. One call takes the marks off two rows and points a third to another row: the two open again, the third does not (1.5, "opens only what lost its mark").
4. The entry is a purchase abroad, such as 100.00 USD billed at 3,495.00 THB, or 1,000 JPY: offer, `corrected` and the amounts of `not_resolved` use the original and its digits, never the billed amount (1.5, "judges a purchase abroad by its original").
5. Two entries that share one candidate are added in one call with a yes each: both are added, and the candidate is rejected for both. With one of the two without a yes, nothing is stored (1.7, "adds two entries that share a candidate").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 1.7 → 1.8 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 rows, filter, review and page tokens know investigations, but only tests write them. The column `added` has its first values and nobody reads it.
- After 1.2 a comparison offers `investigate`, which no tool carries out yet.
- After 1.3 an investigation can be opened, but links, additions and settlements do not ask for it, and nothing ends it.
- After 1.4 the pair is left alone.
- After 1.5 it can be resolved and opens again. A replaced or deleted statement still takes the entry away without a partner (`ON DELETE SET NULL`, or an entry of a version that is not in force).
- After 1.6 investigations are complete. After 1.7 the ledger and tools are complete; 1.8 adds proofs only.
- From 1.3 to 2.2 the smoke case "offers no investigation or closure" fails. `./verify` runs no smoke test; do not push for review in between.
- Until 2.1 the skills still say that an investigation is left for later, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store an investigation and show it

**Files:**
- Create: `packages/bank-mcp/src/ledger/open-investigations.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{schema,ledger-store,filter-sql,filter,acknowledge}.ts`, `src/tools/transaction-row.ts`, `docs/guide/tools/{list_transactions,classify_transactions,ledger_status,analyze_transactions}.md`
- Test: `src/ledger/{ledger-store,backup,filter,acknowledge}.test.ts`, `src/contracts.test.ts`, `src/tools/list-transactions.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces, in `ledger/open-investigations.ts`, which imports no `statement-*` module, since those import it:

```ts
export type Outcome = 'corrected' | 'hidden' | 'duplicate' | 'different_payments' | 'confirmed';
/** `investigation` of a row and of an answer, in the order of the answer. */
export interface InvestigationRecord {
  investigation_id: string; revision: number; statement_id: string | null; entry_id: string | null;
  reason: string; evidence: string; message_id: string | null; opened_at: number; opened_by: 'agent' | 'owner';
}
/** The ids of the open investigations, by transaction and by entry. */
export interface OpenInvestigations { rows: ReadonlyMap<string, string>; entries: ReadonlyMap<string, string> }
type Sql = (text: string) => Database.Statement; // the `Prepared` of overrides.ts
export function openInvestigations(sql: Sql, owner: string): OpenInvestigations;
/** The open investigations of these rows, by transaction. */
export function investigationsOf(sql: Sql, owner: string, ids: readonly string[]): Map<string, InvestigationRecord>;
```

- Produces: `LedgerTransaction.investigation: InvestigationRecord | null`; `UNDER_INVESTIGATION` in `filter-sql.ts`; `TransactionFilter.under_investigation?: boolean`.

- [ ] **Step 1: Write the tests of the schema.** 25 at the end of every step list. "adds step 25 to a ledger at step 24 and changes no row" in `ledger-store.test.ts`: the rows that the scenario "Database at step 24" names; afterwards `added` is 1 for every pair of a row of origin `statement`, whatever its state, and 0 for the others; both tables are empty; the four indexes exist. The table refuses a second open investigation of one transaction and of one entry, takes several open ones without an entry, takes a second one beside a resolved one, and refuses an outcome without `resolved_at` and the reverse. Deleting an entry sets `entry` to `NULL`. "copies a ledger of step 24 as before-step-25" in `backup.test.ts`. `contracts.test.ts`: the columns, and `investigation: null` in the row after `corrected`.
- [ ] **Step 2: Change the helpers** of `ledger-rollback.test.ts`: a constant `WITHOUT_STEP_25` that drops `ledger_distinct_payments`, `ledger_investigations` (its indexes go with it) and the column `added` of `ledger_statement_matches`, then the row of `ledger_schema_steps`. `WITHOUT_STEP_24` starts with it, so every helper has it. Rename the helpers and their comments from "to 24" to "to 25", as `removeSteps14To25`.
- [ ] **Step 3: Write the tests of the lists**, with investigations inserted by SQL. `filter.test.ts`: `under_investigation` takes a boolean only. `ledger-store.test.ts`: the scenarios Found and Hidden while it is open of Investigation in a row, the scenario Investigation of Review and totals filters; a marked duplicate under investigation is on the review list; an outcome takes the row out of all three; `figures` are equal before and after. `acknowledge.test.ts`: the fingerprint of rows without an investigation stays the literal kept there; one with an investigation gives another, and so does its next revision.
- [ ] **Step 4: Run them**: they fail on the missing table.
- [ ] **Step 5: Implement** by design 1 and 3. `UNDER_INVESTIGATION` is an entry of `HAS` and an operand of `NEEDS_REVIEW` beside `EVIDENCE_CHANGED`. `statement_id` of a record comes by `LEFT JOIN` from entry to version. `fingerprint` appends `'under_investigation'`, the id and the revision behind `'hidden'`. `toRow` puts `investigation` after `corrected`.
- [ ] **Step 6: Write the texts.** `FILTER_SCHEMA`: `under_investigation`, and `needs_review`, `hidden` and `marked_duplicate` name an open investigation beside changed evidence. `list_transactions.md` has the field with its nine values, the filter and the review; the other three guides name it where they list what needs review.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): store investigations of a payment and show them`.

## Task 1.2: Offer it in a comparison

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-comparison,statement-match,open-investigations,statement-settlements}.ts`, `docs/guide/tools/reconcile_transactions.md`
- Create: `packages/bank-mcp/src/ledger/open-investigations.test.ts`
- Test: `src/tools/compare-statements.test.ts`, `src/tools/settled-purchases.test.ts`, `src/ledger/statement-match.test.ts` (builders of `RowFacts`), `packages/server/src/skills.test.ts`

**Interfaces**

- Consumes: `openInvestigations` of 1.1.
- Produces:

```ts
// ledger/open-investigations.ts
export interface Money { amount: number; currency: string }
/** Whether the message of a linked row says another amount than at the link, in the currency of the entry, that is not the entry's. */
export function amountChanged(entry: Money, own: Money, decided: Money | null): boolean;
// ledger/statement-match.ts: RowFacts gets decided: { amount: number; currency: string } | null
// ledger/statement-comparison.ts
type Action = 'link' | 'add' | 'settle' | 'investigate';
/** For each linked entry that a settlement is open for: all that blocks it, also when the item offers something else. */
settleCodes(owner: string, statementId: string): Map<string, BlockCode[]>;
```

- [ ] **Step 1: Write the tests** in `compare-statements.test.ts`, with investigations inserted by SQL:
  - the scenarios Offered, Message changed after the link, Gap in the evidence (the comparison only) and Other change of the message of Offer of an investigation; an offer beside `draft`, `overlap`, `unread_messages`, `deferred_read` and `near_cutoff` is blocked by each; `evidence_changed` of the candidate does not block it;
  - the scenario Under investigation of Automatic action of an entry, for the entry, for a candidate and for a linked row; Investigated alert of Reasons of a transaction without an entry; `under_investigation` stands last in `reasons`; result and `counts` are as without it;
  - `near_cutoff` of a linked row is judged by the day under the link; a hidden or marked linked row is offered nothing;
  - `gaps` has the codes of a linked row while `investigate` is offered, and not once it is under investigation;
  - an open investigation gives another `comparison_token`.
- [ ] **Step 2: Write in `settled-purchases.test.ts`** the scenario Settlement of a changed message of Pair left alone during an investigation: `needs_owner` with `evidence_changed`, and with a yes it settles. In `open-investigations.test.ts` an `it.each` of `amountChanged`: no evidence, evidence without an amount, another currency, the amount at the link, the amount of the entry → false; another amount → true.
- [ ] **Step 3: Change the case** "shows the bank message beside an amount conflict" of `skills.test.ts`: `automatic_action` is `{ action: 'investigate', allowed: true }`.
- [ ] **Step 4: Run them**: the action is `null`.
- [ ] **Step 5: Implement** by design 5 and the last part of 6.
  - `ROWS` joins `ledger_decided_evidence` for amount and currency. `gather` reads `openInvestigations` into `Read.open`.
  - `offerOf` in the order of design 5, one small function for each offer. For an entry that is or names something under investigation it is `{ action: null, row: null, asks: {}, day: null }`.
  - `markInvestigated(read, found)` runs in `work` after `resultsOf` and returns new results; `matchStatement` does not learn of investigations.
  - `settleCodes` gives `[...statementBlockers, ...codes of blockersOf(settlementOffer) that APPLIES.settle has]`, for each entry whose `settlementOffer` is not `null`. `Offers` keeps these, and `refusalOf` takes `blocked` from them, `[]` without one. The existing settlement tests prove that nothing else changes.
- [ ] **Step 6: Write the guide**: the row `amount_difference`, the reason `under_investigation`, the action `investigate` with both cases, and the column "Blocks" of the codes.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): offer to investigate a differing amount`.

## Task 1.3: Open an investigation

**Files:**
- Create: `packages/bank-mcp/src/ledger/investigations.ts`, `src/tools/investigations.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{adjustments,statement-store}.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/{reconcile_transactions,list_transactions}.md`
- Test: `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`, `src/tools/settlement-test-support.ts`

**Interfaces**

- Consumes: `openInvestigations`, `investigationsOf`, `amountChanged`; `Target`, `wrongAccount`, `directionDiffers` of `statement-links.ts`; `parseProof`.
- Produces:

```ts
// ledger/investigations.ts
export const INVESTIGATING = 'Investigating differences'; // the name in the refusal of the guard
export interface Investigate {
  transaction_id: string; expected_revision: number; reason: string; evidence: string; owner_confirmed: boolean;
  about: (Target & { entry_id: string }) | null;
}
export interface OpenedInvestigation { transaction_id: string; revision: number; investigation: InvestigationRecord }
export class StatementInvestigations {
  constructor(host: StatementHost, statements: { current(owner: string, statementId: string): CurrentStatement }, comparison: StatementComparison);
  open(owner: string, request: Investigate, keys: WriteKeys): OpenedInvestigation;
}
// ledger/statement-store.ts: readonly investigations: StatementInvestigations
// ledger/adjustments.ts: AdjustmentValues gets under_investigation?: boolean; investigation_id?: string; entry_id?: string | null; outcome?: Outcome
// tools/settlement-test-support.ts
/** The agent's `investigate` of the first entry of the comparison with this row; `more` replaces arguments. */
export const investigate = (statementId: string, transaction: string, more?: Args): Promise<Body>;
```

- [ ] **Step 1: Write `investigations.test.ts`** on `statement-test-support.ts` and `settlement-test-support.ts`: the scenarios of Opening an investigation (After a restart by `close()` and `open()`), of Refused investigations, and Gap in the evidence and Other transaction of Offer of an investigation. "Each reason" is an `it.each` over the fourteen reasons that a yes does not end, each sent with and without `owner_confirmed`, with its details, `everything()` as before; a case with several reasons at once shows the order of design 4. `not_found` for an unknown statement before the token is judged, and for an unknown entry or transaction after `blocked`. A LINE row without an entry asks no source (`state.asked`). Then the entry `investigate` of History of an investigation, by the agent and by the owner.
- [ ] **Step 2: Write the others.** `contracts.test.ts`: the exact keys of the answer and of `investigation`; the faults of Invalid investigations that name `investigate`, each before any fetch. `reconcile-transactions.test.ts`: the action list, `investigate` included.
- [ ] **Step 3: Run them**: the action is unknown.
- [ ] **Step 4: Implement** by design 4, 11 and 12.
  - A list `CHECKS` of functions as in `statement-links.ts`, over one prepared object; those about an entry run only with one. `needs_owner` holds unless `item.automatic_action` is an allowed `investigate` and `item.transactions[0].id` is the row.
  - `message_id` comes from `ledger_messages`. History by `host.adjusted`.
  - The tool: `ARGUMENTS.investigate`; `statement_id`, `entry_id` and `comparison_token` together, the first missing one is the field; the order of `link`: arguments, stored answer, guard, fetch only with an entry, write. The description names the action, and that the owner is asked for every pair that is not offered.
- [ ] **Step 5: Write the guide**: a section "Investigating a differing amount" with the call, the answer, both ways to open one and the table of refusals; `list_transactions.md`: the operation `investigate` in the history.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): open an investigation of a differing amount`.

## Task 1.4: Leave the pair alone

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-links,statement-additions,statement-settlements,statement-replacement,statement-automatic,ledger-store}.ts`, `docs/guide/tools/{reconcile_transactions,add_transactions,adjust_transactions}.md`
- Test: `src/tools/investigations.test.ts`, `src/tools/newer-bills.test.ts`, `src/ledger/statement-automatic.test.ts`

**Interfaces**

- Consumes: `openInvestigations`, the helper `investigate`.
- Produces: `PairRefusal`, `EntryRefusal` and the lists of `SettlementRefusal` get `'under_investigation'`; `Prepared.investigation: string | undefined` of links and additions; `automaticOf(staged, newer, rows, blocks, open: OpenInvestigations)`.

- [ ] **Step 1: Write the table** "leaves the pair alone" in `investigations.test.ts`: `link` of the row with its entry, of the row with another entry, of the entry with another row, `link` of an informational entry with the row; `add_transactions` of the entry and of another entry that names the row; `set_settlement` with and without `adopt_original` of a linked row whose changed message was investigated; a move by `activate` of the row, and of another payment to the partner of the investigated entry. Each with and without `owner_confirmed` where the call has it, an addition only without it: `conflict`, `under_investigation` first, the `investigation_id`, `everything()` as before.
- [ ] **Step 2: Write the table** "leaves the owner's steps": the steps that Steps that stay possible during an investigation names, a dropped link and the deletion among them; each is stored and `investigation_id` stays.
- [ ] **Step 3: Write the automatic cases**: Automatic activation in `newer-bills.test.ts`, with the linked purchase investigated without an entry and with `owner_confirmed`, so that no other code holds; an unchanged entry under investigation blocks nothing; Investigated after the review of Stale activation; a review without an investigation keeps its token (the literal of the parts is unchanged, so compare the token before and after an investigation of a payment that no entry of the bill has). `statement-automatic.test.ts`: its three calls get the open investigations, none but where a case is about them; the new code is last in the case that names every code, and has a row for the payment and one for the entry in the table of single codes.
- [ ] **Step 4: Run them**: the writes go through.
- [ ] **Step 5: Implement** by the table of design 6. Each writer reads `openInvestigations` once per call. In the switch the entry is looked up through `correspondence.partner`. `tokenOf` gets the sorted ids of the open investigations of the entries in force and of their linked rows, and appends the part only when there is one. A new list `under_investigation: []` in `requireAdjustable`.
- [ ] **Step 6: Write the guides**: the refusal in linking, activating, the automatic block and adding; in `adjust_transactions.md` under "Refused adjustments", with the steps that stay possible.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): leave a pair under investigation alone`.

## Task 1.5: Resolve it and open it again

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{investigations,ledger-store,adjustments}.ts`, `src/tools/{reconcile-transactions,adjust-transactions}.ts`, `docs/guide/tools/{reconcile_transactions,adjust_transactions,classify_transactions,list_transactions}.md`
- Test: `src/tools/investigations.test.ts`, `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`, `src/tools/settlement-test-support.ts`

**Interfaces**

- Produces:

```ts
// ledger/investigations.ts
export interface Resolve { investigation_id: string; expected_revision: number; outcome: Outcome; reason: string; evidence: string }
export interface ResolvedInvestigation {
  transaction_id: string; revision: number; investigation_id: string; investigation_revision: number;
  outcome: Outcome; resolved_at: number; statement_id: string | null; entry_id: string | null;
}
export type BreakingStep = 'restore' | 'unmark' | 'correct' | 'revert';
export interface Reopened { revision: number; investigation: { investigation_id: string; revision: number } }
// methods of StatementInvestigations
resolve(owner: string, request: Resolve, keys: WriteKeys): ResolvedInvestigation;
/** Inside the write of the step; `null` when nothing was opened. `revision` is that of the transaction. */
reopen(owner: string, before: DecidedRow, after: DecidedRow, step: BreakingStep): Reopened | null;
// ledger/adjustments.ts: an element of `adjusted` gets investigation?: { investigation_id: string; revision: number }
// tools/settlement-test-support.ts
export const resolve = (id: string, outcome: string, more?: Args): Promise<Body>; // of the investigation that the row shows
```

- [ ] **Step 1: Write the tests of `resolve`**: the scenarios of Resolving an investigation and of Outcomes that hold in the ledger; an `it.each` over the table of design 7 with an entry and without; `not_resolved` has `outcome`, `missing`, `shown`, and `entry` only with one; each refusal leaves `everything()` as before; no source is asked; an entry of a superseded version, set by SQL as an older build leaves it, is judged as none; `different_payments` keeps a pair that was rejected before as it is. "resolves a difference that the message itself took back" and "judges a purchase abroad by its original" (Review Focus 1 and 4).
- [ ] **Step 2: Write the tests of the reopening**: the scenarios of Investigation opened again and of History of an investigation, Way back to a link and Message accepted of Offer of an investigation; an `it.each` over the table of design 8, also a `correct` that leaves the kept amount, and `corrected` without an entry whose correction ends; of two resolved ones only the latest among the outcomes of the step is judged; an entry in another open investigation is left out. "answers the revision after the reopening" and "opens only what lost its mark" (Review Focus 2 and 3). An adjustment that opens nothing has no field `investigation`. The scenarios of Hidden transactions and Duplicate marks stay as they are.
- [ ] **Step 3: Write the others.** `contracts.test.ts`: the keys of both answers, the faults of `resolve`. `reconcile-transactions.test.ts`: fourteen actions, and `close` and `reopen` are unknown (scenario Closing).
- [ ] **Step 4: Run them**: `resolve` is unknown.
- [ ] **Step 5: Implement** by design 7, 8 and 11.
  - `MISSING: Record<Outcome, readonly Check[]>` gives the first missing word. The entry's facts come from `entryFactsOf(statements.current(owner, statementId))`; an entry that is not of the version in force counts as gone, so the rules without an entry apply.
  - "Latest" is `ORDER BY resolved_at DESC, rowid DESC LIMIT 1` over the outcomes of the step.
  - In `LedgerStore.adjust` one method lays the reopening over the answer of `setHidden` and `layOver`, for `restore`, `correct` and `revert`, with `row` before and `decidedRow` after. In `rememberMarks` a mark that became `null` calls it with the row as both; `planMarks` names only rows whose mark changed. The guard is not asked there.
  - The reason of `reopen_investigation` is fixed: `Restored.`, `The duplicate mark was taken off.`, `Corrected again.`, `The correction was reverted.`
- [ ] **Step 6: Write the guides**: outcomes with their steps and `missing`; the reopening in `adjust_transactions.md` with the field of its answer, and in `classify_transactions.md`; the operations `resolve` and `reopen_investigation` in the history of `list_transactions.md`; that `accept_evidence` ends the offer after a `confirmed` on a linked, corrected row.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): resolve an investigation and open it again`.

## Task 1.6: Replacement and deletion

**Files:** modify `packages/bank-mcp/src/ledger/{investigations,statement-replacement,statement-store}.ts`, `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`; test `src/tools/investigations.test.ts`

**Interfaces**

- Produces, methods of `StatementInvestigations`:

```ts
/** Every investigation of these entries goes to its partner, or loses its entry; its revision rises. */
carry(owner: string, partner: ReadonlyMap<string, string>, entries: readonly string[]): void;
/** Called by the deletion before the entries go. */
release(owner: string, statementId: string): void;
```

- [ ] **Step 1: Write the tests**: the scenarios of Investigation over a replacement and a deletion, each for an open investigation and for one resolved as `hidden` that a `restore` opens afterwards; a replaced bill whose kept entry can be resolved as `corrected` against the new version; a link that is kept on an investigated row; the history and the revision of the transaction stay. After a deletion: figures and rows but for the ids of the bill are as before.
- [ ] **Step 2: Run them**: the row has no `entry_id`, or one of the old version.
- [ ] **Step 3: Implement** by design 9. `StatementStore` builds `investigations` before `replacement` and passes it on to `Switch`. `carry` runs after `carryRejected` with `found.correspondence.partner`, which `keptAll` made complete for an automatic switch. `release` runs before `links.release`.
- [ ] **Step 4: Write the guide**: what a replacement and a deletion leave.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): keep an investigation over a replaced or deleted bill`.

## Task 1.7: Add an entry at the owner's word

**Files:**
- Create: `packages/bank-mcp/src/tools/confirmed-additions.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{additions,statement-additions,statement-comparison,statement-links,statement-replacement,filter-sql}.ts`, `src/tools/add-transactions.ts`, `docs/guide/tools/{add_transactions,list_transactions,reconcile_transactions}.md`
- Test: `src/ledger/late-alert.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/statement-additions.ts
export interface AddedEntry { entry_id: string; date: string | null; owner_confirmed: boolean; reason: string | null }
// EntryRefusal gets 'added_before', after 'entry_linked'
// ledger/statement-comparison.ts
/** The codes of `add` for entries of any result, those of the statement and the source first. */
addingBlocks(owner: string, statementId: string, entryIds: ReadonlySet<string>): Map<string, BlockCode[]>;
// ledger/statement-links.ts: the last two parameters of writeMatch become one
export function writeMatch(
  host: Pick<StatementHost, 'prepared' | 'now'>, owner: string, entry: string, id: string, replaced: Override | null,
  more?: { state?: MatchState; reversed?: boolean; added?: boolean },
): { link_id: string; revision: number };
```

- [ ] **Step 1: Write `confirmed-additions.test.ts`**: the scenarios of Confirmed addition ("Gaps that the owner passes" and "Gaps that nobody passes" as an `it.each` over the codes), of Candidates of a confirmed addition, of Entry that was added before, and Candidate under investigation of Entries that cannot be added, also with the entry itself under investigation. Also: a confirmed entry that is a plain allowed `add` is added too; `hidden`, `description_difference` and `pairing_rejected` candidates pass; an informational entry is `not_addable` and a linked one `entry_linked` with a yes; all candidates beyond the ten shown are remembered; without a yes each answer is as today. "adds two entries that share a candidate" (Review Focus 5).
- [ ] **Step 2: Write the way of `added`**: an added payment that is unlinked is `added_before` after its bill was replaced with the entry unchanged, after a move to another entry and an unlink there, and after a dropped link whose entry has a partner; a rejected pairing that is carried to a merely similar entry does not refuse. A payment added from E, unlinked, linked to F and moved by the owner to the entry that takes the place of E is `added_before` there after an unlink. A link of an alert to an entry whose added payment was hidden, and its unlink, do not make the alert an added one.
- [ ] **Step 3: Write the others.** `late-alert.test.ts`: a pair in `ledger_distinct_payments` is no hint in either direction and needs no review, a third alert still is. `contracts.test.ts`: the faults that the delta adds to Invalid additions from a statement; `revision: 2` and `add_confirmed` in the history of a confirmed row.
- [ ] **Step 4: Run them**: `entries[0]` has no field `owner_confirmed`.
- [ ] **Step 5: Implement** by design 10.
  - `parseAddedEntry` reads both fields as `parsePair` of the tool does; a yes without a reason and a reason without a yes are faults at `entries[i].reason`.
  - `Prepared` gets `confirmed`, `investigation`, `addedBefore: string | null` and `blocks`. `LIFTED` is `outside_period`, `unparsed_message`, `failed_read`, `deferred_read`.
  - In `store`, for a confirmed entry, after its match: a rejected match and a row of `ledger_distinct_payments` for each row that the item names, both `ON CONFLICT DO NOTHING`, then `host.adjusted` with `add_confirmed`.
  - `writeMatch` sets `added = MAX(added, excluded.added)` on a conflict. `OLD_MATCHES`, `keep`, `move` and `carryRejected` hand `added` on; a carried pairing that is there already keeps its state and only raises `added` to the maximum. `REJECTED` stays as it is, since the token of a review holds its rows; the switch reads `added` of the rejected pairs with a query of its own.
  - `isLateAlert(a, l)` gets the `NOT EXISTS` of design 10.
- [ ] **Step 6: Write the texts.** The description of `add_transactions` and `ENTRIES_SCHEMA`: `owner_confirmed` only when the owner said that no payment in the ledger is this posting, after you showed the candidates and the counts of `gaps`. `add_transactions.md`: the yes, what it passes and what nobody passes, `added_before`, `under_investigation`. `list_transactions.md`: `add_confirmed`, and `possible_duplicates` after a yes. `reconcile_transactions.md`: "What could be done with an entry" points to it.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): add an entry of a bill at the word of the owner`.

## Task 1.8: Prove the edges

**Files:** test `packages/server/src/{ledger-rollback,ledger-isolation}.test.ts`, `packages/bank-mcp/src/tools/investigations.test.ts`

- [ ] **Step 1: The upgrade** (`ledger-rollback.test.ts`), beside "upgrades a ledger of before corrections …": a ledger with a link, an added and unlinked payment, a rejected alert, a correction and a hidden alert, taken back by a helper `removeStep25`. Opened again: `before-step-25` exists; rows but for `investigation`, links, history and totals are as before; the confirmed addition of the unlinked entry is `added_before`.
- [ ] **Step 2: The round trip**, beside "keeps corrections while v0.2.0 uses the root …": the scenario Round trip of Investigations and the version before. Deleted by the previous version is run by SQL with the statements of the older deletion and `foreign_keys = ON`: the investigation is open with `entry_id: null`.
- [ ] **Step 3: The guard**: `restart(false)` on that ledger: the scenario Guard off of Investigations with the guard off, with a mark taken off that opens its investigation. That no source is asked is proved in `investigations.test.ts`: `close()`, `open({ reconciliationWrites: false })`, `state.asked` emptied; an `investigate` with an entry, a `resolve` and a confirmed addition are `writes_disabled` and `state.asked` stays empty, and their stored keys give the stored answers.
- [ ] **Step 4: The other owner** (`ledger-isolation.test.ts`): the scenario Other owner, with the actions `'investigate'` and `'resolve'`, and the statement and entry of owner A as well; a confirmed addition of A's entry is `not_found`.
- [ ] **Step 5: Keys and logs** (`investigations.test.ts`): both actions repeated with their key after the state changed give the stored answer and one history entry, and with other arguments `conflict`; `process.stderr.write`, spied on as in `hidden-alerts.test.ts`, gets no merchant, amount, reason or evidence, also of a refusal and a card number.
- [ ] **Step 6: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 7: Commit** `test(bank-mcp): prove investigations across upgrades, owners and the guard`.

## Task 2.1: The skills

**Files:** modify `packages/bank-mcp/docs/skills/{save-statement,daily-report}.md`, and `index.md` beside them when a row says what this changes; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.**
  - "runs the calls that investigate an amount, correct it and link the payment", on `chatLedger` (its alert says 120.00 THB) with a bill of 125.00 THB: the calls under "Investigate a differing amount" and "Correct a wrong amount or day" in the order of the text are `investigate`, `correct`, `resolve` with `corrected`, `compare`, `link`. Afterwards the entry is `linked`, the row has `investigation: null`, and the month counts 5.00 more. The case "runs the calls that correct an amount and link the payment" becomes this one.
  - "runs the call that adds an entry at the owner's word": the call under "Add an entry at the owner's word" on an entry that is `ambiguous`.
  - "runs the calls of save-statement in their order" walks every call of the skill: add "Investigate a differing amount" and "Add an entry at the owner's word" to its list `apart`, since tests of their own run them. Its expected actions stay.
  - The words, in "tells the agent when to correct a payment and what that changes": the report asks for the open investigations and no longer matches `investigation of an amount` as left for later; closing is what is left for later. For "Investigate a differing amount": both amounts, the five outcomes, `not_resolved`, `unlink`, `accept_evidence`, that the investigation stays open when the owner does not know or the message is right. `daily-report`: `investigation`, and that the row stays on the list without an answer.
  - `placeholders()` gets a value for each new placeholder, such as `<investigation id>` and `<investigation revision>`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the section is missing.
- [ ] **Step 3: Write `save-statement`** by the delta of `agent-skills` and design 12. `### Investigate a differing amount` stands under "Link", before "Correct a wrong amount or day": open what is offered, ask first for any other, show both records, ask what happened, the table of outcomes with the step of each, and in words that `resolve`, a comparison and the link or addition follow. Its one JSON call is `investigate`; that of `resolve` stands under "Correct a wrong amount or day", to which it links. "Correct a wrong amount or day" resolves an open investigation between the correction and the comparison. "Add what is missing": no other entry without the owner's yes; the candidates and the counts of `gaps` first; the call with `owner_confirmed` and `reason`; `added_before`; what nobody passes. "Report what is left" lists open investigations, and only closing is left for later. The bullet of `amount_difference` in "Link" points to the new section and keeps its words "do not link it", which a test asks for. The confirmed addition stands under a heading of its own, `### Add an entry at the owner's word`, inside "Add what is missing".
- [ ] **Step 4: Write `daily-report`** by the scenario Row under investigation: the question, and the way to `save-statement` with a bill and to `resolve` without one.
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): teach the skills to investigate a differing amount`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Change** "scenario 3: offers no investigation or closure" to "scenario 3: offers no closure": the pattern keeps `\bclose\b|reconciled`, the actions keep `settle`, `close` and `reopen`, and the loop over the operation `investigate` stays.
- [ ] **Step 2: Write** "scenario 3: investigates a differing amount" after it, on a payment of 10 June 2026 that is added by hand to the card, with a bill of June only, which overlaps no other, 5.00 apart from its entry: `investigate`; the `link` with a yes is `under_investigation`; after `stop()` and `start()` the comparison and the row show the same investigation; `correct`, `resolve` as `corrected`, `compare`, `link`; the entry is linked. It deletes its bill, reverts the correction, which opens the investigation again, and resolves it as `confirmed`, so that the later tests find the totals and the review list they expect.
- [ ] **Step 3: Run Verify.** It passes at once when 1.1 to 1.7 are right; a failure is a defect of theirs.
- [ ] **Step 4: Commit** `test: investigate a differing amount on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews: beside the correction of a payment, that a differing amount is investigated until the owner's outcome holds, and that an entry is added at the owner's word when no payment is it.
  - `resources.ts`: the guides of `reconcile_transactions` and `add_transactions` are also about these.
  - `README.md`: the rows of both tools; step 25 in the list of steps with `bank.db.before-step-25`; the paragraph on older versions: one before step 25 leaves investigations as they are and does not stop a write because of them.
  - `docs/ARCHITECTURE.md`: the actions; a bullet "Investigations" with `ledger_investigations`, `investigations.ts` and `open-investigations.ts`, who asks `openInvestigations`, when one opens again, what a replacement and a deletion do; the confirmed addition with `ledger_distinct_payments` and `added`; step 25.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe investigations of a payment`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with what the task names; it is copied twice, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** both copies as the task says, and open each again with this branch: rows, investigations, history and totals.
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the four lines that the task names. Expected: the old build lists the rows without `investigation` and with the same totals; reopened, all is as before; after the old deletion the investigation is open without an entry. When something else differs from design, Risks, it is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off investigations`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
