Planning: detailed

# Links of Statement Entries and Existing Purchases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An agent ties entries of a saved bill to purchases that the ledger already has, takes a wrong tie back exactly, and assigns or reverts what lies over a bank message, without ever changing what the message said.

**Architecture:** Two override columns and a small evidence table lie beside the facts of a transaction (schema step 17); `ledger/overrides.ts` is their only writer, and the readers of a day take one shared SQL expression. `ledger/statement-links.ts` links, unlinks and releases inside `write()` after `requireCurrent`. `reconcile_transactions` offers `link` and `unlink`, `adjust_transactions` offers `assign` and `revert`, and rows and filters show it all.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, refusal orders, shapes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 17; steps 1 to 16 are not edited. Every `ledger_` table has an `owner` column.
- `t.date` and `t.occurred_at` stay what the message or the addition says. Only `ledger/overrides.ts` writes `purchase_date`, `purchase_at`, `direct_account` of a stored row and `ledger_decided_evidence`.
- A link or unlink changes no origin, amount, currency, direction, base amount, rate, merchant, category, state, mark, tag or comment. The posting date is never a purchase date, and no time is made up.
- `link` is all or none, for the pairs a comparison allows or the owner confirmed. No tool adds from a statement, replaces a version, reviews an overlap or closes; the guide says so.
- `BANK_RECONCILIATION_WRITES=off` refuses `link`, `unlink`, `assign` and `revert`; every read goes on.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one, without repeating a sent id. No reason, description, amount or merchant is logged, and the server writes no text of a bill into the history.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists, lists of tables, columns, actions, operations, filter fields and keys; `NULL` for the new columns where an upgrade test compares whole rows; the exact answers of a deletion (`links`) and of a comparison (`link` of an item, `evidence_changed` of a transaction); the helper that takes steps out of a ledger; the entries named in design § Tests; the order of calls of the skill.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only, no live credentials. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A list in date order is paged while shown days differ from own ones: no row is lost or comes twice (1.2, "pages by the shown day").
2. The owner's timezone is not that of the source: a printed time is an instant of the source, and a time bucket places it on the owner's day (1.2, "puts a printed time into the bucket of the owner's day").
3. A bill is deleted and saved again, linked again and unlinked: the date, account and evidence that the first bill left come back, not the bare message (1.4, "brings back what an earlier bill left").
4. The owner gives the unknown identifier of a linked alert to the very card that the link set: that is no changed evidence, and after an unlink the alert stays with the card by its identifier (1.4, "takes the identifier of the same card as no change").
5. The longest batch, 500 pairs against a long ledger, is linked within 5 seconds, by the faster of two runs (1.4, "links the longest statement quickly").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 2.1 → 2.2 → 3.1.

