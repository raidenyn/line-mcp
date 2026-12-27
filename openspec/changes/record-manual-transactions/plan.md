Planning: detailed

# Manual Ledger Entries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An owner adds payments that no bank message reports to any account of the expense ledger, and hides or restores them with a reason, evidence and a history.

**Architecture:** An added payment is a row of `ledger_transactions` with `origin = 'manual'` and a direct reference to its account or card, so lists, filters, figures and classification work as they are. Hiding is a flag on the row with a log in `ledger_adjustments`, and `ledger/filter-sql.ts` alone decides what a hidden row is left out of. Two new tools write; the store copies `bank.db` before the schema step.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behavior), `design.md` (contracts and where each part goes), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the contracts.

## Global Constraints

- One additive schema step, 14; steps 1 to 13 are not edited.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`; no refusal repeats a card number, and no log holds a description, reason or evidence.
- Another owner's id is answered exactly like an unknown one.
- No tool, schema or text offers a saved statement entry, `revert`, `set_settlement`, `correct` or the hiding of a LINE transaction.
- Existing tests are not changed or deleted to make them pass. Only counts, step lists, lists of names and exact row objects that this task extends get the new entries, and the exception for `marked_duplicate` in the filter test of `contracts.test.ts` also covers `hidden` (1.2). Tests that compare a row before and after a change of its facts, reversal mark or base amount as `{ ...before, … }` also expect the raised `revision`, because the spec now says so; nothing else in them changes, and 1.2 names them.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- No live credentials and no real data in tests. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong. Each has a test below:

1. The same call with the same key is sent again while the first one still waits for a rate: one payment, equal answers (1.3, "stores a call sent twice at once only once").
2. A time that a clock change skips, such as 02:30 on 2026-03-29 in Europe/Berlin, is stored under the given day with one stable instant (1.3, "keeps the day of a time that a clock change skips").
3. A card is moved to another account of its source: its added rows show the new account, as LINE rows do (1.3, "follows a card to another account").
4. A tag that only a hidden row carries cannot be deleted, and the calls of the hint do take it off (1.4, "frees a tag that a hidden row carries").
5. The ledger file is not `0600`, or the umask is wide: the copy gets the mode of the original and never a wider one (1.1, "gives the copy the mode of the ledger").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 2.1 → 2.2 → 3.1.

- After 1.1 an upgraded ledger has the new columns with their defaults, and nothing reads them.
- After 1.2 rows show the new fields and can be filtered by `hidden`, but no tool makes an added or a hidden row. All answers for LINE rows are as before, but for the new fields.
- After 1.3 and 1.4 the tools work. `packages/server` tests with exact tool lists, the check "a call of each bank tool in a skill" and the smoke inventory fail until 2.1. `./verify` does not run them for a change of `bank-mcp`, and the branch is not pushed in between.
- After 2.1 everything is served and `pnpm run verify` passes. Counts and descriptions in the docs are old until 2.2.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Schema step 14 and the copy

**Files:**
- Create: `packages/bank-mcp/src/ledger/backup.ts`, `packages/bank-mcp/src/ledger/backup.test.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts` (after step 13), `packages/bank-mcp/src/ledger/ledger-store.ts` (constructor)
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

**Interfaces**

- Consumes: `SchemaStep`, `applySchemaSteps`, `LedgerStoreOptions.steps`.
- Produces: `copyBeforeSteps(db: Database.Database, dbPath: string, steps: readonly SchemaStep[]): string | null` and the columns and table of design § Schema step 14.

- [ ] **Step 1: Write `backup.test.ts`** on files in a temporary folder. A helper `previous()` builds `bank.db` with `applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), NOW)`, one owner, one LINE source and one transaction by SQL, as `writePreviousLedger` in `tools/standalone-accounts.test.ts`. `files()` lists the folder without `-wal` and `-shm`.
  - "copies a ledger before a pending step": open and close `LedgerStore` twice → `files()` equals `['bank.db', 'bank.db.before-step-14']`; the copy has 13 rows in `ledger_schema_steps`, the transaction, no column `origin`, and `PRAGMA integrity_check` gives `ok`; `bank.db` has step 14.
  - "copies nothing for a new or a current ledger, or in memory".
  - "gives the copy the mode of the ledger": `chmodSync(path, mode)` for `0o600` and `0o640`, `process.umask(0)` during the open and set back in `finally` → `statSync(copy).mode & 0o777` equals `mode`.
  - "never overwrites a copy": after one upgrade put the bytes of the copy back into `bank.db` and open again → the first copy has the same bytes as before, and `bank.db.before-step-14.2` exists; a third time gives `.3`.
  - "does not start without a copy": make a folder named `bank.db.before-step.tmp` with a file in it, so that the temporary file cannot be made → the constructor throws, `bank.db` still has 13 steps and its row, and no `before-step-14` exists. Opening it with `better-sqlite3` afterwards works, so the connection was closed.
  - "removes its own copy when a step fails": `steps: [...LEDGER_SCHEMA_STEPS.slice(0, 13), { step: 14, sql: 'NOT SQL' }]` with an earlier `bank.db.before-step-14` present → throws, only the earlier copy is left, `bank.db` has 13 steps.
  - "replaces a partial copy of an interrupted start": a file `bank.db.before-step.tmp` with the text `half` → the start succeeds, the file is gone and `bank.db.before-step-14` is whole.

- [ ] **Step 2: Extend `ledger-store.test.ts`.** Every list of recorded steps gets `{ step: 14 }`, the test names "to 13" become "to 14", the list of tables gets `ledger_adjustments`, and whole transaction rows in the upgrade tests get `origin: 'line'`, `direct_account: null`, `revision: 1`, `hidden: 0`. New test "adds step 14 to a ledger at step 13: every row is of a bank message and otherwise unchanged": a ledger of 13 steps with a checked transaction with a comment and a tag, a marked duplicate and a converted one; read `SELECT *` of `ledger_transactions`, `ledger_changes`, `ledger_classification_trace` and `ledger_transaction_tags` before; after opening each transaction equals its old row plus `{ origin: 'line', direct_account: null, revision: 1, hidden: 0 }`, and the other tables are equal. In `contracts.test.ts` `TABLES`: `ledger_transactions` also `origin`, `direct_account`, `revision`, `hidden`; new `ledger_adjustments: ['transaction_id', 'operation', 'actor', 'reason', 'evidence', 'at', 'revision', 'old_values', 'new_values']`.

- [ ] **Step 3: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts`: the new and extended tests fail, no other.

