Planning: detailed

# Mark Duplicates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** One call of `classify_transactions` marks or unmarks any number of transactions as duplicates, and a marked one leaves every list, figure and count until someone asks for it.

**Architecture:** `parseMarks` checks the argument. `LedgerStore.classify` plans the marks by their joint result on the state before the call and writes them in its one database transaction. `filterConditions` holds the one rule that hides marked duplicates; the list, `unvalued`, the summary, tagging by filter and the compare of tokens all select through it.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`, lib ES2022), better-sqlite3, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (order, rules), `brainstorm.md` (decisions and constraints), all in this folder.

**Tested diffs:** `prototype/tests.patch`, `prototype/code.patch` and `prototype/docs.patch` in this folder come from a throwaway prototype on `349cf11`, the base of this branch. With all three, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `packages/line-mcp`, `tests/architecture`, `tests/release` and the LINE mock smoke test passed. `openspec validate --all --strict` passes with this change folder. With `tests.patch` alone, 29 tests fail. Apply each with `git apply` at its step, read what it changes, and hold it against the spec: the spec wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- A mark writes the column `duplicate_of` of `ledger_transactions` and no other column of it.
- Every lookup of a transaction to mark or to point to has `owner` in its condition.
- The rule that hides marked duplicates is in `filterConditions` only.
- No schema step is added or changed; nothing in the call reads LINE.
- Existing codes only: `invalid_argument`, `not_found`, `conflict`.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.
- When `/tmp` is full, set `TMPDIR` to a directory on another disk for the tests and the gate; delete nothing of other sessions.

## Review Focus

Cases that a happy-path implementation gets wrong. Each has a test in 1.1:

1. Two entries of one call make a chain or a circle that the stored state does not show: "refuses a duplicate of a marked transaction, stored or marked by the call".
2. The transaction to mark has duplicates of its own, and the same call points them elsewhere, in any order: "refuses a mark on a transaction that others point to, and accepts it once they point elsewhere, also in the same call".
3. The token of a page and a mark on one of its rows in one call: the row must stay open, also when the entry repeats the mark: "leaves a row open that is marked in the call of its token".
4. A marked checked duplicate with a proposal must be on the review list and in its count, and in no other list: "brings a marked duplicate onto the review list until the owner decides".
5. Tagging by filter or the summary covers other rows than the list: "matches the filters of tags before the marks, and tags and sums up what the list shows".

## Dependencies and intermediate states

1.1 → 2.1 → 2.2. After 1.1 the tools work and their descriptions explain the marks, while the guides do not mention them yet. Each state can be merged.

Unstable tests on a busy machine: two in `tests/smoke/process-harness.test.ts` ("redacts escaped and truncated quoted credentials from child output", "redacts credential-bearing forms … from child output"), and "refuses a cursor of another list, filter or order" in `tools/list-transactions.test.ts`, all named by the task; and tests of `tools/manage-templates.test.ts`, which failed once each during the planning of #196 and #197. The causes are not established. Run such a file alone before looking for a cause in the change, do not weaken it, and report it when it happens again.

**Existing assertions that change:**

- `tools/list-transactions.test.ts`: the `duplicate_of` case of "does not count a row with %s in the totals" asks for the marked row, and checks that it is hidden otherwise (named by the task); the summary test "leaves out what does not count in totals, …" reads the marked rows by `transaction_ids` or `marked_duplicate` (named by the task); the row gains `duplicate_of`, and the number of filter fields is 18.
- `tools/acknowledge.test.ts`: "counts the open rows of the acknowledged pages apart from all open ones" listed a marked duplicate with `state: "open"`; it now asks for it with `marked_duplicate`. Not named by the task; the contract Classify request says that `state: open` leaves them out. The helper `pages` ends at an error instead of asking for ever.
- `tools/corrections.test.ts`: "needs review on a marked duplicate too, …" marks through the tool and reads the hidden row by `marked_duplicate`.
- `tools/classify-transactions.test.ts`: `duplicates` leaves the list of arguments the tool does not have; the shape in `tools/list` gains it.
- `ledger/filter.test.ts`: the list of filter fields gains `marked_duplicate`.
- `ledger/acknowledge.test.ts`: the list of what a fingerprint freezes gains `duplicate_of`.

---

## Task 1.1: Mark duplicates

**Files:**
- Create: `packages/bank-mcp/src/ledger/duplicates.ts`
- Modify: `ledger-store.ts`, `filter-sql.ts`, `filter.ts`, `answers.ts`, `acknowledge.ts` in `packages/bank-mcp/src/ledger/`; `classify-transactions.ts`, `list-transactions.ts`, `ledger-status.ts` in `packages/bank-mcp/src/tools/`
- Test: create `tools/duplicates.test.ts`; modify the six files above and `ledger/refresh.test.ts`

**Interfaces**

- Consumes: `LedgerStore.matching`, `traceClassification`, `unknownTransaction`; `parseText`, `invalidArgument`.
- Produces:
  - `duplicates.ts`: `DuplicateMark { transaction_id: string; duplicate_of: string | null }`, `MarkResult { marked: number; unmarked: number }`, `DUPLICATES_SCHEMA`, `parseMarks(value: unknown): DuplicateMark[]`
  - `answers.ts`: `ClassifyRequest.duplicates?: readonly DuplicateMark[]`, `ClassifyResult.duplicates?: MarkResult`
  - `filter-sql.ts`: `OPEN_UNMARKED`; `filterConditions(…, timezone: string, named: boolean)`, `named` being true when the query names ids
  - `filter.ts`: `TransactionFilter.marked_duplicate?: boolean`
  - `LedgerTransaction.duplicate_of: string | null`
  - `LedgerStore`, private: `planMarks(owner, entries): DuplicateMark[]`, the entries that change a mark

- [ ] **Step 1: Write the failing tests** — `git apply openspec/changes/mark-duplicates/prototype/tests.patch`
- [ ] **Step 2: Run them and see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/{duplicates,corrections,acknowledge,classify-transactions,list-transactions}.test.ts packages/bank-mcp/src/ledger/{acknowledge,filter,refresh}.test.ts`
Expected: 29 failed, 320 passed; the tools refuse the argument `duplicates` and the filter field `marked_duplicate`.