- After 1.1 a ledger has empty columns and an empty table; an upgrade makes the copy `before-step-17`. Nothing but its tests calls `ledger/overrides.ts`.
- After 1.2 everything that lies over a transaction would be shown and found; only tests put something there, by `writeOverride` and SQL. `statement_links` is read from the match rows with a `link_id`, which nothing writes yet.
- After 1.3 the owner can assign and revert. The refusal `linked` is tested with a match row by SQL.
- After 1.4 `bankStatements.links` works, and deleting a linked statement keeps its overrides; no tool offers a link. The guide of `reconcile_transactions` still says that no tool links.
- After 1.5 both actions are served with their guide. The skills, both overviews, `README.md` and `docs/ARCHITECTURE.md` follow in 2.1 and 2.2. `pnpm run verify` passes from here on.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Schema step 17 and overrides

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `overrides.ts`, `overrides.test.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts` (after step 16), `packages/bank-mcp/src/ledger/filter-sql.ts`
- Test: `packages/bank-mcp/src/ledger/{ledger-store,backup}.test.ts`, `packages/bank-mcp/src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Consumes: `LEDGER_SCHEMA_STEPS`, `ACCOUNT_JOIN`, `HAS_CORRECTION`; `EntryFacts` and `Days` of `statement-match.ts`.
- Produces: `SHOWN_DATE`, `SHOWN_AT`, `EVIDENCE_CHANGED`, `HAS_OVERRIDE` of design § Shown date and changed evidence in SQL; `Evidence`, `Override`, `DecidedRow`, `readDecided`, `writeOverride`, `shownValues` of design § Overrides, and in `overrides.ts`

```ts
export type Prepared = (sql: string) => Database.Statement;
export type Printed = Pick<EntryFacts, 'transaction_date' | 'transaction_time' | 'occurred_at'>;
/** What a link lays over the date, by the table of the design; `null` without a complete purchase day. */
export function purchaseOf(printed: Printed, row: Pick<DecidedRow, 'own' | 'shown'>): Pick<Override, 'purchase_date' | 'purchase_at'> | null;
/** What a decision rests on: the own facts and the days of a pair, when there is one. */
export function evidenceOf(account: string, own: DecidedRow['own'], days: Days | null): Evidence;
```

- [ ] **Step 1: Extend the tests of the steps.**
  - `ledger-store.test.ts`: every list of steps that ends at 16 gets 17, titles "to 16" become "to 17", the table list gets `ledger_decided_evidence`, and whole rows of `ledger_transactions` in the upgrade tests get `purchase_date: null, purchase_at: null`. New test "adds step 17 to a ledger at step 16 and changes no row": a ledger of 16 steps by SQL with a LINE transaction, an added one, a saved statement and an active match without a link id; `applySchemaSteps` returns `[17]`; all old columns are equal before and after; the match has `link_id: null, revision: 1, replaced: null`; `ledger_decided_evidence` is empty. New test "refuses a time without a day": `UPDATE … SET purchase_at = 1` alone throws `SQLITE_CONSTRAINT_CHECK`, and so does an evidence row with an amount and no date, and one with `day_from` only.
  - `backup.test.ts`: "copies a ledger of step 16 as before-step-17", as its neighbour for step 15; the `steps` of an upgraded `bank.db` become 17.
  - `contracts.test.ts` `TABLES`: `link_id`, `revision` and `replaced` in `ledger_statement_matches`; `ledger_decided_evidence: ['transaction_id', 'account', 'amount', 'currency', 'direction', 'date', 'day_from', 'day_to']`; `purchase_date` and `purchase_at` in `ledger_transactions`.
  - `ledger-rollback.test.ts`: `removeSteps14To16` becomes `removeSteps14To17`; it first drops `ledger_decided_evidence`, then `purchase_at` and after it `purchase_date` (the CHECK of the first names the second), then goes on as now, and deletes the four step records. Its expectations stay.
- [ ] **Step 2: Write `overrides.test.ts`** on a `LedgerStore` in a temporary folder with a LINE source in `Asia/Bangkok`, cards A (`x1111`) and B (`x2222`), one LINE transaction through `publishRefresh` and one by `addTransactions`; `prepared` is `(sql) => db.prepare(sql)` of a second connection.
  - "reads and writes what lies over a transaction": `readDecided` of the bare row has `override: { purchase_date: null, purchase_at: null, direct_account: null, evidence: null }`, `link: null`, `shown` equal to `own`; after `writeOverride` with a date, an instant, card A and evidence it gives them back, with `shown` the override's, `account` the bank and `card` A, and the unchanged `revision` and `own`; writing the first override again leaves no evidence row; another owner's id and an unknown one are `undefined`; a match row with a `link_id` is `link`, one without it is not.
  - "lays the printed day over the date", as a table over `purchaseOf` with own 2026-12-11 00:20 Bangkok: no day → `null`; `2026-12-10`, `23:55:10` → that instant; `2026-12-10`, `23:55` with a shown instant of 23:55:42 that day → 23:55:42, and with any other → 23:55:00; day only, equal to the shown day → the shown instant, also when it is `null`; day only, not the shown but the own day → the own instant; day only, another one → `null`.
  - "sees changed evidence", as a table: a decision for card A with the own facts and the days 9 to 11 December, one fact changed by SQL, and `SELECT ${EVIDENCE_CHANGED}` → 1 for another amount, currency, direction, the day 13 December, the identifier `x2222`, the identifier gone without a direct account, an unknown identifier without one; 0 for the day 11 December, the day of the decision when it is outside the days, a merchant code, an unknown identifier with the direct account A. With an assignment only (the other columns `NULL`): 1 for `x2222`, 0 for another amount and day. Without a row: 0.
  - `HAS_OVERRIDE`: 1 with a purchase date on either row and with a direct account on the LINE row; 0 for the bare LINE row and the bare added row.
- [ ] **Step 3: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts`: the new and extended tests fail, no other.
- [ ] **Step 4: Add step 17** with the SQL of the design and a comment in the style of its neighbours: own and shown date, what `replaced` holds, that a link is an active row with a `link_id`, why the days of a pair are kept, and that `ledger/overrides.ts` is the only writer.
- [ ] **Step 5: Write the constants and `overrides.ts`** by the design. `ACCOUNT_JOIN` takes `NAMED_RECORD`. "In that minute" compares both instants divided by 60,000 and rounded down.
- [ ] **Step 6: Run** the Verify command of 1.1 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): keep a purchase date and its evidence beside the facts`.

## Task 1.2: Show and find what lies over a transaction

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{filter-sql,filter,ledger-store,acknowledge,statement-comparison}.ts`, `src/tools/{transaction-row,list-transactions}.ts`, `docs/guide/tools/{list_transactions,ledger_status,classify_transactions}.md`
- Test: `src/ledger/overrides.test.ts`, `src/ledger/filter.test.ts`, `src/contracts.test.ts`, `src/tools/list-transactions.test.ts`, `src/tools/acknowledge.test.ts`