- [ ] **Step 4: Add step 14** to `LEDGER_SCHEMA_STEPS` with the SQL of design § Schema step 14 and a comment in the style of its neighbours: what `direct_account` holds, and why `operation` and `actor` have no CHECK.

- [ ] **Step 5: Write `copyBeforeSteps`** by design § Copy before a step. The first pending step is the lowest one above `MAX(step)`; look for the table in `sqlite_master` first. Remove a left temporary file with `rmSync(tmp, { force: true })`, which throws for a folder. On an error of the copy remove the temporary file, if it is one, and throw the first error.

- [ ] **Step 6: Call it in the constructor**, between the registered functions and `applySchemaSteps`, inside the `try` that closes the connection. Take both into a private function `upgrade(db, dbPath, steps, now)` that removes the copy it made when the steps throw.

- [ ] **Step 7: Run** the Verify command of 1.1 and `./verify`. All pass.

- [ ] **Step 8: Commit** `feat(bank-mcp): copy the ledger before a schema step and add step 14`.

## Task 1.2: Rows, revision and hidden rows

**Files:**
- Create: `packages/bank-mcp/src/ledger/adjustments.ts` (the type only), `packages/bank-mcp/src/tools/transaction-row.ts`, `packages/bank-mcp/src/tools/added-transactions.test.ts`
- Modify in `packages/bank-mcp/src/`: `ledger/filter-sql.ts`, `ledger/filter.ts`, `ledger/figures.ts`, `ledger/ledger-store.ts`, `tools/list-transactions.ts`; the descriptions in `tools/analyze-transactions.ts`, `tools/classify-transactions.ts`, `tools/ledger-status.ts`; `biome.json`; `packages/bank-mcp/docs/guide/tools/list_transactions.md`
- Test: also `packages/bank-mcp/src/contracts.test.ts`; existing expectations in `ledger/refresh.test.ts`, `ledger/filter.test.ts`, `tools/corrections.test.ts`, `tools/manage-templates.test.ts`, `tools/list-transactions.test.ts` of the same package and in `packages/server/src/ledger-import.test.ts`

**Interfaces**

- Consumes: the columns of 1.1.
- Produces:

```ts
// ledger/adjustments.ts
export interface AdjustmentRecord { operation: string; actor: string; reason: string; evidence: string; at: number; revision: number; old_values: { hidden: boolean }; new_values: { hidden: boolean } }

// ledger/ledger-store.ts
interface LedgerTransaction { /* as today */ origin: 'line' | 'manual' | 'statement'; revision: number; hidden: boolean; /** Oldest first, when asked for. */ adjustments: AdjustmentRecord[] }
interface TransactionQuery { /* as today */ /** Read the adjustments too. */ adjustments?: boolean }

// tools/transaction-row.ts
export interface RowParts { text?: boolean; changes?: boolean; adjustments?: boolean }
export function toRow(row: LedgerTransaction, base: string, parts?: RowParts): Record<string, unknown>;

// ledger/filter-sql.ts
export const OPEN_SHOWN: string; // in place of OPEN_UNMARKED
export function visibilityConditions(filter: TransactionFilter, named: boolean): string[];
```

