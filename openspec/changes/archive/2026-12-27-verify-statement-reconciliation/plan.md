Planning: detailed

# Verified Statement Reconciliation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Task 1.1 follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** M1 of the statement reconciliation is proved as a whole on the compiled server, from the ledger of an older release through interruptions and back.

**Architecture:** One ordered smoke scenario on one data root, started from a dump that the released v1.1.0 wrote. The one defect that it found, internal rows in the review of `activate`, is repaired first with the row mapper that every list uses.

**Tech Stack:** TypeScript (CommonJS), vitest, better-sqlite3, the LINE mock of `tests/support/`. No new dependency.

**Spec:** `specs/expense-ledger/spec.md`, `design.md` and `brainstorm.md` in this folder.

## Global Constraints

- The files in `prototype/` are tested; apply them with `git apply`. Change one only for a reason, and write the reason in `handoff.md`.
- Existing tests are neither changed nor deleted.
- No new tool, argument, setting, schema step or dependency; nothing of M2 or M3.
- Synthetic data only. No live credentials. Two servers never use one data root.
- Cognitive complexity of a function at most 15; a unit test takes less than 500 ms and waits for no real time.
- `./verify` once per task, and no lint, build or suite beside it, except the smoke file, which `./verify` does not run.
- Conventional Commits, ending with the attribution line of the session. Stage named files only.

## Review Focus

1. A purchase is in the ledger twice after a crash, a repeat, a replacement or a second import: every step compares ids or totals with those before (Task 2.1).
2. A comment, tag or answer of the old release is lost on the way: checked after the upgrade, the links, the second import and in the restored copy (Task 2.1).
3. A write slips past the guard: 13 calls must be refused with `writes_disabled` and all reads be equal before and after (Task 2.1).
4. A crash that never reached the write proves nothing: the test requires the line of the crash script and the state after each crash (Task 2.1).
5. The review's `confirm_token` changes because its rows look different: the token is made before the mapping, and the tests of `active-versions.test.ts` stay green (Task 1.1).

## Dependencies and intermediate states

1.1 → 2.1 → 3.1 → 4.1. Scenario 1 checks the decimals of the review, so 2.1 needs 1.1. After 1.1 the repair is complete by itself; after 2.1 the proof is; 3.1 only adds text.

---

## Task 1.1: The review in decimals

**Files:**
- Modify: `packages/bank-mcp/src/tools/reconcile-transactions.ts` (imports, `reviewPage`), `packages/bank-mcp/src/ledger/statement-replacement.ts` (`ReviewItem`, `itemsOf`), `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md` (the paragraph on `candidates`)
- Test: `packages/bank-mcp/src/contracts.test.ts`, in "contract: replacing a statement"

**Interfaces:**
- Consumes: `toRow(transaction: LedgerTransaction, base: string)` of `packages/bank-mcp/src/tools/transaction-row.ts`; `deps.ledger.getSettings(owner).base_currency`.
- Produces: `ReviewItem.transaction: LedgerTransaction`; `toReviewItem(item: ReviewItem, base: string): Record<string, unknown>`, not exported.

- [ ] **Step 1: Write the failing test.** Apply only the test: `git apply --include='packages/bank-mcp/src/contracts.test.ts' openspec/changes/verify-statement-reconciliation/prototype/1-review-row.patch`

```ts
it('shows the transaction of a link to review as the list does, with decimal amounts', async () => {
  const statementId = await staged();
  const [row] = (await ok('list_transactions')).transactions as Body[];
  const [link] = (await reviewOf(statementId)).items as Body[];
  expect(link.transaction).toEqual(row);
  expect(link.transaction).toMatchObject({ amount: '100.00', base_amount: '100.00' });
});
```

- [ ] **Step 2: See it fail.** `pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts -t "shows the transaction of a link to review"` — FAIL at the first `expect`: the review's transaction has the internal fields `text` and `fx_rate` and no `rate`.
- [ ] **Step 3: Repair it.** Apply the rest: `git apply --exclude='packages/bank-mcp/src/contracts.test.ts' openspec/changes/verify-statement-reconciliation/prototype/1-review-row.patch`

```ts
/** An item of the review with its transaction as every list shows it. */
const toReviewItem = (item: ReviewItem, base: string): Record<string, unknown> =>
  ('transaction' in item ? { ...item, transaction: toRow(item.transaction, base) } : { ...item });
```

- [ ] **Step 4: See it pass** with the command of step 2.
- [ ] **Step 5: `./verify`, tick 1.1, commit** `fix(bank-mcp): show decimal amounts in the review of a replaced statement`.

---

## Task 2.1: The proof of M1

**Files:**
- Create: `tests/smoke/statement-reconciliation.test.ts`, `tests/support/ledger-v1.1.0.sql`, `tests/support/crash-in-write.cjs`, `tests/support/shifted-clock.cjs`
- Modify: `docs/ARCHITECTURE.md` (the bullet `tests/smoke/*`)

