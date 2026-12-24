Planning: detailed

# Prove M2 End to End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** Show that M2 works as a whole on the compiled server, that its contracts are complete, that a rollback loses no decision, and how many transactions per month need the owner's answer.

**Architecture:** Tests and documents only. Each claim is proved at its own boundary: compiled CLI and LINE mock for the flow, an MCP client on the real tools for the contracts, `createServer` on one data root for the rollback. The question rate comes from one query over the trace, on a data root made from the owner's exports outside the repository.

**Tech Stack:** TypeScript, vitest, better-sqlite3, the MCP SDK client. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (how the tests are built), `brainstorm.md` (decisions and constraints), all in this folder.

**Tested diffs:** `prototype/contracts.patch`, `rollback.patch`, `smoke.patch` and `docs.patch` come from a throwaway prototype on `6a0ec91`, the base of this branch. With all four, lint, `openspec validate`, 2065 unit tests and 96 smoke tests passed. Apply each with `git apply` at its step, read what it changes, and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- No file under `packages/*/src` changes except `*.test.ts`. A product fault that a test finds is reported to the owner and not fixed here.
- No existing test is weakened or deleted. Two titles in `contracts.test.ts` and one `describe` title in `ledger-rollback.test.ts` change with the milestone; their assertions stay.
- Text, merchants, amounts, chat names and chat ids of the owner's exports go into no file of the repository, commit, issue, pull request or memory. Only counts per month do.
- The RFC changes under `## Amendments` only.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.
- When `/tmp` is full, set `TMPDIR` to a directory on another disk; delete nothing of other sessions.

## Review Focus

Where these tests could pass without proving anything. Each is covered by the task named:

1. A refused call is refused for another reason than the bad part: the same call without that part must be accepted (1.1, "writes nothing when a part of %s is bad").
2. A filter field is ignored but the row matches anyway: each field is changed alone and must then find nothing (1.1, "combines every field with real names, …").
3. The expected sums repeat the server's own figures: they are added up from the table of message texts (1.3).
4. The next day's list is short because the catch-up failed: the scenario expects the two new messages by merchant and amount, which only a catch-up can bring (1.3).
5. The compiled server under test is stale: every Verify command builds first (all).

## Dependencies and intermediate states

1.1, 1.2 and 1.3 are independent; 2.1 describes them; 2.2 needs the owner's files; 2.3 is last. Each state can be merged. When the files are not there yet, do 1.1 to 2.1 first and then ask.

The tests cover existing behaviour, so none fails first. Each test task therefore breaks one line of product code, sees the test fail, and restores the line with `git checkout -- <file>`; `git diff --stat -- 'packages/*/src'` then lists test files only.

Unstable tests on a busy machine, named by the task: two in `tests/smoke/process-harness.test.ts` ("redacts escaped and truncated quoted credentials from child output", "redacts credential-bearing forms … from child output") and "refuses a cursor of another list, filter or order" in `packages/bank-mcp/src/tools/list-transactions.test.ts`. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: Contracts in their M2 shape

**Files:** Modify `packages/bank-mcp/src/contracts.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/prove-m2-ledger-end-to-end/prototype/contracts.patch`. It adds `describe('contract: Classify request')`, the combined filter test and the row test, and `marked_duplicate` to the declared fields. The eight bank tools and the schema are already checked in this file: confirm that the list of tools has eight names, `classify_transactions`, `manage_categories` and `manage_merchants` among them, and that the columns of the M2 tables are checked.
- [ ] **Step 2:** Run the Verify command of 1.1 in `tasks.md`. Expected: exit code 0, 28 tests pass.
- [ ] **Step 3:** Break and restore, one at a time, and run the file:
  - `packages/bank-mcp/src/ledger/filter-sql.ts`: delete `where.push('t.merchant_id IN (SELECT value FROM json_each(@merchant_ids))');` → "combines every field with real names, …" fails.
  - `packages/bank-mcp/src/ledger/ledger-store.ts`, `planAcknowledge`: `stale.length > 0` to `stale.length > 99` → "writes nothing when one of the pages changed" fails.
