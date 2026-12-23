Planning: detailed

# Re-read changed messages: Implementation Plan

> **For agentic workers:** the apply phase of `openspec/schemas/superspec/schema.yaml` runs this plan, with
> superpowers:test-driven-development per task and `Execution: direct`. Tick the boxes of `tasks.md`; the steps here are its micro-steps.

**Goal:** A changed bank message updates its open transaction and logs it, a fetched copy of an imported message keeps the transaction's id, and `list_transactions` shows both.

**Architecture:** A pure function compares a source's recorded and stored messages and plans the reads. The refresh runs
the plan through the templates, one refresh per owner at a time, and the store writes the outcomes in one transaction.
The list reads the change log and the possible duplicates back.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder. `design.md` holds the exact rules; read it first.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Schema steps 1 and 2 are not edited; step 3 only adds columns and indexes.
- The ledger writes nothing to the LINE cache; all changes of a refresh are one database transaction.
- No new dependency. No stored transaction is deleted. A checked transaction keeps its facts.
- Existing tests change only where the old requirement is pinned: the step lists in `ledger-store.test.ts`, the refused
  `changed_since` in `filter.test.ts`, the exact row in `list-transactions.test.ts`. Every other existing test passes as it is.
- Commits: Conventional Commits, lines of at most 100 characters, with the attribution line of the session.
- Run `./verify` after each task.

## Review Focus

- A refresh that fails while it writes the second of two changed messages: both keep their old facts and text (1.2).
- The source's timezone changed before a message is read again: only the changed message gets the new timezone (1.2).
- The five-failures limit postpones a fetched copy to the next refresh: it is still flagged then (1.2).
- Two owners follow the chat of an import: each carries over in their own refresh (1.2).
- `include_changes` given only on a later page: the cursor is accepted (2.1).

## Order and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 3.1 → 3.2. After 1.1 the new columns and the queue exist and nothing uses them. After 1.2 re-reads,
carry-over and groups work, and are visible only in the database. After 2.1 the tool shows them. 2.2 needs `possible_duplicates` of 2.1.

---

### Task 1.1: Schema step 3 and the queue

**Files:** Modify `packages/bank-mcp/src/ledger/schema.ts`, `ledger/ledger-store.ts`; test `ledger/ledger-store.test.ts`.

**Interfaces — produces:**
- `ledger_messages.reread_failed_at INTEGER NULL`, `ledger_messages.duplicate_group INTEGER NULL`
- `LedgerStore.oneAtATime<T>(owner: string, work: () => Promise<T>): Promise<T>`

- [ ] **Step 1: Tests.** In `ledger-store.test.ts`:
  - The three lists of steps become `[{ step: 1 }, { step: 2 }, { step: 3 }]`; the failing step of "rolls back a failing step" gets
    `step: 99`; "applies only steps above the recorded one" expects `[2, 3]` and a third row `{ step: 3, applied_at: 1500 }`.
  - New `adds step 3 to a ledger that has messages`: apply `LEDGER_SCHEMA_STEPS.slice(0, 2)` to a `:memory:` database, insert an
    owner, a source and one message, then `applySchemaSteps(db)` returns `[3]` and the message row equals
    `{ ...before, reread_failed_at: null, duplicate_group: null }`.
  - New `runs the work of one owner in turn, also after a failure, and never waits for another owner`:

```ts
const steps: string[] = [];
let fail = (): void => undefined;
const first = store.oneAtATime('u-a', () => new Promise<void>((_resolve, reject) => {
  fail = () => { steps.push('first'); reject(new Error('first failed')); };
}));
const second = store.oneAtATime('u-a', () => Promise.resolve(steps.push('second')));
await store.oneAtATime('u-b', () => Promise.resolve(steps.push('other')));
fail();
await expect(first).rejects.toThrow('first failed');
await second;
expect(steps).toEqual(['other', 'first', 'second']);
```

- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts` fails: no step 3, no `oneAtATime`.
- [ ] **Step 3: Implement.** Step 3 is SQL only, with a comment that says why `read_failed_at` cannot serve and what `duplicate_group` holds:

```sql
ALTER TABLE ledger_messages ADD COLUMN reread_failed_at INTEGER NULL;
ALTER TABLE ledger_messages ADD COLUMN duplicate_group INTEGER NULL;
CREATE INDEX ledger_messages_reread_failed ON ledger_messages (source) WHERE reread_failed_at IS NOT NULL;
CREATE INDEX ledger_messages_duplicate_group ON ledger_messages (duplicate_group) WHERE duplicate_group IS NOT NULL;
```

  `oneAtATime` keeps the last promise per owner in a private `Map`, starts with `previous.then(work, work)`, and in a `finally`
  deletes the entry when it is still its own.
- [ ] **Step 4:** the `Verify` command of 1.1 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): add the re-read columns and a queue per ledger owner`

---

### Task 1.2: Compare and re-read

**Files:** Create `packages/bank-mcp/src/ledger/compare.ts`; modify `ledger/refresh.ts`, `ledger/ledger-store.ts`; test `ledger/refresh.test.ts`.

**Interfaces**
- Consumes: 1.1.
- Produces, in `compare.ts`:
  - `interface RecordedMessage extends SourceMessage { record: number }` (`record` is `ledger_messages.id`)
  - `interface PlannedRead { message: SourceMessage; record: number | null; possibleDuplicates: number[] }`
  - `compareMessages(recorded: readonly RecordedMessage[], stored: readonly SourceMessage[]): PlannedRead[]`
- Produces, in `ledger-store.ts`:
  - `interface IngestOutcome extends PlannedRead { source: LedgerSource; result: TransactionFacts | null | 'failed' }` (`retry` is gone)
  - `type LoggedValues = TransactionFacts & { state: LedgerTransaction['state'] }`, the shape of the log's JSON
  - `recordedMessages(owner: string, source: SourceRef): RecordedMessage[]`, instead of `recordedMessageIds`
  - `failedMessages(owner: string, source: SourceRef, limit: number): RecordedMessage[]`

- [ ] **Step 1: Tests** in `refresh.test.ts`. Helpers: `facts()` (id, seq, amount, occurred_at, first_seen_at, state by `seq`),
  `changes()` (log rows whose kind is not `new`), `groups()` (message id → `duplicate_group`), `hold(...messages)` (what the source stores).

  `describe('refreshSources: changed messages')`, each starting from an ingested `PAY 1 THB` as `m1` unless said otherwise:

| Test | Then | Expect |
|---|---|---|
| replaces the facts of an open transaction and logs both sets once | text `PAY 2.50 THB at SHOP`, refresh twice | same row with `amount: 250`; one `revised` at `now`, old `{ amount: 100, merchant_code: null, state: 'unidentified' }`, new `{ amount: 250, merchant_code: 'SHOP', state: 'unidentified' }`; record has the new text |
| reads a message again when only its time changed | creation time a minute later | new `occurred_at`; kinds `['revised']` |
| logs nothing when the new text gives the same facts | `Dear customer: PAY 1 THB`, refresh twice | facts equal, no change, no regex call in the second refresh |
| does not take a text that SQLite cannot hold unchanged for a changed one | start with `PAY 1 THB \ud83d` and `zero \0 byte`, refresh twice | no regex call in the second refresh |
| keeps the last facts when no template reads the new text | `gone wrong`, refresh twice | facts equal; one `unreadable` with both values `null`; the record keeps its transaction and has the new text |
| stores a transaction when a message no template read becomes readable | start with `hello`, then `PAY 1 THB` | one transaction, linked; no change besides `new` |
| never replaces the facts of a checked transaction | set `state = 'checked'` by SQL, then `PAY 2 THB` | facts equal, no change |
| tries a failed re-read again later and keeps the facts until then | `PAY 2 THB` fails with `timeout` in two refreshes, then `regex.failing.clear()` and `hold()` | `failed_reads` 1, 1, 0; facts equal until the third refresh, then `amount: 200`; a fourth refresh makes no regex call |
| reads a failed message once when it changed too | `PAY 1 THB` fails at first, then the text is `PAY 2 THB` | the second refresh calls the regex with `['PAY 2 THB']` only; amount 200; no failed id |
| reads a changed message in the timezone in effect now | also `m2`, one minute older; set the source to `America/New_York`; only `m1` changes to `PAY 2 THB` | `m2` keeps `2026-06-01`, `m1` gets `2026-05-31` |
| leaves a changed message as it was when the write fails half way | two messages change; a trigger aborts the insert into `ledger_changes` when it holds 3 rows | rejects; transactions and messages equal; without the trigger the next refresh gives both new amounts |
| changes nothing for a message that is gone | also `export-1`; then `hold()` | the three tables equal before and after |

  `describe('refreshSources: a new id for a known message')`, with `MINUTE = 2026-06-01T02:30:00Z`, `imported(id)` = `export-<id>` at
  `MINUTE` and `fetched(id)` at `MINUTE + 12_000`, both `PAY 1 THB`:

