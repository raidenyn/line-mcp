Planning: detailed

# Standalone Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An owner keeps a wallet or a bank account that has no LINE chat in the expense ledger, with cards, a timezone and a review start, and LINE is never asked about it.

**Architecture:** A standalone account is a row of `ledger_accounts` under a source of its own with `provider = 'standalone'` in `ledger_sources`; no schema step. Types keep such a source out of the source port, and the refresh passes it to late valuation only. One option of the store, set from `BANK_RECONCILIATION_WRITES`, refuses every standalone write.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behavior), `design.md` (where each part goes and the exact contracts), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- No schema step; steps 1 to 13 are not edited.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`.
- Error codes stay the six of the envelope. Every argument rule is checked in the handler and answered with `invalid_argument` and `details.field`; a refusal never repeats a card number.
- Another owner's id is answered exactly like an unknown one.
- The behavior, messages and order of checks of LINE sources, accounts and cards stay. Existing tests are not changed or deleted; entries are added.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down; no suppression comment.
- Every backticked name in a guide or skill exists on the server.
- No live credentials and no real data in tests. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong. Each has a test below:

1. A query names a LINE and a standalone source while LINE is down: `incomplete` names the LINE source only, and the rows of both are listed (1.1, "lists both when LINE is down").
2. A write refused by the guard is sent again with the same `idempotency_key` after the writes are turned on: it is stored, because refusals are never recorded (1.2, "stores a refused call once writes are on").
3. A name that differs only by case, outer spaces or Unicode form is the same name (1.2, "refuses a name that only looks different").
4. A card number inside other text, or beside another group of digits, is found; an ordinary bank account number is not refused (1.2, `standalone.test.ts`).
5. `update_source` with `timezone: null` on a standalone source returns it to the owner timezone, and a later change of the owner timezone shows in it (1.2, "follows the owner timezone").

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 3.1.

- After 1.1 no tool can add a standalone source, and the behavior for LINE is as before. A standalone source in the database is already kept away from LINE.
- After 1.2 the tools are complete. The guard exists as an option of the store, on which the server does not act yet; this state is not released, since the branch merges as one pull request.
- After 2.1 the server is complete; the guides do not mention the feature.
- After 2.2 everything is described.

---

## Task 1.1: Tell the providers apart

**Files:**
- Modify in `packages/bank-mcp/src/`: `ledger/source-port.ts`, `ledger/accounts.ts`, `ledger/ledger-store.ts`, `ledger/refresh.ts`, `tools/sample-messages.ts`, `tools/manage-templates.ts`
- Test: create `packages/bank-mcp/src/tools/standalone-accounts.test.ts`

**Interfaces**

- Consumes: `LedgerStore.publishRefresh`, `ratesToAsk`, `invalidArgument(field, message)`.
- Produces, in `ledger/source-port.ts`:

```ts
export type SourceProvider = 'line' | 'standalone';
export interface SourceRef { provider: SourceProvider; native_id: string; source_id: string }
export type LineSourceRef = SourceRef & { provider: 'line' };
export function isLineSource<T extends SourceRef>(source: T): source is T & { provider: 'line' };
```

- Produces, in `LedgerStore`:

```ts
getSource<P extends SourceProvider>(owner: string, provider: P, sourceId: string): { source: LedgerSource & { provider: P } };
/** Refuses the owner's own standalone source where an argument has to name a LINE chat. */
requireChat(owner: string, chatId: string, field: string): void;
```

`findSource` and `requireSource` get the same type parameter. `LedgerSource`, `LedgerAccount`, `LedgerTransaction` and the row types use `SourceProvider`; `SourceRefresh.provider` and `AddSourceInput.provider` stay `'line'`. `SourcePort` takes `LineSourceRef`.

- [ ] **Step 1: Write the tests.** `standalone-accounts.test.ts` uses a ledger file in a temporary folder, the real tools over `InMemoryTransport` as in `tools/ledger-tools.test.ts` (`call`, `body`, `asOwner`, a fixed clock at `2026-05-31T12:00:00Z`), and a source port of its own that records the `source_id` of each `catchUp`, `fetchRange` and `read` in `asked: string[]` and can be told to fail. `createMessageReader` is a `vi.fn`. A function `open(options?: { reconciliationWrites?: boolean })` builds store, refresher, server and client over the same file, and `restart(options?)` closes them and calls it again; 1.2 needs both, and in 1.1 `open` takes no option. Until 1.2 a helper inserts the source (`provider 'standalone'`, one UUID as both ids) and its account by SQL.

  `describe('standalone source 2: refresh and LINE-only operations')`:

  - "fetches only the LINE source": owner with the LINE source `c-bank` and a standalone one. `ledger_status` → `asked` holds only `c-bank`; `sources` has both, the standalone one with `last_caught_up_at: null`, `last_error: null` and `transactions` with zero counts. `list_transactions` and `analyze_transactions` → `sources` equals `[{ provider: 'line', source_id: 'c-bank', last_caught_up_at: … }]`.
  - "asks nothing for a standalone source alone": the port fails; `list_transactions` with `filter: { sources: [standaloneId] }` → `asked` is empty, `sources: []`, no `incomplete`. The same with `filter: { accounts: [accountId], sources: [standaloneId] }`.
  - "lists both when LINE is down": a transaction in each source, by SQL for the standalone one; the port fails; `filter: { sources: ['c-bank', standaloneId] }` → both rows, and `incomplete` has one entry, for `c-bank`.
  - "values a transaction of a standalone source late": a `USD` transaction without a base amount on the standalone source by SQL, base `THB`, `rates` answering `30`; `list_transactions` for this source → the row has the base amount, `include_changes` shows one change of kind `valued` (use the argument name that `list_transactions` has for the change log), and `asked` is empty.
  - "leaves a standalone source out of the timed refresh": with the timer of `LedgerRefresher.start` and fake timers as in `ledger/refresher.test.ts`; this test may live there, with the SQL insert.
  - "refuses a standalone source where a chat is needed": `sample_messages { chatMid: standaloneId }` and `manage_templates` with `list`, `list_aliases`, `upsert` (without and with a `confirm_token`), each → `invalid_argument`, `details.field === 'chatMid'`; the message reader was never opened, and `templates.load(standaloneId).templates` is empty.
  - "treats another owner's standalone source as an unknown chat": owner B gets for A's id what B gets for `c-unknown`: `sample_messages` answers the empty list of the fake reader, and `list_transactions` with it in `filter.sources` answers `not_found`.

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/bank-mcp/src/tools/standalone-accounts.test.ts` fails: `asked` holds the standalone id, and the chat tools answer without an error.