- [ ] **Step 4:** Tick 1.1 and commit

```bash
git add packages/bank-mcp/src/contracts.test.ts openspec/changes/prove-m2-ledger-end-to-end/tasks.md
git commit -m "test(bank-mcp): check the contracts in their M2 shape"
```

## Task 1.2: Rollback with M2 decisions

**Files:** Modify `packages/server/src/ledger-rollback.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/prove-m2-ledger-end-to-end/prototype/rollback.patch`. The decisions include an accepted and a rejected correction: the template that v0.2.0 saves makes this build read every message again, which must not propose the rejected facts a second time.
- [ ] **Step 2:** Run the Verify command of 1.2. Expected: exit code 0.
- [ ] **Step 3:** Break and restore: in the constructor of `LedgerStore`, before `this.db = db;`, add `db.exec('UPDATE ledger_transactions SET duplicate_of = NULL');`, run `pnpm run build` and the test file → "keeps every M2 decision …" fails. Restore and build again.
- [ ] **Step 4:** Tick 1.2 and commit (`test(server): keep the M2 decisions through a rollback`), with the test file and `tasks.md`.

The run of the real v0.2.0 (`prototype/old-release.test.ts.txt`) was made during planning and passed. Repeat it only when product code on `main` changed since: `git archive v0.2.0` into a directory outside the repository, install and build there, copy the file to `tests/smoke/old-release.test.ts`, run it with `V020=<that directory>`, and delete the copy.

## Task 1.3: The daily report

**Files:** Modify `tests/support/mock-line-server/{fixtures,state,server}.ts`, `tests/support/process-harness.ts`, `tests/smoke/mock-line-smoke.test.ts`

**Interfaces**
- Produces: `RunningMock.deliver(chatMid: string, messages: readonly DeliveredMessage[]): Promise<void>`, `DeliveredMessage { id: string; createdAtMs: number; text: string }`, the control route `/__mock/deliver`.

- [ ] **Step 1:** `git apply openspec/changes/prove-m2-ledger-end-to-end/prototype/smoke.patch`
- [ ] **Step 2:** Run the Verify command of 1.3. Expected: exit code 0, 96 tests pass. When only the route counts differ, find the request behind the difference before changing `REPORT_ROUTE_COUNTS`.
- [ ] **Step 3:** Break and restore, one at a time, with `pnpm run build` and `pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts -t 'daily report'` after each change:
  - `filter-sql.ts`: `MARKED_DUPLICATE = 't.duplicate_of IS NOT NULL'` to `'0 = 1'` → fails.
  - `ledger-store.ts`, `planAcknowledge`: `const found = …` to `const found: LedgerTransaction[][] = pages.map(() => []);` → fails.

  Build again after the last restore.
- [ ] **Step 4:** Tick 1.3 and commit (`test: walk the daily report of M2 on the compiled server`), with the five files and `tasks.md`.

## Task 2.1: Documents

**Files:** `README.md`, `docs/ARCHITECTURE.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/{ledger_status,manage_templates}.md`

- [ ] **Step 1:** `git apply openspec/changes/prove-m2-ledger-end-to-end/prototype/docs.patch`. The guides were read as a whole in planning; read again only those that changed on `main` since `6a0ec91`.
- [ ] **Step 2:** Run the Verify command of 2.1. Expected: exit code 0.
- [ ] **Step 3:** Tick 2.1 and commit (`docs: put the source before its templates and describe the M2 tests`), with the six files and `tasks.md`.

## Task 2.2: The question rate

**Files:** Modify `openspec/archived/design/expense-ledger/rfc-expense-ledger.md` (`## Amendments` only)

Everything else of this task is in one new directory outside the repository, `D` below, with mode 700. It holds copies of the exports, the script and the data root.

