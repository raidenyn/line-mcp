Planning: detailed

# Read messages again when a template changes: Implementation Plan

> **For agentic workers:** the apply phase of `openspec/schemas/superspec/schema.yaml` runs this plan, with
> superpowers:test-driven-development per task and the Execution line of `brainstorm.md`. Tick the boxes of `tasks.md`; the steps here are its micro-steps.

**Goal:** After any change of a chat's templates or aliases, the next refresh reads every recorded message of the chat again and
corrects its open transactions, without losing an id, and the template file stays readable for v0.2.0.

**Architecture:** `template-store.ts` gives a template set a content hash. The ledger stores per source the hash it applied last. When it differs, `readSource`
adds the recorded messages to its plan, and `publishRefresh` stores the hash, marks the messages as due and applies the outcomes in one transaction.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder. `design.md` holds the exact rules; read it first.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Schema steps 1 to 5 are not edited; step 6 only adds columns and sets one of them.
- All changes of a refresh are one database transaction. No stored transaction is deleted. A checked transaction keeps its facts.
- Log lines name no chat id, message text, pattern or file content.
- No new dependency. Presets, aliases, `get_transactions` and `summarize_transactions` keep their behavior, except that a deactivated template reads nothing.
- Existing tests change only in `ledger-store.test.ts`, where the list of schema steps and the exact columns are pinned (2.2, Step 1). Every other existing test passes as it is.
- Commits: Conventional Commits, lines of at most 100 characters, with the attribution line of the session.
- Run `./verify` after each task. It tests only the changed package, so run the `Verify` command of the task too.

## Review Focus

- The templates change again before an interrupted rescan has ended: every message is due again, also those already read (2.2).
- More than five earlier failures when the template is repaired: all are read in one refresh, not five at a time (2.2).
- The fetched copy of an imported message arrives together with a template change: one read, and the transaction keeps its id (2.2).
- A converted transaction that reads the same after an unrelated template change: no log entry and no new rate lookup (2.2).
- A deactivated template and `get_transactions` without `templates`: it reads nothing there either (1.2).

## Order and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2, each on the commit before it.

- After 1.1 the store knows `timezone`, `active` and the revision; no tool sets the first two, and a file with neither is written as before.
- After 1.2 the tool sets both. A deactivated template already reads no new message; a template's timezone is stored and not used yet. The description
  already promises the rescan that 2.2 brings, so the branch is not released between the two (no release happens before M4 anyway).
- After 2.1 new and changed messages use the template's timezone. Recorded ones are not read again yet.
- After 2.2 the feature works. 2.3 only adds a proof, 3.1 the documents.

---

### Task 1.1: Template store

**Files:** Modify `packages/bank-mcp/src/template-store.ts`, `packages/bank-mcp/src/index.ts`; create `tests/support/template-store-v0.2.0.ts`,
`packages/bank-mcp/src/template-rollback.test.ts`, `openspec/archived/design/expense-ledger/adr-template-storage.md`; test `packages/bank-mcp/src/template-store.test.ts`.

**Interfaces — produces** (all exported from `template-store.ts`; `setTemplateActive`, `templateRevision` and `type TemplateSet` also from `index.ts`):
- `NamedTemplateSchema` with `timezone: z.string().optional()`; `type NamedTemplate = z.infer<typeof NamedTemplateSchema> & { active?: false }`
- `interface TemplateSet { templates: NamedTemplate[]; currency_aliases: Record<string, string> }`, the return type of `loadTemplates` and `TemplateStore.load`
- `templateRevision(set: TemplateSet): string`
- `setTemplateActive(chatMid: string, name: string, active: boolean, storeDir: string): boolean`; `TemplateStore.setActive(chatMid, name, active): boolean`

