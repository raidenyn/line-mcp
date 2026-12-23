Planning: detailed

# Show the effect of a template write before it is saved: Implementation Plan

> **For agentic workers:** the apply phase of `openspec/schemas/superspec/schema.yaml` runs this plan, with
> superpowers:test-driven-development per task and the Execution line of `brainstorm.md`. Tick the boxes of `tasks.md`; the steps here are its micro-steps.

**Goal:** Every write through `manage_templates` first returns its effect on the writer's own recorded messages and is saved only by a second call that confirms it.

**Architecture:** The tool plans a write as `before` and `after` of the chat's template set. `ledger/template-check.ts` takes a synchronous snapshot of what the write is checked
against, whose hash is the `confirm_token`, and reads every recorded message with the new set. The confirming call compares the hash, looks at the effect and saves the whole set inside the ledger's idempotent write.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder. `design.md` holds the exact interfaces, rules and answers; read it first.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`, nor anything from `tools/`.
- Only the refresh calls the source port. The check and the confirming call fetch nothing.
- No schema step, no change of the template file format, no new dependency.
- Another owner's messages are never read for the check. Log lines name no chat id, message text, pattern or file content.
- Raw text in an answer goes through `truncateRawText`; every answer through `runTool`.
- An existing test changes only where it saves through the tool, asserts an old answer text, or counts the LINE requests that the refresh of a first call adds. What it proves stays.
- Commits: Conventional Commits, lines of at most 100 characters, with the attribution line of the session.
- Run `./verify` after each task. It tests only the changed package, so run the `Verify` command of the task too.

## Review Focus

- A retried confirmed `delete` with the same key: the template is gone, and the stored answer must still come back, not `not_found` (2.1).
- Two confirmations with one key at the same time: one save, two equal answers (2.1).
- Two bad templates in one chat: each can be deactivated, so the agent is never locked in (1.2).
- A transaction that a changed template reads the same, converted at a stored rate: not listed as changed (1.2).
- The first call for an owner without a ledger, whose chat has no source: an answer, not `setup_required` (2.1).

## Order and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 3.1 → 3.2, each on the commit before it.

- After 1.1 and 1.2 the tool is unchanged; the check exists and only its tests call it.
- After 2.1 the tool has two calls. The tests of `packages/server` and the smoke tests still make one call and fail until 2.2; `./verify` does not run them for a change in `bank-mcp`. Do not push between 2.1 and 2.2.
- After 2.2 everything passes. 3.1 only changes documents.

---

### Task 1.1: Template sets and the ledger's part

**Files:** Modify `packages/bank-mcp/src/template-store.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`; test `template-store.test.ts`, `ledger/ledger-store.test.ts`.

**Interfaces — produces:** everything design § Interfaces lists under `template-store.ts` and `ledger-store.ts`, with those signatures.

- [ ] **Step 1: Tests of the sets.** In `template-store.test.ts`, `describe('changes of a template set')`:
  - `returns a new set and leaves the given one alone`: each of the five functions on a frozen set `{ templates: [TMPL_A, TMPL_B], currency_aliases: { a: 'THB' } }` gives the set the matching file function saves.
  - `returns null for an unknown template or alias`: `withTemplateActive`, `withoutTemplate`, `withoutAlias`, the last also for the alias `toString`.
  - `gives a saved set the revision it is read back with`: `withTemplate` with `PAY (?<amount>[\d.]+) (?<currency>[A-Z]+)`, also deactivated with a `valid_until`; `templateRevision` of the set equals that of `load` after `save`, and the pattern has `original_amount` and `original_currency`.
  - `saves a whole set at once`: `new TemplateStore(dir).save('chat', set)`, then `load('chat')` equals `set`, also with a deactivated template that has its own `valid_until`.