- [ ] **Step 1: Write the tests.** `added-transactions.test.ts` takes over the harness of `tools/standalone-accounts.test.ts` (`open`, `close`, `restart`, `call`, `ok`, `refused`, `asOwner`, `sql`, `port`), with a clock `now` that a test can move, a list `lineMessages` that the fake port serves from `catchUp` and `read`, and `rates` as a `vi.fn` that a test can replace. `describe('added transaction rows')` writes added rows by a helper `insertRow(values)` in SQL (`origin 'manual'`, `direct_account`, `account_identifier NULL`), and hides by `UPDATE ledger_transactions SET hidden = 1`.
  - "shows a row of a bank message as it was, with the new fields": `origin: 'line'`, `revision: 1`, `statement_links: []`, `hidden: false`, and no `adjustment_history`; with `include_adjustment_history: true` it is `[]`.
  - "finds the account by the direct reference": a row on a standalone account, one on its card, one on a LINE card; the records have no identifier at first → `account` and `card` of each; `filter.accounts`, `filter.cards`, `has_account`, `has_card` and `group_by: ['account']`, `['card']` have each once. Then `update_account` and `update_card` give every record an identifier → the rows are equal to those before.
  - "leaves a hidden row out unless asked for": the lists of the spec scenario "Asked for", each with and without; `summary`, `analyze_transactions`, `unvalued`, and `open`, `needs_review` of `ledger_status` equal those of a ledger without the row.
  - "names hidden as the reason": `analyze_transactions` and `include_summary` with `filter: { hidden: true }` → `left_out` equals one entry `hidden` with the count and amount, also for a hidden refunded one; `total.count` is 0.
  - "keeps hidden and marked apart": the spec scenario "Hidden marked duplicate", and `{ hidden: true, marked_duplicate: false }` finds only the hidden unmarked one.
  - "tags hidden rows only when the filter asks": a `tags` entry with `filter: {}` matches the shown rows, one with `{ hidden: true }` the hidden one.
  - "makes the token of a page stale": the spec scenario "Page that the owner saw", with an `auto` row.
  - "raises the revision with each change of the facts": the spec scenario "What changes it", with a template edit as in `ledger/refresh.test.ts` and `now` moved by 30 minutes for the rate.
  - "raises the revision when a correction is accepted, and not when it is rejected".
  - "reads the adjustments": two entries by SQL → `adjustment_history` of the row in their order, `hidden` as booleans; `changed_since` of their day finds the row, and that of the day after does not; with two rows, one hidden and one hidden and restored on that day, `changed_since` finds the second and with `hidden: true` the first.
  - "lets the history change between pages": first page with `limit: 1`, second with the cursor and `include_adjustment_history: true`.

  In `contracts.test.ts`: `hidden` in the list of filter fields; `hidden: () => ({ hidden: false })` in `FILTERS`, and in "combines the filter field %s with every breakdown" the exception that lets `marked_duplicate` find as many rows as no filter also names `hidden`, for the same reason: without the field these rows are left out already; `origin`, `revision`, `statement_links`, `hidden`, and with the new argument `adjustment_history`, in the row fields; `counts_in_totals: false` in the filter tests stays as it is. In "combines every field with real names" `dated` gets `hidden: false` and `others` gets `hidden: true`.

  Existing expectations that follow the spec: `filter.test.ts`, "declares every field of the filter set", and `list-transactions.test.ts`, the number of filter fields (`toHaveLength(23)` becomes 24) and the exact row, get the new names. The raised `revision` is expected in `refresh.test.ts` ("values a checked transaction and changes nothing else of it", "follows the hint of the template on open transactions…"), `corrections.test.ts` ("brings a marked duplicate onto the review list until the owner decides (accept)…", "accepts some and rejects others in one call, and leaves everything but the facts"), `manage-templates.test.ts` ("shows the transactions whose reversal mark the hint changes…") and `ledger-import.test.ts` ("keeps the transaction id when LINE serves the one imported message", "makes one transaction, imported first"). When another test fails, find out why before you touch it.

- [ ] **Step 2: Run them**: the new tests fail on missing fields and on `filter has no field "hidden"`.

- [ ] **Step 3: Change `filter-sql.ts`** by design § Account of a row and § Visibility. `NEEDS_REVIEW` is `(NOT ${HIDDEN} AND (… as today with OPEN_SHOWN … OR ${HAS_CORRECTION}))`. The duplicate default is left out when `named`, `needs_review: true` or `hidden: true`; the hidden default only when `named`. `changed_since` becomes the change-log condition `OR EXISTS` over `ledger_adjustments`, in parentheses.

