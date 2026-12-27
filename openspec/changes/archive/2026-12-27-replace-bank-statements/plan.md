Planning: detailed

# Replacement of Bank Statements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner puts a corrected bill in the place of a saved one, sees and decides what happens to every link that changes, and every purchase stays counted once, whatever is retried or interrupted.

**Architecture:** A staged version is one more row of `ledger_statement_versions` that `ledger_statements.staged_version` points to, so every reader goes on with `current_version`. A pure module says which entries of two versions are the same; `ledger/statement-replacement.ts` makes the review and its token from that, and switches version and links in one `write()`. Confirmed overlaps are a table of their own, compared at each read. Informational entries never enter the matcher.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, refusal orders, shapes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 19; steps 1 to 18 are not edited. The new table has an `owner` column.
- The version in force stays in force until the confirming `activate`. That call writes all or nothing. No path adds, deletes or hides a transaction.
- Nothing is decided for the owner: a link moves or ends only by a decision. No entries are paired by their order but inside a group with the same number in both versions.
- `save` never replaces an open statement. The names `add` and `replace` stay invalid actions.
- `BANK_RECONCILIATION_WRITES=off` refuses `stage`, `discard`, `confirm_overlap` and both calls of `activate`; every read goes on.
- Every write takes an `idempotency_key`; `LedgerStore.write` stores the answer. A stored answer comes before every other check and before a fetch.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one, without repeating a sent id. No reason, description, amount or merchant is logged.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler, before a fetch, and answered with `invalid_argument` and `details.field`. The number of tools stays seventeen.
- Fields that only some records have (`staged`, `reviewed`, `informational`) are left out elsewhere, so that existing answers and content hashes stay as they are.
- Out of scope: automatic versions, settlements, investigation, closure, the guided review conversation (m1/8).
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; lists of tables and actions; `replacement: null` in exact answers of `preview`; the row builder and entry builder of a test when a type gets a field; the helper that takes steps out of a ledger; the order of calls of the skill; a sentence of a guide, description or refusal that a test quotes and this change makes false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score, so `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only, no live credentials. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. The largest switch, 500 links of which half move, beside 5,000 transactions, is reviewed and confirmed within 5 seconds each, by the faster of two runs (1.6, "switches the longest bill quickly").
2. Two payments swap their entries in one call, so that each new pair would meet an old link: both moves are stored (1.6, "swaps two links").
3. A statement goes A → B → A: the second switch keeps or moves the links again, an unlink after it still gives back what was there before the first link, and every old `link_id` is stale (1.6, "goes back to the first bill").
4. A statement with a staged version, a reference and a confirmed overlap is deleted: no row of it is left, and the other statement is free (1.4, "deletes a statement with a reference"; 1.3, "leaves no confirmation of a deleted statement").
5. The linked payment was hidden, or got a pending correction, after it was linked: an unchanged entry keeps its link, a changed one can only be dropped until that is settled, and the refusal says why (1.6, "moves no payment that is hidden or in question").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 1.7 → 2.1 → 2.2 → 3.1. 1.2 needs nothing of 1.1; 1.4 uses `candidateByAmount` of 1.2; 1.5 needs all before it.

- After 1.1 a bill can be staged, read and discarded. Nothing can activate it, and the guide says that the version in force stays.
- After 1.2 an adjustment on a second bill can be added.
- After 1.3 a confirmed overlap blocks nothing.
- After 1.4 informational lines and references work.
- After 1.5 and 1.6 the ledger can switch; no tool offers it.
- After 1.7 the tool is complete. `pnpm run verify` passes from here on.
- Skill, overviews, `README.md` and `docs/ARCHITECTURE.md` follow in 2.1 and 2.2.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Schema step and staging

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{schema,statement-store}.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/reconcile_transactions.md`
- Create: `src/ledger/statement-staging.test.ts`, `src/tools/active-versions.test.ts`
- Test: `src/ledger/{ledger-store,backup}.test.ts`, `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Consumes: `StatementStore.plan`, `writeVersion`, `tokenOf`, `stale`, `statementExists`.
- Produces:

```ts
// ledger/statement-store.ts
export interface StagedVersion { version_id: string; version: number; state: string; problems: Array<Problem['code']>; created_at: number }
export interface StageTarget { statementId: string; expectedRevision: number; validationToken: string }
export interface StagedStatement { statement_id: string; revision: number; reused: boolean; staged: StagedVersion; overlaps: string[] }
export const REPLACING = 'Replacing statements';                       // for requireWrites
interface StatementPreview { /* and */ replacement: { save_as: 'staged' | 'unchanged'; validation_token: string } | null }
interface StatementRecord { /* and */ staged?: StagedVersion }
class StatementStore {
  stage(owner: string, statement: Statement, target: StageTarget, keys: WriteKeys): StagedStatement;
  discard(owner: string, target: { statementId: string; versionId: string; expectedRevision: number }, keys: WriteKeys): { statement_id: string; discarded: string; revision: number };
}
// private: StatementRow gets staged_version: number | null
```

- [ ] **Step 1: Write the tests of the schema**: 19 at the end of every step list; "adds step 19 to a ledger at step 18 and changes no row", by the scenario Database at step 18; "copies a ledger of step 18 as before-step-19"; `ledger_statement_overlap_reviews` in the tables of `contracts.test.ts`; the rollback helper becomes `removeSteps14To19` and drops the new table first (the new index goes with its table).
- [ ] **Step 2: Write `statement-staging.test.ts`** on the setup of `statement-links.test.ts`.
  - "stages beside the version in force": the scenarios of Staging a changed statement, Preview of a changed open statement and Answer of staging; `current()` returns the same before and after but for the revision.
  - "refuses in order": the scenarios of Refusals of staging and Identity of a staged version but the switch in Corrected statement date, which is 1.6; one case for each neighbouring pair of the order in the design that can hold together, and the first is answered.
  - "discards": the scenarios of Staged version of a statement but `activate`, which is 1.7; staging after a discard gets the next free number; a deletion counts and removes all versions.
  - "keeps the numbers of a draft": a draft saved twice has the versions 1 and 2 as before.
- [ ] **Step 3: Write "active version scenario 1: staging"** in `active-versions.test.ts` on `statement-test-support.ts`: a bill with a linked, an added and an absent entry is staged with another amount; `compare` has the same items as before; the absent entry is added and another one linked meanwhile; `get` with both `version_id`s.
- [ ] **Step 4: Run them**: they fail on the missing table and actions.
- [ ] **Step 5: Implement** by design § Schema step 19 and Staging. `plan()` gets the hash of the staged version for `replacement`; `tokenOf` gets its first element as an argument. The next number is `SELECT MAX(version) + 1`. `ACTIONS` gets `stage` and `discard` at the end; the description says "stage", "discard" and that an open statement is replaced only that way; `statement_open` names both ways and keeps the word "delete".
- [ ] **Step 6: Write the guide**: `replacement` under "Preview"; a section "## Replacing an open statement" with `stage`, `discard`, one example each, and that the version in force stays in force; the refusals under "Errors". The sentence that an open statement is never replaced goes.
- [ ] **Step 7: Run** the Verify command of 1.1 and `./verify`. All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): stage a changed version of an open statement`.

