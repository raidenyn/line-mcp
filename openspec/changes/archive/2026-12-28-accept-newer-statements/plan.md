Planning: detailed

# Accepting Newer Bills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A newer version of a saved bill that differs only in what foreign purchases were billed at is put in force without a question about its links, and every changed purchase is settled at the new amount, in one write.

**Architecture:** A pure comparison (`ledger/statement-newer.ts`) pairs the entries of both versions with the billed amount of foreign purchases left out. A pure judgement (`ledger/statement-automatic.ts`) turns that, the replay flag and the gaps of the linked entries into `automatic: { allowed, blocked_by }` of the review. `StatementReplacement.activateAutomatically` judges again inside its write and runs the existing `Switch` with the looser pairing and one new step that settles.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (contracts, SQL, tables of codes, refusal order), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 22; steps 1 to 21 are not edited. No stored value changes in it.
- Only the server decides what is allowed; no argument carries an amount, a pairing or a reason to pass.
- The review by the owner stays as it is: its items, `correspond`, `confirm_token`, decisions, refusals, and the answer of `activate` without `automatic`.
- `compare` and `comparison_token` stay byte for byte as they are.
- No path adds, deletes or hides a transaction. State, category, tags, comment, purchase date and account of a payment stay.
- Order of a confirming call: arguments, stored answer, guard, fetch, write. Order of the refusals inside the write: design § The switch.
- `BANK_RECONCILIATION_WRITES=off` refuses the confirming call with `writes_disabled`; the review and every other read go on.
- Every query has `owner = ?`. Another owner's id is answered exactly like an unknown one. No reason, evidence, amount or merchant is logged.
- Error codes stay the six of the envelope, tools seventeen, actions of `reconcile_transactions` twelve, operations of `adjust_transactions` eight.
- Out of scope: any other difference without the owner, undoing a switch as a whole, changes across cycles, closure, investigation.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema field lists; the helpers that take steps out of a ledger; the key list of the review (`automatic`); literals of `StagedContent` in a test; the three places that expect the review to be refused with the writes off, which the task changes; the walk through the skill, which leaves the calls of the new part out; a sentence of a guide, description or skill that a test quotes and this change makes false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Every backticked name in a guide or skill exists on the server.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` or `tests/` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. Two newer bills one after the other, 3,485 → 3,495 → 3,500, both automatic: the history has both steps, and the unlink gives back what was there before the first link (1.5, "accepts one newer bill after another").
2. Two of three entries alike are linked, billed at 340.00, 340.00 and 341.00, and the newer bill has 341.00 for all: each linked payment ends at 341.00, and the one that was at 341.00 is not in `settled` (1.5, "settles the linked ones of entries alike").
3. The changed purchase is one side of a refund pair: the pair stays, and the totals of a period with one side only count the new amount (1.5, "keeps a refund pair").
4. The payment shows the new amount by its own value, without a settlement: it is settled all the same, with equal money before and after in its history (1.5, "settles a payment that shows the new amount already").
5. The same `idempotency_key` as an owner's `activate`, now with `automatic`: refused as `idempotency_key_reused`, and nothing changes (1.5, "refuses the key of another call").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 discarded versions are marked and `StagedContent.replay` is there; nothing reads it but tests. `order_basis` is an empty column.
- After 1.2 and 1.3 two functions exist that only tests call.
- After 1.4 the review says whether the bill could be put in force without the owner, and no call does it yet. The guide of 1.4 explains the field and the codes; it names `automatic: true` and `order_basis` as arguments only from 1.5 on, since every backticked name must exist.
- After 1.5 the ledger and the tool are complete; 1.6 adds proofs only.
- Until 2.1 the skill asks the owner about each link, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Versions that were taken away, and replays

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `schema.ts`, `statement-store.ts` (`setStaged`, `staged`, `StagedContent`), `statements.ts`
- Create: `ledger/statement-replay.test.ts`, with the set-up of `ledger/statement-staging.test.ts`
- Test: `ledger/{ledger-store,backup,statements}.test.ts`, `contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces:

```ts
// ledger/statements.ts: what a bill says, pages and period_basis aside
export function saidBy(statement: Statement): string;
// ledger/statement-store.ts
export interface StagedContent { /* and */ replay: boolean }
```