- [ ] **Step 3: Implement** — `git apply openspec/changes/mark-duplicates/prototype/code.patch`

The parts, for reading the diff:
  - `parseMarks`: the `invalid_argument` cases of "Refused marks" in the spec, in the style of `parseDecisions`.
  - `planMarks`: `not_found` for an id the owner does not have; then one `conflict` for all bad entries, with `details: { field: 'duplicates', marked: [{ field, transaction_id, duplicate_of }], pointed_to: [{ field, transaction_id, duplicates }] }` and an `action`; then the entries that differ from what is stored.
  - `classify`: plans after the decisions; checks no transaction by a token that an entry marks; writes the marks after the tokens; writes the trace once per transaction, after all of these writes; raises the revision when a mark changed.
  - `filterConditions`: `marked_duplicate`, else hidden unless `named` or `needs_review: true`.
  - `fingerprint` in `acknowledge.ts`: `duplicate_of` at the end of each row.

- [ ] **Step 4: Run the Verify command of 1.1 in `tasks.md`** — expected: exit code 0, all tests pass.
- [ ] **Step 5: Tick 1.1 and commit**

```bash
git add packages/bank-mcp/src openspec/changes/mark-duplicates/tasks.md
git commit -m "feat(bank-mcp): mark and unmark a transaction as a duplicate"
```

## Task 2.1: Documents

**Files:** the seven files in `prototype/docs.patch`: `classify_transactions.md`, `list_transactions.md`, `ledger_status.md` in `packages/bank-mcp/docs/guide/tools/`, both `docs/guide/overview.md` of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1:** `git apply openspec/changes/mark-duplicates/prototype/docs.patch`. Check that the guide of `classify_transactions` says: how to settle `possible_duplicates` with the owner, that the row that stays does not change, what to do after an export with a wrong timezone, where marked rows are found again, and what to do on `conflict`.
- [ ] **Step 2:** Run the Verify command of 2.1 in `tasks.md` — expected: exit code 0.
- [ ] **Step 3:** Tick 2.1 and commit

```bash
git add README.md docs/ARCHITECTURE.md packages/bank-mcp/docs packages/server/docs openspec/changes/mark-duplicates/tasks.md
git commit -m "docs(bank-mcp): describe duplicate marks"
```

## Task 2.2: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s. Expected: exit code 0.
- [ ] **Step 2:** Write `handoff.md` in this folder by `openspec/templates/handoff.md`: the gate's result, `git diff --shortstat origin/main...HEAD -- . ':!openspec'` against the estimate of the task (about 750 lines, 12 files; the prototype has about 717 insertions and 70 deletions in 24 files), an entry "Changed existing assertions" with those listed above, and for later tasks: `filterConditions` hides marked duplicates, so a new query must pass `named`, and a new count must use `OPEN_UNMARKED`.
- [ ] **Step 3:** Commit the file, run the Verify command of 2.2, tick 2.2, commit (`docs(bank-mcp): record the gate result of the duplicate marks`) and run `./verify task-end` again before the push.