- [ ] **Step 1: Fixture.** `git show v0.2.0:packages/bank-mcp/src/template-store.ts` gives the source. Keep `loadTemplates`, `upsertTemplate`, `filterByTime` and
  what they call, with unchanged bodies; drop the rest, the class and the zod schema. `NamedTemplate` becomes an interface with `name`, `pattern` and
  optional `amount_sign`, `date_format`, `valid_from`, `valid_until`; the parsed JSON gets a type for the linter. A head comment names the tag and says that the file changes only when another release becomes the one to roll back to.
- [ ] **Step 2: Tests of the store.** In `template-store.test.ts` (it has `dir`, `TMPL_A`, `TMPL_B`):
  - `describe('setTemplateActive')`:
    - `takes a template out of use and back, in place and with its own end`: save A and B, deactivate A → `true`, the list equals `[{ ...TMPL_A, active: false }, TMPL_B]`,
      `filterByTime` of it at `2025-01-01T00:00:00Z` is `[]` (B is not valid then); reactivate A → the list equals `[TMPL_A, TMPL_B]`.
    - `keeps a template deactivated when it is saved again`: save B, deactivate it, save `{ ...TMPL_B, pattern: 'new' }` → the list equals `[{ ...TMPL_B, pattern: 'new', active: false }]`.
    - `returns false for an unknown name`.
  - `describe('templateRevision')`:

```ts
const revision = (): string => templateRevision(loadTemplates('chat', dir));

it('changes with every kind of write and comes back with the content', () => {
  const seen = [revision()];
  const step = (write: () => unknown): void => { write(); seen.push(revision()); };
  step(() => upsertTemplate('chat', TMPL_A, dir));
  step(() => upsertTemplate('chat', { ...TMPL_A, timezone: 'Asia/Tokyo' }, dir));
  step(() => upsertTemplate('chat', TMPL_B, dir));
  upsertTemplate('chat', TMPL_B, dir);
  expect(revision()).toBe(seen[3]);
  step(() => setTemplateActive('chat', TMPL_A.name, false, dir));
  step(() => upsertAlias('chat', 'บาท', 'THB', dir));
  step(() => upsertAlias('chat', 'บาท', 'LAK', dir));
  step(() => deleteAlias('chat', 'บาท', dir));
  expect(seen.pop()).toBe(seen[4]);
  expect(new Set(seen).size).toBe(seen.length);
  deleteTemplate('chat', TMPL_A.name, dir);
  expect(seen).not.toContain(revision());
});
```

    - `does not depend on the order of the fields, but on the order of the templates`: A with its entries reversed and reversed alias keys gives the same revision; `[TMPL_B, TMPL_A]` gives another.
- [ ] **Step 3: Tests of the rollback.** `template-rollback.test.ts` imports the fixture as `previous`, uses a temporary folder, `TemplateStore` and a real `RegexExecutor`.
  `PAY` is `{ name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) on (?<date>\\S+)', amount_sign: 'debit', date_format: 'DD/MM/YYYY', timezone: 'Asia/Tokyo' }`, `OLD_PAY` the same with `name: 'old-pay'` and `credit`.
  - `gives the old loader the templates and aliases, without the deactivated ones`: save `OLD_PAY`, `PAY`, alias `บาท` → `THB`, deactivate `old-pay`.
    `previous.loadTemplates` returns both names in order; `previous.filterByTime(templates, AT)` with `AT = Date.parse('2026-06-01T03:00:00Z')` equals `[PAY]`; `parseTransaction(regex, message, active, aliases)` of
    `PAY 12.50 บาท on 31/05/2026` matches `{ original_amount: -12.5, original_currency: 'THB', date: '2026-05-31T00:00:00.000Z' }`.
  - `keeps timezone, deactivation and own end when the old release writes the file`: save `{ ...PAY, valid_until: '2030-01-01T00:00:00Z' }`, deactivate it, load → `[{ ...PAY, valid_until: '2030-01-01T00:00:00Z', active: false }]`;
    `previous.upsertTemplate(CHAT, { name: 'other', pattern: 'x' }, dir)`, load → the same template followed by `other`, and another revision.
