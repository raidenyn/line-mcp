Planning: detailed

# Closing Balanced Statements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A bill can be closed only when every entry, payment and question is resolved and both sums are exact, a payment of another bill can be deferred without getting lost, and a closed bill opens again in the transaction that made it wrong.

**Architecture:** One pure judgement (`ledger/statement-closure.ts`) works on what a comparison reads. The comparison shows it, `close` obeys it, and `reviewClosed` runs it for each closed bill after every write that changed something. Deferrals live in one table (schema step 26) that only `ledger/statement-deferrals.ts` writes; the bill that must ask for a deferred payment is worked out at each read.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (SQL, codes, orders of refusals), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement in the delta, with its values.

## Global Constraints

- One additive schema step, 26; steps 1 to 25 are not edited. It changes no row, link, override or total.
- `ledger/statement-deferrals.ts` is the only writer of `ledger_statement_deferrals`; `ledger/statement-closing.ts` the only one of `closed_at`, `closed_as`, `reopened_at` and `reopened_for`.
- No tolerance, explanation, confirmation or argument passes a condition. No action opens a bill: `reopen` stays unknown.
- `close`, `defer`, `undefer` and the reopening change no amount, state, category, link or total of a transaction. `defer` and `undefer` raise its revision and write its history; the others do neither.
- Tools stay seventeen, error codes six, the operations of `adjust_transactions` ten; `reconcile_transactions` gets seventeen actions.
- `BANK_RECONCILIATION_WRITES=off` refuses the three actions with `writes_disabled` before any fetch; a stored key gets its answer; every read goes on, and a bill still opens again.
- Every query has `owner = ?` or works on an id that was read with it. Another owner's id is `not_found`. No reason, message text, amount or merchant is logged or repeated in a refusal.
- `closed_as` and the token hold no text of a message or a bill in the clear.
- Out of scope: closing without a call, deferring an entry or to a named bill, a filter for deferrals, any change of a report.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema and shape lists (`deferrals: []`, `closed_at` and `reopened` as `null`, `closure`, `resolved`); builders of `MatchInput`, `StatementRecord` or `LedgerTransaction` in a test; the helpers that take steps out of a ledger; the action list; the cases that say that `close` does not exist or that closing is left for later (named in 1.4 and 2.1); a case whose unassigned payment lies in the searched days but outside the period, which a comparison now lists.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Synthetic data only, no key in an example that looks like a secret. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. The key of a `close` is sent again after the bill was opened again: the answer is the stored one, and the bill stays open (1.5, "answers a repeated closing without closing again").
2. One write breaks two closed bills, such as a new unassigned alert on a day that both search: both open, each with its own reasons (1.5, "opens every bill that one write breaks").
3. The bill that a deferred payment was on is deleted, and the bill after it is closed: that one lists the payment now and opens in the write of the deletion (1.5, "passes a deferred payment on when its bill is deleted").
4. A rate arrives late for a deferred or hidden payment of a closed bill: its value changes, nothing that the bill rests on does, and the bill stays closed (1.5, "keeps a bill closed when a resolved payment gets its value").
5. More than 100 payments are open: `count` is the full number, `items` the first 100 (1.4, "names at most 100 items of a code").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 reads show closures and deferrals, which only tests write.
- After 1.2 a comparison says whether a bill is closable, and no tool closes it. A payment that is on another bill has no way out but to be linked, hidden or marked.
- After 1.3 deferrals are complete but for their end by another cause: a changed payment keeps its deferral.
- After 1.4 a bill can be closed, and only a version put in force opens it, without reasons. This state must not be released.
- After 1.5 the ledger and tools are complete; 1.6 adds proofs only.
- From 1.4 to 2.1 the skill still says that a bill cannot be closed, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store closures and deferrals and show them

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-deferrals.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{schema,statement-store,statement-comparison,ledger-store}.ts`, `src/tools/transaction-row.ts`, `docs/guide/tools/{reconcile_transactions,list_transactions}.md`
- Test: `src/ledger/{ledger-store,backup}.test.ts`, `src/contracts.test.ts`, `src/tools/{list-transactions,reconcile-transactions}.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces, in `ledger/statement-deferrals.ts`:

