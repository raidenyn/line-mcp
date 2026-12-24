Planning: detailed

# Prove M3 End to End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** Show that the figures of M3 are right as a whole on the compiled server, that every filter field works with every breakdown, and that both hold on real bank messages.

**Architecture:** Tests and documents only. Each claim is proved at its own boundary: compiled CLI and LINE mock for the flow, an MCP client on the real tools for the contracts, a script outside the product for the real data.

**Tech Stack:** TypeScript, vitest, better-sqlite3, the MCP SDK client. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (how the tests are built), `brainstorm.md` (decisions and constraints), all in this folder.

**Tested diffs:** `prototype/contracts.patch`, `smoke.patch` and `docs.patch` come from a throwaway prototype on `4fca988`, the base of this branch. With all three, `./verify task-end` passed. Apply each with `git apply` at its step, read what it changes, and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- No file under `packages/*/src` changes except `*.test.ts`. A product fault that a test finds is reported to the owner and not fixed here.
- No existing test is weakened or deleted.
- Of the owner's data only counts, durations and pass or fail go into the repository, commits, issues, the pull request or memory: no message text, amount, merchant or account, and not the place of the data.
- The RFC changes under `## Amendments` only.
- Every function in `tests/` and `packages/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Where these tests could pass without proving anything. Each is covered by the task named:

1. A filter finds nothing or everything, so dropping it changes no sum: the matrix expects some transactions and fewer than without a filter, and at least one group, for each field. `marked_duplicate: false` is the default and finds the same, so `true` has a test of its own (1.1).
2. A new filter field or breakdown is not in the matrix: the declared fields and breakdowns must equal the tested ones (1.1).
3. The expected figures repeat the server's own: they are added up from the table of messages, and one is written out (1.2).
4. The scenario depends on the day it runs, or on a midnight: fixed days, and the two that follow the clock are checked on both sides of it (1.2).
5. The compiled server under test is stale: every Verify command builds first (all).

## Dependencies and intermediate states

1.1 and 1.2 are independent; 2.1 describes them; 2.2 needs the built checkout and the private data; 2.3 is last. Each state can be merged.

The tests cover existing behaviour, so none fails first. Each test task therefore breaks one line of product code, sees the test fail, and restores it with `git checkout -- <file>` and a build; `git diff --stat -- 'packages/*/src'` then lists test files only.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: Contracts in their M3 shape

**Files:** Modify `packages/bank-mcp/src/contracts.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/prove-m3-analytics-end-to-end/prototype/contracts.patch`. It adds `describe('contract: Analytics')` with 37 tests: the declared arguments, one test for each of the 22 filter fields, the marked duplicates, one for each breakdown with `counts_in_totals: false`, and the fields of an answer with none, one and two breakdowns and during an outage.
- [ ] **Step 2:** Run the Verify command of 1.1 in `tasks.md`. Expected: exit code 0, 65 tests pass.
- [ ] **Step 3:** Break and restore: in `packages/bank-mcp/src/tools/analyze-transactions.ts`, `card: … none: { has_card: false }` to `none: { has_account: false }`; run the test file with `-t Analytics` → tests fail, "combines the filter field has_card with every breakdown" among them.
- [ ] **Step 4:** Tick 1.1 and commit

```bash
git add packages/bank-mcp/src/contracts.test.ts openspec/changes/prove-m3-analytics-end-to-end/tasks.md
git commit -m "test(bank-mcp): check the contracts in their M3 shape"
```

## Task 1.2: The figures on the compiled server

**Files:** Modify `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/prove-m3-analytics-end-to-end/prototype/smoke.patch`
- [ ] **Step 2:** Run the Verify command of 1.2. Expected: exit code 0. When only the route counts differ, find the request behind the difference before changing `FIGURES_ROUTE_COUNTS`.
- [ ] **Step 3:** Break and restore, one at a time, with `pnpm run build` and `pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts -t 'of M3'` after each change:
  - `packages/bank-mcp/src/ledger/figures.ts`, `shareTenths`: `(2000n * part + total) / (2n * total)` to `(1000n * part) / total` → fails.
  - `packages/bank-mcp/src/ledger/comparison.ts`, `sameSpan`: `Math.min(last, ` to `Math.min(last + DAY_MS, ` → fails, except when today is a Friday in Bangkok, the last day of a week.

  Build again after the last restore.
- [ ] **Step 4:** Tick 1.2 and commit (`test: ask the compiled server for the reports of M3`), with the test file and `tasks.md`.

## Task 2.1: Documents

**Files:** `README.md`, `docs/ARCHITECTURE.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/manage_categories.md`

- [ ] **Step 1:** `git apply openspec/changes/prove-m3-analytics-end-to-end/prototype/docs.patch`. The guides, both overviews and `docs/ARCHITECTURE.md` were read in planning; read again only what changed on `main` since `4fca988`.
- [ ] **Step 2:** Run the Verify command of 2.1. Expected: exit code 0.
- [ ] **Step 3:** Tick 2.1 and commit (`docs: name analyze_transactions for the figures of a tag and describe the M3 tests`), with the five files and `tasks.md`.

## Task 2.2: The test on real data

**Files:** Modify `openspec/archived/design/expense-ledger/rfc-expense-ledger.md` (`## Amendments` only)

The owner agreed to this test (`brainstorm.md`, Key Decisions). The agent memory note `owner-bank-data` names the private folder, `D` below; it holds the export, `templates.json`, the script and the built data root `$D/root`. When the note or the folder is missing, ask the owner.

- [ ] **Step 1:** From the root of the built worktree, in one shell call, so that the copy is removed also when the script fails (`mktemp -d` gives mode 700):

```bash
(
  set -euo pipefail
  D='<private folder>'
  T=$(mktemp -d); trap 'rm -rf "$T"; test ! -e "$T" && echo "copy removed"' EXIT
  cp -r "$D/root" "$T/root"
  cp openspec/changes/prove-m3-analytics-end-to-end/prototype/real-data.mjs.txt "$T/real-data.mjs"
  node "$T/real-data.mjs" test "$T/root" 2>&1 | grep -v 'catch-up failed'
)
```

  It takes about 45 s with nothing else running. Expected: `PASS: no difference`, then the times, then `copy removed`. In planning, on `4fca988`: 1,387 transactions, 96 filters, 1,551 answers compared, 19 refused as too long, 45,512 groups checked, 2,370 of them listed by the server. `FAIL` names the kinds of differences: find out whether the script or the product is wrong. A fault of the product is reported to the owner; the figures in the RFC then name it.
- [ ] **Step 2:** `git status --porcelain` shows nothing of the data. Filters of the running month and of a day may find other numbers on another date; the comparison holds all the same.
- [ ] **Step 3: Record.** Add under `## Amendments`, after the last entry, with the numbers of step 1:

```markdown
- **2026-12-24, clarification: the Filter set on real data.** No decision and no contract changes. Task: [#226](https://github.com/raidenyn/line-mcp/issues/226).
  - **Filter set on real data:** it held. 1,387 transactions of one bank chat of the owner in 19 months, 96 filters that use each of the 22 fields, each with the 12 breakdowns, and two of them with every pair of breakdowns too: 1,551 answers of `analyze_transactions` were compared with sums that a script outside the product makes from the rows of `list_transactions`, with no difference. The script also applied the filters of all 45,512 groups to these rows, and `list_transactions` listed 2,370 of them with the combined filter: each found as many transactions as the group counts. 19 requests were refused because they would give more than 1,000 groups.
  - **Labels:** the transactions are real. Their merchants, categories, tags, the account with its card, and the marks for checked, refunded, duplicate and internal transfer were made for the test and are not the owner's, and the exchange rates were invented.
  - **Not covered by real data:** a second source; a transaction without an account or a card (`has_account: false` and `has_card: false` found none). With one source, account and card, the fields `sources`, `accounts`, `cards`, `has_account: true` and `has_card: true` selected every transaction. Also not covered: income that counts, since the only incoming transactions are cancelled charges; a proposed correction. The tests of the repository cover these.
  - **Time of an answer:** a median of <n> ms over 72 requests, <n> ms for the slowest one (<request>), on the whole server with 3,441 stored messages while LINE could not be reached (Node <version>, development container). The RFC sets no target.
```

- [ ] **Step 4:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(rfc): record the test of the Filter set on real data`), with the RFC and `tasks.md`.

## Task 2.3: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s, then `pnpm run verify:all` in the background with a limit of 30 minutes. Expected: exit code 0 for both. `packages/server/src/ledger-rollback.test.ts` is part of both.
- [ ] **Step 2:** Write `handoff.md` in this folder by `openspec/templates/handoff.md`: the results, and the text for the pull request: each acceptance criterion with its evidence; the result on real data with what was tried, what had no real data, the differences and the slowest answers; what differs from the task (see Reconcile in `brainstorm.md`); the size (`git diff --shortstat origin/main...HEAD -- . ':!openspec'`; the prototype has 380 insertions in 7 files against about 600 lines and 10 files); and for M4: a new filter field or breakdown must join the matrix of `contracts.test.ts`.
- [ ] **Step 3:** Commit the file, run the Verify command of 2.3, tick 2.3, commit (`docs(openspec): record the gate result of the M3 proof`) and run `./verify task-end` again before the push.
