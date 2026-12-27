Planning: detailed

# Saved Bank Statements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An agent has a bank statement checked, saves it as an immutable version, finds it again after a restart and deletes it, without any effect on spending.

**Architecture:** `ledger/statements.ts` decides from the structured statement alone what it lacks. `ledger/statement-store.ts` plans and stores it in four new tables through a narrow interface of `LedgerStore`. One tool, `reconcile_transactions`, offers five actions. `preview` stores nothing: its token is a fingerprint that `save` works out again.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, shapes, order of checks), `brainstorm.md` (decisions and constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the contracts.

## Global Constraints

- One additive schema step, 15; steps 1 to 14 are not edited.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`, the path of the value. No refusal repeats a sent value but the billing currency, and no log holds anything of a statement.
- Another owner's id is answered exactly like an unknown one.
- Exactly the actions `preview`, `save`, `list`, `get`, `delete`. No tool, schema or text offers to compare, link, replace, review an overlap or close.
- No statement table is read by a list, a figure or the review of transactions.
- Limits: 20 sections, 200 pages, 500 entries, description 200 and bank reference 100 characters, JSON body 1 MB on the composed server.
- Existing tests are not changed or deleted to make them pass. Only counts, step lists, lists of names and the helper that takes schema steps out of a ledger are extended.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `tests/release/complexity.test.ts` wants each exactly at the highest score; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- No live credentials and no real data in tests. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A draft is corrected: it is compared for overlaps with every other statement, and never with itself (1.3, "does not overlap with its own earlier version").
2. A card is moved to another account after its statement was saved: `list` and `get` still answer, a changed submission is refused, and `delete` works (1.4, "survives a card that was moved").
3. The base currency has no minor unit: `1500` is an amount, `1500.0` is refused, and the answers have no point (1.2 "reads each currency with its digits").
4. The sum of many large entries passes the safe integers: the checks stay exact and nothing throws (1.2, "adds up beyond the safe integers").
5. `02-29` without a year is a day, `02-30` is not, and the warning for a posting on `2024-02-29` in a period of 2025 has `fits: null` (1.2, "knows the leap day").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 2.1 → 2.2 → 2.3 → 3.1. 2.1 needs only 1.3 for its test through the tool; it stays in this order.

- After 1.1 a ledger has four empty tables that nothing reads, and an upgrade makes the copy `before-step-15`. `packages/server/src/ledger-rollback.test.ts` changes in the same task, because it takes steps out of a new ledger.
- After 1.2 there are pure functions without a caller but their tests.
- After 1.3 the tool works with four actions and advertises only these. `packages/server/src/legacy-categories.test.ts` gets its call in the same task, because it imports `server.ts`, which 2.1 changes, and `./verify` then runs it. `composition.test.ts` and `skills.test.ts` with exact tool lists, the check "a call of each bank tool in a skill" and the smoke inventory fail until 2.2. They import neither `server.ts` nor the sources of `bank-mcp`, so `./verify` does not run them, and the branch is not pushed in between.
- After 1.4 the contract is whole. After 2.1 the longest statement fits through HTTP.
- After 2.2 everything is served and `pnpm run verify` passes. Counts and descriptions in the docs are old until 2.3.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Schema step 15

**Files:**
- Modify: `packages/bank-mcp/src/ledger/schema.ts` (after step 14), `packages/bank-mcp/src/ledger/ledger-store.ts` (constructor)
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`, `packages/bank-mcp/src/ledger/backup.test.ts`, `packages/bank-mcp/src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Consumes: `LEDGER_SCHEMA_STEPS`, `applySchemaSteps`, `upgrade`.
- Produces: the tables, index and columns of design § Schema step 15.

- [ ] **Step 1: Extend the tests.**
  - `ledger-store.test.ts`: every list of recorded or applied steps that ends at 14 gets 15, the table list gets `ledger_statement_entries`, `ledger_statement_sections`, `ledger_statement_versions`, `ledger_statements`. New test "adds step 15 to a ledger at step 14 and changes no row": a ledger of 14 steps by SQL with an account, a LINE transaction, a hidden one of origin `manual` and its adjustment; `applySchemaSteps` returns `[15]`; `SELECT *` of `ledger_owners`, `ledger_sources`, `ledger_accounts`, `ledger_transactions` and `ledger_adjustments` is equal before and after; `ledger_statements` is empty. New test "keeps one statement of an identity": two inserts into `ledger_statements` with equal owner, account, date and cards and `bank_reference` NULL → the second throws `SQLITE_CONSTRAINT_UNIQUE`; one with a reference is stored.
  - `backup.test.ts`: "copies a ledger of step 14 as before-step-15": a file with 14 steps, opened and closed twice → `bank.db.before-step-15` exists once and has 14 rows in `ledger_schema_steps`. The existing copies stay at 13 steps and `before-step-14`; the number of steps expected of an upgraded `bank.db` becomes 15.
  - `contracts.test.ts` `TABLES`: the four tables with the columns of the design, without `owner` and `revision` where the neighbours leave them out by the rule of the test.
  - `ledger-rollback.test.ts`: `removeStep14` becomes `removeSteps14And15`; it first drops the four statement tables, entries first, and deletes both step records. Its expectations stay.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts`: the new and extended tests fail, no other.
- [ ] **Step 3: Add step 15** with the SQL of the design and a comment in the style of its neighbours: what `cards` holds, why `state` has no CHECK, and that versions, sections and entries are never updated.
- [ ] **Step 4: Set `db.pragma('secure_delete = ON')`** after `busy_timeout`, with a comment: a deleted statement leaves no text in free pages. Its test is in 1.4.
- [ ] **Step 5: Run** the Verify command of 1.1 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): add the ledger tables of saved statements`.

## Task 1.2: Reading and checking a statement

**Files:**
- Create: `packages/bank-mcp/src/ledger/statements.ts`, `packages/bank-mcp/src/ledger/statements.test.ts`
- Modify: `packages/bank-mcp/src/ledger/money.ts`, `additions.ts`, `standalone.ts`
- Test: also `ledger/money.test.ts`, `ledger/standalone.test.ts`

**Interfaces**

- Consumes: `invalidArgument`, `requireString`, `isDay`, `normalizeCurrency`, `minorDigits`, `formatAmount`, `holdsCardNumber`, `canonicalJson`.
- Produces:

```ts
// ledger/money.ts
/** Minor units of an unsigned decimal with at most `digits` digits after the point; it never rounds. */
export function exactMinor(text: string, digits: number): bigint | null;

