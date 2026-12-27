Planning: detailed

# Comparison of Saved Statements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An agent compares a saved bill with the ledger and gets, for each entry and each transaction in scope, a result with reasons, what blocks an automatic action, and a token that is stale as soon as any of it changes.

**Architecture:** `ledger/statement-match.ts` pairs entries and transactions as a pure function. `ledger/statement-comparison.ts` reads its input in one database transaction, adds blockers, gaps, arithmetic and the token, and stores nothing. The action `compare` of `reconcile_transactions` fetches first and pages the result. Schema step 16 adds the table of links, which only m1/5 writes, and `ledger_sources.unread_since`.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, pairing rules, codes, shapes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules.

## Global Constraints

- One additive schema step, 16; steps 1 to 15 are not edited.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`. `ledger/compare.ts` and `ledger/comparison.ts` are other things and are not touched.
- `compare` changes no transaction, link, statement, revision, category, comment or figure, needs no `idempotency_key`, and works with the writes turned off.
- Exactly the actions `preview`, `save`, `compare`, `list`, `get`, `delete`. No tool, schema or text offers to link, unlink, add from a statement, replace, review an overlap or close; the guide says that no tool does it yet.
- Every query has `owner = ?` and the source of the statement's account. Another owner's id is answered exactly like an unknown one. Nothing of a comparison is logged.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`.
- Tolerances: 1 day for a pair, 5 days for a candidate, 5 days before a posting for a pair and 45 for a candidate, 15 minutes, 10 percent, 5 days before the end of the period.
- Raw text at most 500 characters, through `truncateRawText`; on a transaction only with `include_raw_text`.
- Existing tests are not changed or deleted to make them pass. Only step lists, lists of tables and actions, `unread_since: null` in the expected rows of `ledger_sources` of the upgrade tests, the helper that takes steps out of a ledger, and the two tests that name `compare` as an unknown action are updated.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- No live credentials and no real data in tests. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A message sent at 00:30 in Bangkok is still the day before in UTC: its day is that of the source's timezone (1.4, "places a message on the day of the source").
2. A base currency without a minor unit, and an amount written with Thai digits or thousands separators, is recognised in an unread message (1.2, "reads amounts of any script and currency").
3. A shop name without a significant word, such as `7-11`, agrees with itself and not with every other short name (1.2, "compares short names whole").
4. The card was moved to another account after the statement was saved: `compare` still answers, and the card's rows count as its own (1.4, "compares after a card was moved").
5. The longest statement against a long ledger, 500 entries and 5,000 transactions, is compared within 2 seconds, and so is each page (1.4, "stays quick").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 2.1 → 2.2 → 3.1. 1.2 needs nothing of 1.1; it stays in this order.