```ts
export type DeferredTo = 'next_bill' | 'elsewhere';
/** One element of `deferrals` of a row. */
export interface DeferralRecord { statement_id: string; to: DeferredTo; reason: string; deferred_at: number }
type Sql = (text: string) => Database.Statement; // the `Prepared` of overrides.ts
/** The deferrals of these rows, by transaction, in the order of deferring. */
export function deferralsOf(sql: Sql, owner: string, ids: readonly string[]): Map<string, DeferralRecord[]>;
```

- Produces: `LedgerTransaction.deferrals: DeferralRecord[]`; in `StatementRecord` `closed_at: number | null` and `reopened: { reasons: string[]; at: number } | null`, both also in `statement` of a comparison.

- [ ] **Step 1: Write the tests of the schema.** 26 at the end of every step list. "adds step 26 to a ledger at step 25 and changes no row" in `ledger-store.test.ts`: the rows that the scenario "Database at step 25" names; the four columns are `NULL`, the table is empty, both indexes exist. The table refuses another `kind` and a second deferral of one pair; `closed_as` without `closed_at` and `reopened_for` without `reopened_at` are refused, and the reverse. Deleting a statement with `foreign_keys = ON` deletes its deferrals. "copies a ledger of step 25 as before-step-26" in `backup.test.ts`. `contracts.test.ts`: the columns; `deferrals: []` in the row after `investigation`; both fields in a statement.
- [ ] **Step 2: Change the helpers** of `ledger-rollback.test.ts`: a new `WITHOUT_STEP_26` drops the two indexes, the table and the four columns and deletes the step (in SQLite a column goes only after the index that uses it, and `reopened_for` and `closed_as`, whose `CHECK` names the other column, before that one); `WITHOUT_STEP_25` begins with it. The names `removeSteps…To25` become `…To26`.
- [ ] **Step 3: Write the tests of the reads**, with values set by SQL: the scenario "Three states" of Closed statement in the reads, through `list`, `get`, `compare` and a reopened store; a statement whose state an older build set to `open` while `closed_at` is still there shows `closed_at: null`. `list-transactions.test.ts`: a row with two deferrals in the order of `deferred_at`, and the rows of another owner without them.
- [ ] **Step 4: Run them**: step 26 is missing.
- [ ] **Step 5: Implement** by design 1 and 10. `STATEMENT_ROWS` reads the four columns, and `record` shows `closed_at` only while `state = 'reconciled'`. `deferralsOf` orders by `deferred_at, statement` and is read in `listTransactions` beside `investigationsOf`; `toRow` puts `deferrals` after `investigation`.
- [ ] **Step 6: Write the guides**: the three states of a statement with both fields, and `deferrals`.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): keep closings of statements and deferred payments`.

## Task 1.2: Judge a statement in a comparison

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-closure.ts`, `src/ledger/statement-closure.test.ts`, `src/tools/statement-closure.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-match,statement-comparison}.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: `src/ledger/statement-match.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Produces, in `ledger/statement-closure.ts`, beside `ClosureCode`, `Named` and `Finding` of design 4:

```ts
type ClosingRow = Pick<RowFacts, 'id' | 'hidden' | 'duplicate_of' | 'origin' | 'base_amount' | 'evidence_changed' | 'correction'
  | 'linked_entry' | 'late'>;
export interface ClosureFacts {
  /** Of the statement and its source: `draft` to `deferred_read`, those that hold. */
  held: ReadonlySet<ClosureCode>;
  /** The posted entries in the order of saving, each with the transaction of its active link. */
  posted: ReadonlyArray<{ entry_id: string; billed: number; row: ClosingRow | null }>;
  /** The transactions without an entry, in the order of the comparison. */
  left: ReadonlyArray<{ row: ClosingRow; deferred: boolean }>;
  /** The origins of the rows of `late` of the linked ones, and which of all these alerts the owner has checked. */
  origins: ReadonlyMap<string, RowFacts['origin']>;
  checked: ReadonlySet<string>;
  /** The open investigations, and the entries of the version in force, informational ones too. */
  open: OpenInvestigations;
  entries: ReadonlySet<string>;
  checks: { extracted: readonly Check[]; linked: readonly Check[] };
}
export function judge(facts: ClosureFacts): Finding[];
/** Whether no finding names the entry, or the transaction of an item without one. */
export function resolvedBy(findings: readonly Finding[]): (item: Named) => boolean;
```