// ledger/standalone.ts
export function requirePrivateText(text: string, field: string): void;

// ledger/statements.ts
export interface StatementEntry {
  page: number; transaction_date: string | null; transaction_time: string | null; posting_date: string | null; description: string;
  direction: 'debit' | 'credit'; billed_amount: number; original_amount: number | null; original_currency: string | null;
}
export interface StatementSection { card_id: string | null; opening_balance: number | null; closing_balance: number | null; entries: StatementEntry[] }
export interface Statement {
  account_id: string; statement_date: string; currency: string; bank_reference: string | null;
  period_from: string | null; period_to: string | null; period_basis: 'statement' | 'adjacent_statement' | 'owner' | null;
  page_count: number; pages: number[]; // ascending
  opening_balance: number | null; closing_balance: number | null; sections: StatementSection[];
}
export interface Problem { code: 'missing_pages' | 'period_unknown' | 'incomplete_date' | 'balance_missing' | 'arithmetic' | 'sections_total'; place?: string; pages?: number[]; balance?: 'opening' | 'closing'; expected?: string; stated?: string; difference?: string }
export interface Warning { code: 'posting_outside_period'; place: string; posting_date: string; fits: string | null }
/** One row of design § Checks; amounts are texts in the currency of the statement. */
export interface Check { place: string; card_id: string | null; opening_balance: string | null; debits: string; credits: string; expected_closing_balance: string | null; closing_balance: string | null; difference: string | null }
export interface Coverage { account: string; cards: readonly string[]; statement_date: string; period_from: string | null; period_to: string | null }
export const STATEMENT_SCHEMA: Record<string, unknown>; // JSON Schema for tools/list, as ADDITIONS_SCHEMA
export const FIRST_STATEMENT_DAY = '2000-01-01';
export function parseStatement(value: unknown): Statement;               // fields are paths that start with `statement`
export function requireDaysUpTo(statement: Statement, last: string): void; // each complete date from FIRST_STATEMENT_DAY to `last`
export function checkStatement(statement: Statement): { problems: Problem[]; warnings: Warning[]; checks: Check[] };
export function stateOf(problems: readonly Problem[]): 'open' | 'draft';
export function cardsOf(statement: Statement): string[];                 // sorted, '' for the account itself
export function contentHash(statement: Statement): string;
export function overlaps(a: Coverage, b: Coverage): boolean;
```

- [ ] **Step 1: Write the tests.** `statements.test.ts` has a builder `statement(change?)` that returns the arguments of a complete THB bill of 2026-12-06 to 2027-01-05, dated 2027-01-05, two pages, card `c-a` 100.00 → 135.50 (purchase 50.00, fee 5.50, payment 20.00) and card `c-b` 400.00 → 380.00 (purchase 10.00, refund 25.00, reversal 5.00), whole 500.00 → 515.50.
  - "accepts a complete bill": no problem, no warning, three `checks` with `difference: '0.00'`, `stateOf` is `open`.
  - "refuses what is malformed": `it.each` over a change and the expected path, one row per rule of spec § Form of a statement, Form of an entry, Malformed statements, Texts and Dates and amounts, among them unknown fields at the three levels, `null`, two sections of `c-a`, two sections without a card, page 3 of 2, a page twice, 21 sections, 501 entries, 201 pages, `period_from` after `period_to`, a period date without a basis and a basis without a date, a time without a transaction date, `10.005`, `0`, `-5.00`, the number 5, `90071992547409.92`, `+1.00`, `1,000.00`, a blank and a too long description and reference, one half of an original amount. Each asserts `invalid_argument`, `details.field`, and, for the rows with a distinctive value (`10.005`, `90071992547409.92`, `1,000.00`, the texts, the ids), that the message does not hold it; the same for a date `2026-13-45` and a currency `XYZ`.
  - "keeps days within their limits": `requireDaysUpTo` with last `2027-01-11` refuses `1999-12-31`, `2027-01-12` and `2569-12-20` at each date field and names its path; it leaves `12-31` alone.
  - "normalises texts": white space of description and reference; `-0.00` as a balance is 0; `thb` is `THB`.
  - "names each problem": the spec scenarios of Problems that make a draft, with exact `place`, `pages`, and `balance_missing` once per part.
  - "checks the arithmetic of each part": the spec scenarios Arithmetic error of one section, with +0.01 and −0.01, and Card left out; an error in the whole only; one closing balance missing and opening balances that do not add up → `balance_missing` and `sections_total` with `balance: 'opening'`.
  - "warns about a posting outside the period": the spec scenarios Wrong year and Older purchase.
  - "knows the leap day", "reads each currency with its digits" (JPY and KWD) and "adds up beyond the safe integers" (500 debits of `90071992547409.91`), as in Review Focus.
  - "hashes the content and not the order": equal for shuffled sections, pages and entries, `1.5` and `1.50`; different for one of two equal entries left out, another page, another section of an entry.
  - "finds overlaps": a table of pairs over common card, account section on either side, other account, same date without periods, one common day, neighbouring periods; each pair both ways.
  - "refuses private texts": the spec scenarios of Private texts of a statement in description and reference, `JVBERi0xLjQ`, `-----BEGIN RSA PRIVATE KEY-----`, `Bearer abcdefghijklmnop1234`, `PIN: 1234`, `api key=abc`; accepted: `TOKEN COFFEE BANGKOK`, `PIN PIN SHOP`, `x1111`, `Secret Garden`.
  - `money.test.ts`: `exactMinor` with `12`, `12.3`, `12.34` at 2 digits, `12.345` → `null`, `.5`, `1.`, `-1`, `''` → `null`, and a value above the safe integers as `bigint`. `additions.test.ts` stays green unchanged.
- [ ] **Step 2: Run them**: they fail on missing exports.
- [ ] **Step 3: Write `exactMinor`** and let `exactAmount` use it, with its limits above zero and up to `MAX_SAFE_INTEGER`.
- [ ] **Step 4: Write `requirePrivateText`** by design § Texts that are refused. The words need a word boundary before them and `:` or `=` with a value after them, without regard to case.
- [ ] **Step 5: Write `statements.ts`.** Read each level with one helper that takes the object, its path, its known names and its required names, and refuses the rest. Parse field by field in small functions. `parseDay` and `normalizeCurrency` are called behind a helper that replaces their message. `contentHash` sorts the canonical JSON of entries inside each section, then of sections. In `checkStatement` one function per problem code, joined in the order of the design's table, and amounts written by `formatAmount`.
- [ ] **Step 6: Run** the Verify command of 1.2 and `./verify`. All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): read and check a structured bank statement`.