- [ ] **Step 3: Change the types** as above. `pnpm run build` now names every place that hands a source to LINE.

- [ ] **Step 4: Split the refresh** in `ledger/refresh.ts`:
  - `refresh(owner, sources, waitMs)` keeps its signature: `lines = sources.filter(isLineSource)`, `valued = ` the others; it fetches `lines` and calls `ingest(owner, port, lines, states, { valued })`.
  - The last parameters of `ingest` become one object `{ found?: FoundMessages; valued?: readonly LedgerSource[] }`. `lookUpRates` and the `sources` argument of `publishRefresh` get `[...sources, ...valued]`; everything else in `ingest` sees `sources` only.
  - `requestRange`, `startRequest`, `fetchRange`, `fetch`, `callPort` and `readSource` take `LedgerSource & { provider: 'line' }`.

- [ ] **Step 5: Change the store.** `resolveFilter` takes each id of `filter.sources` as `this.findSource(owner, 'standalone', id) ?? this.requireSource(owner, 'line', id)`. `requireChat` throws `invalidArgument(field, `${field} names an account without LINE, which has no messages`)` when `findSource(owner, 'standalone', chatId)` finds one; it never asks for a setup.

- [ ] **Step 6: Call `requireChat(owner, chatMid, 'chatMid')`** in `sample-messages.ts` after all argument checks and before `createMessageReader`, and in `manage-templates.ts` directly after `parseChatMid`, for every action with a chat.