## Task 1.2: Transactions that another decision holds

**Files:** modify `src/ledger/statement-match.ts`, `docs/guide/tools/reconcile_transactions.md`; test `src/ledger/statement-match.test.ts`, `src/tools/active-versions.test.ts`

**Interfaces**

- Produces, used by 1.4: `candidateByAmount(entry: EntryFacts, facts: Facts, baseAmount: number | null): boolean`, exported, pure.

- [ ] **Step 1: Write the tests.** `statement-match.test.ts`, "takes a transaction that another decision holds by its amount", a table of the row, the entry and the result:

| Row | Entry | Result |
|---|---|---|
| 3,485.00 THB, linked elsewhere | 10.00 THB, same merchant and day | `statement_only` |
| 100.00 USD, base 3,485.00, linked elsewhere | 10.00 THB, same merchant and day | `statement_only` |
| 100.00 USD, no base amount, linked elsewhere | 10.00 THB, same day | `prior_decision` |
| 3,485.00 THB, linked elsewhere | 3,485.00 THB, four days later | `prior_decision` |
| 3,485.00 THB, linked elsewhere | 3,400.00 THB, same day | `prior_decision` |
| marked as a duplicate of a row linked elsewhere, 3,485.00 | 10.00, same merchant and day | `statement_only` |
| hidden, `statement`, 1,050.00, card A | 1,000.00, card A, same merchant and day | `statement_only` |
| hidden, `statement`, 1,050.00, card A | 1,050.00, card A | `prior_decision`, `hidden` |
| hidden, `statement`, 1,050.00, account without a card | 1,050.00, card A | `statement_only` |
| hidden, `statement`, 1,050.00, card A, linked elsewhere | 1,000.00, card A, same merchant and day | `statement_only` |
| hidden, `manual`, 1,050.00 | 1,000.00, same merchant and day | `prior_decision`, as before |
| not linked, 3,485.00 | 10.00, same merchant and day | `amount_difference`, as before |

  `active-versions.test.ts`, "active version scenario 3: an adjustment on the next bill": the scenario Adjustment posted by a later bill through the tools with two bills that do not overlap; totals are 3,495.00, and each posting has the link of its own bill.