## Task 1.3: Preview, save, list and get

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-store.ts`, `packages/bank-mcp/src/tools/reconcile-transactions.ts`, `packages/bank-mcp/src/tools/reconcile-transactions.test.ts`, `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`
- Modify in `packages/bank-mcp/src/`: `ledger/ledger-store.ts`, `tools/index.ts`, `tools/deps.ts`, `tools/paging.ts`, `resources.ts`
- Test: also `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `packages/server/src/legacy-categories.test.ts`

**Interfaces**

- Consumes: 1.1 and 1.2; `WriteKeys`, `planListPage`, `parseAction`, `refuseUnusedFields`, `refuseUnknownArguments`, `requestHash`, `runTool`.
- Produces:

```ts
// ledger/statement-store.ts
export interface StatementHost { /* design § Modules */ }
export interface SaveTarget { validationToken: string; statementId?: string; expectedRevision?: number }
export class StatementStore {
  constructor(host: StatementHost);
  preview(owner: string, statement: Statement, statementId?: string): StatementPreview;
  save(owner: string, statement: Statement, target: SaveTarget, keys: WriteKeys): SavedStatement;
  page(owner: string, accountId: string | undefined, limit: number, after?: number): { statements: StatementRecord[]; last: number | null };
  /** The id of the version that a read is for; `not_found` for an unknown statement or a version of another one. */
  versionId(owner: string, statementId: string, versionId?: string): string;
  version(owner: string, statementId: string, versionId: string, limit: number, after?: number): StatementVersionPage & { last: number | null };
  blockedBy(owner: string, statementId: string): Array<'draft' | 'overlap'>;
}
// ledger/ledger-store.ts
readonly bankStatements: StatementStore;
private lastDay(source: number): string; // taken out of planAddition, which then uses it
// tools/reconcile-transactions.ts
export function registerReconcileTransactions<P extends Principal>(server: McpServer, context: RequestContext<P>, deps: BankToolDeps<P>): void;
```