- [ ] **Step 1: Ask for the files**, unless they are in the thread. Use the question tool, and record question and answer in `brainstorm.md`: exports (`.txt`, LINE's "export chat history") of the chats of the owner's banks, best three months or more; the timezone of the device that exported them; the base currency. Say again that no text leaves the machine through the server, that texts are read in this session, and that only counts per month are published. No answer is a wait, not a deferral. When the owner prefers a deferral now, record their words and the item that picks it up, write that in the RFC instead of the counts, and go to step 6.
- [ ] **Step 2: Start.** Copy `prototype/question-rate.mjs.txt` to `$D/question-rate.mjs`. First try it with `prototype/example-export.txt`; then use a new data root for the exports. From the root of the built worktree: `node $D/question-rate.mjs serve $D/root 39417` in the background; `import 39417 <file> <timezone> <chat_mid>` for each export, with an invented `chat_mid` for each (`c` and 32 digits).
- [ ] **Step 3: Set up as the guide says**, with `call 39417 <tool> '<json>'`: `manage_accounts` (`add_source`, `review_from` before the first message), then a template for each format (`manage_templates`, repeated with its `confirm_token`), written from the texts in the copies of the exports: `sample_messages` asks LINE and answers `line_unavailable` here. Call `list_transactions`, then `node $D/question-rate.mjs unread $D/root`, and go on until it prints no message that states a payment; else the months would count too few. LINE is unreachable, so lists carry `incomplete`; that is expected. An amount in another currency stays unvalued; that does not change its classification.
- [ ] **Step 4: One round with the owner.** Propose merchants with their patterns and categories from the transactions, most frequent first, a merchant with several usual categories as such. Show the proposal with `send_to_user` and ask the owner to confirm or correct it. Add what they confirmed with `manage_categories` and `manage_merchants`. Nothing is guessed: a merchant the owner does not know stays out. Transactions need no answers one by one, because an open one counts by its state.
- [ ] **Step 5: Read the counts.** While the server runs, take the number of transactions from the summary of `list_transactions` with `include_summary` (`total` and `left_out`), and the same with `marked_duplicate: true`. Stop the server and run `rate $D/root`. The transactions of all months must add up to the sum of both numbers.
- [ ] **Step 6: Record.** Add under `## Amendments`, after the entry of 2026-12-23, with the numbers and the date of the measurement:

```markdown
- **<date>, clarification: the question rate M2 owns.** No decision and no contract changes. Task: [#199](https://github.com/raidenyn/line-mcp/issues/199).
  - **question rate:** measured from the classification trace on exports of <n> bank chats of the owner, after one round of setting up merchants. Per month, transactions / `suggested` / `unidentified` just before the owner's answer, or still: <month>: <t> / <s> / <u>; … The merchants were set up with the whole period in view, so the first weeks of a new owner ask more.
```

- [ ] **Step 7: Delete** `$D` after looking at what it holds, unless the owner wants to keep it. The owner's original files are not touched. Check with `git status --porcelain` that nothing of it is in the worktree.
- [ ] **Step 8:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(rfc): record the measured question rate of M2`), with the RFC, `tasks.md` and `brainstorm.md`.

## Task 2.3: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s, then `pnpm run verify:all` in the background with a limit of 30 minutes. Expected: exit code 0 for both; Docker works on this machine.
- [ ] **Step 2:** Write `handoff.md` in this folder by `openspec/templates/handoff.md`: the results, and the text for the pull request: each acceptance criterion with its evidence, the counts per month, what differs from the task (see Reconcile in `brainstorm.md`), the size (`git diff --shortstat origin/main...HEAD -- . ':!openspec'`; the prototype has 553 insertions in 13 files against about 750 lines and 10 files), and for M3: a new filter field must join "combines every field with real names, …", and the ninth bank tool must join the list of tools.
- [ ] **Step 3:** Commit the file, run the Verify command of 2.3, tick 2.3, commit (`docs(openspec): record the gate result of the M2 proof`) and run `./verify task-end` again before the push.