| Test | First → then stored | Expect |
|---|---|---|
| carries the transaction over to the fetched copy and takes its exact time | a → f1 | same row with `occurred_at: MINUTE + 12_000`; one record `f1`, `imported: 0`; kinds `['revised']`; no group |
| keeps every transaction and flags them (`it.each`) | a, b → b, f1 · a, b → f1, f2 · a → f1, f2 · a, f1 → f1, f2 · f1 → a · f1 → f2 · a, f1 → f2 | old rows equal, one transaction per id ever seen, all of them in group 1, no change besides `new`; a third refresh changes nothing |
| neither carries over nor flags (`it.each`) | a → f1 with another text · a → f1 a minute later · f1 → f1, f2 | two transactions, no group |
| does not count a known message that now has another text | a, f1 → f1 as `PAY 2 THB`, f2 | records `['f2', 'f1']`, amounts 100 and 200 |
| adds a later copy to the same group | a, b → b, f1 → f1, f2 | four transactions, all in group 1 |
| flags a copy that the failure limit left for the next refresh | a → five older messages that time out, f1, f2 | one transaction after the second refresh, three after the third, `export-a`, `f1`, `f2` in group 1 |
| carries over for each owner of a chat on their own | two owners ingested a; f1 | after the first owner's refresh the records are `['f1', 'export-a']`, after the second's `['f1', 'f1']`; the ids of the transactions stay |
| carries the record over when nothing had read it | a → f1, both `hello` | one record `f1` without a transaction |
| carries over once when the fetched copy arrives during a slow refresh | see below | one record `f1`, one transaction |

  The last one holds the regex executor open, so that both refreshes overlap for certain:

```ts
const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const exec = regex.exec.bind(regex);
let open = (): void => undefined;
const gate = new Promise<void>((resolve) => { open = resolve; });
regex.exec = async (...args) => { await gate; return exec(...args); };
hold(imported('a'));
const slow = refresh();
await turn();
hold(fetched('f1'));
const next = refresh();
await turn();
open();
await Promise.all([slow, next]);
```

- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/ledger/refresh.test.ts`: most new tests fail, the existing ones pass. The
  gone, "neither carries over nor flags" and two-owner cases may pass in part, since nothing changes yet.
- [ ] **Step 3: `compare.ts`.** The body, because the rule is exact:

```ts
/** Equal for messages with the same text in the same minute, as the LINE cache compares them. */
const minuteAndText = ({ createdAtMs, text }: SourceMessage): string => `${Math.floor(createdAtMs / 60_000)} ${text}`;

