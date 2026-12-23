Planning: detailed

# Remove the three old tools: Implementation Plan

> **For agentic workers:** the apply phase of `openspec/schemas/superspec/schema.yaml` runs this plan, with
> superpowers:test-driven-development per task and `Execution: direct`. Tick the boxes of `tasks.md`; the steps here are its micro-steps.

**Goal:** `get_transactions`, `summarize_transactions` and the old `manage_categories` are gone without an alias, and nothing reads the legacy `categories` table once the server runs.

**Architecture:** Deletion from the outside in: first the tools and guides, then the category store and its wiring, then the
parser code nothing uses any more, then the suites that run the built servers, then the documents. The ledger is not changed.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, the MCP SDK, vitest.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder; `brainstorm.md` holds the reasons.

## Global Constraints

- `packages/server/src/persistence-migration.ts` and the code of `category-migration.ts` do not change; no statement alters the `categories` table.
- No alias, stub or replacement. `sample_messages`, `manage_templates` and the messenger tools behave as before; only texts change.
- An existing test goes only when what it tests goes. No test uses the network. No new dependency.
- The old names may stay only in the two removal notes, in tests that prove they are gone, and in `openspec/` and `docs/superpowers/`.
- Commits: Conventional Commits, header of at most 100 characters, with the attribution line of the session. Run `./verify` after each task.
- Tests import the packages from compiled `dist`: run `pnpm run build` before a server test. `tsc -b`, also with `--clean`, leaves the output of a
  deleted source behind; after deleting sources run `rm -rf packages/bank-mcp/dist packages/bank-mcp/*.tsbuildinfo` (both ignored by git), then build.

## Review Focus

- A client that still calls an old name gets a clear unknown-tool error, not a crash or a silent empty answer (1.1, 2.1).
- An agent calls `list_transactions` or `ledger_status` before all templates of a chat are saved: messages no template reads are not read again, so every text must put
  the templates first (1.1, 3.1).
- An agent reads a guide or tool description that sends it to a removed tool (1.1: the test reads all of them).
- A user upgrades with saved categories: the server starts and the rows survive start, use and stop (1.2).
- A server is stopped twice, or its regex executor fails to close: the remaining stores still close once (1.2, existing startup tests).
- A template captures `amount` without `currency`, or no `amount`: `manage_templates` must describe what the ledger does, not balance differences (1.1).

## Order and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 3.1 → 3.2. After 1.1 the server still opens the category store, which nothing calls, and the smoke, Docker and
e2e suites expect the old tools until 2.1; `./verify` does not run them. After 1.2 the parser holds code only its own tests use. After
1.3 the packages are done. After 2.1 every suite is right. After 3.1 the documents are.

---

### Task 1.1: The tools and their guides

**Files:**
- Delete: `packages/bank-mcp/src/tools/{get-transactions,summarize-transactions,manage-categories,fetch-transactions}.ts`,
  `packages/bank-mcp/docs/guide/tools/{get_transactions,summarize_transactions,manage_categories}.md`
- Modify: `packages/bank-mcp/src/tools/{index,deps,manage-templates}.ts`, `src/resources.ts`, `docs/guide/overview.md`, `docs/guide/tools/manage_templates.md`;
  `packages/server/docs/guide/overview.md`; `packages/line-mcp/docs/guide/overview.md` and `docs/guide/tools/{list_chats,get_messages,complete_import}.md`
- Test: `packages/server/src/composition.test.ts`, `trusted-tenant.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`