- [ ] **Step 4: Change the other modules.** `filter.ts`: the field after `marked_duplicate`, with a description that says what it finds with and without; the descriptions of `needs_review`, `counts_in_totals` and `marked_duplicate` name hidden rows where they differ. `figures.ts`: `LEFT_OUT_REASONS` starts with `'hidden'`. `ledger-store.ts`: the new columns in `listTransactions`, `adjustmentsOf(ids)` beside `changesOf`, `proposed_corrections` without hidden rows, `revision = revision + 1` in the `UPDATE` of `replaceFacts` and of `valueLate`.

- [ ] **Step 5: Move `toRow`** to `transaction-row.ts` with the new fields after `possible_duplicates`, and add `include_adjustment_history` to `list_transactions`, outside of the query hash. Texts: `list_transactions` lists one row per bank message or added payment, explains `origin`, `revision`, `hidden`, `statement_links` and the new argument, and "Without it, everything but marked duplicates and hidden transactions"; `analyze_transactions` names the reason `hidden` and the same default; `classify_transactions` and `ledger_status` say "without marked duplicates and hidden ones" where they say "without marked duplicates". No text names a tool that does not exist yet.

- [ ] **Step 6: Extend the guide `list_transactions.md`**: the new row fields with an example, the filter field, the reason `hidden`, `adjustment_history` with each of its fields. It says "an added payment" without naming the tools; 1.3 and 1.4 add the links.

- [ ] **Step 7: Lower the limit** of `filter-sql.ts` in `biome.json` to the score that `pnpm run complexity packages/bank-mcp/src/ledger/filter-sql.ts` prints; remove the entry when it is 15 or less. The same for `ledger-store.ts` if its highest score fell; when it rose, split the function.

- [ ] **Step 8: Run** the Verify command of 1.2 and `./verify`. All pass.

- [ ] **Step 9: Commit** `feat(bank-mcp): show origin, revision and hidden rows of the ledger`.

## Task 1.3: `add_transactions`

**Files:**
- Create in `packages/bank-mcp/`: `src/ledger/additions.ts`, `src/ledger/additions.test.ts`, `src/tools/add-transactions.ts`, `docs/guide/tools/add_transactions.md`
- Modify in `packages/bank-mcp/src/`: `ledger/dates.ts`, `ledger/ledger-store.ts`, `ledger/refresh.ts`, `tools/index.ts`, `tools/deps.ts` (comment), `tools/transaction-row.ts`, `resources.ts`
- Test: `tools/added-transactions.test.ts`, `ledger/dates.test.ts`, `contracts.test.ts`, `register-tools.test.ts`

**Interfaces**

- Consumes: `toRow`, `visibilityConditions` and the row fields of 1.2; `holdsCardNumber`, `requireAccount`, `MerchantRules.classify`, `askRates`, `transactionsResult`.
- Produces:

```ts
// ledger/additions.ts
export const ADDITIONS_SCHEMA: object;
export interface AddedTransaction { /* design § Adding */ }
/** Minor units of an exact decimal above zero, `null` for anything else. */
export function exactAmount(text: string, digits: number): number | null;
export function parseAdditions(value: unknown): AddedTransaction[];

// ledger/dates.ts
/** The instant of a wall-clock time `HH:MM` or `HH:MM:SS` on a day in `timezone`. */
export function instantAt(timezone: string, day: string, time: string): number;

// ledger/ledger-store.ts
export interface PlannedAddition { source: number; account: string; facts: TransactionFacts }
export interface AddedTransactions { base_currency: string; rows: LedgerTransaction[] }
planAdditions(owner: string, rows: readonly AddedTransaction[]): PlannedAddition[];
addTransactions(owner: string, rows: readonly AddedTransaction[], rates: readonly RateAnswer[], keys: WriteKeys): AddedTransactions;
requireReconciliationWrites(what?: string): void;

// ledger/refresh.ts, LedgerRefresher
withRates<T>(owner: string, keys: readonly RateKey[], write: (rates: readonly RateAnswer[]) => T): Promise<T>;

// tools/transaction-row.ts
export function unvaluedOf(rows: readonly LedgerTransaction[]): UnvaluedTotal[]; // by currency, sorted by it
```

- [ ] **Step 1: Write `additions.test.ts`.**