- Produces: `MatchInput.window?: Days | null` and `MatchInput.kept?: ReadonlySet<string>`; `Comparison.findings: Finding[]`; `ComparisonItem.resolved: boolean`; `closure: { closable: boolean; unresolved: Array<{ code: ClosureCode; count: number | null }> }` in the head after `arithmetic`.

- [ ] **Step 1: Write `statement-closure.test.ts`** with a builder of facts for which `judge` gives `[]`: an `it.each` with each code alone, its items and its place in the order; a row left over that is linked to another statement gives nothing, whatever it has; hidden, marked and deferred ones give no `transaction_open` but keep `evidence_changed`, `correction_pending` and `under_investigation`; one investigation of an entry and its linked row counts once, with both ids; an investigation of an entry alone has `transaction_id: null`; `possible_double` with the alert as the linked side and as the late one, checked and not, and none for two rows of the same side; the difference of one section with a correct whole; an `expected_closing_balance` of `null`.
- [ ] **Step 2: Write the tests of the rows** in `statement-match.test.ts`: without the two fields the result is as before; an unassigned row of `window` outside the period is left over, one of a card of the bill is not; a row of `kept` is left over on any day and card, and not when an entry names it.
- [ ] **Step 3: Write `tools/statement-closure.test.ts`** through `compare`: the scenarios of the seven requirements that the task names, but for deferred payments. "Each alone" is an `it.each` that sets the failed and due messages by SQL. "Payment that lost its link": both ways, a late alert that took the entry and a replacement. The token changes when a condition of the source changes. `contracts.test.ts`: `closure` and `resolved` in their places.
- [ ] **Step 4: Run them**: `closure` is undefined.
- [ ] **Step 5: Implement** by design 2, 3 and 4.
  - `leftRows` takes a row when `within(row.date, days)` or `lateForLinked` holds and a section could hold it, or it has no account and lies in `window`, or it is in `kept`; the test of each row is a function of its own.
  - `gather` reads the lost payments before the rows: matches with `added = 1` to an entry of any version of the statement whose transaction is not hidden, not marked and has no `active` match. `ROWS` gets `OR t.id IN (SELECT value FROM json_each(@kept))`.
  - `failed_read` and `deferred_read` of the closure come from `read.messages`: those with a day in `window` or of a linked or left transaction. `unread_messages` compares `unreadSince` with `endOf` the last day of `window`; without a window it holds as soon as something is unread.
  - One query gives `origin` and `state = 'checked'` of the linked rows and their `late` ids, with `owner = ?`.
  - `work` builds the head without `closure`, then judges, then adds it: the arithmetic is worked out once.
- [ ] **Step 6: Write the guide**: `closure`, `resolved`, the rows that are asked for on other days, and the table of the nineteen codes with what each means and the way out. `staged_version` and the codes of the fetch say that they pass once the version is decided or the chat is read.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): show what keeps a statement from being closed`.

## Task 1.3: Defer a payment and take it back

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-deferrals.test.ts`, `src/tools/deferred-payments.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-deferrals,statement-comparison,statement-match,statement-store,adjustments}.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/{reconcile_transactions,list_transactions}.md`
- Test: `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`

**Interfaces**

- Consumes: `ClosureFacts.left[].deferred`, `MatchInput.kept`, `deferralsOf`.
- Produces, in `ledger/statement-deferrals.ts`; `relationOf` of `statement-match.ts` is exported and takes `Pick<RowFacts, 'account' | 'card'>`:

```ts
export const DEFERRING = 'Deferring payments';
export interface CoveredBill { statement_id: string; cards: ReadonlyArray<string | null>; from: string; to: string }
/** The bill that a payment deferred by `deferring` is on. `bills` have a known period and are in the order of saving. */
export function nextCovered(
  account: string, bills: readonly CoveredBill[], deferring: string, row: Pick<RowFacts, 'account' | 'card'>,
): string | null;
/** The payments that this statement deferred, by id. */
export function ownDeferrals(sql: Sql, statementId: string): Map<string, DeferredTo>;
/** The payments that other statements of its account deferred to this one. */
export function deferredTo(sql: Sql, owner: string, statementId: string): Set<string>;
export interface DeferredPayment { transaction_id: string; expected_revision: number }
export interface Deferring { statementId: string; comparisonToken: string; transactions: DeferredPayment[]; reason: string }
export class StatementDeferrals {
  defer(owner: string, request: Deferring & { to: DeferredTo }, keys: WriteKeys):
    { statement_id: string; deferred: Array<{ transaction_id: string; revision: number; to: DeferredTo; deferred_at: number }> };
  undefer(owner: string, request: Deferring, keys: WriteKeys):
    { statement_id: string; undeferred: Array<{ transaction_id: string; revision: number }> };
  /** Ends each deferral whose payment shows other facts than when it was deferred, or is linked on the deferring statement. */
  endChanged(owner: string): void;
}
```