- [ ] **Step 1: Failing tests in `composition.test.ts`.** The tool list is the five messenger tools plus `manage_templates`, `sample_messages`,
  `ledger_status`, `manage_accounts`, `list_transactions` ("lists exactly ten tools"). The resource list loses the three guides ("exactly
  eleven resources"). The overview test expects `/list_transactions/` instead of `/manage_categories/`. Two new tests:

```ts
const REMOVED = ['get_transactions', 'summarize_transactions', 'manage_categories'];

it.each(REMOVED)('answers %s as an unknown tool', async (name) => {
  const result = await client.callTool({ name, arguments: {} });
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result.content)).toContain(`Tool ${name} not found`);
});

it('names no removed tool in any tool definition or guide', async () => {
  const texts = [JSON.stringify(await client.listTools())];
  for (const { uri } of (await client.listResources()).resources) texts.push(JSON.stringify(await client.readResource({ uri })));
  // The two overviews that only the packages serve on their own.
  for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
  expect(texts).toHaveLength(14);
  for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
});
```

- [ ] **Step 2:** `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts` → the changed and new tests fail.
- [ ] **Step 3: Delete the files and registrations.** `tools/index.ts` registers the five tools; `TOOL_GUIDES` keeps five entries. The comments say
  "five bank tools". `BankToolDeps.categories` stays until 1.2.
- [ ] **Step 4: Texts of the `manage_templates` tool.** In the description, "auto-loaded by get_transactions" becomes "used by the expense ledger", and the
  recommended workflow reads "call sample_messages first to inspect raw message text, then save every template the chat needs here, and only
  then add the chat as a source (manage_accounts) and call ledger_status or list_transactions: adding a template later does not make the ledger read an old message again." In the `template` field, "(?<amount>) captures
  native-currency amount directly; if absent, it is computed from consecutive balance diffs." becomes "(?<amount>) captures the amount in the
  account currency when the message states one." The sentence about the ledger that follows stays.
  `amount_sign: "debit" stores amount as negative; "credit" as positive.` becomes `amount_sign: "debit" is money out, "credit" money in, unless the captured amount has a sign.`
- [ ] **Step 5: Guides.**
  - Both bank overviews: drop the rows "Parse bank transactions" and "Categorize transactions" and the facts "Categories persist" / "Categories are
    global" and "Filtering"; add the row "Write templates for a chat | `sample_messages` → `manage_templates` → `list_transactions`".
    "Templates persist" says the templates are used by `ledger_status` and `list_transactions`. In the bank overview, "Templates and categories are
    shared" speaks of templates only, "`since` matters" says that `sample_messages` returns only the latest `count` messages (20 by default, at most 50) without `since`, and the intro says "structured transactions". Drop the three guide links.
  - `manage_templates.md`: the next step is `list_transactions`, once the chat has every template it needs and is a ledger source (`manage_accounts`). Preset steps 3 and 4 swap:
    3. call `sample_messages` and add or override templates with `upsert` until every bank message format of the chat is covered; 4. only then call `ledger_status` or `list_transactions`,
    because a message that no template reads is recorded without a transaction and is read again only when LINE later serves another text or time for it.
    Best before `add_source`: a chat that is a source is also read every hour; aliases are
    "applied when the ledger reads a message, so it stores the canonical code"; "Dates in the ledger" loses the clause about the two removed
    tools; "Regex safety" says that `ledger_status` and `list_transactions` record a message whose pattern timed out as failed and retry
    at most five per chat on each later call, and drops the sentence about the removed tools.
  - `line-mcp`: the overview names `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages` as the bank tools of the
    composed server, "Bank transaction and expense ledger tools"; `list_chats` says "to `get_messages` to read that chat's messages, to `sample_messages` to see raw bank messages, or as `source_id` to
    `manage_accounts` (`add_source`) to feed the expense ledger"; `get_messages` says "use `list_transactions`, which returns the transactions the ledger stored".
    `complete_import` says: `sample_messages` includes the imported history, and `list_transactions` ingests it when the chat is a ledger source.
- [ ] **Step 6: Tests of the removed tools.**
  - `register-tools.test.ts`: "registers exactly the five bank tools"; six resources with the overview, five without. Delete the two tests of amount
    warnings, "rejects an invalid category before persistence" and the four timeout tests of `get_transactions` (inline template, saved template, category,
    merchant filter); the template timeout in the ledger is covered in `ledger/refresh.test.ts`. The two-principals test keeps its point on kept tools:
    A saves `SHARED_TEMPLATE`; as B, `manage_templates` `list` contains it, and `sample_messages` contains `StoreB` and not `StoreA`; as A, the
    reverse; `readerCreations` equals `['user-b', 'user-a']`. Drop `parsePayload` and imports that become unused.
  - `trusted-tenant.test.ts`: delete the category test; the template test stays. Comments speak of the template store.
- [ ] **Step 7:** Run the task's `Verify`. Expected: all pass, the search prints nothing.
- [ ] **Step 8: Commit** `feat(bank-mcp)!: remove get_transactions, summarize_transactions, manage_categories`.

### Task 1.2: The category store

**Files:**
- Create: `packages/server/src/legacy-categories.test.ts`
- Delete: `packages/bank-mcp/src/category-store.ts`, `category-store.test.ts`
- Modify: `packages/bank-mcp/src/{index,category-migration}.ts`, `tools/deps.ts`, the comment at `LedgerStore` in `ledger/ledger-store.ts`; `packages/server/src/{server,test-support}.ts`
- Test: `packages/server/src/startup.test.ts`; in `packages/bank-mcp/src`: `category-migration.test.ts`, `register-tools.test.ts`, `ledger/ledger-store.test.ts`, `tools/ledger-tools.test.ts`, `tools/list-transactions.test.ts`

**Interfaces — produces:** `BankToolDeps` without `categories`; `ComposedFixture` without `categories`.

- [ ] **Step 1: Write `legacy-categories.test.ts`**, one test, "keeps the legacy categories and never reads them". It worked as a throwaway against today's code:
  1. Create `<dataRoot>/cache/messages.db` with the legacy `categories` table (`id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
     pattern TEXT NOT NULL`) and the rows `(3, 'Food', 'Cafe')`, `(7, 'Rent', 'Landlord')`.
  2. `createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData }] })` with `authData.mid = OWNER`; start, keep `active`, stop.
     `snapshot()` reads, on a read-only connection, the `sql` of `categories` from `sqlite_master` and all rows ordered by id. The rows equal the two above.
  3. Put one message into the cache at `active.lineDbPath` with `SqliteMessageCache.upsertMessages(OWNER, CHAT, …)`: a text message of one second
     ago, `SPENT 100.00 THB at Cafe`. `CHAT` is `c` and 32 digits, `OWNER` is `u` and 32 digits.
  4. Spy on `createServerRequestClientFactory` of `./request-client` to return `fakeCreateRequestClient(cache)`, and record the SQL:

```ts
/** Records each statement prepared or executed on `file` by any connection of this process. */
function recordSql(file: string): string[] {
  const seen: string[] = [];
  for (const method of ['prepare', 'exec'] as const) {
    const original = Database.prototype[method] as (this: Database.Database, sql: string) => unknown;
    vi.spyOn(Database.prototype, method).mockImplementation(function (this: Database.Database, sql: string) {
      if (path.resolve(this.name) === path.resolve(file)) seen.push(sql);
      return original.call(this, sql);
    } as never);
  }
  return seen;
}
```

  5. Start a second server on the same data root, connect an MCP client with `Authorization: Bearer t`, and make these calls, each `isError` falsy
     unless said: `manage_accounts` `add_source` (`provider: 'line'`, `source_id: CHAT`, `base_currency: 'THB'`, `owner_timezone: 'UTC'`); `manage_templates` `upsert` with
     `SPENT (?<original_amount>[\\d.]+) (?<original_currency>THB) at (?<merchant>\\w+)`, `amount_sign: 'debit'`; `sample_messages`, containing `Cafe`; `ledger_status`;
     `list_transactions` with `filter: { categories: ['uncategorised'] }`, returning one transaction; `list_transactions` with
     `filter: { categories: ['Food'] }`, which fails with `not_found`.
  6. The set of called names equals the names of `tools/list` without the five messenger tools. Close the client, stop the server.
  7. `expect(seen.some((sql) => sql.includes('ledger_transactions'))).toBe(true)`; `expect(seen.filter((sql) => /\bcategories\b/i.test(sql))).toEqual([])`.
  8. Then `const { length } = seen`, open a connection to the file, prepare `SELECT * FROM categories`, close it, and expect
     `seen.slice(length)` to equal that one statement: the recorder sees a read of the table.
  9. `snapshot()` equals the one of step 2. `afterEach` stops the server, restores the spies and removes the data root.
- [ ] **Step 2:** `pnpm run build && pnpm exec vitest run packages/server/src/legacy-categories.test.ts` → fails at 7 with the `CREATE TABLE IF NOT EXISTS categories` of `CategoryStore`.
- [ ] **Step 3: Remove the store.** `server.ts`: the import, the variable, the construction, the `closeOrRecord` line, and comments that speak of a category store
  or shared categories. `test-support.ts` likewise. `index.ts`: the export. `deps.ts`: the field and the comment, which now says that templates are the
  shared trusted-tenant store. `category-migration.ts`: only the comment, "Mirrors the schema earlier releases create, so that a rollback reads the staged file".
- [ ] **Step 4: Tests that used the store.** Remove `categories: new CategoryStore(':memory:')` from the setups. `category-migration.test.ts` reads the staged
  file with `SELECT name, pattern FROM categories ORDER BY id ASC` through one local helper; the first of the three tests becomes "produces a table that takes
  new rows after the highest id" and inserts a row into the staged file: ids 5, then 6. `ledger-store.test.ts` creates the table and the row with plain SQL, its
  assertions unchanged. `startup.test.ts`: drop the `open-bank-store` event and its spy, the `categoryClose` expectations, and `categories closed`; every other expectation stays.
- [ ] **Step 5:** Remove the stale output (Global Constraints), then run the task's `Verify`. Expected: all pass, the search prints nothing, the migration file is unchanged.
- [ ] **Step 6: Commit** `feat(bank-mcp)!: stop opening the legacy categories table`.

### Task 1.3: The parser

**Files:** Modify `packages/bank-mcp/src/transaction-parser.ts`, `index.ts`; test `transaction-parser.test.ts`.

**Interfaces — keeps, unchanged:**
- `TransactionTemplateSchema`, `type TransactionTemplate`, `interface TemplateMatch`, `expandUntilBound(until: string): string`
- `matchTemplate(regex: RegexExecutorPort, text: string, templates: readonly TransactionTemplate[]): Promise<TemplateMatch | null>`

- [ ] **Step 1: Move the tests to `matchTemplate`** while the old code is still there, and see them pass: the UOB message gives template 0 and the captures
  `original_amount: '241.5'`, `original_currency: 'THB'`, `merchant: '@7-11CHAREONKUNG109YAEK1'`, `account: 'UOB-7268'`, `balance: '979,546.00'`, `date: '15/06'`; the FX message gives
  `amount: '1750'`, `currency: 'THB'`; null for the promotional message and for a pattern without `original_amount` or without
  `original_currency`; an invalid pattern rejects with `code: 'invalid'`; the lookahead pattern works; the second template is returned when the first does
  not match. New: a group the ledger does not know, `(?<note>…)`, is not in `captures`. The `expandUntilBound` test moves out of `describe('summarize')`.
- [ ] **Step 2: Delete** every other test and function, with the imports and types only they used. In `index.ts` the parser block exports only
  `TransactionTemplateSchema` and `type TransactionTemplate`, under the heading "Domain: templates, FX". `fx-rates.ts` is not touched.
- [ ] **Step 3:** Remove the stale output (Global Constraints), then run the task's `Verify`. Expected: all pass, the search prints nothing.
- [ ] **Step 4: Commit** `refactor(bank-mcp): drop the parser code of the removed tools`.

### Task 2.1: Suites that run the built servers

**Files:** `tests/support/smoke-helpers.ts`, `tests/support/mock-line-server/fixtures.ts`, `tests/smoke/mock-line-smoke.test.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

- [ ] **Step 1: `smoke-helpers.ts`.** `BANK_TOOLS` is the five kept tools. In `runComposedBankAssertions` delete everything from the category upsert to the category delete, and
  after the template list add: `sample_messages` with `since: '2026-01-01'` contains `Deterministic history message 0` and `MOCK TX -125.50 THB at Mock Cafe`,
  with a comment that this drives `getMessagesInRange` through a bank tool; and for each of the three old names `callTool` gives `isError: true` with `Tool <name> not found`.
  The parameter `fixtures` is then unused: drop it, and the argument in `mock-line-smoke.test.ts`.
- [ ] **Step 2: Run the composed scenario** → it fails only on `routeCount recent mismatch: expected 11, got 7`.
- [ ] **Step 3: `mock-line-smoke.test.ts`:** `recent: 7`, and the comment: get_messages 3, sample_messages 2, ledger_status 1, list_transactions 1. `previous` stays 2.
- [ ] **Step 4: `fixtures.ts`:** delete `transactions`, `filteredDebit`, `summaryByMonth`, `summaryByCategory`, their types and constants.
- [ ] **Step 5: `docker-smoke.test.ts`:** `COMPOSED_TOOLS` with the ten tools; "ten" in the test name and the comment.
- [ ] **Step 6: `e2e.test.ts`:** delete the four tests of the old tools, the category cleanup in `afterAll`; "all 11 guide URIs" without the three. The suite needs a live
  account and is not run; lint checks it, and `pnpm exec vitest list tests/e2e.test.ts` still loads it.
- [ ] **Step 7:** Run the task's `Verify`. Expected: all pass, the search prints nothing.
- [ ] **Step 8: Commit** `test: expect the ten-tool server in the smoke, Docker and e2e suites`.

### Task 3.1: Documents

**Files:** `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml` (comment), `packages/server/src/{registrations,data-layout}.ts` (comments), `.claude/skills/regex-from-messages/SKILL.md`

- [ ] **Step 1: Counts:** ten tools, five bank tools, eleven resources, five bank guides, everywhere the task's `Verify` searches.
- [ ] **Step 2: `README.md`:** drop the three table rows and the clause about the existing parser tools; the package table says "template/preset stores". "Transaction workflow" becomes `sample_messages` → `manage_templates` → `manage_accounts`
  (`add_source`) → `list_transactions`; `(?<balance>...)` serves the cross-check; the workflow puts all templates before the first `ledger_status` or `list_transactions`, with the reason; the `since` tip says that `sample_messages` returns at most the latest 50 messages without it; the tip on the old filters goes. "Trusted-tenant bank data" speaks of templates.
  "Legacy persistence migration" says the categories keep ids and order and stay in the file, unread, for a rollback. "Regex execution safety" loses category and merchant-filter patterns, and says that a failed pattern fails a `sample_messages` or
  `manage_templates` call while the ledger records the message as failed. One line after the tool table:
  > **Removed:** `get_transactions`, `summarize_transactions` and the old `manage_categories` are gone without an alias; use the expense ledger (`list_transactions`). No tool returns totals yet. Saved categories stay in `bank/bank.db`, unread.
- [ ] **Step 3: `docs/ARCHITECTURE.md`:** the package table ("template/preset stores"), the tool list, `resources.ts`, `transaction-parser.ts` (what 1.3 keeps), the entry of `category-store.ts` deleted, `category-migration.ts`, `regex-executor.ts`, `server.ts` (stores and close order), `registrations.ts`, the
  guide table, the trusted-tenant rule, the sentence about "older tools" in Facts, the test descriptions. One line of removal note with all three names in the `bank-mcp` section, which also says that the legacy `categories` table is filled by the migration, never read, and kept for a rollback.
- [ ] **Step 4: The skill:** step 6 speaks of `manage_templates` templates, and its table names the groups the tool requires: `original_currency` and `original_amount` required, `currency` and `amount` optional. `amount_sign`: `"debit"` is money out, `"credit"` money in. Nothing else in the skill changes.
- [ ] **Step 5: Two searches.** The three names over `packages tests README.md docs/ARCHITECTURE.md` (sources, not `dist`): only the two notes and the tests that prove the names are gone; copy the hits into `handoff.md`. Then
  `CategoryStore|category store|category/|/category|categories|older tools|parseTransaction|applyBalanceDiffs|balance diff` over the same paths, `packages/*/src` included: each hit is the ledger's own filter, the migration, the legacy table or its tests, else fix it.
- [ ] **Step 6:** Run the task's `Verify`, then commit `docs: describe the server without the removed bank tools`.

### Task 3.2: Gate

- [ ] **Step 1:** Create `handoff.md` from `openspec/templates/handoff.md` if 3.1 did not, and commit it, so that the checkout is clean.
- [ ] **Step 2:** `./verify task-end` with a shell timeout of at least 320 s; expected: it passes.
- [ ] **Step 3:** `pnpm run verify:all`, in the background if it can pass ten minutes; expected: unit, smoke, both images, the Docker smoke and the pack check pass. A missing Docker daemon is a failure to report, not to skip.
- [ ] **Step 4:** Record in `handoff.md`: both results with the commit, the size from `git diff --stat origin/main -- . ':!openspec'`, the hits of the name search, the removed test groups with their reasons, and for the pull request the title
  `feat(bank-mcp)!: remove get_transactions, summarize_transactions and manage_categories`. Commit `docs(openspec): record the gate results`.