- [ ] **Step 1: Write the tests of the schema.** 22 at the end of every step list. "adds step 22 to a ledger at step 21 and changes no row": a ledger with a version and a history entry; afterwards `discarded` is 0 and `order_basis` is `null`, all else as before; `discarded = 2` is refused. "copies a ledger of step 21 as before-step-22" in `backup.test.ts`. In `ledger-rollback.test.ts` each helper that takes steps out also deletes step 22 from `ledger_schema_steps`, and those that keep the tables drop `ledger_adjustments.order_basis` and `ledger_statement_versions.discarded`: rename to `removeSteps14To22`, `removeSteps20To22` and `removeSteps21And22`. The two tests that use the last two still find `before-step-20` and `before-step-21`.
- [ ] **Step 2: Write the tests of `saidBy`** (`statements.test.ts`). Equal for: another `page_count`, `pages`, `page` of an entry, `period_basis`; entries and sections in another order; `informational` absent and `false`; a statement that is read back from the store and the one that was sent. Different for each of: date, reference, currency, both ends of the period, each balance, the card of a section, and each field of an entry, as a table.
- [ ] **Step 3: Write `statement-replay.test.ts`** on `store.bankStatements`: `staged(...).replay` for the scenarios of Stale replay of a bill, each with a bill that says something else in between; putting a version in force uses `replacement.activate` with no link in the bill, so no decision is needed. For Unknown past the version below the one in force gets `discarded = 0` by SQL. Also: a saved draft that was corrected with `save` and is staged again is a replay; the version in force with other pages alone is none; a discarded version above the one in force is none, also with `discarded = 0`; another owner's equal version does not count.
- [ ] **Step 4: Run them**: the column and the function are missing.
- [ ] **Step 5: Implement** by design § Schema step 22 and Stale replay. `setStaged` runs one `UPDATE ledger_statement_versions SET discarded = 1` for the version that `ledger_statements.staged_version` names, before it writes the new value. `staged` reads `version` of the rows with `version < current_version AND discarded = 0` and compares `saidBy` of `this.content(…).statement` with that of the next one.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): remember which versions of a bill were taken away`.

## Task 1.2: Comparing two versions

**Files:**
- Create: `packages/bank-mcp/src/ledger/statement-newer.ts`, `packages/bank-mcp/src/ledger/statement-newer.test.ts`

**Interfaces**

- Consumes: `entryKey`, `Correspondence` of `ledger/statement-versions.ts`; `cardsOf` of `ledger/statements.ts`; `VersionContent` of `ledger/statement-store.ts`.
- Produces: `NewerDifference`, `Newer`, `compareVersions` as in design § Comparing two versions.

- [ ] **Step 1: Write the tests**, pure, with a builder of a `VersionContent` from sections of entries whose closing balances are their sums. A table of a change and its `differences`:

| Change of the next version | `differences` |
|---|---|
| 100.00 USD at 3,495.00 in place of 3,485.00; totals 10.00 higher | none; that entry in `changed` |
| a credit of 20.00 USD at 699.00 in place of 697.00; totals 2.00 lower | none; `changed` |
| order, `page`, `pages`, `page_count` | none; `changed` empty |
| 101.00 USD in place of 100.00 USD, same billed | `entries_changed` |
| EUR in place of USD; another description, day, posting day, time or direction | `entries_changed` |
| a baht entry billed anew, without an original and with one in THB | `entries_changed` |
| an informational USD entry billed anew; an entry that became informational | `entries_changed` |
| an entry more; an entry less; an entry under the other card of the bill | `entries_changed` |
| statement date; reference; currency; each end of the period; `period_basis`; a card more; another card | contains `statement_changed` |
| opening and closing 5.00 higher, of the whole and of a card | `totals_changed` |
| 3,495.00 and a closing balance 12.00 higher, of the whole and of a card | `totals_changed` |
| a balance that only one version has | `totals_changed` |

  The groups: 340.00, 340.00 → 341.00, 342.00 is `entries_alike`, both old ones in `changed` and neither with a partner; → 341.00, 341.00 has none, both changed; → 340.00, 340.00 in another order has none changed; 170, 170, 175 → 170, 175, 175 is `entries_alike`; 340, 341 → 341, 341 has only the first changed; two entries alike → three is `entries_changed`. Several at once come in the order of the type. `correspondence` without a difference has a partner for every entry, and `removed` and `added` are empty; with one they name what has no partner. Amounts near `Number.MAX_SAFE_INTEGER` are added exactly.
- [ ] **Step 2: Run them**: the module is missing.
- [ ] **Step 3: Implement** by the table of groups in the design. The code of a group is a function of its own that gives the pairs, the changed ids and the difference of one group.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): compare two versions of a bill apart from exchange rates`.