- After 1.1 a ledger has an empty table and a column that only the refresh writes; an upgrade makes the copy `before-step-16`. `packages/server/src/ledger-rollback.test.ts` changes in the same task, because it takes steps out of a new ledger.
- After 1.2 and 1.3 there are pure functions without a caller but their tests.
- After 1.4 `bankStatements.comparison` works and deleting a statement deletes its matches; no tool offers a comparison.
- After 1.5 the action is served with its guide. The skill, both overviews, `README.md` and `docs/ARCHITECTURE.md` still say that nothing is compared until 2.1 and 2.2. `pnpm run verify` passes from here on.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Schema step 16 and unread messages

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `schema.ts` (after step 15), `refresh.ts` (`ingest`, `readSource`), `ledger-store.ts` (`publishRefresh`)
- Test: `packages/bank-mcp/src/ledger/{ledger-store,backup,refresh}.test.ts`, `packages/bank-mcp/src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Consumes: `LEDGER_SCHEMA_STEPS`, `FAILURE_LIMIT`, `IngestOutcome`.
- Produces: the table `ledger_statement_matches` and `ledger_sources.unread_since` of design § Schema step 16, and

```ts
// ledger/refresh.ts, readSource: always an object now; `revision` is null when the templates cannot be used
Promise<{ outcomes: IngestOutcome[]; revision: string | null; unreadSince: number | null }>
// ledger/ledger-store.ts, publishRefresh: one more parameter, the last
unread: ReadonlyArray<{ source: SourceRef; since: number | null }> = []
```

- [ ] **Step 1: Extend the tests.**
  - `ledger-store.test.ts`: every list of recorded or applied steps that ends at 15 gets 16, titles "to 15" become "to 16", the table list gets `ledger_statement_matches`, and the upgrade tests that compare whole rows of `ledger_sources` expect `unread_since: null` too. New test "adds step 16 to a ledger at step 15 and changes no row": a ledger of 15 steps by SQL with a source, a LINE transaction and a saved statement with one entry; `applySchemaSteps` returns `[16]`; `SELECT *` of the statement tables, `ledger_transactions` and `ledger_accounts` is equal before and after; the source differs only by `unread_since: null`; `ledger_statement_matches` is empty. New test "keeps one active match for an entry and for a transaction": an `active` row for (E1, T1); a second `active` one for (E1, T2) and for (E2, T1) throws `SQLITE_CONSTRAINT_UNIQUE`; `rejected` rows for both are stored; (E1, T1) twice throws.
  - `backup.test.ts`: "copies a ledger of step 15 as before-step-16", as its neighbour for step 14; `steps: 15` of an upgraded `bank.db` becomes 16.
  - `contracts.test.ts` `TABLES`: `ledger_statement_matches: ['entry', 'transaction_id', 'state', 'created_at', 'updated_at']`, and `unread_since` in `ledger_sources`.
  - `ledger-rollback.test.ts`: `removeSteps14And15` becomes `removeSteps14To16`; it first drops `ledger_statement_matches` and the column `unread_since`, and deletes the three step records. Its expectations stay.
  - `refresh.test.ts`, new `describe('refresh: messages left unread')`, reading `unread_since` of the source by SQL:
    - "keeps the time of the oldest message it did not reach": seven failing messages at 1 to 7 ms → 6 after the first refresh, where the limit of five ends it; after the texts stop failing and refreshes run → `null`.
    - "counts everything as unread when the templates cannot be loaded": a broken template file → 0; the file repaired → `null`.
    - "leaves nothing unread when it reads all", also with one failed message → `null`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts`: the new and extended tests fail, no other.
- [ ] **Step 3: Add step 16** with the SQL of the design and a comment in the style of its neighbours: what a row is, why `state` has no CHECK, that `compare` reads it and m1/5 is the first to write it, and what 0 and `NULL` mean in `unread_since`.
- [ ] **Step 4: Report and store the unread messages.** `readSource` keeps its loop; after it, the smallest `message.createdAtMs` of `plan.slice(outcomes.length)`, else `null`. Where it returned `null` it returns `{ outcomes: [], revision: null, unreadSince: 0 }`; `ingest` adds a revision only when there is one, so nothing else changes. `publishRefresh` sets the column in its transaction.
- [ ] **Step 5: Run** the Verify command of 1.1 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): keep links of statement entries and unread messages`.

## Task 1.2: Merchant words and message evidence

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `merchant-words.ts`, `merchant-words.test.ts`, `message-evidence.ts`, `message-evidence.test.ts`

**Interfaces**

- Consumes: nothing of the ledger.
- Produces:

```ts
// ledger/merchant-words.ts
export interface MerchantText { text: string | null; merchant: number | null } // the owner's merchant for the text, if any
export type Fit = 'same' | 'other' | 'unknown';
export function significantWords(text: string): string[];   // normalised, in order, each once
export function merchantFit(a: MerchantText, b: MerchantText): Fit;
// ledger/message-evidence.ts
export function isHold(text: string): boolean;
export function statesAmount(text: string, minor: number, digits: number): boolean;
```

- [ ] **Step 1: Write the tests** as tables.
  - `significantWords`: `STARBUCKS SILOM BANGKOK` → `starbucks`, `silom`; `The Payment 1234 TH` → none; `ＣＡＦＥ ＡＭＡＺＯＮ` (full width) → `cafe`, `amazon`; `ร้านกาแฟ สีลม` → both words with their vowel marks.
  - `merchantFit`, each both ways. `same`: `STARBUCKS SILOM BANGKOK` / `Starbucks Coffee`; `GRAB*A-123` / `GrabTaxi` (start of a word of 4 characters); `7 ELEVEN` / `7-Eleven`; any two texts with equal `merchant` 3. `other`: `COFFEE SHOP SILOM` / `ร้านกาแฟ สีลม`; `TOPS BANGKOK` / `BIG C BANGKOK`; `ABC` / `ABCDEF` (three characters are no start). `unknown`: a `null` or blank text on one side, also when the other has a merchant.
  - "compares short names whole": `7-11` / `7 11` is `same`; `7-11` / `7-12` and `7-11` / `KFC` are `other`.
  - `isHold`: true for `Authorization hold THB 1`, `authorisation HOLD`, `Pre-authorized 500`, `Hold placed`, `กันวงเงิน 500 บาท`; false for `authorized 500 at Cafe`, `authorization code 123`, `household 20`, `Holder`.
  - "reads amounts of any script and currency": `statesAmount(text, 12000, 2)` is true for `120.00`, `฿120`, `120 บาท`, `๑๒๐.๐๐`, `120,00`, `ใช้จ่าย 10/12 14:30 120.00 บาท`, `card 1111 120.00`, `120.00 1,500.00`; false for `1120.00`, `120.005`, `120.50`, `12000`. `statesAmount(text, 123456700, 2)` is true for `1,234,567.00`, `1.234.567,00`, `1 234 567`. `statesAmount('จ่าย 1,500 เยน', 1500, 0)` is true, and `statesAmount('1.500', 1500, 3)` (KWD) is true.
- [ ] **Step 2: Run them**: they fail on the missing modules.
- [ ] **Step 3: Write both modules** by design § Merchants and texts. `statesAmount` first maps every `\p{Nd}` to its ASCII digit, takes each run of digits with single separators between them that no digit touches, and reads a run by every interpretation the design allows: a last separator `.` or `,` with at most `digits` digits after it as the decimal point, or all separators as thousands with groups of three. A run with blanks is also read in every stretch between them, since `30 120.00` can be a time and an amount. One match is enough.
- [ ] **Step 4: Run** the Verify command of 1.2 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): compare merchant texts and read evidence in messages`.

