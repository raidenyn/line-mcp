Planning: detailed

# Import of Missing Postings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An agent adds the entries of a saved bill that the ledger verifiably lacks, once whatever is retried, sees a late alert of such a purchase, and pairs a full refund with its purchase so that both leave every figure whose requested period has both.

**Architecture:** `ledger/statement-additions.ts` checks all entries on the current comparison and stores rows and links in one `write()`. The late alert is one SQL condition that rows, review and comparison share. Refund pairs are a table (schema step 18) with their writes in `ledger/refund-pairs.ts`; `COUNTS_IN_TOTALS` reads the requested period from parameters that `filterConditions` always gives.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, refusal orders, shapes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 18; steps 1 to 17 are not edited. Every `ledger_` table has an `owner` column.
- An addition is for an allowed `add` only; no argument lets the owner overrule it. All or none, rows and links together. Facts come from the saved statement; the only thing the caller gives is the day of an entry that prints none. A posting date is never a purchase date, and no time is made up.
- Amount, currency and billed base amount of an added row never change by an unlink, a deletion or a late rate.
- The server pairs, marks and hides nothing by itself. A hint changes no total.
- Only the requested period decides whether a pair cancels: `report_period`, else the period of the request; no other filter field and no `transaction_ids`.
- `BANK_RECONCILIATION_WRITES=off` refuses additions in both forms, `pair_refund` and `unpair_refund`; every read goes on.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one, without repeating a sent id. No reason, description, amount or merchant is logged.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`. The number of tools stays seventeen.
- Out of scope: replacing a version, overlap review, settlements, partial refunds, investigation, closure.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists, lists of tables, operations, filter fields, reasons and keys; `late: []` in the row builder of `statement-match.test.ts`; exact rows and answers that get `possible_duplicates` or `refund_pair`; the helper that takes steps out of a ledger; the list of fields that narrow nothing (1.5); the order of calls of the skill. A sentence of a guide or description that a test quotes changes only where this change makes it false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score, so `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only, no live credentials. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task. Lint a new test file before the first run of the gate.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. The longest call, 100 entries beside 5,000 transactions, is stored within 5 seconds, by the faster of two runs (1.1, "adds the longest call quickly").
2. The late alert is of a credit, or of a fee without a merchant: it is recognised as one of a purchase is (1.3, in the table of cases).
3. The given day of an added entry is the last searched one and its alert is a day later: the comparison still has it (1.3, "sees an alert one day beyond the searched days").
4. The owner's timezone is not that of the source, and the instant of a refund lies on another day for the owner: the owner's day decides whether the pair cancels (1.5, "judges a pair by the owner's day").
5. Tags are written by a filter with `counts_in_totals`: exactly the rows of the list with that filter get them, a cancelled pair included or left out by the same period (1.5, "tags what the list shows").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 2.1 → 2.2 → 3.1. Only 1.4 and 1.5 need the schema step; 1.3 needs added rows.

- After 1.1 `bankStatements.additions` works; no tool offers it, and the guide still says that no tool adds.
- After 1.2 `add_transactions` takes entries, with its guide. A late alert is counted beside the added row without a word.
- After 1.3 it is named and needs review.
- After 1.4 a pair is stored, undone and shown; every total is as without it, and the guides say what a pair is and not yet what it does to figures.
- After 1.5 pairs cancel by the requested period, and the guides say so. `pnpm run verify` passes from here on.
- Skills, overviews, `README.md` and `docs/ARCHITECTURE.md` follow in 2.1 and 2.2.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Additions in the ledger

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `statement-additions.ts`, `statement-additions.test.ts`
- Modify in the same folder: `statement-links.ts`, `statement-store.ts`, `ledger-store.ts`

**Interfaces**