## Task 1.3: What blocks a settlement, whatever the row shows

**Files:**
- Modify: `packages/bank-mcp/src/ledger/statement-comparison.ts`
- Test: `packages/bank-mcp/src/ledger/statement-comparison.test.ts`

**Interfaces**

- Produces: `SettlingBlocks` and `StatementComparison.settlingBlocks(owner, statementId, entryIds)` as in design § Gaps of linked entries.

- [ ] **Step 1: Write the tests** in a new `describe('settlingBlocks')`, with the helpers of the settling tests there. For a linked purchase of 100.00 USD that is settled at the billed amount, so that `compare` has no action:
  - without a gap: `source: []`, and the entry `{ codes: [], fits: true }`;
  - the list of cases that "every code" of this file has (`refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff`, `evidence_changed`, `correction_pending`, `settlement_reversed`), each alone: the first two in `source`, the others in `codes`;
  - `unparsed_message` is not named; a hidden row and a marked duplicate are judged like any other;
  - `fits: false` for a row of 101.00 USD and for a baht row that is not adopted; `true` for an adopted one;
  - only the asked entries are in the map; an entry without a link is not;
  - for a draft and an unreviewed overlap of the version in force `source` is empty.
- [ ] **Step 2: Run them**: the method is missing.
- [ ] **Step 3: Implement.** `entryBlockers(read, records, entry, outcome)` becomes `blockersOf(read, records, entry, offer: Offer)`, and its caller hands it `offerOf(read, entry, outcome)`. `statementBlockers` gets its two codes from a new `sourceBlockers(read, now)`, which `settlingBlocks` calls too. The linked row of an entry is found by `linked_entry`, as in `arithmeticOf`. No existing test of this file changes.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `refactor(bank-mcp): judge the gaps of a linked entry apart from its action`.

## Task 1.4: The judgement in the review

**Files:**
- Create in `packages/bank-mcp/src/`: `ledger/statement-automatic.ts`, `ledger/statement-automatic.test.ts`, `tools/newer-bills.test.ts`
- Modify in `packages/bank-mcp/`: `src/ledger/statement-replacement.ts` (`Compared`, `work`, `headOf`, the constructor), `src/ledger/statement-store.ts` (hands the comparison to the replacement), `src/tools/reconcile-transactions.ts` (`reviewPage`, `DESCRIPTION`), `docs/guide/tools/reconcile_transactions.md`
- Test: `src/ledger/statement-replacement.test.ts`, `src/contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`, `tests/smoke/statement-reconciliation.test.ts`

**Interfaces**

- Consumes: `StagedContent.replay` (1.1), `compareVersions` (1.2), `settlingBlocks` (1.3).
- Produces: `AUTOMATIC_BLOCKS`, `AutomaticBlock`, `Automatic`, `automaticOf` as in design § The judgement; `Review.head.automatic: Automatic`; the private `Compared` of the replacement gets `newer: Newer` and `automatic: Automatic`. `MatchRow` is exported as a type.