## Task 1.3: Pairing

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-match.ts`, `packages/bank-mcp/src/ledger/statement-match.test.ts`

**Interfaces**

- Consumes: 1.2; `dayMs`, `dayText` of `dates.ts`.
- Produces: `EntryFacts` and `RowFacts` as in design § Input of the pairing, and

```ts
export type StatementResult = 'matched' | 'settlement_difference' | 'description_difference' | 'amount_difference'
  | 'ambiguous' | 'statement_only' | 'ledger_only' | 'prior_decision';
export interface Days { from: string; to: string }
export interface MatchInput {
  account: string;                              // of the statement
  sections: ReadonlyArray<{ card_id: string | null }>; // EntryFacts.section is the index
  period: Days | null;
  entries: readonly EntryFacts[];               // in the order of saving
  rows: readonly RowFacts[];
  rejected: ReadonlySet<string>;                // rejectionKey of each rejected pairing
}
export interface EntryResult { entry_id: string; result: StatementResult; reasons: string[]; rows: string[] } // rows by seq
export interface RowResult { row: string; result: 'ledger_only' | 'prior_decision'; reasons: string[] }
export interface MatchResult { entries: EntryResult[]; left: RowResult[] }
export const rejectionKey = (entryId: string, rowId: string): string => `${entryId} ${rowId}`;
export function addDays(day: string, days: number): string;
export function pairDays(entry: EntryFacts): Days | null;
export function searchDays(entry: EntryFacts): Days | null;
/** Whether a day is on or after the fifth day before the last day of the period. */
export function nearEnd(day: string, period: Days): boolean;
export function matchStatement(input: MatchInput): MatchResult;
```

- [ ] **Step 1: Write the tests** with builders `entry(change?)` (section 0 of card `card-a`, purchase and posting date 2026-12-10, `Starbucks Silom`, out, 120.00 THB) and `row(change?)` (equal facts, `Starbucks`, account `bank`, card `card-a`, origin `line`, base amount 120.00), and `run(entries, rows, more?)` with the period 2026-12-06 to 2027-01-05. Each case asserts `result`, `reasons` and `rows` of every entry and `left`.
  - "pairs what is certain": equal facts; one day before and after; two days apart → `ambiguous`, `date_differs`; posting date only with a row 5 days before and 1 after → `matched`, 6 before → `date_differs`, 45 before → `date_differs`, 46 before → `statement_only`.
  - "never pairs by order": the spec scenarios of Several possible pairs, among them times 10 and 20 minutes apart, equal days with two different times (`ambiguous`), two entries and one row, one entry and two rows.
  - "sees rivals": an unassigned row, one without a merchant, one of the account without a card, one whose pending correction proposes the entry's facts; hidden, marked, hold, linked elsewhere and rejected rows are none; the row that is `unsure` to an equal entry of the other section makes both entries `ambiguous`; a pair that falls makes its row a rival of another group, both orders of the groups.
  - "keeps the merchant apart": `description_difference` with `merchant_differs` and `merchant_missing`; its row still prevents `statement_only` of an entry two days later; a rival whatever its merchant → `ambiguous`.
  - "knows the relation": other card, other account, opposite direction → `statement_only`; unassigned → `unassigned`; the account's row without a card for a card section and a card's row for the account section → `card_unclear`; two sections of two cards with equal entries.
  - "collects candidates": the spec scenarios of Candidates of an entry, Amounts that are not equal and Amounts that cannot be compared; 10 % exactly is in and one minor unit more is out; for an entry with a posting date only, a near amount and a foreign row 12 days earlier; `amount_difference` turns to `ambiguous` when a second entry has the row; no complete day → `date_incomplete`.
  - "takes what is settled": the 10 and 12 January scenario of Transactions that are taken; linked rows; the rejected row that is linked to another entry.
  - "returns prior decisions": the spec scenarios of Prior decisions and of Links and rejected pairings; a hidden row and one that is two days off → `ambiguous`, and a hidden row beside an equal one of the day → `matched`; a rejected row of another card and 40 days away; a match with an entry that is not in the input → `linked_elsewhere`.
  - "doubts a pending correction": the spec scenario Proposed amount; a proposed other day, direction and currency; a proposal with `same_account: false` for a row of another card → candidate.
  - "lists the rest": the spec scenarios of Transactions without an entry and Reasons of a transaction without an entry; hidden and linked elsewhere → `prior_decision`; outside the period → absent; no period → the days of the entries; a card without a section with and without a section for the account.
  - "settles amounts": base amount 118.00 → `settlement_difference`; `null` → `not_valued`; foreign original with equal and other value.
  - "gives the same result for a shuffled input": 30 entries and 40 rows from a fixed seed over three merchants, three amounts and ten days, with links, rejections and unassigned rows; 20 shuffles of `entries` and `rows` give equal results by entry id and row id.
- [ ] **Step 2: Run them**: they fail on the missing module.
- [ ] **Step 3: Write `matchStatement`** as the five steps of design § Pairing, one function each, on a private state that holds the result of each entry and the settled rows. Edges come from one predicate `fits(entry, facts, relation)`; the proposed facts of a correction go through the same predicate. Groups are the connected components of the edges, worked out over sorted ids. The check for rivals repeats until no pair falls. Look rows up by day in a map, so that no entry is compared with every row.
- [ ] **Step 4: Run** the Verify command of 1.3 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): pair statement entries with transactions`.