**Interfaces**

- Consumes: 1.1.
- Produces:

```ts
// ledger/ledger-store.ts, LedgerTransaction: `date` and `occurred_at` are the shown ones, and in addition
statement_links: StatementLinkRecord[]; evidence_changed: boolean;
overrides: { purchase: { date: string; occurred_at: number | null } | null; assigned: boolean };
export interface StatementLinkRecord { link_id: string; revision: number; statement_id: string; statement_date: string; entry_id: string; linked_at: number }
// ledger/filter.ts, TransactionFilter
has_statement_link?: boolean; statements?: string[]; evidence_changed?: boolean; has_override?: boolean;
```

- [ ] **Step 1: Write the tests.**
  - `overrides.test.ts`, `describe('a purchase in another month than its message')`: a LINE transaction of 1 December, amount 120.00, with `writeOverride` to 30 November, no time:
    - "shows it in another month": `listTransactions` for November has it with `date: '2026-11-30'`, `occurred_at: null` and `overrides.purchase` of 1 December, and for December has not; the figures of `analyze` and the bucket `day` agree; `store.firstDay` gives 30 November when it is the earliest; amount, base amount and rate are as before.
    - "pages by the shown day": five rows, two with a shown day before the other three and against the order of arrival, `limit: 2` in date order → each row once, in the order of the shown day.
    - "puts a printed time into the bucket of the owner's day": owner timezone `Europe/Berlin`, `purchase_at` 2026-12-01T00:30+07:00 → the row has the date 1 December, and the bucket is 30 November.
    - "keeps the review start": a source with `review_from` 1 December → an open row whose shown day is 30 November needs no review, one the other way round does.
    - "keeps the days of the message in a correction": a checked row with a pending correction of the date → `old_values.date` is 1 December, and accepting it changes `overrides.purchase.date` and not `date`.
    - "keeps it through a new read and a late rate": the scenario Template change up to the unlink, the scenario Change log, and a late rate → the rate asked for and stored is that of 1 December.
    - "compares by the shown day": a statement entry of 30 November → `matched` with it; with a pending correction to 20 December it is `ambiguous` with `correction_pending` and still names the transaction.
  - `overrides.test.ts`, `describe('changed evidence in lists')`: checked and before `review_from` → `needs_review: true` finds it; hidden → not; a marked duplicate → `needs_review: true` finds it and the list without a filter does not; `evidence_changed: false` finds all others.
  - `filter.test.ts` and the `contract: Filter set` tests: the four fields in "declares every field" and "combines every field"; a boolean that is a text, `statements: []` and `statements: 'x'` → `invalid_argument` as for `has_tag` and `accounts`. In `contract: Analytics` the four fields join `FILTERS` with the values `has_statement_link: true`, `statements` with the id of a saved statement, `evidence_changed: true` and `has_override: true`; its setup gets that statement, and by SQL a link and an override of its own day with changed evidence on rows that count, so that no other figure of the block changes.
  - `list-transactions.test.ts`: the keys of a row with `overrides` and `evidence_changed`; the scenarios of Reconciliation filters, with match rows by SQL; the `not_found` comes without a call of the port; the description of the tool names `statement_links` and no longer says that it is empty.
  - `acknowledge.test.ts`: the scenario Evidence changed after the page.