- [ ] **Step 4:** `pnpm exec vitest run packages/bank-mcp/src/template-store.test.ts packages/bank-mcp/src/template-rollback.test.ts` fails: the new functions do not exist.
- [ ] **Step 5: Implement.** `templateRevision` is the SHA-256 hex of `canonicalJson([templates, currency_aliases])`, with `canonicalJson` from `./ledger/request-hash`.
  Private `withActive(template, active)` drops `active` or sets it to `false`. `upsertTemplate` gives a replaced template the active state of the one it replaces.
  `filterByTime` skips `active === false` before it looks at the times. `writeTemplates` maps with `toStored`, `loadTemplates` with `fromStored`, before its migration:

```ts
type StoredTemplate = NamedTemplate & { active_valid_until?: string };
const BEFORE_EVERY_MESSAGE = '1970-01-01T00:00:00Z';

function toStored(template: NamedTemplate): StoredTemplate {
  if (template.active !== false) return template;
  const { valid_until: own, ...rest } = template;
  return { ...rest, valid_until: BEFORE_EVERY_MESSAGE, ...(own === undefined ? {} : { active_valid_until: own }) };
}

function fromStored(stored: StoredTemplate): NamedTemplate {
  if (stored.active !== false) return stored;
  const { active_valid_until: valid_until, ...template } = { ...stored, valid_until: undefined };
  return { ...template, valid_until };
}
```

  The `valid_until: undefined` that `fromStored` can leave does not change the hash or the file, because `canonicalJson` and `JSON.stringify` leave undefined fields out.
  The schema text of `timezone`: IANA timezone of dates that the message writes without an offset, e.g. "Asia/Tokyo"; only the expense ledger uses it; omit for the timezone of the source.
- [ ] **Step 6: Decision record.** `adr-template-storage.md`: status accepted, date, issue #140; context (the RFC asks that the previous release can read the files); decision and
  consequences as in `design.md` § File format, Template revision and Decision record; the alternatives of `brainstorm.md` § Approach, each with the reason it lost.
- [ ] **Step 7:** the `Verify` command of 1.1 passes, then `./verify`.
- [ ] **Step 8: Commit** `feat(bank-mcp): give a chat's templates a revision, a timezone and an off switch`

---

### Task 1.2: `manage_templates`

**Files:** Modify `packages/bank-mcp/src/tools/manage-templates.ts`; test `packages/bank-mcp/src/register-tools.test.ts`, `packages/server/src/composition.test.ts`.

**Interfaces — consumes:** `TemplateStore.setActive`, `NamedTemplate.active` (1.1); `normalizeTimezone(value, field)` of `ledger/validation.ts`.

- [ ] **Step 1: Tests.** In `register-tools.test.ts`, `describe('manage_templates: deactivation and timezone')` with the file's `FakeServer`, `makeDeps`, `SHARED_TEMPLATE` (`t1`) and chat `chatX`:
  - `deactivates and reactivates a template, and a save does neither`: the answer of `deactivate` is `Template 't1' deactivated for chat chatX.`; `list` gives `[{ ...SHARED_TEMPLATE, active: false }]`;
    `upsert` of it answers with `Still deactivated: 't1'`; a preset file with `t1` and `t2`, applied, answers with `Still deactivated: 't1'. ` (not `t2`); after `reactivate` no template of the chat has `active`.
  - `leaves a deactivated template out of get_transactions`: with the pattern `SPENT (?<original_currency>\\w+) (?<original_amount>[\\d.]+)` the answer contains `original_amount`, after `deactivate` it does not.
  - `it.each(['deactivate', 'reactivate'])('refuses %s without a name or with an unknown one')`: `isError: true` for both.
  - `stores the canonical timezone and refuses one that is not an IANA name`: `asia/tokyo` is listed as `Asia/Tokyo`; `+09:00` answers `isError` with `template.timezone must be an IANA timezone name`, and the list is unchanged.

  In `composition.test.ts`, `tells the agent to add a template for a new message format`: the description of `manage_templates` from `client.listTools()` contains
  `add a new template with valid_from` and `edit a template only to repair a mistake`.
- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts` fails on the new tests.
- [ ] **Step 3: Implement.**
  - The enum of `action` gets `deactivate` and `reactivate` after `upsert`, each with one line in the description; `name` is required for `deactivate`, `reactivate` and `delete`.
  - Both actions: without `name` → `name is required for action: <action>`; `setActive` returns `false` → `No template named '<name>' found for this chat.`; both `isError`.
    A thrown error is answered as `Failed to <action> template: <message>`, like the other actions.
  - `upsert` stores `normalizeTimezone(template.timezone, 'template.timezone')` when a timezone is given, inside the existing `try`.
  - The answers of `upsert` and `apply_preset` end with ` Still deactivated: 't1', 't2'. Use action: reactivate to use it again.` when a saved name is deactivated, else with nothing.
  - The tool description says "Create, update, deactivate, delete, or list …" and ends with:

```ts
'When the bank changes its message format, add a new template with valid_from at the time of the change and leave the old one alone; ' +
'edit a template only to repair a mistake in it. ' +
'After any change the next refresh of the expense ledger reads every recorded message of the chat again.',
```

  - The description of `template` names `timezone`: IANA name for dates the message writes without an offset, when it differs from the timezone of the source.
- [ ] **Step 4:** the `Verify` command of 1.2 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): deactivate templates and set their timezone in manage_templates`

---

### Task 2.1: Dates in the timezone of the template

**Files:** Modify `packages/bank-mcp/src/transaction-parser.ts`, `ledger/dates.ts`, `ledger/facts.ts`; test `ledger/dates.test.ts`.

**Interfaces — produces:**
- `interface TemplateMatch<T extends TransactionTemplate = TransactionTemplate> { template: T; captures: … }`; `matchTemplate<T extends TransactionTemplate>(regex, text, templates: readonly T[]): Promise<TemplateMatch<T> | null>`
- `readDate(captured, format, messageMs, timezone, writtenIn = timezone): TransactionDate`
- `readFacts(match: TemplateMatch<TransactionTemplate & { timezone?: string }>, …)`, the other parameters unchanged

- [ ] **Step 1: Tests.** `describe('readDate with the timezone of a template')`, with `readDate(captured, format, messageMs, 'Asia/Bangkok', 'America/New_York')` and the constants of the file:
  - `reads wall-clock time in it, day included`: `31 May 2026 14:30` → `2026-05-31`, `2026-05-31T18:30:00Z`; `31/05/2026` with `DD/MM/YYYY` → `2026-05-31`, `null`.
  - `keeps the timezone of the source for an instant and for the time of the message`: `2026-05-31T23:30:00Z` → `2026-06-01` and that instant; no date and `no date` → `FROM_MESSAGE`.
  - `counts the distance to the message from the day it is there`: for a message at `2027-01-01T03:00:00Z` (31 December in New York), `1 Jan 2026` → `2026-01-01` and `30 Dec 2025` → `2025-12-30`.
- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/ledger/dates.test.ts` fails on them.
- [ ] **Step 3: Implement** the table of `design.md` § Timezone of a template: `writtenIn` gives the message's day used for the year and the 366-day limit, and the instant of a wall clock;
  `timezone` gives the day of the fallback and of a captured instant. `readFacts` passes `template.timezone` as the last argument. Update the comments of `readDate`, `TransactionDate.date` and `TransactionFacts.date`.
- [ ] **Step 4:** the `Verify` command of 2.1 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): read ledger dates in the timezone of their template`

---

### Task 2.2: The rescan