## Task 1.4: The comparison

**Files:**
- Create in `packages/bank-mcp/src/ledger/`: `statement-comparison.ts`, `statement-comparison.test.ts`
- Modify: `packages/bank-mcp/src/ledger/statement-store.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts` (`statementHost`)

**Interfaces**

- Consumes: 1.1 to 1.3; `checkStatement`, `canonicalJson`, `formatAmount`, `dayAt`, `startOfDay`, `instantAt`, `ACCOUNT_JOIN`, `MerchantRules.classify`.
- Produces:

```ts
// ledger/statement-store.ts
export interface StatementHost { /* and in addition: */
  source(number: number): LedgerSource;
  merchantOf(owner: string): (text: string | null) => number | null;
  read<T>(work: () => T): T;                 // one database transaction, nested in a running one
}
export interface CurrentStatement {
  record: StatementRecord; account: AccountRow; versionId: string; statement: Statement;
  entries: StatementEntryRecord[]; overlaps: Array<{ id: string; revision: number }>; blocked: BlockedBy;
}
class StatementStore {
  readonly comparison: StatementComparison;
  current(owner: string, statementId: string): CurrentStatement; // setup_required, then not_found
}
// ledger/statement-comparison.ts
export type BlockCode = 'draft' | 'overlap' | 'refresh_failed' | 'not_caught_up' | 'unread_messages' | 'failed_read' | 'deferred_read'
  | 'near_cutoff' | 'unparsed_message' | 'card_unidentified' | 'outside_period';
export interface Comparison { head: Record<string, unknown>; token: string; items: ComparisonItem[] } // head: the answer without token, items and cursor
export class StatementComparison {
  constructor(host: StatementHost, statements: { current(owner: string, statementId: string): CurrentStatement });
  /** The source to fetch before a comparison; throws `setup_required` and `not_found`. */
  source(owner: string, statementId: string): LedgerSource;
  compare(owner: string, statementId: string): Comparison;
  /** Throws `conflict` with `details.reason: 'stale_comparison'` when `token` is not that of the ledger as it is now. */
  requireCurrent(owner: string, statementId: string, token: string): Comparison;
}
```