export function compareMessages(recorded: readonly RecordedMessage[], stored: readonly SourceMessage[]): PlannedRead[] {
  const recordOf = new Map(recorded.map((message) => [message.id, message]));
  const twins = new Map<string, { gone: RecordedMessage[]; held: SourceMessage[] }>();
  for (const message of stored) {
    if (!recordOf.has(message.id)) twins.set(minuteAndText(message), { gone: [], held: [] });
  }
  if (twins.size > 0) {
    const held = new Set(stored.map((message) => message.id));
    for (const message of stored) twins.get(minuteAndText(message))?.held.push(message);
    for (const message of recorded) {
      if (!held.has(message.id)) twins.get(minuteAndText(message))?.gone.push(message);
    }
  }

  return stored.flatMap((message): PlannedRead[] => {
    const known = recordOf.get(message.id);
    if (known) {
      const same = known.text === message.text && known.createdAtMs === message.createdAtMs;
      return same ? [] : [{ message, record: known.record, possibleDuplicates: [] }];
    }
    const { gone, held } = twins.get(minuteAndText(message))!;
    // The id-change rule: the cache replaced one imported message by its fetched copy.
    if (gone.length === 1 && gone[0].imported && !message.imported && held.length === 1) {
      return [{ message, record: gone[0].record, possibleDuplicates: [] }];
    }
    const others = gone.length === 0 ? [] : [...gone, ...held.flatMap(({ id }) => recordOf.get(id) ?? [])];
    return [{ message, record: null, possibleDuplicates: others.map(({ record }) => record) }];
  });
}
```

- [ ] **Step 4: `refresh.ts`.**
  - Fetch as before. The rest of `refreshSources`, from the first `readSource` to `publishRefresh`, runs inside
    `await store.oneAtATime(owner, async () => { … })`. The order in which outcomes are sorted stays.
  - `readSource`: turn each stored text into UTF-8 and back (`Buffer.from(message.text).toString()`) with a comment on half surrogate
    pairs; `plan = compareMessages(store.recordedMessages(owner, source), stored)`; append
    `store.failedMessages(owner, source, RETRY_LIMIT)` without those whose `record` is in `plan`, as
    `{ message, record, possibleDuplicates: [] }`. The loop, its limit and the error handling stay; push `{ ...planned, source, result }`.
  - The doc comments say what is read and why one compare runs per owner.
- [ ] **Step 5: `ledger-store.ts`.**
  - `recordedMessages` and `failedMessages` share one private query of
    `id AS record, message_id AS id, created_at_ms AS createdAtMs, text, imported`. Failed ones have either mark, ordered by
    `COALESCE(read_failed_at, reread_failed_at), created_at_ms, id`.
  - `writeOutcome` follows design § Writing an outcome: drop when the message id belongs to another record; insert the record without a
    transaction, or update its id, text, time and `imported`; group; then act by the table there and set `transaction_id` and the two marks
    in one update. Whether the record had a transaction before decides which mark a failure gets.
  - `groupDuplicates(records: readonly number[]): void`:

```sql
SELECT MIN(COALESCE(duplicate_group, id)) FROM ledger_messages WHERE id IN (SELECT value FROM json_each(@records));
UPDATE ledger_messages SET duplicate_group = @group
WHERE id IN (SELECT value FROM json_each(@records))
   OR duplicate_group IN (SELECT duplicate_group FROM ledger_messages WHERE id IN (SELECT value FROM json_each(@records)));
```

  - `applyReread(owner: string, id: string, facts: TransactionFacts | null, now: number): void`: `null` logs `unreadable` with no values, in
    any state; else compare the seven facts, and unless they are equal or the state is `checked`, update only those columns and log `revised`.
  - `logChange(owner: string, id: string, kind: string, now: number, before: LoggedValues | null, after: LoggedValues | null): void` is the
    only insert into `ledger_changes`; `insertTransaction` uses it for `new`.
- [ ] **Step 6:** the `Verify` command of 1.2 passes, then `./verify`. Then replace `previous.then(work, work)` by `work()` for one run of
  `refresh.test.ts`: the slow-refresh test must fail. Undo it.
- [ ] **Step 7: Commit** `feat(bank-mcp): read changed messages again and keep the id of imported ones`

---

### Task 2.1: The list

**Files:** Modify `packages/bank-mcp/src/ledger/filter.ts`, `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `tools/list-transactions.ts`; test
`ledger/filter.test.ts`, `tools/list-transactions.test.ts`.