**Files:** Modify `ledger/schema.ts`, `ledger/compare.ts`, `ledger/ledger-store.ts`, `ledger/refresh.ts` in `packages/bank-mcp/src/`; test `ledger/ledger-store.test.ts`, `ledger/refresh.test.ts`.

**Interfaces — consumes:** `templateRevision`, `TemplateSet`, `TemplateStore.setActive` (1.1); `template.timezone` (2.1). **Produces:**
- `RecordedMessage.due: boolean`
- `LedgerStore.templateRevision(owner: string, source: SourceRef): string | null`
- `LedgerStore.recordedMessages`, now oldest first (`ORDER BY created_at_ms, id`) and with `due`
- `LedgerStore.publishRefresh(…, revisions: ReadonlyArray<{ source: SourceRef; revision: string }> = [])`, a seventh parameter

- [ ] **Step 1: Tests of the schema.** In `ledger-store.test.ts`:
  - The three step lists of a new ledger get `{ step: 6 }`; every expected result of `applySchemaSteps` gets `6` at its end, the `applied_at` list a sixth row, and three titles name step 6.
  - Rows that existed before gain exactly the new columns: a source `template_revision: null`, a message `reread_due: 0, unreadable: 0`.
  - New `adds step 6 and marks the messages whose last read found no template`: steps 1 to 5, an owner, a source, and three transactions with one message each and the log kinds `new`; `new, unreadable, valued`;
    `new, unreadable, revised`. `applySchemaSteps(db, undefined, 1500)` returns `[6]`; `unreadable` is 0, 1, 0 and `reread_due` 0 for all.
- [ ] **Step 2: Tests of the refresh.** In `refresh.test.ts`, `describe('refresh: changed templates')`, with the helpers of the file and:

```ts
const CREDIT = { ...TEMPLATE, amount_sign: 'credit' as const };
const kinds = (): string[] => changes().map((row) => row.kind);
const revision = (): string | null =>
  db.prepare(`SELECT template_revision FROM ledger_sources WHERE source_id = 'c-1'`).pluck().get() as string | null;
```

  "No read" means that `regex.calls`, emptied before, is `[]` after a further `refresh()`.

  | Test | Given, then | Expected |
  |---|---|---|
  | `reads every recorded message again, also one that is gone, and only once` | `m1 PAY 1 THB`, `m2 GET 2 THB`, `m3 PAY 3 THB` read; `now += 5000`; `pay` no longer reads them, a new template `both` reads `PAY` and `GET` as credit; `m1` is gone from the source | rows 1 and 3 keep id, `seq` and `first_seen_at` and are `in`; `m2` has a transaction with `seq` 3 and `first_seen_at` now; two `revised` entries at `now`, old `out`, new `in`; no read |
  | `gives an open transaction the amount that the edited template reads` | `PAY 1 of 2.50 THB`, the pattern moves from the first to the second amount | the same row with 250; one `revised` with 100 and 250 |
  | `keeps the facts of a deactivated template and logs that once` | deactivate, refresh; add an alias, refresh; the text becomes `PAY 9 THB`, refresh; reactivate, refresh; deactivate, refresh | the facts stay and one `unreadable`; then 900; then kinds `unreadable, revised, unreadable` |
  | `follows an alias` | `PAY 1 baht`, alias `baht` → `THB` | currency `THB`, `base_amount` 100, one `revised` |
  | `reads the date of a message in the timezone of its template` | pattern `${TEMPLATE.pattern} on (?<date>.+)`, `PAY 1 THB on 31 May 2026 23:30`, source in Bangkok; the template gets `America/New_York` | `2026-05-31T16:30:00Z`, then `date` `2026-05-31` and `2026-06-01T03:30:00Z` |
  | `uses the timezone the source has now` | the same pattern and text; the source moves to `America/New_York`, then `{ ...CREDIT, pattern }` is saved | `2026-06-01T03:30:00Z` |
  | `applies a write to every owner of the chat, each in their own refresh` | two owners; `CREDIT` | after the first owner's refresh only their row is `in`, after the other's both |
  | `never changes a checked transaction` | state `checked` by SQL; `CREDIT` | row unchanged, no log entry |
  | `reads a changed message once, and its new text` | `CREDIT` and another text at once | `regex.calls` is `['PAY 2 THB']` |
  | `reads a ledger from before template revisions again once` | `PAY 1 THB`, `hello` read; `template_revision` set to `NULL` by SQL; two refreshes | calls `['PAY 1 THB', 'hello']`, rows unchanged, no log entry |
  | `makes every message due again when the templates change before the rest was read` | six messages; `CREDIT`, the five oldest fail; repaired, an alias is added | the next refresh reads all six in order; all `in` |
  | `reads more than five failed messages in one refresh after the template is repaired` | seven new messages all fail, two refreshes; repaired by `CREDIT` | one refresh reads all seven; seven transactions, none failed |
  | `keeps the id of an imported message whose fetched copy arrives with the template change` | `export-a` at 60 000 ms; `CREDIT`, and `f1` at 72 000 ms with the same text in its place | one call; the same id, `in` |
  | `logs nothing for a converted transaction that reads the same` | quote `2026-06-01 USD` 33.835, `PAY 10 USD`; an unrelated alias | row unchanged with 33835, no log entry, one lookup in all |
  | `skips a source whose template has an unknown timezone, and reads it once that is repaired` | `c-1` with `Mars/Base` (through the store, which does not check), `c-2` good | only `m2` recorded, `revision()` null, log `['ledger source 1: templates could not be loaded']`; repaired: `m1` too |