- Produces: `AdjustmentValues.deferred?: boolean`, `.statement_id?: string`, `.to?: DeferredTo`; `StatementStore.deferrals`; `BARE_FACTS`, one SQL text for the facts of design 7.

- [ ] **Step 1: Write `statement-deferrals.test.ts`.** `nextCovered`: the earliest last day, then the earliest first day, then the first saved; a bill with the same last day as the deferring one is not next; an account-wide section holds a card of the account; a bill of another card is passed over; none gives `null`; a deferring bill that is not among `bills` gives `null`. The facts, on a ledger with rows made by SQL, each followed by `endChanged`: a changed amount, currency, day, direction, account or card ends the deferral; a link on another statement, a settlement, an adoption, a deletion of that statement and a hidden mark do not; a link on the deferring one does; `assign` ends it and `revert` of an earlier `assign` too; the deferrals of another owner stay.
- [ ] **Step 2: Write `deferred-payments.test.ts`** through the tools: the scenarios of the requirements that the task names but for closed bills, where "can be closed" is `closable: true` here. An `it.each` over the refusals in their order, each with what design 7 adds to it and with `everything()` as before; two payments of which the second is refused store nothing. `state.asked` stays empty for both actions. A deferred, unchecked late alert gives `possible_double` only; an assigned and deferred alert whose message then names another card gives `evidence_changed` and keeps its deferral. The totals of the month and the `gaps` are as before. A deletion of the deferring bill ends its deferrals and changes no revision of these payments.
- [ ] **Step 3: Write the others.** `reconcile-transactions.test.ts`: `defer` and `undefer` in the action list, the invalid arguments with their fields (`transactions[1].transaction_id` for one named twice). `contracts.test.ts`: both answers, the history of both.
- [ ] **Step 4: Run them**: `defer` is unknown.
- [ ] **Step 5: Implement** by design 3, 7, 8 and 11.
  - The refusals read the item of the comparison that `requireCurrent` answered: a row left over is an item without an entry; a row that only an entry names gives the `result` and `reasons` of that item.
  - `BARE_FACTS` takes the ids as `json_each(@ids)`; `defer` stores what it gives and `endChanged` compares with `IS NOT`.
  - `gather` adds `deferredTo` to `kept` and keeps both maps in `Read`; the step for the reasons runs before `markInvestigated`. `Read` for `settlingBlocks`, `addingBlocks` and `settleCodes` is the same.
  - In the tool both actions go arguments, `replayed`, `requireReconciliationWrites(DEFERRING)`, write, without a fetch. `transactions` is parsed as `parseLinks` does it.
- [ ] **Step 6: Write the texts.** The description of the tool: `defer` only at the owner's word. `reconcile_transactions.md`: both actions, `to`, the refusals, which bill asks for the payment next, `deferred` and `deferred_here`, that the payment stays counted. `list_transactions.md`: `defer` and `undefer` in the history.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): defer a payment that is on another bill`.