- Consumes: `StatementComparison.requireCurrent`, `entryFactsOf`, `searchDays`, `readDecided`, `Target`, `CurrentStatement`, `FIRST_ADDED_DAY` and `ADDING` of `ledger-store.ts` (move both into `additions.ts` when an import cycle of values would arise; types may cross).
- Produces:

```ts
// ledger/statement-additions.ts
export interface AddedEntry { entry_id: string; date: string | null }
export type EntryRefusal = 'entry_linked' | 'not_addable' | 'date_missing' | 'date_printed' | 'date_outside';
export class StatementAdditions { add(owner: string, target: Target, entries: readonly AddedEntry[], keys: WriteKeys): AddedTransactions }
// ledger/statement-links.ts: the INSERT … ON CONFLICT of `apply`, now for both
export function writeMatch(host: Pick<StatementHost, 'prepared' | 'now'>, owner: string, entry: string, id: string, replaced: Override): { link_id: string; revision: number };
// ledger/statement-store.ts
class StatementStore { readonly additions: StatementAdditions }
interface NewStatementRow { source: number; account: string; facts: TransactionFacts; value: Valuation }
interface StatementHost {
  store(owner: string, row: NewStatementRow): string;
  answer(owner: string, ids: readonly string[]): AddedTransactions;   // rows in the order of ids
}
// ledger/ledger-store.ts
interface RowExtra { /* and */ value?: Valuation }
```

- [ ] **Step 1: Write `statement-additions.test.ts`** on the setup of `statement-links.test.ts` (a `LedgerStore`, messages through `publishRefresh`, statements through `bankStatements`, a helper `state()` that reads every `ledger_` table).
  - "adds missing postings": the scenarios of Adding entries of a statement; the row has `origin: 'statement'`, `revision: 1`, no adjustment, one change `new`, one trace entry, and one active match whose `replaced` is `{ purchase_date: null, purchase_at: null, direct_account: <card>, evidence: null }`.
  - "stores what the bill prints": the scenarios of Row of an added entry; a section without a card gives the account; `answer.rows` is in the order of the call, not of the bill.
  - "asks for a day that is not printed": the scenarios of Entry without a purchase day; the first and the last day of `searchDays` are stored, the days beside them, 1999-12-31 and the day after tomorrow are `date_outside` with `from` and `to`, which are cut to 2000-01-01 and to tomorrow in the last two cases; a printed day with a `date` is `date_printed`, also when it is the same day.
  - "refuses what is not a verified absence": the scenarios of Entries that cannot be added but Failed fetch, which is 1.2; and each block that applies to `add` (`refresh_failed`, `unread_messages`, `failed_read`, `unparsed_message`, `card_unidentified`, `outside_period`) → `not_addable` with it in `blocked_by`; two reasons at once → the first of the order; two bad entries of three → both in `details.refused` with `entries[0]` and `entries[2]`. After every case `state()` is as before.
  - "works on the comparison of now": a message stored after the comparison → `conflict` with `stale_comparison`; two calls with one token → the scenario Two calls for one entry; a trigger made by SQL that aborts the third match → nothing of the call is there.
  - "answers a repeat with the rows": the scenarios of Repeated addition of entries, with the clock 48 hours on; an old token and a wrong `date` in a repeat change nothing; entries of two earlier calls in one repeat, in mixed order; an entry that is linked to an alert, not added, is `entry_linked` and no repeat.
  - "keeps the facts after an unlink and a deletion": the scenarios of Added entries after an unlink or a deletion; `hide` and `restore` by `adjustTransactions`; the figures by `figures` before and after; a late rate changes nothing.
  - "knows only the entries of the statement": an entry of an earlier version, of another statement, of another owner and an unknown one → the same `not_found` with `entries[1].entry_id`, without the id.
  - "refuses with the writes off": `writes_disabled`, also for a repeat with a new key.
  - "adds the longest call quickly" by Review Focus 1.
