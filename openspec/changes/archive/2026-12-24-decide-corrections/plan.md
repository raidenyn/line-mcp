Planning: detailed

# Decide Corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** One call of `classify_transactions` accepts or rejects any number of proposed corrections, and each transaction leaves the review list with the facts the owner chose.

**Architecture:** `parseDecisions` checks the argument. `LedgerStore.classify` plans every decision on the state before the call, with the valuation that the row already shows, and applies them last in the same database transaction. The refresh, the late valuation and the effect of a template write need no change: they read the decisions from `ledger_corrections`.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (order, values, writes), `brainstorm.md` (decisions and constraints), all in this folder.

**Tested diffs:** `prototype/tests.patch`, `prototype/code.patch` and `prototype/docs.patch` in this folder come from a throwaway prototype on `e907e47`, the base of this branch. With all three, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `packages/line-mcp` and `tests/release` passed; `tests/architecture` and the LINE mock smoke test passed with the code and tests. With `tests.patch` alone, 22 tests fail. Apply each with `git apply` at its step, read what it changes, and hold it against the spec: the spec wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- An accepted correction writes the seven facts, `base_amount` and `fx_rate` of `ledger_transactions` and no other column; a rejected one writes none.
- The new values of a decision come from `valuedFacts`, as `new_values` of the row do.
- Every lookup of a correction has `owner` in its condition.
- Nothing in the call asks a rate provider or reads LINE.
- No schema step is added or changed.
- Existing codes only: `invalid_argument`, `not_found`, `conflict`.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong. Each has a test in 1.1:

1. An accepted stated amount is stored with a rate, so the next read looks different and proposes it again: "accepts the facts of a …, which the next read does not propose again".
2. The accepted currency has no rate: the call must succeed, and the late rate must not look like another fact: "leaves an accepted foreign amount unvalued until its rate arrives".
3. The list was read before a refresh replaced the proposal: nothing of a call with ten other decisions may be stored: "refuses the whole call for a correction that does not wait any more, or is not the owner's".
4. A tag filter or a token in the same call must not see the decision: "stands in one call with answers, tags and a token, …".
5. The agent sends the id of the row: `not_found`, not a decision on something else: same test as 3.

## Dependencies and intermediate states

1.1 → 2.1 → 2.2. After 1.1 the tool works and its descriptions explain it, while the guides still say that nothing decides a proposal; 2.1 corrects them. Each state can be merged.

Unstable tests on a busy machine: two in `tests/smoke/process-harness.test.ts` ("redacts escaped and truncated quoted credentials from child output", "redacts credential-bearing forms … from child output"), and "refuses a cursor of another list, filter or order" in `tools/list-transactions.test.ts`, all named by the task; and tests of `tools/manage-templates.test.ts`, of which "shows open changes and proposed corrections with old and new values, …" failed once during planning with three suites running at once (its first list had too few rows) and passed in every other run. The causes are not established. Run such a file alone before looking for a cause in the change, do not weaken it, and report it when it happens again.

**Existing assertions that change:**

- `tools/classify-transactions.test.ts`: `corrections` leaves the list of arguments the tool does not have, because this task adds it; the shape in `tools/list` gains it.
- `ledger/refresh.test.ts`: the helper `decide` calls `store.classify` instead of writing to the table. The assertions of the tests that use it stay.
- `tools/corrections.test.ts`: the causes move to a constant that two tests share, and the rates come from a variable. No assertion changes.

---

## Task 1.1: Decide corrections

**Files:**
- Modify: `corrections.ts`, `answers.ts`, `ledger-store.ts` in `packages/bank-mcp/src/ledger/`; `classify-transactions.ts`, `list-transactions.ts` (its description) in `packages/bank-mcp/src/tools/`
- Test: `ledger/refresh.test.ts`, `tools/corrections.test.ts`, `tools/classify-transactions.test.ts`, `tools/manage-templates.test.ts`

**Interfaces**