## Task 1.4: Close a statement

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-closing.ts`, `src/tools/closed-statements.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-closure,statement-comparison,statement-store}.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/reconcile_transactions.md`; `tests/smoke/statement-reconciliation.test.ts`
- Test: `src/ledger/statement-closure.test.ts`, `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/statement-closure.ts
/** What a statement was closed as: `closed_as`. */
export interface ClosedAs { version: string; coverage: string; linked: string; deferred: string[] }
/** The list of design 6 for each linked row; `coverage` is canonical JSON. */
export interface BasisFacts { version: string; coverage: unknown; linked: ReadonlyArray<ReadonlyArray<string | number | null>>; deferred: Iterable<string> }
export function basisOf(facts: BasisFacts): ClosedAs;
// ledger/statement-comparison.ts
export interface Standing { findings: Finding[]; basis: ClosedAs }
// `Comparison.findings` becomes `Comparison.standing: Standing`
// ledger/statement-closing.ts
export const CLOSING = 'Closing statements';
export interface Closed { statement_id: string; state: 'reconciled'; closed_at: number; revision: number }
export class StatementClosing {
  close(owner: string, request: { statementId: string; comparisonToken: string; expectedRevision: number }, keys: WriteKeys): Closed;
}
```

- [ ] **Step 1: Write `closed-statements.test.ts`**: the scenarios of Closing a statement, Refused closings, Closed statement in the other actions but for "Version in force", Retried closing, and Interrupted work on a statement for a closing. A helper `closedBill()` in `tools/settlement-test-support.ts` makes a bill of one linked alert, compares and closes it, for this and the next tasks. The refusals in their order, two holding at once give the earlier one. `overlap` has its `statement_ids`. "names at most 100 items of a code" (Review Focus 5), on alerts stored by SQL.
- [ ] **Step 2: Write the others.** `statement-closure.test.ts`: `basisOf` is the same for another order of the rows and for another order of the deferred ids, and holds no text. `reconcile-transactions.test.ts`: seventeen actions; `it.each(['close', 'reopen'])` becomes a case for `reopen` alone; the invalid arguments of `close`, with `owner_confirmed` and `reason`. `contracts.test.ts`: the answer of `close` and `not_closable`.
- [ ] **Step 3: Change the smoke case** "scenario 3: offers no closure" to "scenario 3: offers no action that opens a bill": it keeps `settle`, `reopen` and the loop over `investigate`, and its pattern becomes `/\breopen\b/i`.
- [ ] **Step 4: Run them**: `close` is unknown.
- [ ] **Step 5: Implement** by design 5, 6, 10 and 11.
  - `close` calls `requireCurrent` after the revision was compared, and stores `standing.basis` of that comparison in one `UPDATE` with `owner = ?`.
  - The basis uses the rows as `Read` has them; its coverage is made by the function that an overlap review uses, exported when it is private.
  - Search for each comparison of a state with `'open'` in `src/ledger` and `src/tools`: design 10 expects none beside `'draft'`; one that is found is widened with a test. The message of `statement_open` says "open or closed".
  - Descriptions name `reconciled` as "closed".
- [ ] **Step 6: Write the guide**: `close`, its refusals, what a closed bill still allows, that closing changes no figure.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): close a statement that is resolved and exact`.

## Task 1.5: Open it again

**Files:**
- Create: `packages/bank-mcp/src/tools/reopened-statements.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-closure,statement-comparison,statement-closing,ledger-store}.ts`, `docs/guide/tools/{reconcile_transactions,adjust_transactions,add_transactions}.md`
- Test: `src/ledger/statement-closure.test.ts`

**Interfaces**

- Consumes: `Standing`, `ClosedAs`, `StatementDeferrals.endChanged`.
- Produces:

```ts
// ledger/statement-closure.ts
export type ChangeReason = 'version_changed' | 'coverage_changed' | 'linked_row_changed' | 'deferral_ended';
export function changedSince(basis: ClosedAs, now: ClosedAs): ChangeReason[];
/** The reasons to open a closed statement: what changed, then the codes that reopening does not leave aside. */
export function reasonsToOpen(basis: ClosedAs, now: Standing): Array<ChangeReason | ClosureCode>;
// ledger/statement-comparison.ts: reads and judges, without items and token
standing(owner: string, statementId: string): Standing;
// ledger/statement-closing.ts
reviewClosed(owner: string): void;
```

  `Standing` moves to `statement-closure.ts`, so that this module does not import the comparison.