- [ ] **Step 2: Run** `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/statement-additions.test.ts`: it fails on the missing module.
- [ ] **Step 3: Extend the ledger.** `newValues` stays; `storeTransaction` takes `extra.value` over the worked-out valuation, for the row and for the change `new`. `addTransactions` ends in the shared `answer`. `store` reads base currency and rules as `addTransactions` does; read them once per write, not per entry.
- [ ] **Step 4: Move the match writer** out of `StatementLinks.apply` into `writeMatch`; the tests of links pass unchanged.
- [ ] **Step 5: Write `StatementAdditions`** in the order of design § Adding entries of a statement. The refusals are an ordered list of small functions over one prepared entry (facts, comparison item, `date`), as `CHECKS` in `statement-links.ts`. Find items and facts through maps. All entries are checked before the first write. The message of the conflict names no text of the bill; its `action` says: compare again, and show the owner the refused entries.
- [ ] **Step 6: Run** the Verify command of 1.1 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): add missing entries of a statement to the ledger`.

## Task 1.2: `add_transactions` takes entries

**Files:**
- Create: `packages/bank-mcp/src/tools/posted-entries.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/additions.ts`, `src/tools/{add-transactions,reconcile-transactions,list-transactions,adjust-transactions}.ts`, `src/ledger/adjustments.ts` (texts), `src/resources.ts`, `docs/guide/tools/{add_transactions,reconcile_transactions,adjust_transactions,list_transactions}.md`
- Test: `src/contracts.test.ts`

**Interfaces**

- Consumes: `bankStatements.additions.add`, `comparison.source`, `ledger.replayed`, `requireReconciliationWrites(ADDING)`, `refresher.refresh`.
- Produces:

```ts
// ledger/additions.ts
export const ENTRIES_SCHEMA: object;                                   // items: { entry_id, date? }, additionalProperties: false, 1 to 100
export function parseEntries(value: unknown): AddedEntry[];
export type Addition = { transactions: AddedTransaction[] } | { target: Target; entries: AddedEntry[] };
export function parseAddition(input: Record<string, unknown>): Addition; // the either-or of the design
```

- [ ] **Step 1: Write the tests.**
  - `posted-entries.test.ts` on `tools/statement-test-support.ts`, a helper `add(statementId, entries, more)` that compares and sends the token:
    - `describe('posted entry scenario 1: verified absences')`: the scenario Missing postings of a bill and Nothing but entries, with lists, `analyze_transactions` and the next `compare`; the scenarios Purchase in another currency and One of two equal purchases is there; a draft, an overlapping bill and a possible duplicate → refused and the ledger as before; Failed fetch with `state.lineDown`.
    - `describe('posted entry scenario 2: once')`: the scenarios of Repeated addition of entries through the tool with `state.now` 48 hours on; the scenario Alert in between, where `state.held` gets the alert after the comparison; two calls sent at once with `Promise.all`; a repeat with the same key asks the port for nothing.
    - `describe('posted entry scenario 3: after it')`: an added entry of a known merchant is `auto`, one of none `unidentified`, both answered by `classify_transactions`; `unlink`, `hide`, `restore`; the scenario Bill deleted and saved again. The late alert joins in 1.3.
    - `process.stderr.write` holds no description, amount or merchant.
  - `contracts.test.ts`, `describe('contract: entries of a statement')`: the scenarios of Invalid additions from a statement and each place that the design names (`transactions`, `statement_id`, `comparison_token`, `entries`, `entries[1].entry_id` for a second naming, `entries[0].date`, `entries[0].amount`), 101 entries, `[]`, neither form → `transactions`, no key → `idempotency_key`, all without a call of the port; the keys of the answer and of a refused entry; `writes_disabled`; the scenario Entry of another owner; the element of `transactions` in the schema has no `entry_id`; before setup → `setup_required`.
- [ ] **Step 2: Run them**: they fail on the unknown arguments.
- [ ] **Step 3: Extend the tool** in the order of design § Adding entries of a statement: arguments, `replayed`, guard, refresh, write. The handler is one small function for each form. The description says in two sentences when to send entries; "that no bank message reports" stays for the first form.
- [ ] **Step 4: Take back what is false now**: "no action adds yet" (`reconcile-transactions.ts`), "no tool adds yet" and what blocks `add` (`reconcile_transactions.md`), "origin `manual`" where a row of a statement can be hidden too (`adjust-transactions.ts`, `adjustments.ts`, `adjust_transactions.md`), the origins (`list-transactions.ts`, `list_transactions.md`), the row of `add_transactions` in `resources.ts`.
- [ ] **Step 5: Write `add_transactions.md`**: both forms with one JSON example each, the row of an entry, the day of an entry without one, the table of refusals with what to do, the repeat, and that a deletion of the bill keeps the row with its description.
- [ ] **Step 6: Run** the Verify command of 1.2 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): offer the entries of a statement in add_transactions`.