- [ ] **Step 2: Run them**: the rows with `statement_only` fail.
- [ ] **Step 3: Implement** by design § Which transactions stand in the way. `candidate` picks the rule by the row, the first that fits: the one for a hidden addition, also when it is linked; `heldElsewhere(state, row)` (linked elsewhere, or a duplicate of such a one); else `isCandidate`. The proposed facts of a correction use the same rule.
- [ ] **Step 4: Write the guide**: under "Reasons", when `linked_elsewhere` and `hidden` hold, and that another amount is a posting of its own.
- [ ] **Step 5: Run** the Verify command of 1.2 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): keep a posted adjustment apart from its purchase`.

## Task 1.3: Confirmed overlaps

**Files:**
- Create in `src/ledger/`: `statement-overlaps.ts`, `statement-overlaps.test.ts`
- Modify: `src/ledger/{statement-store,statement-comparison,statement-links}.ts`, `src/tools/reconcile-transactions.ts`, the guide; test `src/tools/active-versions.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/statement-overlaps.ts
export type Covered = { id: string; coverage: Coverage };
export class StatementOverlaps {
  /** Of `others`, the ids whose overlap with `own` is confirmed for the coverage both have now. */
  reviewed(owner: string, own: Covered, others: readonly Covered[]): Set<string>;
  store(owner: string, own: Covered, others: readonly Covered[], reason: string): void;   // inside a write
  confirm(owner: string, target: Target, call: { ids: readonly string[]; reason: string }, keys: WriteKeys): { statement_id: string; confirmed: string[]; automatic_actions: AutomaticActions };
}
// ledger/statement-store.ts
interface Overlap { /* and */ reviewed?: true }
interface CurrentStatement { coverage: Coverage; overlaps: Array<{ id: string; revision: number; reviewed: boolean; coverage: Coverage }> }   // coverage stays internal
class StatementStore { readonly overlapReviews: StatementOverlaps }
```

  `cards` of a coverage is sorted before it becomes text. `one` is the smaller id by string order; `store` swaps the coverages with it.

- [ ] **Step 1: Write `statement-overlaps.test.ts`**: the scenarios of Confirming an overlap; of Confirmed overlap by a draft whose period is saved anew, since a switch comes in 1.6; "comes back with the coverage": the period is changed and changed back → confirmed again; "frees each pair by itself": three statements that overlap, one confirmation → the first is still blocked by the third; "refuses an id that does not overlap": an own statement without an overlap, an unknown id, Bob's → `not_found` with `overlap_ids[0]`; a second confirmation takes the new reason; "leaves no confirmation of a deleted statement" by Review Focus 4; a `preview` of the same coverage has `reviewed: true` and is not blocked by `overlap`.
- [ ] **Step 2: Extend "active version scenario 1"** with the scenario Common day and an addition after it, on both bills.
- [ ] **Step 3: Run them**: they fail on the missing module and action.
- [ ] **Step 4: Implement** by design § Overlaps. `blockers` gets the number of overlaps that are not confirmed; `record`, `current`, `blockedBy` and `preview` ask `reviewed` once for each statement they show. The comparison token takes `[id, revision, reviewed]`. `requireUnblocked` in `statement-links.ts` says that two bills are confirmed with `confirm_overlap` and one saved twice is deleted. The tool parses `overlap_ids` with a function that 1.7 uses too: `parseOverlapIds(value: unknown): string[]`.
- [ ] **Step 5: Write the guide**: "### Two bills that overlap" with the example, `reviewed`, and when a confirmation ends.
- [ ] **Step 6: Run** the Verify command of 1.3 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): confirm that two overlapping statements are two bills`.