The result types have the shapes of design § Reading, with amounts as texts.

- [ ] **Step 1: Write the tests.** `reconcile-transactions.test.ts` takes over the harness of `tools/added-transactions.test.ts` (`open`, `close`, `restart`, `call`, `ok`, `refused`, `asOwner`, `sql`, a clock that a test can move), with the clock at 2027-01-10. `setUp()` adds the standalone account "Bank" with the cards A and B, and the account "Other" with the card C, base currency THB, Asia/Bangkok. `bill(change?)` returns the bill of 1.2 with real ids. `saveNew(statement, more?)` previews, then saves with the token and a new key. `spending()` returns the answers of `list_transactions`, `analyze_transactions` and `ledger_status`.
  - `describe('saved version scenario 1: preview')`: the scenarios of spec § Checking a statement, What a save would do, Billing currency, Problems, Arithmetic and Posting date through the tool. After every preview the four tables and `ledger_idempotency` have no new row. "asks LINE and rates for nothing": the lists of the fake port and `rates` stay empty.
  - `describe('saved version scenario 2: save and resume')`: the scenarios of Saving, Answer of a save, Identity, Identical submission, Correcting a draft, New identity of a draft, Open statement is not replaced, Overlapping statements, Finding a saved statement again and Contents of a saved statement; the restart uses `restart()` on the file. The identical submission is also sent after the clock moved by 25 hours. "keeps no contents in the stored answer": `result` of `ledger_idempotency` holds none of the descriptions, the reference, the amounts and the dates of the bill. "does not overlap with its own earlier version". "blocks automatic actions": `blockedBy` for an open statement `[]`, a draft `['draft']`, an overlap `['overlap']`, a draft with an overlap both.
  - `describe('saved version scenario 3: refusals')`: Malformed statements and Private texts through `preview` and `save`, with `process.stderr.write` watched and silent; a full card number as `account_id` and as `card_id` → `not_found` without the number in the answer; Statements are private to their owner for `preview`, `save`, `list` and `get`; Order of refusals of a save, one test for each neighbouring pair; Validation token; Retried save and Key with other content; Stale revision; a missing token, key or `statement`; arguments that an action does not use, such as `expected_revision` with `preview`; every action before setup → `setup_required`; the guard off by `restart({ reconciliationWrites: false })`: `save` is refused, also for an unchanged statement, `preview`, `list`, `get` answer as before, and a stored key gets its answer.
  - `contracts.test.ts`: `reconcile_transactions: { action: 'list' }` in `TOOLS`; in `ACTIONS` reads `preview`, `get`, lists `list`, writes `save`; two statements and the row `['reconcile_transactions', { action: 'list' }, (body) => body, 'statements']` in the lists test; the row `get` with `entries` in the same test; `off.bankStatements.save(...)` in the guard list. The comment "the four tools that have them" becomes five.
  - `legacy-categories.test.ts`: a `reconcile_transactions` call with `action: 'list'` after the hide.
  - `register-tools.test.ts`: twelve tools, twelve guides, the new names; the description names no other action.