## Task 1.3: Late alert

**Files:**
- Create: `packages/bank-mcp/src/ledger/late-alert.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{filter-sql,filter,statement-comparison,statement-match}.ts`, `docs/guide/tools/{list_transactions,reconcile_transactions,classify_transactions}.md`
- Test: `src/ledger/{statement-match,statement-comparison}.test.ts`, `src/tools/posted-entries.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `NAMED_RECORD`, `ACCOUNT_JOIN`, `LINKED`; the rows of 1.1.
- Produces:

```ts
// ledger/filter-sql.ts
export const LATE_ALERTS: string;          // over `t`: JSON list of ids on the other side, by seq
export const POSSIBLE_DUPLICATES: string;  // copies of the message group, then LATE_ALERTS
// ledger/statement-match.ts
interface RowFacts { late: string[] }      // ids of LATE_ALERTS
// ledger/statement-comparison.ts
interface ComparisonRow { possible_duplicates: string[] }
```

- [ ] **Step 1: Write `late-alert.test.ts`** on the setup of `statement-additions.test.ts`.
  - "names a late alert", a table over an added row of card A, 10 December, and an alert that arrives afterwards; expected both ways, as each row's `possible_duplicates`:
    - named: same amount and currency on 9, 10 and 11 December; the account's alert without a card for the card's row; an alert of no account; another merchant with the same amount; 100.00 USD billed 3,495.00 THB with an alert of 3,480.00 THB of the same or of no merchant, and with a USD alert without a base amount; a base amount exactly a tenth away; a credit; a fee without a merchant.
    - not named: 8 and 12 December; card B; the other direction; another source; another owner; a base amount a third higher; a tenth and one minor unit away; 3,480.00 THB of a different known merchant; hidden; the alert marked as a duplicate; two rows added by hand; two LINE rows.
  - "keeps proven payments apart": the scenarios of Two entries prove two payments, with the clock moved on between the steps, since the rule compares `first_seen_at` with the `at` of a deletion. The setup of Added after the deletion: two equal entries with the posting day 10 December only and an alert of 16 December, a day after `searchDays`, so that both entries are `statement_only`; the owner confirms the link of the alert to the first; the bill is deleted and saved again; the second entry is added with the day 15 December; the bill is deleted.
  - "needs review": the scenario Before the review start; answered, acknowledged with a page token and marked → no review; the hint is there after the first two; a hidden added row → no review; the filter `needs_review: false` finds what `true` does not.
  - "comes after the copies of a message": a row with both kinds has the copies first; the scenarios of Possible duplicates pass as they are.
  - "shows it in a comparison": the scenario Compared again, with the reasons in the order of the design and the alert as an item.
  - "sees an alert one day beyond the searched days" by Review Focus 3: an entry with the posting day 25 December only on a bill whose period ends on 25 December, added with 30 December, the last of `searchDays`, and an alert of 31 December → the alert is `ledger_only` with `possible_double`, though it is outside the period and the searched days; `scope` has the days as without it; a transaction of that day without a hint is in no item.
  - "lists a long ledger quickly": 5,000 LINE rows and 500 added ones → a page of 100 with `needs_review: true` and one without a filter, each less than 2 seconds, the faster of two runs.
- [ ] **Step 2: Extend the other tests.** `statement-match.test.ts`: `late: []` in the builder; a linked row with evidence changed, a pending correction and a late alert → the four reasons in order; a `ledger_only` row outside the period, late for a linked row of the version, is in `left`, and one late for a row that is not linked is not. `posted-entries.test.ts`, scenario 3: "warns of a late alert" through the tools: both rows count, `compare` with the earlier token → `stale_comparison`, marked by `duplicates` → once in every total and no hint. `possible_duplicates: []` in the exact rows of `statement-comparison.test.ts` and in the keys of `contracts.test.ts`.
- [ ] **Step 3: Run them**: they fail on the empty hints and the missing field.
- [ ] **Step 4: Write the condition** by design § Late alert, over two aliases, with the range of days written over the column of the side that is looked for. `NEEDS_REVIEW` tests origin and state before the subquery. Check with `EXPLAIN QUERY PLAN` that the search for the other side uses the index on owner, source and date in both directions.
- [ ] **Step 5: Extend the comparison**: `ROWS` with the days one wider, `RowFacts.late` parsed once, `possible_duplicates` in `answerRow`, `possible_double` in `link` and last in `leftResult`, and in `leftRows` the row whose `late` names a row that is linked to an entry of the version, whatever its day.
- [ ] **Step 6: Write the guides**: `possible_duplicates` of both kinds in `list_transactions.md`; the reason and field in `reconcile_transactions.md`; what to do in `classify_transactions.md` (one payment: mark the alert; two: nothing; an added row that gives its entry away: hide it); the description of `needs_review` in `filter.ts`.
- [ ] **Step 7: Run** the Verify command of 1.3 and `./verify`. All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): warn of a late alert of an added purchase`.