## Task 1.4: Informational entries

**Files:**
- Modify in `src/ledger/`: `statements.ts`, `statement-store.ts`, `statement-match.ts`, `statement-comparison.ts`, `statement-links.ts`, `statement-additions.ts` when a type asks for it; `src/tools/reconcile-transactions.ts`; the guides `reconcile_transactions.md`, `add_transactions.md`
- Create: `src/ledger/statement-references.test.ts`; test `src/ledger/statements.test.ts`, `src/tools/active-versions.test.ts`

**Interfaces**

- Consumes: `candidateByAmount`.
- Produces:

```ts
// ledger/statements.ts
interface StatementEntry { /* and */ informational?: true }
// ledger/statement-store.ts
interface StatementEntryRecord { /* and */ informational?: true }
// ledger/statement-match.ts
export function referenceResults(account: string, entries: readonly EntryFacts[], rows: readonly RowFacts[], referred: ReadonlyMap<string, string>): EntryResult[];   // referred: entry id → transaction id
interface EntryFacts { /* and */ informational: boolean }
// ledger/statement-links.ts
export type MatchState = 'active' | 'reference';
export function writeMatch(host, owner: string, entry: string, id: string, replaced: Override | null, state?: MatchState): { link_id: string; revision: number };   // 'active' without it; a null `replaced` is stored as SQL NULL, not as the text null
```

- [ ] **Step 1: Write the tests.**
  - `statements.test.ts`: the scenarios of Sums of a statement with informational entries, and those named `Informational…` of Form of an entry and Problems that make a draft; no `posting_outside_period` for such an entry; `informational: 'yes'` → `invalid_argument` with its path; "keeps the hash of a bill without the field": the hash of one bill is a literal in the test, taken from the code before this task.
  - `statement-references.test.ts`: the scenarios of Comparison of an informational entry, Transactions that only an informational entry names and Reference of an informational entry but Reference at a switch, which is 1.6; `linked` arithmetic, `entries` and `counts` as the design says; an entry without a date names none; a USD line and an alert in baht with a near amount are named and can be referred to; `entry_linked` for a second reference; a stale `unlink`; `link` of a reference while an unconfirmed overlap blocks → `blocked`; "deletes a statement with a reference" by Review Focus 4, with `links` counting only links.
  - `active-versions.test.ts`, "active version scenario 3: a purchase on two bills": purchase on bill 1, restated as informational and adjusted by 10.00 on bill 2; reference, addition; totals have the purchase and the adjustment once each; `statement_links` of the purchase names bill 1 only.