```ts
it('goes on where five failures in a row stopped it, after new messages', async () => {
  const texts = Array.from({ length: 7 }, (_, index) => `PAY ${index + 1} THB`);
  hold(...texts.map((text, index) => message(`m${index + 1}`, text, 100 + index)));
  await refresh();
  for (const text of texts.slice(0, 5)) regex.failing.set(text, 'timeout');
  templates.upsert('c-1', CREDIT);
  stored.get('c-1')!.push(message('m8', 'PAY 8 THB', 900));
  regex.calls.length = 0;
  await refresh();
  expect(regex.calls).toEqual(['PAY 8 THB', ...texts.slice(0, 5)]);
  expect(transactions().map((row) => row.direction)).toEqual([...Array<string>(7).fill('out'), 'in']);

  regex.failing.clear();
  regex.calls.length = 0;
  await refresh();
  expect(regex.calls).toEqual([...texts.slice(5), ...texts.slice(0, 5)]);
  expect(transactions().every((row) => row.direction === 'in')).toBe(true);
  regex.calls.length = 0;
  await refresh();
  expect(regex.calls).toEqual([]);
});

it('leaves the revision and every message as they were when the write fails', async () => {
  hold(message('m1', 'PAY 1 THB', 100), message('m2', 'PAY 2 THB', 200));
  await refresh();
  const before = [transactions(), messages(), revision()];
  templates.upsert('c-1', CREDIT);
  db.exec(`
    CREATE TRIGGER fail BEFORE INSERT ON ledger_changes WHEN (SELECT COUNT(*) FROM ledger_changes) = 3
    BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await expect(refresh()).rejects.toThrow('disk full');
  expect([transactions(), messages(), revision()]).toEqual(before);
  db.exec('DROP TRIGGER fail');
  await refresh();
  expect(transactions().map((row) => row.direction)).toEqual(['in', 'in']);
  expect(revision()).not.toBe(before[2]);
});
```

- [ ] **Step 3:** `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/ledger/refresh.test.ts` fails: no step 6, no rescan.
- [ ] **Step 4: Schema step 6**, with a comment that says what each column holds:

```sql
ALTER TABLE ledger_sources ADD COLUMN template_revision TEXT NULL;
ALTER TABLE ledger_messages ADD COLUMN reread_due INTEGER NOT NULL DEFAULT 0 CHECK (reread_due IN (0, 1));
ALTER TABLE ledger_messages ADD COLUMN unreadable INTEGER NOT NULL DEFAULT 0 CHECK (unreadable IN (0, 1));