- [ ] **Step 1: Write `statement-automatic.test.ts`**, pure: nothing holds → `{ allowed: true, blocked_by: [] }`; everything holds → `blocked_by` equals `AUTOMATIC_BLOCKS`; each code alone from the one input that the table in the design gives it; a reviewed overlap gives none; `evidence_changed` from an unchanged link; hidden, marked, gaps and `fits: false` of an unchanged link, and any of them on a reference, give nothing.
- [ ] **Step 2: Write `newer-bills.test.ts`** on `statement-test-support.ts` and `settlement-test-support.ts` (`purchase`, `linked`, `corrected`, `link`, `everything`). `corrected` builds one section of card A; give it no new parameters, but write `reissue(statementId, change: (statement: Body) => Body)` in this file, beside a save helper of its own that keeps each sent statement by its id: `reissue` takes that statement, changes it, previews, stages and answers the review. The base is a bill with the purchase of 100.00 USD at 3,485.00, linked and settled, and a baht purchase of 120.00, linked, both under card A, with a section of card B that has one entry without a link; so an entry can move to another card of the bill.
  - The scenarios of Judgement of an automatic activation and the review half of those of Differences that an automatic activation allows, Entries that cannot be told apart and Stale replay of a bill.
  - `REASONS`: a table `[name, make, blocked_by]`; `make` leaves the ledger with the staged version. It has a row for each way that the scenarios of Reasons of the bill name (of Overlap the unconfirmed one; the confirmed one is a test of its own), one for Several new amounts (`entries_alike`), one for Older bill sent again (`stale_replay`), one for Unchanged entry, changed message (`evidence_changed`), and one each for `near_cutoff`, `correction_pending`, `hidden`, `marked_duplicate`, `settlement_reversed` and `original_differs` of the changed purchase. 1.5 runs over the same table. `state.lineDown` makes the fetch fail; `pendingCorrection` and `change` change the row; `unset_settlement` makes the reversal; a baht alert linked with the owner's yes gives `original_differs`. For `near_cutoff` the alert is of 2027-01-05 and the entry has the transaction date 2027-01-04. The draft of another total has `["draft", "totals_changed"]`; every other row has its code alone.
  - The scenario Message that waits for a new read, on the set-up of "names a read that timed out, and one that waits" of `compare-statements.test.ts`: `blocked_by` contains `unread_messages` and `deferred_read`, beside the `failed_read` of that set-up. Only the review is read here, since the next fetch reads those messages.
- [ ] **Step 3: Write the gaps that a fetch takes away** in `ledger/statement-replacement.test.ts`, where no source is asked: `GAPS`, a table of `not_caught_up`, `unread_messages`, `failed_read` and `deferred_read`, each set by SQL like the same case of `ledger/statement-comparison.test.ts`, but only for the message or the day that the row is given, and not for every message. Each review of a bill with a changed, linked purchase has that code alone, also when the purchase is settled at the old amount; for the last three `allowed` is `true` when only another purchase is billed anew and the message lies outside its days. 1.5 runs over the same table.
- [ ] **Step 4: The rest of `newer-bills.test.ts`:**
  - `automatic` is the same on a second page of the review, and the review changes nothing: `everything()` before and after a second review are equal.
- [ ] **Step 5: Change the three tests of the guard.** `contracts.test.ts`: the review keys get `automatic`; its last test stages another version after the switch and before the writes go off, and then the review answers what it answered before, but for `sources`, and the confirming call is `writes_disabled`. `ledger-rollback.test.ts`: the review moves from the list of refused calls to `reads()`. The smoke test: before its first `reads()` it stages a version with another `bank_reference`, `reads()` gets the review without its `sources`, whose times move with the clock, and a confirming `activate` with any token takes the place of the review in the list of writes; at its end, with the writes on again, it discards that version, so that the later tests find the bill as before.
- [ ] **Step 6: Run them**: the module and `automatic` are missing, and the review is refused.
- [ ] **Step 7: Implement.** `work` builds `newer`, then the ids of the changed entries that an active row links, then `automaticOf(staged, newer, rows, comparison.settlingBlocks(owner, statementId, ids))`. `reviewPage` loses `requireReconciliationWrites`; `switchStatement` keeps it. In `statement-store.ts` the comparison is built before the replacement and handed to it.
- [ ] **Step 8: Write the guide**, "The review": `automatic` with `allowed` and `blocked_by`; what counts as no difference; a table of the codes in their order, each with its meaning and what to do; that the review can be read while the writes are off. The table of refusals says of `writes_disabled` that only the confirming call answers it. The `DESCRIPTION` sentence on turned-off writes says "the confirming activate".
- [ ] **Step 9: Run Verify.** All pass.
- [ ] **Step 10: Commit** `feat(bank-mcp): say in a review whether a newer bill needs the owner`.