- [ ] **Step 2: Run them**: they fail on the unknown field.
- [ ] **Step 3: Implement** by design § Informational entries. `partOf`, `incompleteDates` and `postingWarnings` skip such entries by one predicate `isPosted`. `work()` of the comparison gives `matchStatement` the posted entries, `referenceResults` the others, and puts both back into the order of saving; `links()` reads the states `active` and `reference`. In `link`, `transaction_linked` is skipped for an informational entry, and `apply` writes only the match. `unlink` accepts both states and touches the transaction only for `active`.
- [ ] **Step 4: Write the guides**: the field with an example, its result, the reference, that it is never added.
- [ ] **Step 5: Run** the Verify command of 1.4 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): keep lines that a bill only repeats`.

## Task 1.5: Correspondence and review

**Files:** create in `src/ledger/`: `statement-versions.ts`, `statement-versions.test.ts`, `statement-replacement.ts`, `statement-review.test.ts`; modify `statement-store.ts`

**Interfaces**

- Produces:

```ts
// ledger/statement-versions.ts
export interface VersionEntry { entry_id: string; key: string }
export interface Correspondence { partner: Map<string, string>; alike: Set<string>; removed: string[]; added: string[] }
export const entryKey: (entry: StatementEntryRecord) => string;
export function correspond(old: readonly VersionEntry[], next: readonly VersionEntry[]): Correspondence;
// ledger/statement-store.ts: a version with its entries, for a review
export interface VersionContent { version_id: string; statement: Statement; entries: StatementEntryRecord[]; state: string; problems: Array<Problem['code']> }
class StatementStore { readonly replacement: StatementReplacement; content(owner: string, accountId: string, versionId: string): VersionContent; staged(owner: string, statementId: string): { statement: StatementRecord; accountId: string; active: VersionContent; next: VersionContent; coverage: Coverage; overlaps: Array<{ shown: Overlap; revision: number; coverage: Coverage }> } }  // staged() throws not_found and nothing_staged
// ledger/statement-replacement.ts
export type ReviewReason = 'entry_changed' | 'entries_alike' | 'evidence_changed';
export interface ReviewedMatch { link_id: string; revision: number; kind: 'link' | 'reference'; entry_id: string; transaction_id: string; partner: string | null; reasons: ReviewReason[]; candidates: string[] }   // no reasons: kept
export interface Review { head: Record<string, unknown>; items: ReviewItem[]; token: string; blocked_by: Array<'draft'>; matches: ReviewedMatch[]; correspondence: Correspondence }
export class StatementReplacement { review(owner: string, statementId: string): Review; requireCurrent(owner: string, statementId: string, token: string): Review }   // stale_token
```

  `ReviewItem` is `Item` of the design. `head` has everything of the answer but `items`, `next_cursor`, `confirm_token` and the fetch fields.

- [ ] **Step 1: Write `statement-versions.test.ts`**, a table: the same entries in another order and on other pages; one more, one fewer; three equal and two equal; two equal on each of two cards and one card without; each field of the key changed alone → no partner; a posted and an informational entry that are else equal; both versions empty. For each case `partner.size`, `alike`, `removed`, `added`; "gives the same whatever the order" shuffles both lists and compares the pairs of keys.
- [ ] **Step 2: Write `statement-review.test.ts`** on the setup of `statement-links.test.ts`: the scenarios of Unchanged entries of two versions, Review of a staged version but Several pages, Summary of a review, Links that need the owner; an added purchase has `added_from_statement: true`; eleven candidates → ten and the total; candidates leave out the entries of kept links; a reference in review; matches without a `link_id` are no links. "changes its token": after a link, an unlink, a new read or a hide of a linked transaction, a rejected pairing, a saved or confirmed overlap, another staged version. "keeps its token": after a new alert that no entry names, a comment, a category and a restart. A dump of all tables is equal before and after a review.
- [ ] **Step 3: Run them**: they fail on the missing modules.
- [ ] **Step 4: Implement** by design § Which entries are the same and The review. The state of the evidence comes from `EVIDENCE_CHANGED` over `t`, read with the matches in one query.
- [ ] **Step 5: Run** the Verify command of 1.5 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): review what a staged statement would change`.

## Task 1.6: The switch

**Files:** modify `src/ledger/{statement-replacement,statement-links,statement-match,statement-store}.ts`; create `src/ledger/statement-replacement.test.ts`

**Interfaces**

- Consumes: `Review`, `StatementOverlaps.store`, `writeMatch`, `candidateByAmount`.
- Produces:

```ts
// ledger/statement-links.ts
export interface Facing { entry: EntryFacts; row: DecidedRow; account: string }
export const FACT_CHECKS: ReadonlyArray<(pair: Facing) => [PairRefusal, Record<string, unknown>?] | false>;   // wrong_account … amount_differs, in the order of the design; `link` uses the same ones
export function laidOver(pair: Facing): Override;
export function withoutLink(sql: SqlOf, owner: string, id: string): DecidedRow;   // inside a write; leaves the row as it was; SqlOf is `Prepared` of overrides.ts under another name
class StatementLinks { history(…): number }                // no longer private; operations 'link' | 'unlink' | 'relink' | 'statement_deleted'
// ledger/statement-match.ts
export function couldPair(entry: EntryFacts, row: DecidedRow, account: string): boolean;
// ledger/statement-replacement.ts
export type Decision = { link_id: string; entry_id: string } | { link_id: string; drop: true };
export interface Confirmation { token: string; expectedRevision: number; reason: string; decisions: readonly Decision[]; overlapIds: readonly string[] }
class StatementReplacement { activate(owner: string, statementId: string, confirmation: Confirmation, keys: WriteKeys): ActivatedStatement }   // the answer of the design
// ledger/statement-store.ts
class StatementStore { putInForce(owner: string, statementId: string): number }   // inside a write; the new revision
```

  `couldPair` takes only types from `overrides.ts`, so no import cycle of values arises.