- [ ] **Step 2: Run them**: they fail on the own day and the missing fields.
- [ ] **Step 3: Move the readers** that design § Shown date names to `SHOWN_DATE` and `SHOWN_AT`, and only those: `NEEDS_REVIEW`, `DAY_VALUE`, the period conditions, `firstDay`, the select list, the order and the last position of `listTransactions`, `ROWS`. The list also selects `own_date`, `own_at`, `has_purchase`, `assigned` and `evidence_changed`; `pendingCorrections` takes the own ones, and none of the helper columns stays in a row. Then search `packages/bank-mcp/src` for `t.date` and `t.occurred_at`: each one left is on the design's list of own readers.
- [ ] **Step 4: Add the filter fields and the links.** `HAS` gets the three booleans; `statements` is checked in `resolveFilter` beside `accounts`. One query gives the links of a page, only rows that are active with a `link_id`, as `adjustmentsOf` does. `fingerprint` gets `evidence_changed`.
- [ ] **Step 5: Write the guides.** `list_transactions.md`: the shown day and what `overrides` keeps, `statement_links`, `evidence_changed`, the four filters, with one example; the sentence that no statement is reconciled goes, and so it does from the description of the tool. The other two by design § Guides, skill and docs.
- [ ] **Step 6: Run** the Verify command of 1.2 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): show and find purchase dates, links and changed evidence`.

## Task 1.3: Assign and revert

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{adjustments,overrides,ledger-store}.ts`, `src/tools/adjust-transactions.ts`, `src/resources.ts`, `docs/guide/tools/adjust_transactions.md`
- Test: `src/tools/added-transactions.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `readDecided`, `writeOverride`, `shownValues`, `evidenceOf`, `Override`, `DecidedRow`.
- Produces:

```ts
// ledger/adjustments.ts
export function parseProof(value: unknown, field: string): string;               // now exported, unchanged
export interface Adjustment { /* and */ target: { kind: 'account' | 'card'; id: string } | null }  // operation: 'hide' | 'restore' | 'assign' | 'revert'
export interface AdjustmentValues { hidden?: boolean; linked?: boolean; date?: string; occurred_at?: number | null; account_id?: string | null; card_id?: string | null }
// AdjustmentRecord.old_values and new_values: AdjustmentValues
// ledger/overrides.ts
export type Refusal = [list: 'not_line' | 'stale' | 'linked' | 'has_account' | 'wrong_source' | 'no_change', more: Record<string, unknown>];
export function refuseAssign(row: DecidedRow, expected: number, target: { source: number }): Refusal | undefined;
export function refuseRevert(row: DecidedRow, expected: number): Refusal | undefined;
export function assigned(row: DecidedRow, account: string): Override;
export function reverted(row: DecidedRow): Override;
// ledger/ledger-store.ts, private, for all operations; 1.4 offers it through StatementHost
private adjusted(owner: string, id: string, record: { operation: string; actor: 'owner' | 'agent'; reason: string; evidence: string; old_values: AdjustmentValues; new_values: AdjustmentValues }): number;
```

- [ ] **Step 1: Write the tests.**
  - `added-transactions.test.ts`, `describe('assign and revert')`, with a LINE source and alerts beside the wallet of the file: the scenarios of Assigning a transaction, of Reverting what lies over a transaction (what the deleted bill left is put there by `writeOverride`) and of Refused assignments and reverts (the active link by SQL, with `link_id` and `statement_id` in `details.linked`). Further: an account as the target; one call with a `hide` and an `assign`, where the second is stale → neither is done; the same key again → the same answer and one history entry; the history has `date`, `occurred_at`, `account_id` and `card_id` before and after, and the actor `owner`; `changed_since` finds the row; the scenario Identifier of another card.
  - The table "refuses %s": `['the operation revert', …]` becomes the operation `set_settlement` (one row stays), and new rows: `assign` without a target → `adjustments[0].account_id`, with both → `adjustments[0].card_id`, `hide` with `account_id` → `adjustments[0].account_id`, `revert` with `card_id` → `adjustments[0].card_id`. "requires a key and shows two operations" becomes "… four operations" with `['hide', 'restore', 'assign', 'revert']`.
  - `contracts.test.ts`: `assign` and `revert` are refused with `writes_disabled` in the guard contract; a card or account of another owner is `not_found` like an unknown one, without the id.
- [ ] **Step 2: Run them**: they fail on the unknown operations.
- [ ] **Step 3: Implement.** `parseEntry` reads the target by the rules above. `adjustTransactions` checks every entry before it writes: `hide` and `restore` by `refusalOf`, the others by `refuseAssign` and `refuseRevert`; `requireAdjustable` keeps its shape with the longer list of names. The write of each operation is one small function, and each ends in `adjusted`, which raises the revision and stores the history; `adjust` loses its own copy of both. `assigned` keeps the other columns of evidence that is there. The schema text of `transaction_id` no longer says that only an added payment fits.
- [ ] **Step 4: Write the guide**: a table of the four operations, both new arguments, the refusals with what to do, one example each, that `unlink` is the way while a link is active, and that the rate stays that of the message's day. The description in `resources.ts` and of the tool name assigning and reverting.
- [ ] **Step 5: Run** the Verify command of 1.3 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): assign a purchase to an account and revert it`.