**Interfaces**
- Consumes: `LoggedValues`, `duplicate_group`, the log entries of 1.2.
- Produces: `TransactionFilter.changed_since?: string`; `POSSIBLE_DUPLICATES` (SQL over `t`, a JSON list of ids) in `filter-sql.ts`;
  `TransactionQuery.changes: boolean`; `interface TransactionChange { kind: string; at: number; old_values: LoggedValues | null; new_values: LoggedValues | null }`;
  `LedgerTransaction.possible_duplicates: string[]` and `.changes: TransactionChange[]` (empty when not asked for).

- [ ] **Step 1: Tests.**
  - `filter.test.ts`: the refused `{ changed_since: '2026-01-01' }` becomes two refused values, `'2026-02-30'` and `1767225600000`;
    `parseFilter({ changed_since: '2026-01-01' })` returns it.
  - `list-transactions.test.ts`: the exact row gets `possible_duplicates: []`; `['include_changes', { include_changes: 'yes' }]` joins the refused
    arguments; new `describe('list_transactions changes')`, with a helper that replaces the text of a stored message:

| Test | Expect |
|---|---|
| shows a revised row with old and new values and finds it by changed_since | Two rows stored on 5 June; a day later the first becomes `PAY -7 JPY 2026-06-04 dinner`. `{ changed_since: '2026-06-06' }` with `include_changes` returns only it, with the same id and `first_seen_at`, amount `'7'`, and exactly two entries: `new` (old `null`, new amount `'1234.50'` THB) and `revised` (old those values, new `'7'` JPY, `2026-06-04`, `dinner`), each with all eight values. `2026-06-05` returns both rows, `2026-06-07` none. |
| keeps the row and shows unreadable when no template reads the new text | The row equals the one before plus `changes`: `new`, then `{ kind: 'unreadable', at: now, old_values: null, new_values: null }`. |
| starts changed_since at midnight in the owner timezone | One stored at `2026-06-05T16:59:59.999Z`, one a millisecond later; `2026-06-06` returns only the second. |
| takes include_changes on a later page only | The cursor of a page without it is accepted, and the row has `changes`. |
| leaves the change log out unless asked | The row has no property `changes`. |
| names the possible duplicates of a row, which still count and need review | `export-a` and `export-b` first list each `[]`; after `f1` replaced `export-a`, three rows, the first two with their ids, each naming the other two in record order, `needs_review` and `counts_in_totals` true; a row of another chat has `[]`. |

- [ ] **Step 2:** the two test files fail on the new cases only.
- [ ] **Step 3: Implement.**
  - `filter.ts`: `changed_since: day('changed_since')`, without the refusal; description
    `YYYY-MM-DD in the owner timezone: rows stored or changed on or after this day, whatever their transaction date.`
  - `filter-sql.ts`: `EXISTS (SELECT 1 FROM ledger_changes c WHERE c.transaction_id = t.id AND c.at >= @changed_since_ms)` with
    `startOfDay(timezone, dayMs(filter.changed_since))`, and:

```sql
(SELECT json_group_array(other.transaction_id ORDER BY other.id)
 FROM ledger_messages own
 JOIN ledger_messages other ON other.duplicate_group = own.duplicate_group AND other.id <> own.id
 WHERE own.transaction_id = t.id AND other.transaction_id IS NOT NULL)
```

  - `ledger-store.ts`: `listTransactions` selects `POSSIBLE_DUPLICATES`, and with `changes` reads the log of the page's rows in one query, by `id`.
  - `list-transactions.ts`: the argument `include_changes` (boolean, "Add the change log of each row, oldest entry first."), checked like
    `include_raw_text` and left out of `queryHash`; the row field `possible_duplicates` after `counts_in_totals`, then `changes` when asked for,
    with `amount` through `formatAmount` in the entry's own currency. Two sentences more in the description: `possible_duplicates names other
    transactions that may be the same payment; ask the owner, nothing is decided.` and `include_changes adds the change log of each row, which
    explains a total that moved.`
- [ ] **Step 4:** the `Verify` command of 2.1 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): list the change log and possible duplicates of transactions`