```ts
it.each([
  ['350', 2, 35_000], ['350.0', 2, 35_000], ['350.00', 2, 35_000], ['0.01', 2, 1], ['007.5', 2, 750], ['7', 0, 7], ['1.250', 3, 1250],
  ['90071992547409.91', 2, Number.MAX_SAFE_INTEGER],
])('reads %j with %i digits', (text, digits, amount) => expect(exactAmount(text, digits)).toBe(amount));
it.each([
  ['0', 2], ['0.00', 2], ['-5', 2], ['+5', 2], ['5 THB', 2], ['1,000.00', 2], ['10.005', 2], ['10.000', 2], ['7.0', 0], ['.5', 2], ['5.', 2],
  ['1e3', 2], ['', 2], [' 5', 2], ['90071992547409.92', 2],
])('refuses %j with %i digits', (text, digits) => expect(exactAmount(text, digits)).toBeNull());
```

  `parseAdditions`: one test per field of the spec requirement "Invalid additions" that needs no account, each `invalid_argument` with `details.field` such as `transactions[1].currency`; a missing, an unknown (`entry_id`) and a `null` field; 0 and 101 entries (`transactions`), 100 pass; `thb` becomes `THB`; the description `  Lunch   at  Som Tam ` becomes `Lunch at Som Tam`, 200 characters after that pass and 201 do not; `Refund 4111 1111 1111 1111` is refused without `4111` in the error. `dates.test.ts`: `instantAt('Asia/Tokyo', '2026-05-30', '13:05')` is `Date.parse('2026-05-30T04:05:00Z')`, and with `13:05:09` nine seconds later.

- [ ] **Step 2: Write the scenarios.** `setUpAccounts()` gives a standalone account "Cash" with a card "Prepaid" and a LINE source with an account and a card. `add(entries, key)` calls the tool with a new key by default.

  `describe('added transaction scenario 1: upgrade and batch')`:
  - "keeps the rows of the previous release": a file of 13 steps by SQL with a checked transaction with comment and tag, a marked duplicate, a converted one with its rate and one of a card, and `last_caught_up_at` at the clock. Expected rows and figures are written out in the test from the inserted values. Open, add a payment → each old row by `transaction_ids` has them, `origin: 'line'`, `revision: 1`; `analyze_transactions` with a filter by the LINE source equals the written totals.
  - "stores a batch for both kinds of account": the spec scenario of the same name; `SELECT COUNT(*) FROM ledger_messages` is unchanged and `asked` has no entry from the call; after `restart()` the list is equal.
  - "reads a time in the timezone of the source": a source in `Asia/Tokyo`, the owner in `Asia/Bangkok`, 2026-05-30 at `13:05` → `date: '2026-05-30'`, `occurred_at` is `Date.parse('2026-05-30T04:05:00Z')`.
  - "stores two equal payments"; "answers with the rows in the order of the entries": the answer has the keys `base_currency`, `unvalued`, `transactions`, and each row equals that of `list_transactions`.

  `describe('added transaction scenario 2: refusals, retries and lists')`:
  - "stores nothing of a call with one bad entry": the dates of the spec by the timezone of the source (`1999-12-31`, the day after tomorrow; `2000-01-01` and tomorrow pass) with a source in `Pacific/Kiritimati` whose tomorrow is later than the owner's; a card of another account; a card id as `account_id` (its message says to send it as `card_id`) → the fields of the spec, no row, no rate, no change entry.
  - "answers another owner like an unknown id", for `account_id` and `card_id`, equal to the answer for a random UUID apart from the id; no row for either owner.
  - "needs the setup": a new owner → `setup_required`, `rates` not called.
  - "returns the stored answer": the spec scenario "Retried addition"; another amount under the key → `conflict` with `idempotency_key_reused`; without a key → `invalid_argument` on `idempotency_key`.
  - "stores a call sent twice at once only once": `rates` waits for a promise; send the call twice with one key, release → equal answers, one row.
  - "shows each row once": the spec scenario "Counted once"; a refresh with new messages and a template change leave the row and its revision as they are.
  - "keeps the day of a time that a clock change skips": source in `Europe/Berlin`, `2026-03-29`, `02:30` → `date: '2026-03-29'`, and `occurred_at` is the same in a second addition.
  - "follows a card to another account".
  - "refuses while the writes are off": conflict `writes_disabled`, `message` starting "Adding and adjusting transactions are turned off", for a standalone and for a LINE account; the rows stored before are listed, classified, tagged and commented; a stored key still answers.

  `describe('added transaction scenario 3: classification and value')`:
  - "classifies by the merchants of the owner": the spec scenario "Merchant matches", `suggested` and `unidentified`.
  - "is answered by its id before the review start": the spec scenario of that name.
  - "is valued at once"; "asks for no rate that is stored or in the base currency"; "asks for no rate when the call is refused".
  - "is valued late", on the standalone and on the LINE account: the spec scenario "Rate comes later", with the change log `['new', 'valued']`.
  - "stores the payment when the server stops during a lookup": `rates` never settles; start the call, `refresher.close()` → the call answers with `base_amount: null`, and the row is in the file.

  `contracts.test.ts`: `() => off.addTransactions(OWNER, [entry], [], {})` in the guard list; `add_transactions` in `TOOLS`, its arguments filled in by the test as for `classify_transactions`. `register-tools.test.ts`: ten tools and guides.