- [ ] **Step 2: Run them**: they fail because the tool is not found.
- [ ] **Step 3: Write `StatementStore`.** A private `plan` follows design § Plan of a save and returns the matched row, the hash, the checks, the overlaps, `save_as` and the token; `preview` formats it, `save` goes through its numbered checks inside `host.write`, the guard first. The overlaps leave out the matched statement. Rows are written with `host.prepared`. `checks` of a stored version come from `checkStatement` on the statement read back, so one function turns rows into a `Statement`.
- [ ] **Step 4: Wire it into `LedgerStore`** by design § Modules: the host is an object of closures made in the constructor; `account` calls `requireAccount` and drops `details.value`; `requireWrites` calls `requireReconciliationWrites('Saving and deleting statements')`. The limit of `ledger-store.ts` in `biome.json` stays as it is.
- [ ] **Step 5: Write the tool** by design § Guard, host and tool. A table gives the allowed and the required arguments of each action, and one function per action does the work. For `get` parse the limit, ask `versionId`, then `planListPage(input, 'statement_entries', id, …)`, so that a cursor belongs to one version; `paging.ts` gets the list names `statements` and `statement_entries`. The `action` argument says "One of preview, save, list, get." Register it after `adjust_transactions`; correct the counts in the comments of `tools/index.ts` and `tools/deps.ts`.
- [ ] **Step 6: Write the guide** in the form of `adjust_transactions.md`: when to use; what is sent, with the table of fields and one whole example; how to give balances (what the owner owes; for an account that holds money with the opposite sign); a section for every card the bill prints, also with zero balances or no entries; problems, warnings and what to do with each; `save_as`; saving, correcting a draft, an open statement; a card that was moved; overlaps and `automatic_actions`; reading; what is never sent; errors with each `reason`. Add its row to `TOOL_GUIDES`.
- [ ] **Step 7: Run** the Verify command of 1.3 and `./verify`. All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): check, save and resume bank statements`.

## Task 1.4: Deleting a statement

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/statement-store.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/reconcile_transactions.md`
- Test: `src/tools/reconcile-transactions.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `StatementStore` and the harness of 1.3.
- Produces:

```ts
planDeletion(owner: string, statementId: string): { would_delete: { statement_id: string; statement_date: string; versions: number; entries: number }; warnings: string[]; confirm_token: string; current_revision: number };
delete(owner: string, statementId: string, confirm: { token: string; expectedRevision: number }, keys: WriteKeys): { deleted: string; versions: number; entries: number; warnings: string[] };
```

- [ ] **Step 1: Write the tests.**
  - `describe('saved version scenario 4: deletion')`: the scenarios of Deleting a statement, Confirming a deletion, After a deletion and Overlap ends, and "Another owner" for `delete`. "leaves no text in the file": save, delete, `close()`, then `readFileSync` of `bank.db` holds neither a description nor the reference, and before the deletion it held both. "does not change spending": `spending()` is equal before the save, after it, after the correction of a draft and after the deletion, on a ledger with a LINE transaction, an added one with a comment and a category. "survives a card that was moved" by `update_card` with another `account_id` of the same source, on LINE records. The guard off refuses both calls; the first one stores nothing. Both calls before setup → `setup_required`. Retried deletion, and its key with another `statement_id` → `conflict`. The actions `compare`, `link` and `replace` → `invalid_argument` that names the five actions.
  - `contracts.test.ts`: `delete` in the writes of `ACTIONS` and in the description; `off.bankStatements.delete` and `planDeletion` in the guard list; new `describe('contract: saved version')`: the keys of a statement, a version, an entry, a preview and a save; the entry ids of version 1 are the same after version 2 was saved; `save` without a key, token or, for a draft, a revision is refused; the overlap makes `automatic_actions.allowed` false.
- [ ] **Step 2: Run them**: they fail on the unknown action.
- [ ] **Step 3: Add both methods and the action** by design § Deletion. The guard comes first in both, after the replay in the second, then `host.settings(owner)`, then the lookup. The three arguments of the second call come together; the refusal names the first missing one. The `action` argument says "One of preview, save, list, get, delete."
- [ ] **Step 4: Extend the guide**: the two calls, the two warnings, what stays, and deleting to correct an open statement.
- [ ] **Step 5: Run** the Verify command of 1.4 and `./verify`. All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): delete a saved statement in two calls`.