---

### Task 2.2: From an export to the list

**Files:** Create `packages/server/src/ledger-import.test.ts`.

**Interfaces — consumes:** `buildComposedFixture` of `./test-support`; `registerBankTools`, `createLineSourcePort` of `@raidenyn/bank-mcp`;
`parseExportFile` of `@raidenyn/line-client`.

- [ ] **Step 1: The test.** Per test: a composed fixture; `registerBankTools` on an `McpServer` with `{ ...fixture.deps.bank, createSourcePort }`, where the
  port is `createLineSourcePort` over `fixture.cache` and a client whose `getMessagesBetween` answers the messages of a variable `served` with coverage
  `complete`; an in-memory client; a template `PAY (?<original_amount>\S+) (?<original_currency>\S+)`; a source in `Asia/Bangkok`. The import is
  `fixture.cache.importMessages(owner, chat, parseExportFile(text, chat, 'Asia/Bangkok'))` with this text:

```text
Chat history with Bank
Saved on: 6/5/2026, 10:00

Mon, 6/1/2026
09:30<TAB>Bank<TAB>PAY 10.00 THB
```

  - `keeps the transaction id when LINE serves the one imported message`: list; the recorded message id matches `/^export-/`; serve id `4711` at
    `2026-06-01T02:30:12Z` with the same text; the list equals the one before with `occurred_at` at that time, and the only recorded id is `4711`.
  - `keeps and flags every transaction when one of two identical imported messages is served`: the message line twice; two rows; serve `4711`; three rows,
    the first two with their ids, each with the other two in `possible_duplicates`.
- [ ] **Step 2:** the `Verify` command of 2.2 passes. It proves 1.2 and 2.1 and needs no production code; when it fails, fix the cause there.
- [ ] **Step 3: Commit** `test(server): prove the id rule from an imported export to the list`

---

### Task 3.1: Docs

**Files:** Modify `packages/bank-mcp/docs/guide/tools/{list_transactions,ledger_status,manage_accounts}.md`, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1: Write.**
  - `ledger_status.md`, `manage_accounts.md`, `README.md`: "and not read again" becomes "and read again only when LINE later serves another text or time for it".
    `ledger_status.md` adds that the facts of an open transaction can change and that `list_transactions` shows how. `README.md` names the change log,
    the change date and the possible duplicates where it describes `list_transactions`.
  - `list_transactions.md`: the argument `include_changes`; the `changed_since` row, which says that rows first stored since then are included; `possible_duplicates`
    in the example and explained (same text and minute, all still count, show them to the owner and leave none out); a section "Change log" with a shortened
    `revised` entry and a table of the three kinds, `unreadable` with the hint to check the templates; `include_changes` among the arguments that may change between pages, and in Paging, that in `date` order a row whose
    date is revised between two pages can appear twice or be missed, while `ingest` order is not affected.
  - `docs/ARCHITECTURE.md`: in Ingest, new and changed messages, `LedgerStore.oneAtATime` and `reread_failed_at`; a new item Compare on `compare.ts`, the id-change
    rule, `duplicate_group` and the kinds of the log; `ledger-import.test.ts` in the ledger suite.
- [ ] **Step 2:** the `Verify` command of 3.1 passes.
- [ ] **Step 3: Commit** `docs: describe re-reads, possible duplicates and the change log`

### Task 3.2: Gate

- [ ] **Step 1:** Commit everything and check that `git status --porcelain` prints nothing.
- [ ] **Step 2:** `./verify task-end`, with a shell timeout of at least 320 s. Fix what fails, commit, and run it again.
- [ ] **Step 3:** In `handoff.md` record the result, `git diff --shortstat origin/main...HEAD` with and without `openspec/`, and the existing assertions
  that changed (Global Constraints); the pull request reports them. Commit `docs(openspec): record the gate of reread-changed-messages`.