## Task 1.4: Links in the ledger

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `statement-links.ts`, `statement-links.test.ts`
- Modify in the same folder: `statement-store.ts`, `statement-comparison.ts`, `statement-match.ts`, `ledger-store.ts` (`statementHost`)
- Test: `statement-comparison.test.ts`, `statement-match.test.ts`, `src/tools/reconcile-transactions.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: 1.1 to 1.3; `requireCurrent`, `CurrentStatement.blocked`, `pairDays`.
- Produces: `StatementLinks`, `LinkPair`, `Target` of design § Links, and

```ts
export interface LinkedPair { entry_id: string; transaction_id: string; link_id: string; link_revision: number; revision: number; date: string; occurred_at: number | null; account_id: string | null; card_id: string | null }
export interface LinkAnswer { statement_id: string; linked: LinkedPair[] }
export type UnlinkAnswer = { statement_id: string } & LinkedPair;
export type PairRefusal = 'entry_linked' | 'transaction_linked' | 'wrong_source' | 'wrong_account' | 'hidden' | 'marked_duplicate' | 'correction_pending' | 'direction_differs' | 'amount_differs' | 'not_compared' | 'not_certain';
// ledger/statement-store.ts
class StatementStore { readonly links: StatementLinks }                          // DeletionPlan.would_delete and the answer of delete get `links: number`
interface StatementHost { adjusted: /* as in 1.3 */; requireWrites(what: string): void }
// ledger/statement-match.ts: `relationOf` is exported and takes Pick<RowFacts, 'account' | 'card'>; RowFacts gets evidence_changed: boolean
// ledger/statement-comparison.ts
export function entryFactsOf(current: CurrentStatement, context: ReadContext): EntryFacts[];
// ComparisonItem.link: { link_id: string; revision: number } | null; ComparisonRow.evidence_changed: boolean; BlockCode gets 'evidence_changed' after 'near_cutoff'
```

- [ ] **Step 1: Write `statement-links.test.ts`** on the setup of `statement-comparison.test.ts` (a `LedgerStore`, messages through `publishRefresh`, statements through `bankStatements`), with a second LINE source and a second account. A helper `state()` reads every `ledger_` table.
  - "links certain pairs": the scenarios Certain pairs, Two pairs, Same day without a time, Late alert, Day only and Posting date only; the actor is `agent`, and the evidence is `Statement entry <id>`.
  - "refuses what is not certain": the scenarios of Pairs that need the owner; a pair whose `link` is blocked by a gap → `not_certain` with its `blocked_by`, and linked with the owner's confirmation; a rejected pairing likewise.
  - "refuses what cannot be linked": one case for each reason of `PairRefusal` but the last, all with `owner_confirmed`, each with its `field` and more fields by the design; two reasons at once → the first of the order; a card's row for a section without a card, and the account's row for a card, are linkable with confirmation. After every case `state()` is as before.
  - "refuses a draft and an overlap"; "stores nothing of a batch with one bad pair", also when it is the last of three; an unknown entry, an entry of an earlier version, of another statement and of another owner → the same `not_found` with `links[1].entry_id`, and so for a transaction.
  - "gives an account to a row without one": the scenarios of Account set by a link; a section without a card gives the account; an added row keeps its own.
  - "undoes a link exactly": for each row of the table of dates, with and without an account: `readDecided` after the unlink equals that of before but for the revision, which is 2 higher; the entry is `pairing_rejected`; linked again it has the same `link_id` and the revision 3; the scenario Assigned by the owner before.
  - "refuses a stale unlink": the scenarios of Stale links; a link of another statement and of another owner → `not_found` with `link_id`; an unlink on a statement that overlaps by now, and on one with a failed read, works.
  - "keeps what a link does not touch": the scenario Categorised purchase, and `ledger_changes` and `ledger_classification_trace` as before.
  - "keeps its date and account through new facts": the scenarios of New reads of a linked transaction and of Changed evidence, each `true` case with the reasons of its entry.
  - "takes the identifier of the same card as no change": an alert with the unknown `x9999` is linked to card A; the owner gives `x9999` to card A in place of its old one → `evidence_changed: false`; after the unlink the row has no direct account and still card A.
  - "keeps what a deleted statement set": the scenarios of Transactions of a deleted statement and of Deleting a statement with links; a posting-only link that set nothing leaves no evidence row, and one over an earlier assignment leaves that one's evidence; a rejected pairing alone changes no transaction; a link between the two calls of `delete` → `stale_token`.
  - "brings back what an earlier bill left": linked with date and account, bill deleted, the same bill saved and linked → after the unlink the date, account and evidence of the first link; after `revert` the message's.
  - "asks the owner again after changed evidence": the scenario Bill saved again, with the code `evidence_changed` in `blocked_by`.
  - "keeps one link for an entry and for a transaction": the scenario Purchase on two bills; E1–T1 taken back, then E1–T2 and E2–T1 confirmed in one call.
  - "links the longest statement quickly": 500 certain pairs beside 5,000 transactions, less than 5 seconds, the faster of two runs.
- [ ] **Step 2: Extend the other tests.** `statement-comparison.test.ts`: `linked` with `evidence_changed` and `correction_pending`; `link` of an item; the token changes with a link, its revision and changed evidence. "deletes the matches of a statement with it" passes as it is. `links: 0` in the exact answers of a deletion in `reconcile-transactions.test.ts`, and in `contracts.test.ts` `link` in the keys of an item and `evidence_changed` in those of its transaction; the same field in "shows a transaction with its facts and its text" of `statement-comparison.test.ts`. `statement-match.test.ts`: `evidence_changed: false` in the builder `row`, and a linked row with changed evidence and a pending correction → `linked`, `evidence_changed`, `correction_pending` in this order.
- [ ] **Step 3: Run them**: they fail on the missing module and fields.
- [ ] **Step 4: Extend the comparison** by design § Comparison. A match row without a `link_id` stays `linked` with `link: null`. `entryFactsOf` is the facts of `entriesOf`.
- [ ] **Step 5: Write `StatementLinks`** in the order of the design. The refusals are an ordered list of small functions over one prepared pair (entry facts, `DecidedRow`, comparison item), so that the first hit wins. Find the item of an entry and the ids that the comparison names through maps, not by a search for each pair. All pairs are checked before the first write.
- [ ] **Step 6: Extend the deletion**: `links` in the plan, the third warning, the token over the active links, `release` before `remove`. Only links with a `link_id` count.
- [ ] **Step 7: Run** the Verify command of 1.4 and `./verify`. All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): link statement entries to purchases and take links back`.