- [ ] **Step 3: Run them**: they fail on the missing modules and the unknown tool.

- [ ] **Step 4: Implement `additions.ts` and `instantAt`.** `parseAdditions` checks an entry field by field in the order of the interface, `currency` before `amount`; reuse `requireString`, `parseDay`, `normalizeCurrency`, `optionalChoice`. `amount` that is no text gets a message that says to send a text. The schema has `additionalProperties: false`, `minItems: 1`, `maxItems: 100`.

- [ ] **Step 5: Change the store.**
  - Split `insertTransaction`: `storeTransaction(owner, sourceNumber, read: MessageRead, extra: { origin, directAccount: string | null, balanceMismatch: boolean }, base, rules, now): string` has the one `INSERT`, the entry `new` and the trace; `insertTransaction` calls it with the cross-check. An added row is a `MessageRead` with empty account figures and `reversal: false`.
  - `planAdditions` as in design § Adding: guard, settings, then per row account, card, date limits. A card given as `account_id` gets a message of its own, `… names a card; send it as card_id, with the account of the card as account_id`, because that of `requireAccount` speaks of adding cards.
  - `addTransactions` in `this.write(...)`: plan again, `storeRates`, store each row, then read the rows with `listTransactions` by ids in ingest order. New rows are numbered in the order of the call, so no sorting is needed.
  - `requireReconciliationWrites(what)` by design § Guard; the sentence for the standalone writes is unchanged.

- [ ] **Step 6: Implement `withRates`** in the refresher: `this.track(async …)` with `askRates(rates, base, store.ratesToAsk(owner, [], keys), this.stopping.signal)`, then `write(rates)` without an await between.

- [ ] **Step 7: Write the tool** by design § Adding and § Rows: `refuseUnknownArguments`-style check of the names, parse, key, `replayed`, `planAdditions`, `withRates`. The answer is made from `AddedTransactions` alone, stored or new, with `transactionsResult(base, unvaluedOf(rows), { transactions })`. The description says when to use it, that the whole call is stored or nothing, that two equal entries are two payments, to look for the payment first and never to guess, that amounts are texts, that LINE is not asked, and what to do when the writes are off.

- [ ] **Step 8: Write the guide** `add_transactions.md` in the form of `classify_transactions.md`: a table of the entry fields, a call with two entries, the answer, refusals, retries, value in the base currency, what comes after (category by id, undo). Register it in `TOOL_GUIDES` after `list_transactions`, and link it from `list_transactions.md`.

- [ ] **Step 9: Run** the Verify command of 1.3 and `./verify`. All pass.

- [ ] **Step 10: Commit** `feat(bank-mcp): add payments that no bank message reports`.

## Task 1.4: `adjust_transactions`

**Files:**
- Create in `packages/bank-mcp/`: `src/tools/adjust-transactions.ts`, `docs/guide/tools/adjust_transactions.md`
- Modify in `packages/bank-mcp/src/`: `ledger/adjustments.ts`, `ledger/ledger-store.ts` (`planMarks`, `deleteTag`, new methods), `tools/index.ts`, `tools/deps.ts` (comment), `tools/classify-transactions.ts` (text), `resources.ts`
- Test: `tools/added-transactions.test.ts`, `contracts.test.ts`, `register-tools.test.ts`

**Interfaces**

- Consumes: `AdjustmentRecord`, `requireReconciliationWrites(what)`, `add` of the tests.
- Produces:

```ts
// ledger/adjustments.ts
export const ADJUSTMENTS_SCHEMA: object;
export interface Adjustment { /* design § Adjusting */ }
export function parseAdjustments(value: unknown): Adjustment[];
export interface AdjustResult { adjusted: Array<{ transaction_id: string; revision: number; hidden: boolean }> }

// ledger/ledger-store.ts
adjustTransactions(owner: string, adjustments: readonly Adjustment[], keys: WriteKeys): AdjustResult;
```