`ComparisonItem` is `Item` of design § Answer with whole lists; each transaction carries its whole raw text and the id of its pending correction, which the tool cuts and drops.

- [ ] **Step 1: Write the tests** on a `LedgerStore` in a temporary folder with a clock at 2027-01-10, a LINE source with an account and the cards A (`x1111`) and B (`x2222`), and a standalone account. Messages and their transactions go in through `publishRefresh`, as in `ledger-store.test.ts`; links and rejections by SQL; statements through `bankStatements`.
  - "reads one source of one owner": the same facts for another owner and on another source are absent; `scope` has the cards, `covers_account` and the days from the earliest search day or the period to the latest; a draft with only `MM-DD` days and no period → `from` and `to` are `null`.
  - "blocks the whole statement": `draft`; `overlap`; `last_error` → `refresh_failed`; never caught up, and caught up on a day before both today and `scope.to` → `not_caught_up`; caught up after `scope.to` and before today → free.
  - "blocks an entry": the spec scenarios of Messages that block an action, Plausible messages without a transaction and both boundary requirements; `unread_since` at the last millisecond of the last search day blocks and one later does not; the failed re-read of the pair's own message, sent 60 days earlier, blocks `link`; for a standalone account only `draft`, `overlap`, `near_cutoff`, `outside_period` appear.
  - "places a message on the day of the source": sent 2026-12-16T17:30:00Z, which is 17 December 00:30 in Bangkok; the last search day is 16 December → it does not block the entry.
  - "lists the gaps whatever the result": `card_unidentified` with its `card_id`, `failed_read` with the number of messages, `unread_messages` with `since`, on a statement whose entries are all `ambiguous`; no `draft` and no `overlap`.
  - "does the arithmetic of the links only": the spec scenarios of Arithmetic of the linked transactions; a linked transaction without a value counts in `unvalued`; `extracted` equals `checks` of `get`; `settlement` has `-5.00` in the spec scenario Purchase abroad.
  - "changes the token with what it covers": one row for each change: a new alert that fits, one that is `ledger_only`, `hide`, a raised revision, a link, a rejection, a pending correction, an overlap, a second version of a draft, `last_error`, `unread_since`, an identifier given to a card, the eleventh candidate. "keeps the token": category, tag, comment, a new message of another source, a restart, a second call.
  - "refuses a stale token inside a write": `store.write(owner, {}, () => comparison.requireCurrent(...))` passes with the token of now, and with an old one throws `conflict` with `details: { reason: 'stale_comparison' }` and writes nothing.
  - "changes nothing": every `ledger_` table is equal before and after `compare`.
  - "deletes the matches of a statement": a statement with an active and a rejected match is deleted → `ledger_statement_matches` has only the row of another statement, and the transactions are as before.
  - "uses the merchants of the owner": an entry `ACME HOLDINGS` and an alert of that day and amount at `Landlord` are a `description_difference`; with a merchant of the owner whose patterns cover both texts they are `matched`.
  - "compares after a card was moved" to another account of the same source by `updateCard`: the entry is still `matched` with the card's row.
  - "stays quick": 500 entries and 5,000 transactions with 20 merchants and 30 amounts over 60 days: `compare` takes less than 2 seconds.
- [ ] **Step 2: Run them**: they fail on the missing module.
- [ ] **Step 3: Extend the store and the host.** One private function of `StatementStore` turns the rows of a version into a `Statement`, for `describe` and `current`. `remove` deletes the matches of the entries of all versions before the entries. `read` is `database.transaction(work)()`; `merchantOf` builds the owner's rules once and returns `classify(text).merchant?.id ?? null`.
- [ ] **Step 4: Write `StatementComparison`** in small functions: read the entries, rows, corrections, matches and messages; match; blockers for each entry; gaps; arithmetic by `checkStatement` on a `Statement` whose entries are the linked rows; items; token. A row's card relation comes from its card id, as `ACCOUNT_JOIN` gives it, so a moved card keeps its rows; its account matters only when it has no card or the section has none. The rows and messages are read by day and by time, not one query for each entry. `unread_since` is read with `host.prepared` by the number of the source and does not go into `LedgerSource`, whose fields other tools answer.
- [ ] **Step 5: Run** the Verify command of 1.4 and `./verify`. All pass. The limit of `ledger-store.ts` in `biome.json` stays as it is.
- [ ] **Step 6: Commit** `feat(bank-mcp): work out the comparison of a saved statement`.