## Task 1.5: The actions `link` and `unlink`

**Files:**
- Create in `packages/bank-mcp/src/tools/`: `linked-purchases.test.ts`, `statement-test-support.ts`
- Modify in `packages/bank-mcp/`: `src/tools/reconcile-transactions.ts`, `src/resources.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: `src/tools/compare-statements.test.ts`, `src/tools/reconcile-transactions.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `bankStatements.links`, `comparison.source`, `ledger.replayed`, `requireReconciliationWrites`, `refresher.refresh`, `parseProof`.
- Produces: both actions with the arguments of design § Tools; `statement-test-support.ts` with what `compare-statements.test.ts` sets up (`open`, `close`, `call`, `ok`, `refused`, `asOwner`, `sql`, `say`, `alert`, `setUp`, `line`, `saved`, `ofA`, `compare`, `fetched`, `match`, `added`, and its mutable state in one object).

- [ ] **Step 1: Move the shared setup** out of `compare-statements.test.ts` without changing an expectation; its tests pass. The file is built and linted with types, as `packages/server/src/test-support.ts` is, so what it reads out of an answer is cast from `unknown` and not from `any`; neither `tsconfig.json` nor `eslint.config.js` changes. It imports nothing of `vitest`, which `tests/release/package-manager.test.ts` allows in test files only: `ok` and `refused` check with `node:assert/strict` and show the answer when it fails, the rates function is a field of the state that the test file fills with its `vi.fn`, and the `beforeEach` and `afterEach` stay in the test files.
- [ ] **Step 2: Write the tests.**
  - `describe('linked purchase scenario 1: links')`: two bills of two cycles, linked one to one through the tool; the number of transactions stays; `has_statement_link`, `statements` in lists and in `analyze_transactions`; one call each with a stale token, another owner's transaction, a transaction of another chat, and an ambiguous pair without confirmation → refused, and the ledger as before; an overlapping bill → `blocked`, also with confirmation.
  - `describe('linked purchase scenario 2: account and date')`: an unassigned alert with a category, a tag and a comment gets card A, the printed day and time, and keeps the rest and its `origin`; a day without a time over another day → `occurred_at: null`; a posting date only → no date; `assign` to an account of the same source, and to one of another → refused.
  - `describe('linked purchase scenario 3: new evidence and unlink')`: a template change and an accepted correction keep date and account; another amount → `evidence_changed`, on the review list and in `compare`; `unlink` gives back what the message says by then and only the account of the link; a retried and an outdated `unlink`; the pair is not linked again without the owner.
  - `describe('linked purchase scenario 4: deletion and revert')`: the deletion keeps date, account, category, comment, origin and history; `revert` with an old revision is refused and with the current one works; no step adds or removes a transaction.
  - Beside them: the scenarios of Links need the current comparison and of Links are private to their owner; the scenario Retried link, with no call of the port the second time; the scenario Reads of links with the guard off; `process.stderr.write` holds no reason, description, amount or merchant; the scenario Card number in a reason.
  - `reconcile-transactions.test.ts`: `{ action: 'link' }` in the refused arguments becomes `{ action: 'replace' }`, and new rows by the scenarios of Invalid links with each missing argument, `links: []`, 501 pairs, an unknown field, one entry twice, a reason without confirmation, `expected_revision: 0`, `comparison_token` for `compare`; `has no action` keeps `replace` and gets `add`, with the message "preview, save, compare, link, unlink, list, get, delete"; the description names eight actions; both actions before setup → `setup_required`.
  - `contracts.test.ts`: both in the writes of `ACTIONS`; `describe('contract: links')`: the keys of both answers, of a refused pair and of `statement_links`; `writes_disabled` for both.