UPDATE ledger_messages SET unreadable = 1
 WHERE 'unreadable' = (
   SELECT kind FROM ledger_changes c
   WHERE c.transaction_id = ledger_messages.transaction_id AND kind IN ('new', 'revised', 'unreadable')
   ORDER BY id DESC LIMIT 1);
```

- [ ] **Step 5: `ledger-store.ts`.**
  - Private `prepared(sql: string): Database.Statement` keeps statements in a `Map` by text; `close()` clears it. Use it for every statement that `writeOutcome` and what it calls run per outcome:
    `sourceNumber`, `storedRate`, `writeOutcome`, `applyReread`, `logChange`, `insertTransaction` and the balance cross-check. `.pluck()` changes the kept statement,
    so one SQL text is used either always or never with it.
  - `publishRefresh` calls, before the rates and the outcomes, for each revision:

```ts
/** With another revision every message is due; the outcomes written next take theirs off again. */
private applyRevision(sourceNumber: number, revision: string): void {
  const { changes } = this.database
    .prepare('UPDATE ledger_sources SET template_revision = @revision WHERE id = @id AND template_revision IS NOT @revision')
    .run({ id: sourceNumber, revision });
  if (changes > 0) this.database.prepare('UPDATE ledger_messages SET reread_due = 1 WHERE source = ?').run(sourceNumber);
}
```

  - `writeOutcome` reads `transaction_id` and `unreadable` of the record and follows the table of `design.md` § Outcome of a re-read. Its last update also sets `unreadable`, and `reread_due = 0` for every outcome, a failed one included.
    `applyReread` handles only a successful read; the `unreadable` log entry moves to `writeOutcome`.
- [ ] **Step 6: `refresh.ts`.** `readSource` returns `Promise<{ outcomes: IngestOutcome[]; revision: string } | null>`, `null` when the templates cannot be used. Inside the `try` that loads them it also runs
  `normalizeTimezone` on each template's `timezone`, so a wrong one ends in the same log line. The caller passes the revisions of the sources that were read to `publishRefresh`. The plan:

```ts
const recorded = store.recordedMessages(owner, source);
const plan = compareMessages(recorded, stored);
const planned = new Set(plan.map(({ record }) => record));
const again = (messages: readonly RecordedMessage[]): void => {
  for (const { record, id, createdAtMs, text, imported } of messages) {
    if (planned.has(record)) continue;
    planned.add(record);
    plan.push({ message: { id, createdAtMs, text, imported }, record, possibleDuplicates: [] });
  }
};
const revision = templateRevision(saved);
const changed = store.templateRevision(owner, source) !== revision;
again(recorded.filter(({ due }) => changed || due));
again(store.failedMessages(owner, source, RETRY_LIMIT));
```

  The loop with the limit of five failures in a row then runs over `plan` alone.
- [ ] **Step 7:** the `Verify` command of 2.2 passes, then `./verify`.
- [ ] **Step 8: Commit** `feat(bank-mcp): read recorded messages again when the templates change`

---

### Task 2.3: Two owners over HTTP

**Files:** Test `packages/server/src/ledger-isolation.test.ts`.

- [ ] **Step 1: Test** `applies a template write of one owner to the transactions of both`, as the last test of the existing `describe` (its tests share one database and count rows), with its `aliceClient`, `bobClient`, `callManage` and `fixture.cache`:
  - Both call `add_source` for `c-shared-templates`, without `base_currency` and `owner_timezone`: both owners are registered already, with different ones. The cache gets one message per account (`u-alice`: `PAY 1 of 10 THB`, `u-bob`: `PAY 2 of 20 THB`, created at `2026-06-01T03:00:00Z`).
  - Alice saves `pay` with `PAY (?<original_amount>\\S+) of \\S+ (?<original_currency>\\S+)`. `list_transactions` with `filter: { sources: [chat] }` gives `1.00` to Alice and `2.00` to Bob.
  - Alice saves `pay` with `PAY \\S+ of (?<original_amount>\\S+) (?<original_currency>\\S+)`. Bob, asked first, has the same id and `20.00`; Alice the same id and `10.00`.
- [ ] **Step 2:** The behavior exists since 2.2, so see the test fail once: comment out the line `again(recorded.filter(…))` of `refresh.ts` and run `pnpm run build`; the test must fail at Bob's `20.00`.
  Restore the line by editing it, not from a copy: `tsc -b` skips a file with an old time stamp and would keep the broken `dist`. `git diff --stat` shows only the test file, and then the `Verify` command of 2.3 passes.
- [ ] **Step 3:** `./verify`, then **commit** `test(server): prove that a template write reaches every owner of the chat`

---

### Task 3.1: Documents

**Files:** Modify `README.md`, `docs/ARCHITECTURE.md`, and in `packages/bank-mcp/docs/guide/`: `overview.md`, `tools/manage_templates.md`, `tools/ledger_status.md`, `tools/list_transactions.md`, `tools/manage_accounts.md`; `packages/server/docs/guide/overview.md`, the composed server's own overview.

- [ ] **Step 1: The old promise.** `README.md:58`, `ledger_status.md:5` and `manage_accounts.md:35` say that a message no template reads is read again only when LINE later serves another text or time.
  They now say: it is read again when the chat's templates or aliases change, or when LINE serves another text or time. Saving templates before the first call stays the advice, no longer a condition. `overview.md:18` of the bank guide and `packages/server/docs/guide/overview.md:20` too.
- [ ] **Step 2: `manage_templates.md`.** The actions `deactivate` and `reactivate` (`name` required, a save does not reactivate); `timezone`; a paragraph "Changing templates": what the next refresh does
  (open transactions take the new facts and keep their id, unread messages can become transactions, unreadable ones keep their facts, for every owner of the chat, and the first call after a change can take longer);
  a new format gets a new template with `valid_from`, an edit repairs a mistake, `deactivate` is the way to try without one. "Dates in the ledger" names the template's timezone in place of the source's, and that an offset wins.
- [ ] **Step 3: `list_transactions.md`.** In the table of kinds, `revised` and `unreadable`: the bank message or the chat's templates changed.
- [ ] **Step 4: `docs/ARCHITECTURE.md`.** `manage_templates` (new actions, timezone); Ingest and Compare (the plan of `design.md` § Refresh, `template_revision`, `reread_due`, `unreadable`, schema step 6, `templateRevision`, reused statements);
  Facts (timezone of the template); `template-store.ts` (the on-disk form of a deactivated template, v0.2.0, the decision record and the fixture).
- [ ] **Step 5:** the `Verify` command of 3.1 passes, then `./verify`.
- [ ] **Step 6: Commit** `docs(bank-mcp): describe the re-read after a template change`

---

### Task 3.2: Gate

- [ ] **Step 1:** update `handoff.md`: state, the commands run with their results, `git diff --shortstat origin/main...HEAD`, and the changed existing assertions (the step lists and columns in `ledger-store.test.ts`). Commit `docs(openspec): record the state of the re-read change`.
- [ ] **Step 2:** `./verify task-end` on the clean checkout, with a timeout of at least 320 s, passes. `regex-executor.test.ts` "does not spawn a replacement worker before termination settles" is known to
  fail at times; by the policy for an unrelated failing check, run again at most twice, then report it in the pull request.
- [ ] **Step 3:** write the result into `handoff.md` and commit it. The gate has to pass again on the commit that is pushed.