**Interfaces:**
- Consumes: `startMockLineServer`, `startApplication`, `connectMcp`, `createTemporaryDataRoot`, `reserveFreePort` of `tests/support/process-harness.ts`; `startLineGate` of `tests/support/line-gate.ts`; `prepareSeededDataRoot`; `offline-rates.cjs`, which serves 0.215 for every pair.
- Produces: `crash-in-write.cjs`, preloaded with `NODE_OPTIONS`, with `CRASH_IN_WRITE=<table>:<n>:inside|after`, and `shifted-clock.cjs`, with `CLOCK_OFFSET_MS`; in the test `now()`, `dieDuring(call)` and `start({ writes, dataRoot, crash })`.

- [ ] **Step 1: Add the four files:** `git apply openspec/changes/verify-statement-reconciliation/prototype/2-smoke.patch`, and the sentence in the architecture: `git apply --include='docs/ARCHITECTURE.md' openspec/changes/verify-statement-reconciliation/prototype/3-docs.patch`
- [ ] **Step 2: Check what each criterion asks against the tests** in the order of the file:

| Test | Shows |
|---|---|
| scenario 1: upgrades the ledger of v1.1.0 and keeps what the owner decided | upgrade, copy before step 14, a rate that arrives late |
| scenario 1: records cash, saves a bill of two cards and compares it | cash, preview, save, compare; the bill changes no figure |
| scenario 2: takes no automatic action while LINE cannot be read | failed refresh |
| scenario 1: links once when the server dies inside the batch and after it | no link after the first crash, three after the second, stored answer |
| scenario 1: adds once when the server dies inside the batch and after it | the same for additions, and an alert that arrives while the server is down |
| scenario 1: categorises the added purchases by id and finds the whole bill | categories by id, second comparison |
| scenario 2: warns of a late alert until the owner decides about it | late message, stale token, duplicate mark |
| scenario 4: counts a refunded purchase in each month and in neither together | July outcome only, August income only, both neither; both postings stay |
| scenario 1: replaces the bill, also when the server dies on the way, and keeps every purchase once | stage, review, version 1 after a crash inside the switch, version 2 after one behind its commit, the answer on the repeat |
| scenario 3: reads everything and writes nothing with the new writes off | 13 refused writes, equal reads |
| scenario 1: unlinks, deletes and imports the bill again without a second purchase | same ids, same totals, whole history |
| scenario 2: reviews an overlap, a line that a bill only repeats and a version that is not wanted | blocked by `overlap`, `confirm_overlap`, informational entry and reference, `discard` |
| scenario 2: hides, assigns and pairs, and takes each of them back | `hide`, `restore`, `assign`, `revert`, `unpair_refund`, `pair_refund` |
| scenario 2: keeps the second owner apart | own data, `not_found` for the rest |
| scenario 3: offers no settlement and no closure | tool definitions and refused names |
| scenario 3: puts the copy of before the upgrade back, and loses only what came later | restore on a copy of the data root |
| scenario 2: writes no secret and nothing of a purchase to its output | output of all servers of the run; the report of the mock |

Two parts of criterion 2 are proved by tests that exist: the repeat after two days in `packages/bank-mcp/src/ledger/statement-additions.test.ts` and `packages/bank-mcp/src/tools/posted-entries.test.ts`, and the messenger-only CLI in `tests/smoke/mock-line-smoke.test.ts`. The pull request names them.

- [ ] **Step 3: Run the Verify command of the task.** Expected: 17 tests pass in about 55 s.
- [ ] **Step 4: See that the proof can fail,** once per break, each on a freshly built `dist`. (a) In `packages/bank-mcp/dist/ledger/filter-sql.js` replace the condition of `THEN 'refund_pair'` with `0`: scenario 4 fails. (b) In `write()` of `packages/bank-mcp/dist/ledger/ledger-store.js` replace `this.database.transaction(` with `((work) => work)(`: the crash inside the links fails; run it with `--bail=1`. Restore with `pnpm exec tsc -b --force`. Record the result in `handoff.md`. `dist` is not tracked.
- [ ] **Step 5: Tick 2.1, commit** `test: prove the statement review across an upgrade and interruptions`.

---

## Task 3.1: The way back

**Files:**
- Modify: `README.md`, "The copy before an upgrade"

- [ ] **Step 1: Apply the text:** `git apply --include='README.md' openspec/changes/verify-statement-reconciliation/prototype/3-docs.patch`
- [ ] **Step 2: Check it against the evidence** in `brainstorm.md`: what is lost (accounts without LINE, statements with links, refund pairs, hidden payments), and what v1.1.0 shows on a file that was not restored.
- [ ] **Step 3: Run the Verify command, tick 3.1, commit** `docs: say what going back to an older version loses`.

---

## Task 4.1: Gate

- [ ] **Step 1: Write `handoff.md`:** each acceptance criterion with its test, the differences from the task listed under "Decided without you", the size against the estimate, the effects on m2/1 and M3 (the smoke file is their baseline and `ReviewItem.transaction` is a full row now).
- [ ] **Step 2: Tick 4.1, commit** (the one task that is ticked before its Verify command has passed, since the gate needs a clean checkout; untick it when the gate fails) `chore(openspec): record the evidence of verify-statement-reconciliation`, then run `./verify task-end` on the clean checkout with a timeout of at least 320 s. When it fails, fix the cause and run it again on the new commit.