## Task 1.5: The automatic switch

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{statement-replacement,statement-store,ledger-store}.ts`, `src/tools/reconcile-transactions.ts`, `docs/guide/tools/{reconcile_transactions,list_transactions}.md`
- Test: `src/tools/newer-bills.test.ts`, `src/ledger/statement-replacement.test.ts`, `src/contracts.test.ts`

**Interfaces**

- Consumes: `Compared.newer`, `Compared.automatic` (1.4); `writeOverride`, `moneyOf`, `settledValues`, `eitherAdopted` of `ledger/overrides.ts`.
- Produces: `OrderBasis`, `SettledMatch` (an element of `settled`), `AutomaticallyActivated`, `StatementReplacement.activateAutomatically` as in design § The switch and Answer. `StatementHost.adjusted` takes `order_basis?: OrderBasis`; `AdjustmentRecord.order_basis?: string`.

- [ ] **Step 1: Write the tests of the ledger** (`statement-replacement.test.ts`), with a helper `activateAutomatically(id, more)` beside `activate`:
  - "is all or nothing" for an automatic switch of two changed links, a kept one, a reference and a rejected pairing: the same list of triggers without `INSERT ON ledger_statement_overlap_reviews`;
  - the refusals in their order, each pair of neighbours that can hold together: `writes_disabled`, `not_found`, another revision, `nothing_staged`, `blocked`, `statement_exists`, `stale_token`, `not_automatic` with `blocked_by`;
  - the added scenario of Rejected pairings after a switch;
  - for each row of `GAPS` of 1.4: `not_automatic` with that code and nothing changed, and then `activate` with `drop: true` works; the three allowed cases of an unchanged link are activated too, and its payment keeps its values, revision and history;
  - a kept link has what it replaced, its times and its remembered reversal; an unchanged one has a new `link_id` and no new history;
  - 500 entries, half of them billed anew, beside the test of that size there.
- [ ] **Step 2: Write the tests of the tool** (`newer-bills.test.ts`), with `accept(review, more)` that sends `automatic: true` and `order_basis: 'printed'`, and any text as the token when the review of a draft has none:
  - for each row of `REASONS`: `accept` is `conflict` with `not_automatic` and the same `blocked_by`, or `blocked` for a draft; but for what the fetch stores of its source, `everything()` is as before. Then, but for a draft, `activate` puts the version in force with `drop: true` for each item of a new review that has a `link_id`, without `decisions` when there is none, and with `overlap_ids` where one is open. A move would be refused for a hidden row, a duplicate, a pending correction or another amount;
  - the activation half of the scenarios Other pages only, Foreign refund, Changed entry without a link, One new amount, Unchanged link (each reason but `evidence_changed` on the baht or a second dollar purchase), Staged and discarded and Replaced while it was staged;
  - the scenarios of Automatic activation but for Interrupted, of Basis of the order, Settlements of an automatic activation in the history, Answer of an automatic activation, Settled payment in the answer of an activation, Refused automatic activations and Invalid automatic activations. The purchase of Newer bill is checked and has a category, a tag and a comment. A review that allowed it and a fetch that then fails: `state.lineDown` between both calls;
  - the changed scenarios of Settlement of a moved link and History of a switch;
  - the five tests of Review Focus by their names;
  - `state.asked` has one fetch of the source for each call, and none for a repeated key.
- [ ] **Step 3: Extend the table of invalid arguments** (`contracts.test.ts`): `automatic` and `order_basis` each in a review call; `automatic` as `false`, `'true'`, `1` and `null` → `automatic`; with `automatic: true`: `decisions: []` → `decisions`, `overlap_ids: ['o']` → `overlap_ids`, both → `decisions`, no `order_basis`, `'bank'` and `true` → `order_basis`; `order_basis: 'owner'` without `automatic` → `order_basis`. The field list of the input schema gets both names.
- [ ] **Step 4: Run them**: the arguments are refused as unknown, the method is missing.
- [ ] **Step 5: Implement the ledger** by design § The switch, Answer and `order_basis` in the history.
  - `activateAutomatically` hands `Switch` a `Compared` whose `correspondence` is `newer.correspondence` and whose matches all have their partner, `reasons: []` and `candidates: []`; `decided` is empty and `overlapIds: []`.
  - `keep` returns `Map<old link id, new link id>`. `run` takes an optional last argument, a function that it calls with this map right after `keep`; the owner's way passes none. The settling step is a method `settleChanged(kept, newer, orderBasis): SettledMatch[]`, called through it.
  - `link_revision` is 1, as for every new match; `old_base_amount` is the shown value before, `null` without one.
  - `LedgerStore.adjusted` writes `order_basis: record.order_basis ?? null`; `adjustmentsOf` reads the column and leaves the key out when it is `null`.
- [ ] **Step 6: Implement the tool** by design § Arguments. The checks of the four rules are one function `parseAutomatic(input): OrderBasis | undefined` for a confirming call, and the review's list of misplaced names becomes `['decisions', 'overlap_ids', 'automatic', 'order_basis']`. `switchStatement` chooses the method by its result.
- [ ] **Step 7: Write the texts.** `DESCRIPTION`, `reason`, and the new `automatic` and `order_basis` of the input schema as the design says. `reconcile_transactions.md`: a part "Accepting a newer bill" after "Activating" with an example, what `order_basis` means, the answer with `settled`, and that `unset_settlement` takes one settlement back; `not_automatic` in the table of refusals and in the list of `conflict`. `list_transactions.md`, the history: `order_basis` of a settlement that a newer bill made.
- [ ] **Step 8: Run Verify.** All pass.
- [ ] **Step 9: Commit** `feat(bank-mcp): put a newer bill in force that differs only in exchange rates`.

## Task 1.6: Prove the edges

**Files:**
- Test: `packages/bank-mcp/src/tools/newer-bills.test.ts`, `packages/server/src/ledger-rollback.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