- [ ] **Step 3: Run them**: they fail on the unknown actions.
- [ ] **Step 4: Add the actions** in the order of design § Tools: arguments, `replayed`, guard, for `link` the fetch, then the ledger. The description of the tool says in two sentences what both do; that no action links goes, that none adds stays.
- [ ] **Step 5: Write the guide** by design § Guides, skill and docs: the rows of both actions, a section "Linking" with what a link changes, the table of refusals with what to do, one JSON example each, `evidence_changed` in the tables of reasons and codes, `link` of an item, and `links` and the third warning at `delete`.
- [ ] **Step 6: Run** the Verify command of 1.5, `pnpm run verify` and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): offer link and unlink of statement entries`.

## Task 2.1: Skills, isolation and smoke

**Files:**
- Modify in `packages/bank-mcp/docs/skills/`: `save-statement.md`, `daily-report.md`, `index.md`
- Test: `packages/server/src/skills.test.ts`, `packages/server/src/ledger-isolation.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the tests.**
  - `skills.test.ts`, `placeholders()`: a complete statement of the card `Travel` with one entry that an added payment of that card matches, compared, gives `comparison token`, `entry id` and `transaction id`; `link id` and `link revision` are those of a second pair that the setup links. "runs the calls of save-statement in their order": before the walk an added payment that fits the entry of the skill's example; before each call with a `comparison_token` the walk compares and takes the token, the entry id and the transaction id from the answer, and the link id and revision from the answer of `link`; the actions are `['preview', 'save', 'compare', 'link', 'unlink', 'list', 'get', 'delete', 'delete']`.
  - `ledger-isolation.test.ts`: `link` and `unlink` with a foreign statement id in the list of calls; then, after the present cases, a complete and open bill with period and balances for each of the two, with a payment that Alice links; Bob's open bill with Alice's transaction id and with her `link_id` → `not_found` with `links[0].transaction_id` and `link_id`, like an id that nobody has, and her link stays.
  - `mock-line-smoke.test.ts`, at the end of the same test, before `mock.report()`, after `start('on')`: `ledgerRows` read again; an added payment "Coffee" of 70.00 on 2026-05-20 on the card; the bill saved again with new keys, compared and linked; after `start('off')` `list_transactions` answers the same row with its `statement_links`, and `unlink` is `writes_disabled`; after `start('on')` `unlink`, deletion of the bill and `hide` of the payment → `list_transactions` equals these `ledgerRows`. What stands before is not changed.