- [ ] **Step 1: Write `statement-replacement.test.ts`** with a helper `dump()` of every `ledger_` table.
  - "switches version and links together": the scenarios of Activating a staged version but Interrupted, Decisions of the owner about links, Corrected statement date; `staged` is gone, the state `open`.
  - "lays the new entry over the payment": the scenarios of Moved and kept links and History of a switch; a kept link has the same `linked_at` and `replaced`, a new `link_id`; an entry corrected to no time gives the instant of the message and not the one of the old entry; an added purchase moved to another day.
  - "leaves a dropped payment": the scenarios of Dropped links; the totals before and after; a hidden and a marked one → `still_counted: false`.
  - "remembers what the owner undid": the scenarios of Rejected pairings after a switch and Entries that could be paired after a switch, the variant with a transaction linked to another statement, and with an unassigned alert whose identifier is registered afterwards; a rejected reference goes to no posted entry; the entry that got the transaction has no rejected pairing with it.
  - "refuses in order": the scenarios of Refused activations, Moves that do not fit and Stale activation but its fetch; one case for each neighbouring pair of the order that can hold together; each leaves `dump()` equal.
  - "treats references like links": the scenario Reference at a switch; a moved and a dropped reference change no transaction row and no history.
  - "takes confirmed overlaps along": the scenarios of Confirmed overlap; the stored coverage is the new one.
  - "is all or nothing": a trigger `RAISE(ABORT)` on each table and operation that a switch with a kept, a moved, a dropped link, a reference, a rejected pairing and an overlap writes, one at a time; after each failed call `dump()` equals the one before, also after the store is closed and opened; without the trigger the same call with the same key succeeds.
  - "swaps two links", "goes back to the first bill" and "moves no payment that is hidden or in question" by Review Focus 2, 3 and 5; "switches the longest bill quickly" by Review Focus 1.
  - "keeps the late alert as it was": an added purchase whose link moves and its late alert name each other before and after; two linked ones do not.
- [ ] **Step 2: Run them**: they fail on the missing method.
- [ ] **Step 3: Implement** by design § The switch, in its order. One small function for each numbered step of "What is written". A kept match gets an `INSERT` of its own with the `replaced` and the times that were read before step 1, and a new `link_id`, since `writeMatch` sets the times of now and `linked_at` is `updated_at`; the refusals 3 to 7 are functions of their own over the review and the decisions. The checks that `link` and a move share are moved, not copied.
- [ ] **Step 4: Run** the Verify command of 1.6 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): switch a statement and its links in one step`.

## Task 1.7: `activate` in the tool

**Files:** modify `src/tools/reconcile-transactions.ts`, the guides `reconcile_transactions.md`, `list_transactions.md`; test `src/tools/active-versions.test.ts`, `src/contracts.test.ts`, `src/tools/reconcile-transactions.test.ts`

**Interfaces**

- Consumes: `replacement.review`, `requireCurrent`, `activate`, `comparison.source`, `parseOverlapIds`.
- Produces: `ACTIONS` ends with `'delete', 'stage', 'activate', 'discard', 'confirm_overlap'`, in this order; the arguments `decisions` and `overlap_ids`.

- [ ] **Step 1: Write the tests.**
  - `active-versions.test.ts` through the tools, with a file reopened by `close()` and `open()` where a restart is named:
    - scenario 1: review with two cards and three equal entries, decisions, an overlap confirmed by the call; a link made after the review, a new alert that changes a linked transaction, and another staged version → refused, and the version in force and its links are as before; Several pages with a change in between.
    - scenario 2: the scenarios of Activating a staged version; the confirming call sent again with its key, with a new key, and after a restart; an addition repeated with its key and with old entry ids; the number of transactions and the total stay but for what the owner added.
    - scenario 3: Message read anew with a drop and with a move that is refused by `amount_differs`; the misread amount and the misread card of Dropped links up to the added entry and its total.
  - `contracts.test.ts`, `describe('contract: replacing a statement')`: the keys of each answer and item; the scenarios of Invalid replacements, Invalid decisions about links, Private texts of a replacement (answer, file and captured log), Retried switch, Replacement with the guard off; refused arguments leave the calls of the source port as they were. The lists of actions there and in `reconcile-transactions.test.ts` get the new names.
- [ ] **Step 2: Run them**: they fail on the unknown action.
- [ ] **Step 3: Implement** by design § The review, The switch and Tool. `activate` decides by the presence of any of the four arguments, as `remove` does. The first call follows `compare`: `decodeCursor` with the name `activation`, the token in the cursor, a fetch only for the first page. The confirming call follows `link`.
- [ ] **Step 4: Write the guides**: the review with an example of each kind of item, the confirming call with a move and a drop, the refusals with what to do, and a payment that is `still_counted`; in `list_transactions.md` `relink` and the new `link_id` of a kept link. The sentence of 1.1 that nothing activates yet, if there is one, goes.
- [ ] **Step 5: Run** the Verify command of 1.7, `pnpm run verify` and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): replace a statement at the owner's word`.