- [ ] **Step 1: Later bills** (`newer-bills.test.ts`): both scenarios of Later bills and settled purchases, with the second bill of the next period, dated 2027-02-05, and the reference confirmed by the owner; `state.now` moves to 2027-02-10 first, since a bill has no day after tomorrow; after them the first bill is still replaced automatically, and the reference changes nothing.
- [ ] **Step 2: The upgrade** (`ledger-rollback.test.ts`): a helper `removeStep22` makes a ledger of step 21 from a new one with a linked, settled purchase and a staged version at 3,505.00. Opened again: the copy `before-step-22` exists, the row and the totals are as before, the review has `automatic.allowed: true`, and the automatic activation gives 3,505.00. A second case puts the staged version in force before the step is taken out, and the first bill, staged again after the upgrade, has `stale_replay`.
- [ ] **Step 3: The round trip**, beside "keeps an adoption while v0.2.0 uses the root": after an automatic switch the row, the history with `order_basis`, the statement and the totals are as before when v0.2.0 used the root. With the writes off the row and the review of a newly staged version are read, an automatic activation is `writes_disabled`, and a repeated key gives its stored answer.
- [ ] **Step 4: The contracts** (`contracts.test.ts`): a `describe('contract: automatic replacement')` with the exact keys and values of `automatic`, of the answer, of an element of `settled` for a purchase and for an adopted one, of the history entry, and of the refusal `not_automatic`; the scenario Other owner through the tool; the answer of the owner's `activate` without the new keys. A table of all eight operations of `adjust_transactions` with the exact keys of their element of `adjusted`; operations that a test there pins already are not repeated.
- [ ] **Step 5: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 6: Commit** `test(bank-mcp): prove newer bills across upgrades, owners and the guard`.

## Task 2.1: The skill