## Task 1.4: Refund pairs

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `refund-pairs.ts`, `refund-pairs.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/{schema,adjustments,filter-sql,ledger-store}.ts`, `src/tools/{adjust-transactions,transaction-row}.ts`, `src/resources.ts`, `docs/guide/tools/{adjust_transactions,classify_transactions,list_transactions}.md`
- Test: `src/ledger/{ledger-store,backup}.test.ts`, `src/contracts.test.ts`, `src/tools/{added-transactions,list-transactions}.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Consumes: `DecidedRow`, `Prepared`, `adjusted`, the refusal lists of `requireAdjustable`.
- Produces:

```ts
// ledger/adjustments.ts
interface Adjustment { operation: 'hide' | 'restore' | 'assign' | 'revert' | 'pair_refund' | 'unpair_refund'; refund: { id: string; expected_revision: number } | null }
interface AdjustmentValues { refund_pair?: string | null }
// AdjustResult.adjusted[]: refund?: { transaction_id: string; revision: number }
// ledger/refund-pairs.ts
export type PairRefusal = [list: 'stale' | 'paired' | 'left_out' | 'not_refund' | 'not_paired', id: string, more: Record<string, unknown>];
export type AdjustedRow = (owner: string, id: string, record: { operation: string; actor: 'owner'; reason: string; evidence: string; old_values: AdjustmentValues; new_values: AdjustmentValues }) => number;
export class RefundPairs {
  constructor(prepared: Prepared, now: () => number, adjusted: AdjustedRow);
  /** `undone` holds the pairs that earlier entries of the call undo. */
  refusalOf(owner: string, adjustment: Adjustment, row: DecidedRow, refund: DecidedRow | null, undone: Set<string>): PairRefusal | undefined;
  apply(owner: string, adjustment: Adjustment): AdjustResult['adjusted'][number];
  has(owner: string): boolean;
}
// ledger/ledger-store.ts
hasRefundPairs(owner: string): boolean;
// LedgerTransaction: refund_pair: { transaction_id: string; date: string; fits: boolean } | null
// ledger/filter-sql.ts
export const shownDate: (alias: string) => string; export const shownAt: (alias: string) => string; // SHOWN_DATE and SHOWN_AT are those of `t`
export const REFUND_PAIR: string;          // over `t`: JSON of the other side, or NULL
```

- [ ] **Step 1: Extend the tests of the steps.** As step 17 did it: every list of steps that ends at 17 gets 18; "adds step 18 to a ledger at step 17 and changes no row" by the scenario Database at step 17; "refuses a row twice in pairs": the same `purchase`, the same `credit` and a row paired with itself throw a constraint error; `backup.test.ts`: "copies a ledger of step 17 as before-step-18"; `TABLES` of `contracts.test.ts`: `ledger_refund_pairs: ['purchase', 'credit', 'paired_at']`; `ledger-rollback.test.ts`: `removeSteps14To17` becomes `removeSteps14To18`, drops `ledger_refund_pairs` first and deletes five step records.
- [ ] **Step 2: Write `refund-pairs.test.ts`** on a `LedgerStore` with two LINE sources, a wallet and rows by `publishRefresh` and `addTransactions`.
  - "pairs and undoes": the scenarios of Pairing a refund but Both postings reconciled, which is 1.5; sides of two sources; both histories; `changed_since` finds both rows; undone by the purchase and, in another test, by the credit; paired again after it.
  - "refuses what is no full refund": the scenarios of Refused refund pairs, one case for each `because` of `left_out` and `not_refund`, a stale refund side, both sides swapped → `direction`; one call with a `hide` that fits and a pair that does not → nothing is done; `details` as the design says, the purchase first when both sides are at fault; a pair and its undoing cannot be in one call, since a transaction is named once.
  - "shows the other side": the scenarios of Refund pair in a row but Drill-down and Next page after midnight; `date` is the shown day of a purchase with a purchase date; `fits: false` after a new read changed the amount.
  - "changes nothing else": facts, category, tags, comment, links, `ledger_changes` and the trace are as before.
- [ ] **Step 3: Extend the tables of the tools**: in `added-transactions.test.ts` the scenarios of Invalid refund pairs in "refuses %s", and "requires a key and shows six operations"; `refund_pair` in the row keys of `contracts.test.ts` and `list-transactions.test.ts`; both operations refused with `writes_disabled` and another owner's `refund_id` → `not_found` with `adjustments[0].refund_id`, without the id, in `contracts.test.ts`.
- [ ] **Step 4: Run them**: they fail on the missing table and the unknown operations.
- [ ] **Step 5: Implement.** Step 18 with the SQL of the design and a comment: a row is an active pair, and the history has the rest. `parseEntry` reads the refund by the rules of the design; `parseAdjustments` puts `refund_id` into `seen` with its own place. `requireAdjustable` keeps its shape with the longer list of names; a pair's refusal gives its own `transaction_id`. The dispatch by operation is a small function for each kind, so that no function of `ledger-store.ts` gets more complex.
- [ ] **Step 6: Write the guides**: both operations in the table of `adjust_transactions.md`, their refusals with what to do and one example each; in `classify_transactions.md` when a pair (the credit is in the ledger) and when `refunded` (it is not); `refund_pair` of a row in `list_transactions.md`.
- [ ] **Step 7: Run** the Verify command of 1.4 and `./verify`. All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): pair a purchase with its full refund`.