## Task 2.1: Skill, isolation, rollback and smoke

**Files:**
- Modify: `packages/bank-mcp/docs/skills/save-statement.md`, `packages/bank-mcp/docs/skills/index.md`
- Test: `packages/server/src/{skills,ledger-isolation,ledger-rollback}.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the tests.**
  - `skills.test.ts`: "runs the calls of save-statement in their order" gets `stage`, `activate`, the confirming `activate` and, on a second staged version, `discard`; `confirm_overlap` with a second bill that the setup saves; `placeholders()` gives their ids, revisions and tokens.
  - `ledger-isolation.test.ts`: the scenario Records of another owner, one call for each action and each id, each compared with the answer for an id that nobody has; Bob's overlap list and review name nothing of Alice.
  - `ledger-rollback.test.ts`: a ledger with a staged version, a confirmed overlap and a reference opened with the writes off: the scenario Replacement with the guard off on the composed server.
  - `mock-line-smoke.test.ts`, at the end of the same test before `mock.report()`: a bill staged with a corrected day, reviewed and confirmed with a move; after `start('off')` `get` answers as before and `stage` is `writes_disabled`. What stands before is not changed.
- [ ] **Step 2: Run** the Verify command of 2.1: the skill's list of calls fails.
- [ ] **Step 3: Write the skill** by the spec `agent-skills` and design § Guides, skill and docs: "## Replace a saved bill" after "Go on later", with the payment that still counts; "### Two bills that overlap" under "Compare"; informational lines under "Take the entries". The sentence that an open statement cannot be replaced goes; "Delete" says that a wrong bill is replaced and not deleted. The row in `index.md` names replacing.
- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): replace a bill in the skill save-statement`.

## Task 2.2: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Run the part of the Verify command after the tests**: it fails.
- [ ] **Step 2: Write.** Both overviews and `README.md`: a corrected bill is staged and replaces the old one after the owner's decisions; the word "replace" is on the line that names `reconcile_transactions`; the rows of the skill; the list of what the guard refuses. `docs/ARCHITECTURE.md`: the actions; the guard's writes; `statement-versions.ts`, `statement-replacement.ts`, `statement-overlaps.ts`; `relink`; the four states of a match; `ledger_statement_overlap_reviews` and step 19; what an older version does with such a file. Purpose: replacing a saved statement, confirmed overlaps and informational entries.
- [ ] **Step 3: Run** the Verify command of 2.2, `pnpm exec openspec validate --all --strict` and `./verify`. All pass.
- [ ] **Step 4: Commit** `docs: describe the replacement of a bank statement`.

## Task 3.1: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the replacement of bank statements`.
- [ ] **Step 3: Run** the Verify command of 3.1 on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