**Files:** modify `packages/bank-mcp/docs/skills/save-statement.md`, and `index.md` beside it when its row says what the skill does; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.** "runs the calls that accept a newer bill": `linkedAbroad` with its purchase, settled by the call of "Settle foreign purchases"; the test stages the bill at 3,505.00 and reviews it (`automatic.allowed`), then runs the calls under "Accept a newer bill" with `callsUnder` and expects `analyze_transactions`, `reconcile_transactions`, `analyze_transactions`. The totals are 3,495.00 and 3,505.00, and `settled` names both amounts. The walk through the whole skill takes the text without `partOf(text, 'Accept a newer bill')`; its list of actions stays. A check of the text of the part: `automatic.allowed`, `printed` and `owner`, one question which bill is newer, no question about links, `discard` for the older one, the old and the new amount and both totals, the codes that may pass, and never to change what a bill prints.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the part is missing.
- [ ] **Step 3: Write the skill** by the spec `agent-skills` and design § The skill. `partOf` cuts at every heading, so after the call of the review come two headings: `### Accept a newer bill`, and `### Decide with the owner` before "Show the owner what stays". The opening list of the skill that says what needs the owner names the exception.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): accept a newer bill in the skill save-statement`.

## Task 2.2: The compiled server

**Files:** create `tests/support/ledger-m1.sql`; modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Write the ledger of M1**, once, in the scratch folder of the session and never in the repository: `git archive 74fe468` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there, and a script that uses that tree's own `tests/support` to start the mock and its composed server with the clock of the smoke test. It sets up the chat, the account Bank with the card Visa (`x1111`), and these, all through the tools:
  - alerts `m2-grocer` (`<x1111> PAY 120.00 THB at Grocer on 2026-07-18`) and `m2-hotel` (`<x1111> PAY 100.00 USD at Hotel on 2026-07-19`), the first checked with the category Food;
  - a saved bill of Visa, 2026-07-06 to 2026-08-05, statement date 2026-08-05, with GROCER at 120.00 and HOTEL at 3,485.00 with 100.00 USD, opening 0.00 and closing 3,605.00; only GROCER is linked.

  Stop the server, checkpoint the file, and write its schema and rows as SQL in the form of `ledger-v1.1.0.sql`, with the first comment naming the commit and the 19 steps. Check that it holds no token, credential or path. `handoff.md` names the commit and how it was made.
- [ ] **Step 2: Write the sequence** `describe.sequential('verified M2 of the statement reconciliation')`. `installOldLedger` takes the name of the dump, and the set-up and the take-down that both sequences need become shared functions; `world` is filled anew, `output` included. The tests build on each other:
  - "upgrades the ledger of M1": the only copy is `bank.db.before-step-20`; both rows, the link and the bill are there;
  - "links and settles a foreign purchase": HOTEL is linked with `owner_confirmed`, its action is `settle` and allowed; after `set_settlement` the outcome of `JULY` is 3,605.00;
  - "accepts a newer bill automatically": HOTEL at 3,495.00, closing 3,615.00; `automatic` is allowed; one call with `order_basis: 'printed'`; the outcome is 3,615.00, both links are kept, GROCER is still checked, and the last history entry has `order_basis`;
  - "undoes the settlement and sets it again after a restart": `unset_settlement` gives the value by the served rate, 21.50; after a restart the comparison says `settlement_reversed`, `set_settlement` with `owner_confirmed` gives 3,495.00;
  - "unlinks and deletes": `unlink` gives 21.50 back; linked and settled again with the owner's yes, the bill is deleted, and the row keeps 3,495.00 and the total of `JULY` its 3,615.00;
  - "says no merchant in the logs": as the last test of M1 does with its words, for GROCER, HOTEL and the reasons sent.
- [ ] **Step 3: Run Verify.** It passes at once when 1.1 to 1.6 are right; a failure is a defect of theirs.
- [ ] **Step 4: Commit** `test: run the whole settlement milestone on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews, "Saved statements": a newer bill that differs only in what foreign purchases were billed at is put in force with `automatic: true`, without a question about its links; every other one needs the owner.
  - `resources.ts`: the description of the guide of `reconcile_transactions` names accepting a newer bill.
  - `README.md`: the row of `reconcile_transactions`; `BANK_RECONCILIATION_WRITES` and the paragraph on turning new writes off (a staged bill can still be reviewed); the list of steps with step 22 and the example `bank.db.before-step-22`; the paragraph on older versions: one before step 22 shows the settlements that a newer bill made and not how its order was known, and a bill that it discards may need the owner once more.
  - `docs/ARCHITECTURE.md`: the guard paragraph (only the confirming `activate`), the paragraph on saved statements (a version and its entries never change, but the mark `discarded`; step 22), the replacement with `statement-newer.ts`, `statement-automatic.ts`, `settlingBlocks` and the automatic switch, `order_basis` in the history, and the smoke test with `ledger-m1.sql`.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe newer bills that need no decision`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with a standalone account, a linked, settled purchase and a newer bill that an automatic activation put in force; it is copied, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** with the old build, writes on: on one copy list the purchase with its history; on another stage a changed bill and discard it; on a third send `unset_settlement`. Open each copy again with this branch and read the row, the history, the statement and the totals; on the second stage the discarded bill again and read `automatic` (expected: no `stale_replay` while its number is above the one in force).
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the four lines that the task names. When something differs from design § Migration Plan, decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request, and `pnpm run build`, `lint`, `test:unit` and `test:smoke` as the parts of the CI run of that commit.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off the acceptance of newer bills`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