## Task 1.5: Totals by the requested period

**Files:**
- Modify: `biome.json`, only to lower the limit of `filter-sql.ts` when its highest score falls
- Modify in `packages/bank-mcp/`: `src/ledger/{filter,filter-sql,figures,ledger-store}.ts`, `src/tools/{analyze-transactions,list-transactions}.ts`, `docs/guide/tools/{list_transactions,analyze_transactions,adjust_transactions}.md`
- Test: `src/ledger/{refund-pairs,filter,figures}.test.ts`, `src/tools/{posted-entries,analyze-transactions}.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: 1.4.
- Produces:

```ts
// ledger/filter.ts
interface TransactionFilter { report_period?: { from: string | null; to: string | null } }
// ledger/ledger-store.ts
interface ResolvedFilter { window: Period }            // report_period, else period
// ledger/filter-sql.ts: filterConditions(…, period, window, timezone, named) always gives window_from, window_from_ms, window_to, window_until_ms
// ledger/figures.ts
export const LEFT_OUT_REASONS = ['hidden', 'duplicate', 'reversal', 'refunded', 'refund_pair', 'internal_transfer'] as const;
```

- [ ] **Step 1: Write the tests.**
  - `posted-entries.test.ts`, `describe('posted entry scenario 4: refund pairs')`, with a purchase of 500.00 on 20 November, its refund on 5 December, a purchase and refund both in December, a payment with the mark `refunded` and points of another amount:
    - the scenarios of Totals of a refund pair by `analyze_transactions` and by `summary` of the list, the scenarios Drill-down and Both postings reconciled.
    - "gives the rows behind every figure": for November, December, both, the year and no period, by each breakdown and by `['month', 'category']`, `['category', 'month']` and `['tag', 'month']`: each group and inner group lists with its filter as many rows that count as it counts, with the same sums; the filter of the answer lists `total`; `previous_period` put into the filter of the answer lists what `previous` counts, and `previous_same_span` what its own `total` counts. For the latter one case has `state.now` on 20 December, with `this_month`, so that the span is 1 to 20 November and has the purchase and not its refund. The scenarios of Refund pairs behind a figure and of Requested period of a filter are among them.
    - "reads everything with the writes off": the scenario Entries and refund pairs of Rollback guard for new writes: a ledger with an added row, its late alert, a pair and an absent entry, opened again by `open({ reconciliationWrites: false })`; each refused call leaves `state.asked` as it is; rows, `compare` with its token and figures equal those before.
    - "leaves everything else as it is": the marks, the points and every figure of an owner without a pair, whose filters have no `report_period`.
  - `refund-pairs.test.ts`: the scenarios of Pair that no longer cancels; the scenario Next page after midnight; a pair with one side on the first and one on the last day of the period, and one a day outside; open ends; the names in `transaction_ids` do not matter to `counts_in_totals`; "judges a pair by the owner's day" by Review Focus 4, with the owner in `Europe/Berlin` and a refund at 2027-01-01 02:00 Bangkok → it is of December; "tags what the list shows" by Review Focus 5.
  - `filter.test.ts`: `report_period` in "declares every field"; two of equal days in one form; refused with the field: a text, `{}`, `{ from }`, an unknown field, 2026-02-30, `from` after `to`.
  - `contracts.test.ts`: `report_period: () => ({ report_period: { from: '2026-05-01', to: null } })` in `FILTERS`; it narrows nothing, so it joins `marked_duplicate` and `hidden` in the condition of the test "combines the filter field %s with every breakdown", which stays strict for all others; the field in "declares every field"; the reason in the lists of `left_out`.
  - `figures.test.ts` and `analyze-transactions.test.ts`: the reason in their lists, in its place.
- [ ] **Step 2: Run them**: they fail on the unknown field and on pairs that count.
- [ ] **Step 3: Implement** by design § Refund pairs. `inDays(alias, prefix)` is one function that the conditions of the period use too. `filterConditions` may not get more complex: the window parameters come from a function of their own. `toGroups` adds the window to the filter of a value with days through `Outside`, which gets `window: Period | null`, `null` when `hasRefundPairs` is false. `during` is one function for `readRows` and `toComparison`.
- [ ] **Step 4: Search** `packages/bank-mcp/src` for `COUNTS_IN_TOTALS`, `LEFT_OUT_REASON` and `filterConditions`: every query with one of them has its parameters from `matching()`.
- [ ] **Step 5: Write the guides**: `report_period`, `counts_in_totals` by the period of the call and `refund_pair` in `list_transactions.md`; pairs, `refund_pair` in `left_out`, the filter of a bucket and the previous period in `analyze_transactions.md`; what a pair does to figures, with the example of November and December, in `adjust_transactions.md`; the reasons in the descriptions of both tools and of `counts_in_totals` in `filter.ts`.
- [ ] **Step 6: Run** the Verify command of 1.5, `pnpm run verify` and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): judge refund pairs by the requested period`.