- Consumes: `LedgerStore.valuedFacts(owner, StatedFacts, base)`, `logChange`, `fromValuesRow`, `STATED_FACTS`; `parseText`, `invalidArgument`.
- Produces:
  - `corrections.ts`: `CorrectionDecision { correction_id: string; decision: 'accept' | 'reject' }`, `DecisionResult { accepted: number; rejected: number }`, `CORRECTIONS_SCHEMA`, `parseDecisions(value: unknown): CorrectionDecision[]`
  - `answers.ts`: `ClassifyRequest.corrections?: readonly CorrectionDecision[]`, `ClassifyResult.corrections?: DecisionResult`
  - `LedgerStore`, private: `planDecisions(owner, decisions): PlannedDecision[]`, `applyDecision(owner, planned, now): void`, `loggedValues(id): LoggedValues`, `replaceFacts(id, after): void`; the last two are taken out of `applyReread`, which then uses them

- [ ] **Step 1: Write the failing tests** — `git apply openspec/changes/decide-corrections/prototype/tests.patch`
- [ ] **Step 2: Run them and see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/corrections.test.ts packages/bank-mcp/src/ledger/refresh.test.ts packages/bank-mcp/src/tools/manage-templates.test.ts packages/bank-mcp/src/tools/classify-transactions.test.ts`
Expected: 22 failed, 214 passed; the tool refuses the argument `corrections`.

- [ ] **Step 3: Implement** — `git apply openspec/changes/decide-corrections/prototype/code.patch`

The parts, for reading the diff:
  - `parseDecisions`: the checks of "Invalid decisions" in the spec, in the style of `parseAnswers`.
  - `planDecisions`: `not_found` at the first id the owner does not have; then one `conflict` for all that are not `pending`, with `details: { field: 'corrections', not_pending: [{ field: 'corrections[<n>]', correction_id, decision }] }` and an `action`; then the values before and after.
  - `classify`: plans after the tokens, applies after the tags, raises the revision when there is a decision, and adds `corrections` to the result only when the call has the list.
  - The tool: the argument, the four names in the refusal of an empty call, and the description.

- [ ] **Step 4: Run the Verify command of 1.1 in `tasks.md`** — expected: exit code 0, all tests pass.
- [ ] **Step 5: Tick 1.1 and commit**

```bash
git add packages/bank-mcp/src openspec/changes/decide-corrections/tasks.md
git commit -m "feat(bank-mcp): accept or reject proposed corrections"
```

## Task 2.1: Documents

**Files:** the seven files in `prototype/docs.patch`: `classify_transactions.md`, `list_transactions.md`, `manage_templates.md` in `packages/bank-mcp/docs/guide/tools/`, both `docs/guide/overview.md` of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1:** `git apply openspec/changes/decide-corrections/prototype/docs.patch`. Check that the guide of `classify_transactions` says: what each decision stores, that merchant and category stay, that a rejection holds until another correction is accepted, what to do on `conflict`, and in steps 2 and 3 of the daily report that corrections are shown and decided.
- [ ] **Step 2:** Run the Verify command of 2.1 in `tasks.md` — expected: exit code 0.
- [ ] **Step 3:** Tick 2.1 and commit

```bash
git add README.md docs/ARCHITECTURE.md packages/bank-mcp/docs packages/server/docs openspec/changes/decide-corrections/tasks.md
git commit -m "docs(bank-mcp): describe decisions on proposed corrections"
```

## Task 2.2: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s. Expected: exit code 0.
- [ ] **Step 2:** Write `handoff.md` in this folder by `openspec/templates/handoff.md`: the gate's result, `git diff --shortstat origin/main...HEAD -- . ':!openspec'` against the estimate of the task (about 700 lines, 9 files; the prototype has 455 insertions and 69 deletions in 16 files), an entry "Changed existing assertions" with those listed above, and for later tasks: `duplicates` (key 19) joins `classify` the same way.
- [ ] **Step 3:** Commit the file, run the Verify command of 2.2, tick 2.2, commit (`docs(bank-mcp): record the gate result of the decided corrections`) and run `./verify task-end` again before the push.