## Task 2.1: Size of a request

**Files:**
- Create: `packages/server/src/statement-size.test.ts`
- Modify: `packages/mcp-runtime/src/host.ts`, `packages/server/src/server.ts`
- Test: also `packages/mcp-runtime/src/host.test.ts`, `packages/line-mcp/src/standalone.test.ts`

**Interfaces**

- Produces: `McpHostOptions.jsonLimit?: string`, documented as the largest JSON body, the default of Express when absent.

- [ ] **Step 1: Write the tests.** `host.test.ts`: a body of 110 KB to `/mcp` is 413 without the option and reaches the authentication with `jsonLimit: '1mb'`; one above 1 MB is 413 with it. `standalone.test.ts`: the started standalone server answers 413 to 110 KB. `statement-size.test.ts`: `createServer` with `testAuth` as in `ledger-rollback.test.ts`, a standalone account, and a preview of 500 entries with descriptions of 200 characters from the Thai block; the request body is above 100 KB, and the answer has `entries: 500`. The same body with every character written as `\uXXXX` and posted by `fetch` is also answered.
- [ ] **Step 2: Run them**: the tests of the option and of the composed server fail with 413; that of the standalone server passes already.
- [ ] **Step 3: Pass the option** to `express.json({ limit })`, and `'1mb'` in `server.ts` with a comment that names the longest statement.
- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(server): accept requests of up to 1 MB`.

## Task 2.2: Skill and inventories

**Files:**
- Create: `packages/bank-mcp/docs/skills/save-statement.md`
- Modify: `packages/bank-mcp/docs/skills/index.md`, `packages/bank-mcp/src/resources.ts`, `tests/support/smoke-helpers.ts`, `tests/support/skill-trial.ts`
- Test: `packages/server/src/{skills,composition,ledger-isolation}.test.ts`, `tests/smoke/mock-line-smoke.test.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