- [ ] **Step 7: Run** the Verify command of 1.1 and `./verify`. All pass, with no existing test changed.

- [ ] **Step 8: Commit** `refactor(bank-mcp): keep sources without a chat away from LINE`.

## Task 1.2: Manage standalone accounts

**Files:**
- Create: `packages/bank-mcp/src/ledger/standalone.ts`, `packages/bank-mcp/src/ledger/standalone.test.ts`
- Modify: `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/tools/manage-accounts.ts`, `ledger-status.ts`, `list-transactions.ts`, `analyze-transactions.ts` and `query.ts` in the same folder (texts only), `biome.json`
- Test: `packages/bank-mcp/src/tools/standalone-accounts.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

**Interfaces**

- Consumes: `SourceProvider`, `isLineSource`, `getSource` of 1.1; `labelKey(name)` of `ledger/validation.ts`; `LedgerStore.write`.
- Produces:

```ts
// ledger/standalone.ts
/** Whether a text holds a full card number: 13 to 19 digits in whole neighbouring groups that pass the Luhn check. */
export function holdsCardNumber(text: string): boolean;

// ledger/ledger-store.ts
export interface AddStandaloneAccountInput {
  name: string; identifier: string | null;
  timezone?: string; review_from?: string; base_currency?: string; owner_timezone?: string;
}
export interface AddCardInput { account_id: string; name: string; identifier: string | null; provider?: SourceProvider }
export interface LedgerStoreOptions { /* as today */ reconciliationWrites?: boolean } // default true

addStandaloneAccount(owner: string, input: AddStandaloneAccountInput, keys: WriteKeys): { settings: LedgerSettings; source: LedgerSource; account: LedgerAccount };
updateSource(owner: string, provider: SourceProvider, sourceId: string, patch: UpdateSourcePatch, keys: WriteKeys): { source: LedgerSource };
accountPage(owner: string, within: { provider: SourceProvider; source_id: string } | undefined, limit: number, after?: number): { accounts: LedgerAccount[]; last: number | null };
/** Every write that a rollback has to stop calls this first. */
requireReconciliationWrites(): void;
```

- Private in the store: `settingsForAdd(owner, input: Pick<AddSourceInput, 'base_currency' | 'owner_timezone'>, keys, now): LedgerSettings`, `insertSource(owner, input, settings, now): LedgerSource`, `requireStandaloneWrite(texts: Record<string, string | null | undefined>): void`, `requireFreeName(owner, parent: string | null, name, except?: string): void`.

- [ ] **Step 1: Write `standalone.test.ts`.**

```ts
it.each([
  '4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', 'Visa 4111 1111 1111 1111 2028',
  '378282246310005', '4111\u00a01111\u00a01111\u00a01111',
])('finds the card number in %j', (text) => expect(holdsCardNumber(text)).toBe(true));
it.each(['x1111', '4111111111111112', '123-4-56789-0', '4111 1111', '', 'Cash', '12345678901234567890'])(
  'leaves %j alone', (text) => expect(holdsCardNumber(text)).toBe(false));