## Task 1.5: The action `compare`

**Files:**
- Create: `packages/bank-mcp/src/tools/compare-statements.test.ts`
- Modify in `packages/bank-mcp/`: `src/tools/reconcile-transactions.ts`, `src/resources.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: also `src/tools/reconcile-transactions.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `bankStatements.comparison`; `deps.refresher.refresh`, `fetchFields`, `decodeCursor`, `encodeCursor`, `queryHash`, `isPosition`, `parseLimit`, `optionalBoolean`, `truncateRawText`.
- Produces: the action `compare` with `statement_id` (required), `include_raw_text`, `limit`, `cursor`, answering design § Answer. The cursor is `encodeCursor('comparison', queryHash({ statementId, withText }), [token, offset])`.

- [ ] **Step 1: Write the tests.** `compare-statements.test.ts` takes over the harness of `reconcile-transactions.test.ts` (`open`, `close`, `restart`, `call`, `ok`, `refused`, `asOwner`, `sql`, a clock), with a LINE source `c-bank` whose template reads `<x1111> PAY 120.00 THB at Starbucks on 2026-12-10` with the account, amount, currency, merchant and date, cards A and B with identifiers, a bill for the period 2026-12-06 to 2027-01-05, and `alert(text, sentAt)` that adds to what the fake port holds.
  - `describe('comparison scenario 1: scope and candidates')`: a bill of several pages of results with cards A and B; purchase date before the period; prior links; candidates that are added, hidden, marked and unassigned; a missing alert in the period → `add` allowed; `outside_period`, `card_unidentified` and an unassigned candidate prevent it; an overlap → no action allowed.
  - `describe('comparison scenario 2: results')`: one bill that yields all eight results, each with its ids and reasons and in `counts`; equal purchases never paired by order; the other direction; a day apart and a shorter merchant name; more than ten candidates with `transactions_total`.
  - `describe('comparison scenario 3: gaps')`: the fetch fails → the answer has `incomplete` and `refresh_failed`; a template that times out → `failed_read`; a changed template with a message still due → `deferred_read`; an unread message with the amount → `unparsed_message` with its `raw_text`; a hold; a foreign alert without a rate; a transfer on another account of the same chat that is not named.
  - `describe('comparison scenario 4: token and arithmetic')`: a new alert, an overlap saved, a comment (same token); `extracted` beside `linked` before and after a link; the answers of `list_transactions`, `analyze_transactions` and `ledger_status` and all `ledger_` tables but the times of the catch-up are equal before and after two comparisons; the pages with `limit: 2` give every result once with one token and no call of the port after the first; a row hidden between two pages → `conflict`, `stale_comparison`; a cursor of another statement, of `list`, and with another `include_raw_text` → `invalid_argument`.
  - "shows text only when asked", with a message of 600 characters → 500 and `…`; "keeps two owners apart": B compares the same bill without A's alerts, and A's statement is `not_found` for B without a fetch; `process.stderr.write` holds no description, amount or merchant.
  - `reconcile-transactions.test.ts`: the table of refused arguments gets `{ action: 'link' }` in place of `{ action: 'compare' }`, and new rows `{ action: 'compare' }` → `statement_id`, `{ action: 'compare', statement_id: 's', version_id: 'v' }` → `version_id`, `{ action: 'compare', statement_id: 's', include_raw_text: 'yes' }` → `include_raw_text`, `{ action: 'compare', statement_id: 's', limit: 0 }` → `limit`; the description names six actions, and the argument says "One of preview, save, compare, list, get, delete."; `has no action` keeps `link` and `replace` with the new list; `compare` before setup → `setup_required`; with the writes off `compare` answers the same token as before.
  - `contracts.test.ts`: `compare` in the reads of `ACTIONS`; new `describe('contract: comparison')`: the keys of the answer, of an entry item, of a transaction item, of a transaction and of `automatic_action`; every entry has a result and a boolean `allowed`; `requireCurrent` with an old token is `conflict` with `stale_comparison` for a caller inside `store.write`.