- [ ] **Step 1: Write the tests of `changedSince` and `reasonsToOpen`**: each reason alone and all in their order; another version hides `linked_row_changed`; a deferral that was added is no change; each of the six codes left aside gives no reason alone and none beside another.
- [ ] **Step 2: Write `reopened-statements.test.ts`, what opens.** One `it.each` over the causes of the scenarios Messages, Steps of the owner, and Records and other bills, each on `closedBill()` with what it needs, with the expected reasons, `closed_at: null`, a revision higher by one, and the revision that the answer of the write gave for its transaction. The scenarios Cause goes away, Conditions still hold, Version in force (owner and automatic), Closed next bill, Linked on the next bill, Three bills with closings, Taken back, and those of End of a deferral on a closed bill.
- [ ] **Step 3: Write what does not**: an `it.each` over What leaves a closed statement closed, each also with the revision unchanged; a staged version in a case of its own, where the revision is the one that `stage` and then `discard` answered; Two closed bills with another owner of the same chat.
- [ ] **Step 4: Write the edges**: Review Focus 1 to 4 by their names. "judges nothing in a refresh that brings nothing", by a spy on `comparison.standing`, with twelve closed bills, stored rates and a message that fails on each read; the same for a write that changes nothing. "stores nothing when the judgement fails": the spy throws inside a `hide`; `everything()` is as before, and the key sent again without the spy does the work. "opens at the start what was changed beside it": SQL on the closed store unlinks a payment, `open()` shows the bill `open`; the same for a deferral of an owner without a closed bill.
- [ ] **Step 5: Run them**: a closed bill stays `reconciled`.
- [ ] **Step 6: Implement** by design 6, 7 and 9.
  - `standing` and `work` share one private method that reads, matches, marks and judges; `work` adds items, head and token.
  - `LedgerStore` gets one private `changes(): number` (`SELECT total_changes()`) and `closures: boolean`, true when the ledger has step 26. In `write()` the count is taken after the replay and compared after `work()`; `reviewClosed` runs before `record`.
  - In `publishRefresh` one local flag is raised by comparing the count around the loop of late values and around each outcome whose `result` is not `'failed'`; `reviewClosed` runs before `markFound`'s answer is returned, in the same transaction.
  - At the opening, after `upgrade`, for each owner of `SELECT owner FROM ledger_statements WHERE closed_at IS NOT NULL UNION SELECT owner FROM ledger_statement_deferrals`, each in a transaction of its own.
  - `reviewClosed` raises the revision only while the state is `reconciled`; `updated_at` is set with it.
- [ ] **Step 7: Write the guides.** `reconcile_transactions.md`: when a bill opens again, the four reasons beside the codes, what leaves it closed, when a deferral ends by itself. `adjust_transactions.md`: which operations open a bill and end a deferral. `add_transactions.md`: a payment added in the period of a closed bill opens it, and one that lost its link keeps its bill open.
- [ ] **Step 8: Run Verify.** All pass.
- [ ] **Step 9: Commit** `feat(bank-mcp): open a closed statement when something changes`.

## Task 1.6: Prove the edges

**Files:** test `packages/server/src/{ledger-rollback,ledger-isolation}.test.ts`, `packages/bank-mcp/src/tools/closed-statements.test.ts`

- [ ] **Step 1: The upgrade** (`ledger-rollback.test.ts`), beside "upgrades a ledger of before investigations …": `investigatedLedger`, taken back by a helper `removeStep26`. Opened again: `before-step-26` exists; rows but for `deferrals`, links, investigations, history and totals are as before; every statement has both fields as `null`.
- [ ] **Step 2: The round trip**: the scenarios Round trip and Changed by the previous version of Closures and the version before. What the previous version does to the bank file is SQL here, as for investigations: its unlink sets the match to `rejected`, takes the values of the link off the row and raises both revisions; its correction writes the corrected columns.
- [ ] **Step 3: The guard**: `restart(false)`: the three actions are `writes_disabled`, a repeated `close` gives its answer, and the reads are as before. The closed bill of this ledger has an alert of its period marked as a duplicate: taking the mark off by `classify_transactions`, which stays allowed while `restore` is refused, opens the bill with `transaction_open`. The scenario "Alert with the guard off" itself is in `closed-statements.test.ts`: `close()`, `open({ reconciliationWrites: false })`, `state.asked` emptied, the three actions leave it empty, then a new alert opens the bill.
- [ ] **Step 4: The other owner** (`ledger-isolation.test.ts`): the scenario Other owner with `'close'`, `'defer'` and `'undefer'`; owner B's own statement with A's transaction is `not_found` too.
- [ ] **Step 5: Keys and logs** (`closed-statements.test.ts`): the three actions repeated with their key give the stored answer and one history entry, and with other arguments `conflict`; `process.stderr.write`, spied on as in `hidden-alerts.test.ts`, gets no merchant, amount or reason, also of a refusal, a reopening and a card number in `reason`.
- [ ] **Step 6: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 7: Commit** `test(bank-mcp): prove closures across upgrades, owners and the guard`.