- [ ] **Step 2: Tests of the ledger.** In `ledger-store.test.ts`:
  - `checkedRecords gives the messages of one owner with their transactions`: publish one readable and one unreadable outcome for `u-a` and one for `u-b` on the same chat; `u-a` gets two records oldest first, the first with `transaction: { id, seq: 1, values }`, where `values` equals the `new_values` of its `new` entry, the second with `transaction: null`.
  - `a re-read leaves the balance of a checked transaction alone`: state `checked`, a re-read with another balance → `balance` and `balance_currency` as before.
  - `rereadValues finds what a re-read would change`: other amount → the new values; the same read → `null`; state `checked` → `null`; a USD transaction with a stored rate and the same read → `null`.
  - `keeps one key per tool`: `write(owner, { idempotencyKey: 'k', requestHash: 'h', tool: 'manage_templates' }, () => ({ n: 1 }))` after an `updateSource` with key `k` runs its work; a second call returns `{ n: 1 }` without running it; `replayed` with the same keys returns it too and with another hash throws `conflict`.
  - `findOwnSource returns undefined without a ledger and for another owner's chat`.
- [ ] **Step 3:** `pnpm exec vitest run packages/bank-mcp/src/template-store.test.ts packages/bank-mcp/src/ledger/ledger-store.test.ts` fails on the missing functions.
- [ ] **Step 4: Implement `template-store.ts`.** The file functions become `load`, one set function, `writeTemplates`. Test for an alias with `Object.hasOwn`.
- [ ] **Step 5: Implement `ledger-store.ts`.** `rereadValues` holds the comparison that is in `applyReread` now, and `applyReread` calls it after it has stored `balance` and `balance_currency`. `applyReread` keeps its early return for a `checked` transaction before it stores them; `insertTransaction` uses `newValues`.
  `checkedRecords` is one `SELECT` over `ledger_messages` with a `LEFT JOIN` on `ledger_transactions`, ordered by `created_at_ms, id`. `replay` and `record` use `keys.tool ?? MANAGE_ACCOUNTS_TOOL`. `replayed` is `replay` with the current time.
- [ ] **Step 6:** Run the `Verify` command of 1.1: all pass. Commit `refactor(bank-mcp): prepare the stores for checking a template write`.

### Task 1.2: The check

**Files:** Create `packages/bank-mcp/src/ledger/template-check.ts`, `template-check.test.ts`; modify `ledger/refresh.ts`.

**Interfaces — consumes:** 1.1. **Produces:** `TemplateWrite`, `WriteSnapshot`, `TemplateEffect`, `snapshotWrite`, `checkWrite` of design § Interfaces, and `LedgerRefresher.templateEffect(owner: string, snapshot: WriteSnapshot, options?: { retryFailed?: boolean }): Promise<TemplateEffect>`.

- [ ] **Step 1: Tests.** `template-check.test.ts` uses a `LedgerStore` in memory, a `LedgerRefresher` whose port returns fixed messages, and a regex port that runs patterns in process, counts runs per pattern and fails for chosen patterns (like `FakeRegex` in `refresh.test.ts`).
  A helper `check(before, after, written)` refreshes with `before`, then returns `templateEffect` of the snapshot. Templates: `PAY` reads `PAY <amount> <currency>`, `ANY` reads `\S+ <amount> <currency>`, `GET` reads `GET <amount> <currency>`.
  - `lists a pair once with its messages`: messages `PAY 1 THB`, `PAY 2 THB`, `GET 3 THB`; `[PAY]` → `[PAY, ANY]`, written `['any']` → `overlaps.messages` 2, one pair `{ template: 'any', other: 'pay', messages: 2 }`, `newlyRead.count` 1, `changed` `[]`.
  - `counts two written templates against each other`: `[]` → `[PAY, ANY]`, both written → one pair.
  - `ignores a deactivated template, one outside its validity, and pairs the write does not touch`: three cases, `overlaps.pairs` `[]`.
  - `shows the newest three examples per template`: 20 messages for `PAY`, 2 for `GET`, both written → count 22, five examples, those of `pay` newest first.
  - `lists changed transactions in ingest order with both values`: `PAY` edited to capture the second number of `PAY 1 of 10 THB` → `before.amount` 100, `after.amount` 1000, two rows by `seq`; the stored transactions are unchanged.
  - `lists a transaction whose base amount alone changes`: base THB, `PAY 10 USD = 352 THB` with `amount` and `currency` captured → edited so that they are not, stored rate 33.835 → `base_amount` 35200 → 33835.
  - `does not list a converted transaction that reads the same`.
  - `counts a transaction that no template reads any more, once it is not marked unreadable yet`.
  - `leaves out a checked transaction` (set `state` through the database, as `list-transactions.test.ts` does).
  - `stops a template after five failures`: 8 messages, the written template fails → it ran five times, `failing` `[{ template, messages: 8, stopped: true }]`, `notChecked` 8.
  - `goes on with the others when an unwritten template fails`: two failing templates, one deactivated by the write (`written` `[]`) → `failing` names only the other one.
  - `does not run a template with an unknown timezone`, and the call does not throw: an unwritten one is only named; one that the write reactivates is named with `stopped: true`.
  - `throws when the executor is closed, busy or lost its worker`: `it.each` over the three codes; afterwards the same snapshot is checked again.
  - `the token changes with every input and only then`: equal for two snapshots in a row; different after another owner, action, `after`, `written`, a new message, a changed message text, a changed source timezone, a late valuation.
  - `runs one check for equal tokens`: two `templateEffect` calls → the run count does not rise; after another write's effect it does.
  - `checks again after failures when asked to`: the port fails five times, then answers; the same snapshot gives the kept effect without `retryFailed`, and one with `failing` `[]` with it.
  - `close waits for a running check`.
- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/ledger/template-check.test.ts` fails: the module does not exist.
- [ ] **Step 3: Implement `template-check.ts`** by design § Token and Check. Per message: `filterByTime(after.templates, createdAtMs)`, then `matchTemplate(regex, text, [template])` one template at a time; the facts through `readFacts` with the source's timezone.
  Export `FAILURE_LIMIT` from `refresh.ts` to it by moving the constant into `template-check.ts` and re-exporting it from `refresh.ts`, so the two files do not import each other in a circle.
- [ ] **Step 4: Implement `templateEffect`** in `refresh.ts`: `this.track(...)`, and `private readonly effects = new Map<string, { token: string; effect: TemplateEffect }>()` by owner.
- [ ] **Step 5:** Run the `Verify` command of 1.2: all pass. Commit `feat(bank-mcp): work out the effect of a template write`.

### Task 2.1: The tool

**Files:** Rewrite `packages/bank-mcp/src/tools/manage-templates.ts`; create `tools/logged-values.ts`, `tools/manage-templates.test.ts`, `tests/support/confirm-write.ts`; modify `tools/list-transactions.ts` (imports `toLoggedValues`), `tools/envelope.ts` only if a type needs it, `register-tools.test.ts`.

**Interfaces — consumes:** 1.1, 1.2. **Produces:** the arguments and answers of design § Arguments and Answers; for tests `confirmWrite<R extends { structuredContent?: unknown; isError?: boolean }>(call: (args: Record<string, unknown>) => Promise<R>, args: Record<string, unknown>): Promise<R>`, which makes the first call, returns it when it is an error, else repeats it with its `confirm_token`.

- [ ] **Step 1: Tests.** `manage-templates.test.ts` sets up like `list-transactions.test.ts`: real MCP client, `LedgerStore` with a fixed clock, `TemplateStore` in a temporary folder, `RegexExecutor`, messages per owner and chat, a counter of fetches. `file()` returns the text of the template file or `null`.
  - *Criterion 1:* `refuses a template that competes with an active one until that is deactivated`: the overlap in the first answer with `blocked_by: ['overlap']`, the confirmation `conflict` with `details.reason: 'overlap'`, `file()` unchanged; deactivate the other one, ask and confirm again → `saved`.
  - `finds the overlap of a pattern with old group names`: `(?<amount>…) (?<currency>…)` against an active template → `overlap`, confirmation `conflict`; the `revision` of a confirmed write equals that of `list`.
  - `blocks reactivating a competing template`, and `does not count a template that ends before the new one starts`.
  - *Criterion 2:* `shows newly read messages with text and values`: three messages → `count: 3` and per example `raw_text` equal to the message and `values.amount: "12.50"`, `currency`, `date`, `merchant_code`.
  - `shows changed transactions with old and new values and saves nothing`: two rows `"1.00"` → `"10.00"`; `file()` and `list_transactions` are unchanged; after the confirmation `list_transactions` shows `"10.00"` under the same ids.
  - `shows each owner only their own messages`: two principals on one chat with different texts; the whole JSON of each first answer does not contain the other's text or transaction ids; an overlap only in the other's history does not block.
  - *Criterion 3:* `refuses a confirmation after another write`, `after the template was deleted`, `after a new recorded message`, `with other arguments`: `conflict`, `details.reason: 'effect_outdated'`, `file()` unchanged.
  - `refuses a stale expected_revision of a fresh effect`: `conflict`, `details.current_revision` equal to the `revision` of `list`, `file()` unchanged; the current one is accepted.
  - `applies a repeated confirmation once`: confirm a `delete` with a key, save another template, repeat → the same answer, `file()` keeps the other template; two confirmations with one key in `Promise.all` → equal answers.
  - `refuses a key reused with other arguments`.
  - *Criterion 4:* `saves nothing on the first call of any action`: `it.each` over the seven writing actions, on a chat with two templates, one deactivated template and one alias; `file()` before and after are equal and the answer has `status: 'not_saved'` and a `confirm_token`; then confirmed, `file()` differs.
  - `shows what a deleted first match and a changed alias change`: rows with old and new values; the alias answer has no `overlaps`.
  - `counts transactions that no template would read any more`.
  - *Criterion 5:* `pages the changed transactions`: 55 transactions; without `limit` 50 items and `count: 55`; the next page has the other 5, no `confirm_token`, and `next_cursor: null`; the fetch counter does not rise; the token of the first page still confirms. A cursor with another template is `invalid_argument`.
  - `answers every call structured`: `it.each` over all ten actions and over the errors (no `action`, unknown `action`, `chatMid` with `/`, template without `name`, pattern `([`, timezone `+09:00`, unused field, `limit: 0`, keys on the first call, `cursor` with a token): `structuredContent` equals the JSON of the text; the errors are `invalid_argument` with `details.field`.
  - `answers not_found without a fetch`: unknown template, alias and preset; the preset with `details.available`.
  - `applies a preset as one write`: a preset with two templates and an alias → one effect with examples of both; confirmed, all are saved; a preset whose second pattern is `([` → `invalid_argument`, nothing saved.
  - `refuses a template that times out on recorded messages`: `(a|aa)+$` on six messages of forty `a` and `!`, executor with 10 ms → `blocked_by: ['failing_template']`, confirmation `conflict`.
  - `clears a passing failure when the effect is asked for again`: an executor wrapper that times out five times, then works → the second first call has `blocked_by: []` and its token confirms.
  - `accepts the limit of the first call`: first call and confirmation both with `limit: 10` → `saved`; a repeat with the same key without `limit` → the same answer.
  - `works without a ledger`: an owner without a source → `source_registered: false`, `base_currency: null`, confirmed → saved.
  - `reports an outage`: the port fails → the effect has `last_error.code: 'unavailable'` and the recorded messages.
  - `pages the lists`: three templates with `limit: 2`; aliases sorted; presets sorted; an empty chat.
  - `tells the agent when to add and when to edit`: `next` of an `upsert` contains `valid_from` and `repair a mistake`.
  - `hides an unexpected error`: `templates.load` throws `Error('secret')` → `internal_error` without `secret`.
- [ ] **Step 2:** `pnpm exec vitest run packages/bank-mcp/src/tools/manage-templates.test.ts` fails.
- [ ] **Step 3: Implement.** `ALLOWED_FIELDS` per action and the check of unused fields as in `manage-accounts.ts`. One function per writing action turns the arguments into `(set: TemplateSet) => { after, written }` and throws `not_found`; one function `runWrite` holds the flow of design § Flow of a write for all of them.
  `template` is parsed with `NamedTemplateSchema.safeParse`; the first issue gives the field `template.<path>`. The advertised schema is `z.toJSONSchema(NamedTemplateSchema)` without `$schema`, with today's description.
  The description keeps the two sentences that `composition.test.ts` asserts and gains the two calls, the token and what blocks. A write to the file happens only in the `work` of `LedgerStore.write`, with keys `{ tool: 'manage_templates', … }` and `requestHash` of the arguments without `limit`.
- [ ] **Step 4: Existing tests.** In `register-tools.test.ts` every save goes through `confirmWrite`; assertions on answer texts read `structuredContent` instead: `still_deactivated`, `templates`, `error.details.field`. The fake port of `makeDeps` stays; no chat there is a source.
- [ ] **Step 5:** Run the `Verify` command of 2.1: all pass. Commit `feat(bank-mcp)!: show the effect of a template write before it is saved`.

### Task 2.2: Server and smoke tests

**Files:** Modify `packages/server/src/ledger-isolation.test.ts`, `packages/server/src/trusted-tenant.test.ts`, `tests/support/smoke-helpers.ts`, `tests/smoke/mock-line-smoke.test.ts`.

- [ ] **Step 1: New test** in `ledger-isolation.test.ts`, `shows each owner the effect on their own messages only`: a chat both follow, one message each (`EFFECT 1 of 10 THB` for Alice, `EFFECT 2 of 20 THB` for Bob); both make the first call of the same `upsert`; each `newly_read` has `count: 1` with their own text, and the JSON of the answer does not contain the other's.
- [ ] **Step 2: Existing tests.** Each save goes through `confirmWrite`. The smoke helper asserts `status: 'saved'` where it compared the old texts, and reads `templates` and `presets` from `structuredContent`.
  The first call of a write on a registered chat fetches it, so the pinned `recent` counts of `mock-line-smoke.test.ts` rise by one per first call on such a chat: expected `LEDGER_ROUTE_COUNTS` 4 → 5, `OUTAGE_ROUTE_COUNTS` 2 → 3,
  and `SEEDED_COMPOSED_ROUTE_COUNTS` 11 → 13 when its chat is a source at that point. Derive each from the calls of the scenario, not from the failure, and correct the comments above them.
- [ ] **Step 3:** Run the `Verify` command of 2.2: all pass. Check that the new test fails when `checkedRecords` does not filter by owner, then undo that. Commit `test(server): confirm template writes and check the effect per owner`.

### Task 3.1: Documents

**Files:** Modify `packages/bank-mcp/docs/guide/tools/manage_templates.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, the guides `manage_accounts.md`, `sample_messages.md`, `ledger_status.md` where they describe a save, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1: Guide of the tool.** New sections: "Every write is two calls" with one example of each answer; "Reading the effect" with one line per field, that `base_amount: null` can mean a rate not fetched yet, and that a transaction no longer read keeps its facts; "When a confirmation is refused" with the reason, the cause and the way out for `effect_outdated`, `overlap`, `failing_template` and a stale `expected_revision`; "Taking over from an old template": deactivate it, then save the new one.
  It says that the check covers only the caller's own recorded messages while the write reaches every owner of the chat. Correct the parameters, the preset workflow and the paragraph on regex safety.
- [ ] **Step 2: The rest.** Say "save and confirm" where a save is described. `manage_accounts.md` no longer says that templates must be saved before the messages are fetched: the first call fetches them. `docs/ARCHITECTURE.md`: the tool line, `template-check.ts` in the list of the ledger, `TemplateStore.save`, idempotency per tool.
- [ ] **Step 3:** Run the `Verify` command of 3.1. Commit `docs(bank-mcp): describe the effect and the confirmation of a template write`.

### Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` from `openspec/templates/handoff.md`; commit; run `./verify task-end` with a timeout of at least 320 s on the clean checkout.
- [ ] **Step 2:** Record the result, `git diff --stat origin/main...HEAD` without the planning files, and the changed existing assertions in `handoff.md`; commit.