```

- [ ] **Step 2: Write the scenarios** in `standalone-accounts.test.ts`; the setup of scenario 2 now uses `add_account` in place of the SQL insert, which stays only for transactions. `WALLET = { action: 'add_account', provider: 'standalone', name: 'Cash' }`, `SETUP = { base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }`.

  `describe('standalone source 1: accounts and cards')`:
  - "keeps a wallet and its card over a restart": `{ ...WALLET, ...SETUP }` on an empty ledger → `settings` `{ base_currency: 'THB', timezone: 'Asia/Bangkok', revision: 1 }`; `source` with `provider: 'standalone'`, `source_id === native_id`, a UUID, `timezone: 'Asia/Bangkok'`, `own_timezone: null`, `review_from: '2026-02-28'`, `revision: 1`; `account` with the same `source_id`, `identifier: null`, another id. `add_card { provider: 'standalone', account_id, name: 'Prepaid' }` → `identifier: null`, `account_id`. After `restart()`, `get_source`, `list_sources`, `list_accounts` (without and with `provider` and `source_id`), `list_cards` and `ledger_status` hold equal records; `asked` is empty.
  - "gives each account a source of its own": "Cash" and "Bank B" → different `source_id`.
  - "changes the review start": `update_source { provider: 'standalone', source_id, review_from: '2026-01-01' }`, restart → `review_from: '2026-01-01'`, `revision: 2`; a stale `expected_revision` → `conflict`.
  - "follows the owner timezone": own `timezone: 'UTC'`, then `timezone: null`, then `update_settings { timezone: 'Asia/Tokyo' }` → `own_timezone: null`, `timezone: 'Asia/Tokyo'`.
  - "needs the setup fields first": without `base_currency`, then without `owner_timezone` → `invalid_argument` with that field, and `ledger_status` is still `setup_required`, its `action` naming `add_source` and `standalone`. With settings: `base_currency: 'USD'` → `conflict`, no new source; `base_currency: 'THB'` → stored.
  - "refuses the fields of the other provider": `standalone` with `source_id`; `line` with each of `timezone`, `review_from`, `base_currency`, `owner_timezone`; `add_source` with `standalone` → `invalid_argument` naming the field (`provider` for the last), nothing stored.
  - "renames an account and gives it an identifier": `update_account` → revision 2; the same call again changes nothing.

  In scenario 2 add "refuses a range": `request_range { provider: 'standalone', source_id, date_from: '2026-05-01', date_to: '2026-05-02' }` → `invalid_argument`, `details.field === 'provider'`, `asked` empty.

  `describe('standalone source 3: parents, retries and upgrade')`:
  - "answers another owner like an unknown id": B, with settings, uses A's source, account and card id in `get_source`, `update_source`, `list_accounts`, `update_account`, `add_card`, `list_cards`, `update_card` (as `card_id`, and as `account_id` for a card of B) → `not_found`, equal to the answer for a random UUID apart from the id; A's records are unchanged.
  - "refuses a parent that does not fit": `add_card` under a card; `update_card` to another standalone account, from standalone to LINE and from LINE to standalone → `invalid_argument` on `account_id`; `add_card` with `provider: 'standalone'` under a LINE account and `'line'` under a standalone one → `invalid_argument` on `provider`; `add_card` without `provider` and `identifier` → `invalid_argument` on `identifier`, also under a standalone account.
  - "stores a retry once": twice without a key → the second is `conflict` with `details.account.id` of the first; twice with one key → equal answers; the key with another name → `conflict` with `reason: 'idempotency_key_reused'`; one source and one account exist. The same without a key for a card → `details.card`.
  - "refuses a name that only looks different": with "Café" stored, `' CAFÉ '` in decomposed form (`'cafe\u0301'`) as an add and as a rename of another account → `conflict`; renaming the account itself to `CAFÉ` → stored. Two standalone accounts may each have a card "Main"; a LINE account may share a name with a standalone one, in either order; two owners may both have "Cash".
  - "refuses a full card number": `4111 1111 1111 1111` as `name` and `identifier` of `add_account`, `add_card`, `update_account`, `update_card`, and as `label` of `update_source` → `invalid_argument` with that field, and the text of the answer has neither the number nor `4111`. On a LINE account the same identifier is stored.
  - "refuses a LINE source under the id of a standalone one": `add_source { provider: 'line', source_id: standaloneId }` → `conflict`.
  - "keeps a ledger of the previous release as it was": build the file with `applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), now)`, and one LINE source, account `x1234`, card `x5678` and a transaction with the identifier `x5678` by SQL (the upgrade tests in `ledger/ledger-store.test.ts` show how). Give the source a `last_caught_up_at` equal to the fixed clock, so that the refresh of `list_transactions` changes nothing between the two readings. Open it; read `get_source`, `list_accounts`, `list_cards` and `list_transactions` by source, by account and by card; add a standalone account with a card of the identifier `x5678`; read again → equal answers, and the card filter of the new card finds nothing.

  `describe('standalone source 4: rollback guard')`, with `open({ reconciliationWrites: false })`:
  - "refuses the first write": `{ ...WALLET, ...SETUP }` on an empty ledger → `conflict`, the message and `action` of design § Rollback guard, `details` equal `{ reason: 'writes_disabled' }`; `get_settings` → `setup_required`.
  - "keeps every read and refuses every change": wallet, card and one idempotency key stored with the writes on, restart with them off → the reads of "keeps a wallet…" and `list_transactions` with `filter: { accounts: [id] }` and `{ cards: [id] }` answer as before; `update_source`, `update_account`, `add_card`, `update_card` and a second `add_account` → `writes_disabled`; the stored key still gives its answer; an unknown card id → `not_found`.
  - "stores LINE writes": `add_source`, `add_account`, `add_card`, `update_source`, `update_account`, `update_card`, `update_settings` and `manage_categories` `add_category` succeed.
  - "stores a refused call once writes are on": the refused call has an `idempotency_key`; after a restart with the writes on, the same call is stored.

- [ ] **Step 3: Write the contract** in `contracts.test.ts`, `describe('contract: standalone source')`: the exact key lists of `source`, `account` and `card` of a standalone account; `provider` is `'standalone'` on each; account and card ids stay after `update_account`, `update_card` and `update_source`; `source.review_from` and `source.timezone` are set; the transactions of `list_transactions` for a LINE row still get their account by `account_identifier`.

- [ ] **Step 4: Run them.** `pnpm exec vitest run packages/bank-mcp/src` fails on the new tests only: `provider must be "line"`, and no module `./standalone`.

- [ ] **Step 5: Write `holdsCardNumber`**: take each match of `/\d+(?:[\s-]+\d+)*/g`, split it into its groups, and test every series of neighbouring groups with 13 to 19 digits in all.

- [ ] **Step 6: Change the store.**
  - Move the settings part of `addSource` to `settingsForAdd` and its insert to `insertSource`, with the same messages and order; `addSource` also refuses the id of a standalone source as already registered.
  - `addStandaloneAccount` in `write`: `requireStandaloneWrite({ name, identifier })`, `settingsForAdd`, `requireFreeName(owner, null, name)`, `insertSource` with a `randomUUID()` as both ids, `insertAccount`.
  - `requireStandaloneWrite` calls `requireReconciliationWrites()`, then refuses the first text for which `holdsCardNumber` is true: `invalidArgument(field, `${field} must not hold a full card number; its last digits are enough`)`.
  - `requireFreeName` compares `labelKey` of the names of the owner's standalone accounts (`parent === null`) or of the cards of `parent`, without `except`: `conflict`, "A standalone account with this name already exists." or "This account already has a card with this name.", `details: { account }` or `{ card }` in the shape of `toAccount`.
  - `addCard`: revision and account as today, then the provider (`invalidArgument('provider', …)` when it differs from `account.provider`), then for a standalone account `requireStandaloneWrite` and `requireFreeName(owner, account.id, name)`.
  - `updateSource` and `changeAccount`: `requireStandaloneWrite` with the texts of the patch before the revision check; `changeAccount` calls `requireFreeName` only when the name changes. Take the part that is only for standalone records out into a private method, so that no function passes 15.
  - `accountPage` looks up the source under its provider.
  - `SETUP_ACTION`: `Call manage_accounts with action add_source, a base_currency and an owner_timezone. Without a LINE chat, use action add_account with provider "standalone", a name and the same two fields.`

- [ ] **Step 7: Change `manage-accounts.ts`** by the table of design § Tools.
  - `requireProvider<P extends SourceProvider>(value: unknown, allowed: readonly P[]): P`; its message for LINE alone stays `provider must be "line"`, for both it is `provider must be "line" or "standalone"`. `add_source` with `"standalone"` gets a message that names `add_account`.
  - `ALLOWED_FIELDS`: `add_account` also `timezone`, `review_from`, `base_currency`, `owner_timezone`; `add_card` also `provider`.
  - `planAddAccount` branches to `planAddLineAccount` and `planAddStandaloneAccount`; a field of the other provider is `invalidArgument(name, `add_account with provider "${provider}" does not take ${name}`)`. The parsing of the setup fields, the timezone and `review_from` is shared with `planAddSource`.
  - `planAddCard`: without `provider: 'standalone'` the identifier stays required, before the store is asked.
  - `DESCRIPTION` and the texts of `provider`, `source_id`, `timezone`, `review_from`, `base_currency`, `owner_timezone` and `identifier` say what holds for an account without LINE. The description of `ledger_status` says that accounts without LINE are listed and not fetched. Those of `list_transactions` and `analyze_transactions` say "of every LINE source in the query" for `sources`, as does the comment of `fetchFields` in `tools/query.ts`.

- [ ] **Step 8: Lower the limit** of `ledger-store.ts` in `biome.json` to the highest score that `pnpm run complexity packages/bank-mcp/src/ledger/ledger-store.ts` prints. It is 27 today, in `addSource`, which is now split; the next is 23.

- [ ] **Step 9: Run** the Verify command of 1.2 and `./verify`. All pass, with no existing test changed.

- [ ] **Step 10: Commit** `feat(bank-mcp): manage accounts without a LINE chat`.

## Task 2.1: The guard of the server

**Files:**
- Modify: `packages/server/src/cli.ts`, `packages/server/src/server.ts` (options at line 66, `new LedgerStore` at line 143)
- Test: `packages/server/src/cli.test.ts`, `packages/server/src/ledger-isolation.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