## Task 2.1: The skill

**Files:** modify `packages/bank-mcp/docs/skills/save-statement.md`, and `index.md` beside it when its row says what this changes; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.**
  - "runs the calls that defer a payment, close the bill and take the deferral back": on `chatLedger` with a bill that leaves one alert over, the calls under "Leave a payment to another bill" and "Close the bill" in the order `defer`, `compare`, `close`, `undefer`; afterwards the bill is `open` with `deferral_ended`.
  - "runs the calls of save-statement in their order": the two headings go to its list `apart`. `placeholders()` gets a value for each new placeholder.
  - The words: the report no longer matches `/left for later/` and no longer says that `open` is the last state; it asks for `closure`, each code with its number, and each deferred payment. The cases of the report and "tells the agent when to correct a payment …" that ask for a closing left for later ask for this instead. The section on closing: `closable`, without asking, `stale_comparison`, `not_closable`, changes no figure; it names all nineteen codes, checked against the codes that the guide lists. The section on deferring: asks before each, `next_bill`, `elsewhere`, stays counted, `undefer`. "Go on later": `reopened`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the sections are missing.
- [ ] **Step 3: Write `save-statement`** by the delta of `agent-skills` and design 11. `### Leave a payment to another bill` stands after "Hide an alert that is no payment" with the calls of `defer` and `undefer`, and with the message that was sent a day late: `correct` of its day or the earlier bill, never `elsewhere`. `## Close the bill` stands before "Report what is left" with the call of `close` and the table of the codes. The two last paragraphs of "Report what is left" go; "Never say that a statement is closed" stays for a bill that `close` has not closed. "Order of work" gets the step. "Go on later" and "Compare" say what to do with `reopened`, `deferred_here` and a `near_cutoff` on no entry.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): teach the skill to close a bill and defer a payment`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Write** "scenario 3: closes a balanced bill" after "scenario 3: investigates a differing amount", on a month that no other bill of the file covers and the days around which no other case uses, with three payments added by hand to the card: one that the bill has, one that is hidden, one of the last day. `compare` says `transaction_open` with 1; `defer` it to the next bill; link; `compare` is `closable`; `close`; after `stop()` and `start()` `list` has `reconciled` with the same `closed_at`; `restore` the hidden payment: the bill is `open` with `reopened.reasons` `['transaction_open']`; hide it again, compare, close. It deletes its bill and hides its payments at the end, so that later cases find what they expect.
- [ ] **Step 2: Run Verify.** It passes at once when 1.1 to 1.5 are right; a failure is a defect of theirs.
- [ ] **Step 3: Commit** `test: close a balanced bill on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews: a bill is closed when everything is resolved and exact, opens again by itself, and a payment can be left to another bill.
  - `resources.ts`: the guide of `reconcile_transactions` is also about these.
  - `README.md`: the row of the tool; the three actions in the row and paragraph of `BANK_RECONCILIATION_WRITES`; step 26 with `bank.db.before-step-26`; an older version shows `reconciled` after a change of its own until this one starts again.
  - `docs/ARCHITECTURE.md`: the actions; a bullet "Closures" with the three modules, `closed_as`, `reviewClosed` with its three places, and the rule that everything a closed bill rests on is written in `write()` or `publishRefresh()`; the deferrals with the next covered bill; step 26.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe the closing of statements`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with what the task names; it is copied twice, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** both copies as the task says, and open each again with this branch: statements, rows, deferrals, history and totals.
- [ ] **Step 3: Measure** with a script in the scratch folder on a synthetic ledger of 24 closed bills of 100 entries: the median of ten `hide` and `restore` writes, and of twenty refreshes that bring nothing. Expected: about a third of a second and a few milliseconds. A write of more than one second is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Write** the section `### Older build` of `handoff.md` with the old commit and the six lines that the task names. A result other than the task expects is a defect: fix it with a test in the task that owns it.
- [ ] **Step 5: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the closing of statements`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