- [ ] **Step 1: Write the tests.** `adjust(operation, row, more?)` sends one entry with the revision of the row, a reason, evidence and a new key.

  `describe('added transaction scenario 4: hide, restore and history')`:
  - "hides and restores": the spec scenario "Hide and restore", comparing list, review list, `ledger_status`, `summary` and `analyze_transactions` before, while hidden and after; then a `restart()` and the history of the spec scenario "History of a restored row".
  - "hides one and restores another in one call".
  - "keeps the comment out of the answer and the record": `SELECT response FROM ledger_idempotency` for the key does not contain the text of the comment.
  - "returns the stored answer": the spec scenario "Retried adjustment", and the history has two entries.
  - "refuses what does not fit": one call with a stale, a LINE, an already hidden and a pointed-to entry beside a valid one → `details` equals the four lists with `field`, `transaction_id` and the extra fields of design § Adjusting; nothing changed. A LINE row with a wrong revision is in `not_added` only. A stale hide of a hidden row is in `stale` only.
  - "hides after the mark was taken off": the spec scenario "Others are duplicates of it".
  - "refuses bad arguments": the spec requirement "Invalid adjustments", each with its field; `revert`, `set_settlement` and `correct`; the same transaction twice names the second; a card number in `reason` and in `evidence` is not repeated. `tools/list` shows only `hide` and `restore`.
  - "answers another owner like an unknown id", with `details.transaction_id`; a new owner without a source gets `setup_required`.
  - "marks no duplicate of a hidden one": the spec scenarios "Duplicate of a hidden one" and "Hidden one marked"; without a hidden target `details` of a refused mark has the same keys as before.
  - "frees a tag that a hidden row carries": a hidden row, a hidden marked one and a shown one have the tag; `delete_tag` → `conflict`; the three calls of its `action` → the tag can be deleted.
  - "refuses while the writes are off": `writes_disabled`, the hidden row and its history are still read, a stored key still answers.

  `contracts.test.ts`: `() => off.adjustTransactions(OWNER, [entry], {})` in the guard list; `adjust_transactions` in `TOOLS`; new `describe('contract: added transaction')`: the exact fields of an added row (those of a LINE row), `origin`, `account` and `card` by the direct reference with `account_identifier: null`, the revision after a hide and a restore, the exact keys of an entry of `adjustment_history` with `actor: 'owner'`, and that both tools require `idempotency_key`. `register-tools.test.ts`: eleven.

- [ ] **Step 2: Run them**: they fail on the unknown tool; "marks no duplicate of a hidden one" fails because the mark is stored.

- [ ] **Step 3: Implement `parseAdjustments`** by design § Adjusting; texts are trimmed, 1 to 500 characters, and checked with `holdsCardNumber`. A repeated transaction is `invalidArgument('adjustments[<i>].transaction_id', …)`.

- [ ] **Step 4: Implement `adjustTransactions`** in `this.write(...)`: guard, settings, `not_found` for the first unknown transaction, then one private method that puts each entry into its list, then the updates (`hidden`, `revision = revision + 1`) and one row of `ledger_adjustments` each. The `action` of the conflict: `Read the transactions again with list_transactions and transaction_ids, show the owner what differs, and send the call again with a new key only when it still holds.`

- [ ] **Step 5: Change `planMarks`**: `stored` also reads `hidden`; entries whose `duplicate_of` is hidden go into `hidden`, `{ field: 'duplicates[<i>].duplicate_of', transaction_id }`, which is in `details` only when not empty; the message and `action` say to restore it or name the transaction that stays. Split the function so that it stays within its limit. `deleteTag`: the hint names a third entry with filter `{ "tags": [name], "hidden": true }`.

- [ ] **Step 6: Write the tool, its guide and its texts.** The guide has: only added payments; one call that hides and one that restores; where the revision comes from; the table of the four lists and what to do for each; that a wrong payment is hidden and added again. The description of `classify_transactions` and its guide's paragraph on `duplicates` name the refusal. Register the tool after `add_transactions`, and the guide in `TOOL_GUIDES`.

- [ ] **Step 7: Run** the Verify command of 1.4 and `./verify`. All pass.

- [ ] **Step 8: Commit** `feat(bank-mcp): hide and restore added payments`.

## Task 2.1: Skill and server

**Files:** those that task 2.1 of `tasks.md` names.

- [ ] **Step 1: Extend the server tests.**
  - `skills.test.ts`: eleven bank tools; `line://skills/record-payment` in the expected list; the ledger of the check gets a standalone account "Cash" and one added payment, whose ids and revision are the values of the new placeholders `<added transaction id>`, `<revision>`; `<account id>` becomes a real account. New placeholders of the skill get a value: `<day>`, `<amount>` (`"350.00"`), `<currency>`, `<what was paid>`, `<reason>`, `<evidence>`. All other values stay.
  - `composition.test.ts`, `smoke-helpers.ts`, `docker-smoke.test.ts`, `e2e.test.ts`: both tools, both guides and the skill in the lists; sixteen tools, eleven bank tools, five skills in the names and comments. `skill-trial.ts`: both tools in `end-to-end`, and in `daily-report`, which can now lead to them.
  - `ledger-isolation.test.ts`: Alice adds a payment to "Cash"; Bob gets `not_found` for her account in `add_transactions` and for her transaction in `adjust_transactions` and `transaction_ids`; neither his list nor his figures change, and the same key of both owners gives two answers.
  - `ledger-rollback.test.ts`: a data root whose `bank.db` is at step 13 (built with `applySchemaSteps` as in 1.1, or by taking step 14 off by SQL when the export is not reachable) starts, has `bank.db.before-step-14` beside it, and lists its rows; with the copy put in place of `bank.db`, SQLite reads the old rows and 13 steps.
  - `mock-line-smoke.test.ts`, in "keeps an account without LINE and refuses new writes when they are off": with `on`, add 350.00 THB to "Cash" and one more, hide the second; with `off`, `list_transactions` has the first, `{ hidden: true }` with `include_adjustment_history: true` the second, and both tools answer `writes_disabled`. The expected route counts stay empty. The later expectation that `transactions` is empty moves before the addition.