**Interfaces**

- Consumes: `LedgerStoreOptions.reconciliationWrites`.
- Produces: `parseSwitch(name: string, raw: string | undefined): boolean | undefined` in `cli.ts`; `ServerOptions.bankReconciliationWrites?: boolean`.

- [ ] **Step 1: Write the tests.**
  - `cli.test.ts`: `parseSwitch('BANK_RECONCILIATION_WRITES', raw)` maps `undefined`, `''` and `'  '` to `undefined`; `'on'`, `'ON'`, `' on '` to `true`; `'off'`, `'Off'` to `false`; `'of'`, `'0'`, `'false'`, `'true'` throw an error with `BANK_RECONCILIATION_WRITES` and `on or off` in its message.
  - `ledger-isolation.test.ts`: Alice adds the standalone account "Cash" and a card; Bob gets `not_found` for her source, account and card ids in `get_source`, `update_source`, `update_account`, `add_card` and `update_card`, does not see them in `list_accounts` and `list_cards`, and adds "Cash" himself.
  - `mock-line-smoke.test.ts`, a new `it` in the style of its neighbours, "keeps an account without LINE and refuses new writes when they are off": seeded mode, `expectedRefreshCount: 0`, `expectedRouteCounts: {}`, one data root, three starts of the composed server with `extraEnv: { ...OFFLINE_RATES, BANK_RECONCILIATION_WRITES: … }`. `off`: `add_account` with the setup fields → `writes_disabled`, `ledger_status` → `setup_required`. `on`: wallet and card are stored. `off` again: `ledger_status`, `list_accounts`, `list_cards` and `list_transactions` answer with them; `update_account` → `writes_disabled`. The mock's final report is `ok`: LINE got no request.
  - The same file, "does not start with an unknown value of the guard": as the `PUBLIC_URL` case of `public-origin-smoke.test.ts`, with `of` → `rejects.toThrow(/Fatal: .*BANK_RECONCILIATION_WRITES/)`, and the listing of the data root equals the one before the start.

- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/cli.test.ts tests/smoke/mock-line-smoke.test.ts`: both fail, `parseSwitch` is missing and the first `off` stores the wallet. The isolation test passes at once: it covers 1.2.

- [ ] **Step 3: Implement.** The error text is `BANK_RECONCILIATION_WRITES must be on or off`, without the given value. In `main` the value is parsed as part of the options, so before `createServer`. Extend the comment at the top of `cli.ts`: it is the only reader of this variable too. `server.ts` passes `{ reconciliationWrites: options.bankReconciliationWrites }` to the store.

- [ ] **Step 4: Run** the Verify command of 2.1 and `./verify`; all pass.

- [ ] **Step 5: Commit** `feat(server): turn writes without LINE off with one setting`.

## Task 2.2: Guides, skill and docs

**Files:** those that task 2.2 of `tasks.md` names.

- [ ] **Step 1: `manage_accounts.md`.** The table of actions follows design § Tools. A new section `## Accounts without LINE`: when to use it (cash, a bank that sends nothing to LINE); one call as the first thing in a ledger and one later, each as a JSON example; a card without an identifier; the review start and the timezone; that nothing is fetched for it and which actions refuse it; that names are unique and a retry should carry an `idempotency_key`; that no full card number is stored. It says that transactions cannot be added to such an account yet. A paragraph on `writes_disabled` names `BANK_RECONCILIATION_WRITES` and says to tell the owner and not to retry.
- [ ] **Step 2: The other guides**, one or two sentences each, with the words "account without LINE" or "accounts without LINE": `ledger_status` (listed, never fetched, both times `null`), `list_transactions` and `analyze_transactions` (`filter.sources` takes its id; `sources` and `incomplete` name LINE sources only), `sample_messages` and `manage_templates` (refused), both overviews, the description in `resources.ts`.
- [ ] **Step 3: The skill `on-board-owner`.** An owner may name cash or a bank without LINE: add it with `add_account` and `provider: "standalone"`, and say that its payments cannot be recorded yet. `last_caught_up_at` of `null` means "call again" for LINE sources only. Every example uses placeholders that `packages/server/src/skills.test.ts` knows; add a value there when a new one is needed.
- [ ] **Step 4: `README.md`.** Tool table: `manage_accounts` also keeps accounts without LINE. Environment table: `BANK_RECONCILIATION_WRITES`, default `on`, "Composed (`server`) target only: `off` refuses new writes for accounts without LINE; everything can still be read. Any other text stops the start." A section `### Turning off new writes`: set `off` and restart, reads and LINE go on, remove it to turn the writes on again. It says to prefer this to an older version, which takes such an account for a chat and reports an error for it, and to stop the server and copy the data root before an older version is started on it.
- [ ] **Step 5: `docs/ARCHITECTURE.md`.** `manage_accounts`, `ledger_status`, `sample_messages`, `manage_templates` (what they do with a standalone source); Ingest (LINE sources are fetched, the others only valued late); Accounts and cards (one source per standalone account, `standalone.ts`, unique names); the guard and how a new write joins it (`requireReconciliationWrites`); `cli.ts` and the new option; the new test file in the list of tests.
- [ ] **Step 6: The Purpose** of `openspec/specs/expense-ledger/spec.md` names "the accounts without LINE" beside the LINE chats. Its requirements change only when the change is archived.
- [ ] **Step 7: Run** the Verify command of 2.2 and `./verify`; read each changed text once for names that do not exist.
- [ ] **Step 8: Commit** `docs: describe accounts without LINE and the setting for new writes`.

## Task 3.1: Gate

- [ ] **Step 1:** Write `handoff.md` from the template: what is done, the evidence per acceptance criterion (scenario 1 to 4, `./verify`), the lowered limit, and what #255 can use: `requireReconciliationWrites`, `isLineSource`, stable account and card ids, `source.review_from`, `source.timezone`.
- [ ] **Step 2:** Tick the task, commit `docs: hand off standalone accounts`, then run `./verify task-end` on the clean checkout with a timeout of at least 320 s. It passes.