## Task 2.1: Skills, isolation and smoke

**Files:**
- Modify in `packages/bank-mcp/docs/skills/`: `save-statement.md`, `daily-report.md`, `period-report.md`, `record-payment.md`, `index.md`
- Test: `packages/server/src/skills.test.ts`, `packages/server/src/ledger-isolation.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the tests.**
  - `skills.test.ts`: "runs the calls of save-statement in their order" gets the call of `add_transactions` after `link` and a compare of its own before it, with an entry that the ledger lacks: the example bill of the skill gets a third entry in `preview` and `save`, a purchase with a printed `transaction_date`, and its balances follow, so that the call needs no `date`; `placeholders()` gives the purchase and refund ids and revisions of `pair_refund` and `unpair_refund` in `daily-report`, two rows that the setup adds.
  - `ledger-isolation.test.ts`: Bob names Alice's statement, her entry in his own statement, her credit as `refund_id` and one side of her pair → `not_found` like an id that nobody has, and her rows, links and pair stay; Bob's figures do not change with her pair; her late alert is in no row of his.
  - `mock-line-smoke.test.ts`, at the end of the same test, before `mock.report()`, after `start('on')`: a bill with one entry that the ledger lacks, added; a credit of the same amount added by hand and paired; after `start('off')` `list_transactions` and `analyze_transactions` answer as before, and an addition, `pair_refund` and `unpair_refund` are `writes_disabled`; after `start('on')` the pair is undone. What stands before is not changed.
- [ ] **Step 2: Run** the Verify command of 2.1: the skills' lists of calls fail.
- [ ] **Step 3: Write the skills** by the spec `agent-skills` and design § Guides, skills and docs. `save-statement.md`: the section "Add what is missing" after "Link"; the sentence that no tool adds goes; under "Compare" that an allowed `add` is carried out; under "Delete" that added purchases stay. `daily-report.md`: the late alert, and pairing after the one write, with both calls. `period-report.md`: the wording of pairs under "Report wording". `record-payment.md`: its rule on a bank message is for payments recorded by hand. `index.md`: the row of `save-statement` names adding.
- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): add postings and pair refunds in the skills`.

## Task 2.2: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Run the part of the Verify command after the tests**: it fails.
- [ ] **Step 2: Write.** Both overviews: adding from a statement in place of "nothing adds from a statement yet", and `pair_refund` with what the requested period decides. `README.md`: the rows of both tools and the step of the schema. `docs/ARCHITECTURE.md`: the lines of both tools; the guard's list of writes; `ledger/statement-additions.ts` and `ledger/refund-pairs.ts`; the late alert; `ledger_refund_pairs`; the window, `report_period` and the one place that gives the parameters; step 18. Purpose: additions from a statement and refund pairs.
- [ ] **Step 3: Run** the Verify command of 2.2, `pnpm exec openspec validate --all --strict` and `./verify`. All pass.
- [ ] **Step 4: Commit** `docs: describe added postings and refund pairs`.

## Task 3.1: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results, `./verify task-end` among them.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the import of missing postings`.
- [ ] **Step 3: Run** the Verify command of 3.1 on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