- [ ] **Step 2: Run** `pnpm run build && pnpm exec vitest run packages/server/src tests/smoke/mock-line-smoke.test.ts`: the skill check and the resource lists fail; isolation, rollback and smoke calls pass, since they cover 1.1 to 1.4.

- [ ] **Step 3: Write `record-payment.md`** in the form of the other skills (`**When to use:**`, `## Order of work` with links to sections), by design § Tools, guides and skill and every requirement of `specs/agent-skills/spec.md` with that name. Its calls: `list_transactions` twice for the search (days around the payment with `amount_min` and `amount_max`; the same with `hidden: true`), `add_transactions`, `classify_transactions` with one answer by id, `adjust_transactions` with `hide`. The restore is a sentence. It says to ask for the account when more than one fits, and how `writes_disabled` is told to the owner. Row and index entry: name, when to use it, address; `SKILLS` in `resources.ts` after `identify-merchant`.

- [ ] **Step 4: Change the other skills.** `daily-report.md`: the last sentence of "A payment is missing" leads to `line://skills/record-payment` once the days were read in full and no message has the payment, or LINE does not have the days any more; "Why did the total change?" asks for `include_adjustment_history` in its call and adds the second call with `hidden: true`; a row that the owner says they recorded by hand leads to `record-payment` and not to `duplicates`. `on-board-owner.md`: payments of an account without LINE are recorded as `record-payment` says.

- [ ] **Step 5: Run** the Verify command of 2.1 and `./verify`, then `pnpm run verify` once, since this task ends the failing state. All pass.

- [ ] **Step 6: Commit** `feat(server): serve the skill record-payment and both write tools`.

## Task 2.2: Guides and docs

**Files:** those that task 2.2 of `tasks.md` names.

- [ ] **Step 1: The guides.** `manage_accounts`: "Accounts without LINE" says how payments get in, and the paragraph on `writes_disabled` names both new tools, for LINE accounts too. `analyze_transactions`: the reason `hidden` and the filter field. `classify_transactions`: a duplicate of a hidden row, and `open` without hidden rows. `ledger_status`: its counts leave hidden rows out. `manage_categories`: the third call. `manage_merchants`: the count of a merchant in use has hidden rows too. Both overviews: the two tools in the table and in the workflow, and no sentence that payments cannot be added.
- [ ] **Step 2: `README.md`.** Counts sixteen and eleven; two rows in the tool table; `BANK_RECONCILIATION_WRITES` and "Turning off new writes" also cover adding and adjusting transactions. A section `### The copy before an upgrade` after it: the name `bank.db.before-step-<n>` in `bank/`, when it is written, that the server does not start without room for it, that it holds the same private data, when to delete it, and the way back of design § Migration Plan step 3 with what is lost. "Turning off new writes" refers to it instead of asking for a copy by hand.
- [ ] **Step 3: `docs/ARCHITECTURE.md`.** Counts; the two tools; the ledger paragraphs: `origin`, `direct_account`, `revision`, `ledger_adjustments`, hidden rows and `visibilityConditions`, `withRates`, `backup.ts` and the rule for later steps; `transaction-row.ts`; the new tests and the skill. `docs/RELEASING.md`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, `ci.yml` and the comments in `packages/*/src`: counts only.
- [ ] **Step 4: The Purpose** of `openspec/specs/expense-ledger/spec.md` names payments that the owner adds. Its requirements change only when the change is archived.
- [ ] **Step 5: Run** the Verify command of 2.2 and `./verify`; read each changed text once for names that do not exist.
- [ ] **Step 6: Commit** `docs: describe added payments and the copy before an upgrade`.

## Task 3.1: Gate

- [ ] **Step 1:** Bring `handoff.md` up to date: what is done, the evidence per acceptance criterion (scenarios 1 to 4, the skill check, `./verify task-end`), the limits that fell, and what later tasks can use: `storeTransaction` and the write methods, `ledger_adjustments`, `revision`, `visibilityConditions`, `requireReconciliationWrites(what)`, `copyBeforeSteps`.
- [ ] **Step 2:** Tick the task, commit `docs: hand off manual ledger entries`, then run `./verify task-end` on the clean checkout with a timeout of at least 320 s, and `pnpm run verify:all`. Both pass.