- [ ] **Step 2: Run them**: they fail on the unknown action.
- [ ] **Step 3: Add the action.** Check the arguments first, then without a cursor `comparison.source`, `refresher.refresh(owner, [source])`, `compare`; with one `requireCurrent` with its token. Cut the lists of an item to 10 and 5 and the texts, and drop the raw text without the option. `next_cursor` is `null` on the last page; `fetchFields` only on the first. `runTool` gets an async function. The description says in two sentences what `compare` does and that it changes nothing; "nothing is compared with the ledger" goes.
- [ ] **Step 4: Write the guide**: the row of the action and a section "Comparing" with an example call; a table of the eight results with what to do; a table of the reasons; `automatic_action` with a table of the codes, what to do about each, and that no tool links or adds yet; `gaps`; `arithmetic`; the token, pages and `stale_comparison`; the row `conflict` of the errors. The opening no longer says that nothing is compared. The description in `TOOL_GUIDES` of `resources.ts` names comparing.
- [ ] **Step 5: Run** the Verify command of 1.5, `pnpm run verify` and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): compare a saved statement with the ledger`.

## Task 2.1: Skill, isolation and smoke

**Files:**
- Modify: `packages/bank-mcp/docs/skills/save-statement.md`, `packages/bank-mcp/docs/skills/index.md`
- Test: `packages/server/src/skills.test.ts`, `packages/server/src/ledger-isolation.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the tests.**
  - `skills.test.ts`, "runs the calls of save-statement in their order": the actions are `['preview', 'save', 'compare', 'list', 'get', 'delete', 'delete']`.
  - `ledger-isolation.test.ts`: `{ action: 'compare' }` in the list of calls with a foreign id; after Bob saved his own bill his `compare` has no transaction of Alice.
  - `mock-line-smoke.test.ts`, after `save`: `compare` answers `counts` with `statement_only: 2`, `ledger_only: 1`, `prior_decision: 1` and 0 for the rest, and a `comparison_token` of 64 characters. No entry names a "Lunch" row: both are of the account without a card, on the last day of the period, so the first is `ledger_only` with `card_unclear` and `near_cutoff`, and the hidden one `prior_decision` with `hidden`; after the restart with writes off it answers the same `counts` and token; `list_transactions` stays equal to `ledgerRows`.
- [ ] **Step 2: Run** the Verify command of 2.1: the skill's list of actions fails.
- [ ] **Step 3: Write the skill section "Compare"** between "Save" and "Go on later" by the spec `agent-skills`, with one call `{ "action": "compare", "statement_id": "<statement id>" }`: read all pages; begin again on `stale_comparison`; tell the owner what fits, what is missing, what the ledger has besides, what is not clear and why, and the gaps, in plain words; with `refresh_failed` say that alerts may be missing for this reason; show equal purchases with all candidates and settle none by guessing; nothing changed, and no tool links or adds from a statement yet. A step in "Order of work", the "When to use" line and the row in `index.md` name comparing; the sentence that the ledger does not yet compare goes.
- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): show a comparison in the skill save-statement`.

## Task 2.2: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Run the part of the Verify command after the tests**: it fails.
- [ ] **Step 2: Write.** Both overviews: `compare` in the row and the sentence on saved statements. `README.md`: the tool's row says that it compares a statement with the ledger and changes nothing by it; where the copies are named, `before-step-16`. `docs/ARCHITECTURE.md`: `compare` in the line of the tool, instead of "It reads no transaction and changes none"; a paragraph "Comparison of statements" after "Saved statements" with the four modules, that nothing is stored, the token and `requireCurrent`, and `ledger_statement_matches`, which m1/5 writes; `unread_since` at Ingest; the number of schema steps where it is named. Purpose: "the comparison of a saved statement with the ledger" after the saved statements.
- [ ] **Step 3: Run** the Verify command of 2.2, `pnpm exec openspec validate --all --strict` and `./verify`. All pass.
- [ ] **Step 4: Commit** `docs: describe the comparison of statements`.

## Task 3.1: Gate

- [ ] **Step 1: Write `handoff.md`** by `openspec/templates/handoff.md`, with the commands that ran and their results, `./verify task-end` among them.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the comparison of statements`.
- [ ] **Step 3: Run** the Verify command of 3.1 on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