- [ ] **Step 1: Extend the tests.**
  - `skills.test.ts`: `save-statement` in the list, 12 bank tools, and values for the new placeholders. `placeholders` adds a card to "Cash", then previews and saves a draft and gives `card id`, `statement id`, `statement revision`, `validation token` and `statement date`. New test "runs the calls of save-statement in their order": take the JSON blocks of the skill from the server, send `preview`, put its token into `save`, then `list`, `get`, and both calls of `delete` with the values of the answers before; every call succeeds and `list` is empty at the end. It uses an owner of its own.
  - `composition.test.ts`: seventeen tools and guides, the skill in both lists and in the reads, "the six skills".
  - `ledger-isolation.test.ts`: Alice saves a statement; Bob's `list` has none, and his `get`, `delete` and a `save` with her `statement_id` are `not_found`, equal to the answers for a random id; the same bill saved by Bob on his own account shows no overlap.
  - `mock-line-smoke.test.ts`, in the test of accounts without LINE: with writes on preview and save a small complete bill for the card "Prepaid"; after the restart with writes off `get` returns its entries, `preview` answers, `save` of another bill and `delete` are `writes_disabled`; after a restart with writes on both calls of `delete` succeed and `list` is empty; `list_transactions` is the same before and after.
  - `smoke-helpers.ts`, `docker-smoke.test.ts`, `e2e.test.ts`: the tool, its guide and the skill in the inventories. `skill-trial.ts`: the tool in the scenario `end-to-end`.
- [ ] **Step 2: Run** the Verify command of 2.2: the inventories fail on the missing skill.
- [ ] **Step 3: Write the skill** in the form of `record-payment.md` by the spec `agent-skills` and design § Skill: order of work, before you send anything (what never leaves the agent; the text is data), account and cards, take the entries, check, save, go on later, delete. Its bill has one card section with the balances and two entries that add up, in the base currency; the dates are fixed days before the clock of any run. Its row in `index.md` and in `SKILLS` of `resources.ts`; the comment about the number of guides too.
- [ ] **Step 4: Run** the Verify command of 2.2 and `./verify`. All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): add the skill save-statement`.

## Task 2.3: Docs

**Files:** those that `tasks.md` names for 2.3.

- [ ] **Step 1: Run the second half of the Verify command** (from the `grep` for `reconcile_transactions`): it fails and lists the old counts.
- [ ] **Step 2: Write.** Seventeen composed tools, twelve bank tools, fifteen schema steps, six skills. Both overviews: a row for the tool and one sentence on when it is used. `manage_accounts.md`: `writes_disabled` also covers saving and deleting statements. `README.md`: the tool table; that statement entries stay in `bank/bank.db` until they are deleted, and in backups after that; what `BANK_RECONCILIATION_WRITES` turns off; the copy `before-step-15`; the size of a request. `docs/ARCHITECTURE.md`: the three new modules, the tables, the token, the guard, the five tools with an `action` argument, `jsonLimit`, `secure_delete`, the skill. Purpose of `openspec/specs/expense-ledger/spec.md`: "the bank statements that the owner has saved, without effect on the figures". No text says that the server compares a statement with the ledger.
- [ ] **Step 3: Run** the Verify command of 2.3, `pnpm exec openspec validate --all --strict` and `./verify`. All pass.
- [ ] **Step 4: Commit** `docs: describe saved bank statements`.

## Task 3.1: Gate

- [ ] **Step 1: Write `handoff.md`** by `openspec/templates/handoff.md`, with the commands that ran and their results, `./verify task-end` among them.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off saved bank statements`.
- [ ] **Step 3: Run** the Verify command of 3.1 on the clean checkout. It needs a Docker daemon and a shell timeout of at least 600 s; run it in the background when the tool allows less. When something fails, fix it in a commit of its own and run it again.