- [ ] **Step 2: Run** the Verify command of 2.1: the skill's list of actions fails.
- [ ] **Step 3: Write the skills** by the spec `agent-skills` and design § Guides, skill and docs. `save-statement.md`: the section "Link" after "Compare" with one call of `link` and one of `unlink`, the warnings of a deletion with links and `revert`; the sentence that no tool links goes, that none adds stays. `daily-report.md`: the question about a row with `evidence_changed`, what follows a no after the one write and before the final list, and that a yes changes nothing. The row of `save-statement` in `index.md` names linking.
- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): link purchases in the skill save-statement`.

## Task 2.2: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Run the part of the Verify command after the tests**: it fails.
- [ ] **Step 2: Write.** Both overviews: `link` and `unlink` in the sentence on saved statements in place of "nothing links or adds", and one on `adjust_transactions` with `assign` and `revert`. `README.md`: the rows of both tools. `docs/ARCHITECTURE.md`: the lines of both tools; the guard's list of writes; `ledger/overrides.ts` and `ledger/statement-links.ts` in a paragraph "Links and overrides" after "Comparison of statements": own and shown date and who reads which, `ledger_decided_evidence` and why changed evidence is worked out, `replaced` and the exact unlink, what a deletion leaves; step 17 where the steps are described. Purpose: links of statement entries with existing purchases.
- [ ] **Step 3: Run** the Verify command of 2.2, `pnpm exec openspec validate --all --strict` and `./verify`. All pass.
- [ ] **Step 4: Commit** `docs: describe links of statement entries`.

## Task 3.1: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results, `./verify task-end` among them.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off links of statement entries`.
- [ ] **Step 3: Run** the Verify command of 3.1 on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
