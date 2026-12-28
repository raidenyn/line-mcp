Planning: detailed

# Hiding LINE Alerts and Accepting Changed Messages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner can hide a bank alert that is no payment and bring it back, hears when its message changes, and can say of any changed message that the decision still holds.

**Architecture:** Two evidences say when a message no longer fits a decision: `ledger_decided_evidence` (link, assignment), which gets the accepted message beside it, and the new `ledger_message_evidence` (hiding, duplicate mark). `EVIDENCE_CHANGED` in `ledger/filter-sql.ts` reads both and is the only definition; `ledger/overrides.ts` is their only writer. `accept_evidence` lives in a module of its own, `ledger/evidence-acceptance.ts`.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behaviour), `design.md` (SQL, table of changed evidence, refusal order), `brainstorm.md` (decisions, constraints), all in this folder. Read the design section that a task names before its first step; this plan does not repeat the rules. "The scenarios of X" means one test case for each scenario of that requirement, with its values.

## Global Constraints

- One additive schema step, 23; steps 1 to 22 are not edited.
- Only the operation `hide` hides, with the actor `owner`. No read, link, addition, comparison or activation does.
- An acceptance changes no shown value, link, settlement, account, category or total, and no `replaced` of a link. It asks no source.
- `EVIDENCE_CHANGED` is the one meaning of `evidence_changed`. No second expression for it.
- `overrides.ts` stays the only writer of both evidence tables.
- Arguments and answers of `classify_transactions` stay as they are. Tools stay seventeen, error codes six; operations of `adjust_transactions` become nine.
- `BANK_RECONCILIATION_WRITES=off` refuses `hide`, `restore` and `accept_evidence` with `writes_disabled`; every read goes on.
- Every query has `owner = ?` or works on an id that was read with it. Another owner's id is answered like an unknown one. No reason, evidence, message text, amount or merchant is logged.
- Out of scope: `correct`, investigations, deferring, closing, reopening, automatic hiding, any deletion.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client`, and its tests do not import `tools/`.
- Existing tests are not changed or deleted to make them pass. Only these are updated: step numbers and step lists; schema field lists; builders of `Evidence`, `Override` and `DecidedRow` in a test (`accepted: null`, `evidence_changed`, `message`); the helpers that take steps out of a ledger; expectations of `not_added`; the operation list; the tests named in 1.2 and 1.3 whose old rule the spec changes (one in `ledger/overrides.test.ts`, one in `tools/corrections.test.ts`, one in `ledger/refresh.test.ts`); a sentence of a guide, description or skill that a test quotes and this change makes false.
- Cognitive complexity: at most 15 per function; limits in `biome.json` only go down, and `filter-sql.ts` (25) and `ledger-store.ts` (23) may not rise; no suppression comment.
- Unit tests stay under 500 ms, assert no duration, build a ledger with `steps: FINISHED_SCHEMA`, and start `RegexExecutor` in `beforeAll`. A new test that reads files from disk needs a line in `READERS` of `scripts/verify-changed.mjs`.
- Every backticked name in a guide or skill exists on the server. So no guide names `accept_evidence` before 1.4.
- Synthetic data only. Never edit `packages/line-client/assets/ltsm/*` or `.agents/harness/`.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Red and green run one file: `pnpm exec vitest run <file>`, after `pnpm exec tsc -b` where a test of `packages/server` reads `dist`. "Run Verify" is the Verify command of the task in `tasks.md`, with no lint, build or suite beside it.

## Review Focus

Cases that a happy-path implementation gets wrong and no spec scenario names. Each has a test below:

1. A hidden alert is one side of a refund pair: the other side counts while it is hidden, and the pair cancels again after `restore` (1.2, "counts the other side of a pair while one is hidden").
2. A row is hidden and marked, and its message changes: taking the mark off leaves the hiding reported, and `restore` leaves the mark reported (1.3, "keeps the evidence of the other decision").
3. A hidden or marked alert with an adopted original: the evidence is what the message says, not the 100.00 USD that the row shows, so laying or taking back a settlement reports nothing (1.3, "asks the message and not the adopted amount").
4. The owner rejects the correction of a hidden, checked alert: it leaves the review and is not reported again by the same text (1.2, "leaves the review after a rejected correction").
5. The message goes back to its first text after an acceptance: on a hidden row that is another message than the accepted one, and is reported (1.4, "reports the first text again after an acceptance").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2.

- After 1.1 a mark from before the upgrade is watched, and its changed message is in the review already, as for any changed evidence. New marks remember nothing yet. Nothing sets `accepted` but tests.
- After 1.2 alerts can be hidden and restored and are found again when the message changes. The only way out of a changed message is `restore`.
- After 1.3 new marks are watched too. A marked row leaves the review only by unmarking.
- After 1.4 every changed message can be accepted. A later link, move, confirmed settlement or deletion still forgets an accepted account, so it may be asked about again.
- After 1.5 the ledger and tools are complete; 1.6 adds proofs only.
- Until 2.1 the skills do not offer to hide an alert, which is safe and out of date.
- None of these states is released: the branch merges as one pull request.

---

## Task 1.1: Store what a message said and what was accepted

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `schema.ts`, `overrides.ts`, `filter-sql.ts` (`EVIDENCE_CHANGED`)
- Test: `ledger/{ledger-store,backup,overrides}.test.ts`, `contracts.test.ts`, `packages/server/src/ledger-rollback.test.ts`

**Interfaces**

- Produces, in `ledger/overrides.ts`:

```ts
/** What the message of a transaction names: its account identifier, and the account or card of the source that has it. */
export interface Named { identifier: string | null; record: string | null }
export interface Evidence { /* and */ accepted: Named | null }
export type MessageDecision = 'hidden' | 'duplicate';
export function rememberMessage(prepared: Prepared, owner: string, id: string, decision: MessageDecision): void;
export function forgetMessage(prepared: Prepared, owner: string, id: string, decision: MessageDecision): void;
```

- [ ] **Step 1: Write the tests of the schema.** 23 at the end of every step list; `ledger_message_evidence` in the list of tables. "adds step 23 to a ledger at step 22 and changes no row" in `ledger-store.test.ts`: a linked and an assigned transaction with their evidence, a hidden added one, a marked alert (`origin = 'line'`) with an unknown identifier, one whose identifier is a card, and a marked added one. After the step only the two marked alerts have a row, each `duplicate` with its amount, currency, direction, date and identifier, `record: null` and the id of the card; each evidence has `accepted: 0` and both other columns `null`; all else is as before; `accepted = 2` is refused by the `CHECK`. "copies a ledger of step 22 as before-step-23" in `backup.test.ts`. `contracts.test.ts`: the three columns of `ledger_decided_evidence` and the nine of `ledger_message_evidence` in the field lists.
- [ ] **Step 2: Change the helpers** of `ledger-rollback.test.ts`: a constant with the SQL that takes step 23 out (drop `accepted_record`, `accepted_identifier`, `accepted`, then the table, then the row of `ledger_schema_steps`) in front of the SQL of `removeSteps20To22`, `removeSteps21And22` and `removeStep22`; `removeSteps14To22` drops the new table and deletes step 23, since it drops the other table whole. Rename them to `removeSteps14To23`, `removeSteps20To23`, `removeSteps21To23` and `removeSteps22And23`, with their comments.
- [ ] **Step 3: Write the tests of the override** (`overrides.test.ts`): `writeOverride` and `readDecided` round-trip `accepted: { identifier: 'x2222', record: cardB }`, `{ identifier: null, record: null }` (accepted, names nothing) and `null`; `storedOverride` of an evidence with `accepted: null` is the literal it is today, without the key; `parseOverride` of that literal has `accepted: null`; an accepted one survives both. `rememberMessage` writes one row for an alert, replaces it with the present facts on a second call, and writes none for `added`; `forgetMessage` deletes only the row of its decision.
- [ ] **Step 4: Write the table of changed evidence** (`overrides.test.ts`, on `EVIDENCE_CHANGED`), one `it.each` for each kind. Card A `x1111`, card B `x2222`; the row is changed with `set`:

| Evidence | Change | `evidence_changed` |
|---|---|---|
| link to A, days 9 to 11 December, `direct_account` A, accepted `x2222`/B, message `x2222` | none | false |
| the same | identifier `x1111` | false |
| the same | identifier `x7777`; `NULL` | true; true |
| the same | amount; currency; direction | true each |
| the same | date 9 December; 1 December | false; true |
| the same, accepted `x7777`/`null` | identifier `x7777`; `NULL` | false; true |
| the same, accepted `null`/`null` | identifier `NULL`; `x7777` | false; true |
| only assigned to A, accepted `x2222`/B | amount; identifier `x2222`; `x1111`; `NULL` | false; false; false; true |
| hidden and marked, each remembered with `x1111` | none | false |
| the same | amount; currency; direction; date by one day | true each |
| the same | identifier `x2222`; `NULL`; one that card A gets as its new identifier | true; true; false |
| remembered with `x7777` | card B gets `x7777` | false |
| hidden with a remembered message, amount changed | then `hidden = 0` by SQL | false |
| marked with a remembered message, amount changed | then `duplicate_of = NULL` by SQL | false |

  The tests there for evidence without an acceptance stay unchanged and pass.
- [ ] **Step 5: Run them**: they fail on the missing table.
- [ ] **Step 6: Implement.** Step 23 is the SQL of design 1; its `INSERT` has the subselect of the record written out, since `schema.ts` imports nothing. `EVIDENCE_CHANGED` is `(${DECIDED_CHANGED} OR ${MESSAGE_CHANGED})`; these two were tried against a ledger with the steps:

```ts
const ACCOUNT_CHANGED = `CASE WHEN e.accepted = 1
  THEN ${NAMED_RECORD} IS NOT e.account
    AND (${NAMED_RECORD} IS NOT e.accepted_record OR (${NAMED_RECORD} IS NULL AND t.account_identifier IS NOT e.accepted_identifier))
  ELSE COALESCE(${NAMED_RECORD} <> e.account, 0)
    OR (e.amount IS NOT NULL AND COALESCE(t.direct_account, ${NAMED_RECORD}) IS NOT e.account) END`;
const DECIDED_CHANGED = `EXISTS (SELECT 1 FROM ledger_decided_evidence e WHERE e.transaction_id = t.id AND (${ACCOUNT_CHANGED}
  OR (e.amount IS NOT NULL AND (t.amount <> e.amount OR t.currency <> e.currency OR t.direction <> e.direction
    OR (t.date <> e.date AND NOT COALESCE(t.date BETWEEN e.day_from AND e.day_to, 0))))))`;
const MESSAGE_CHANGED = `EXISTS (SELECT 1 FROM ledger_message_evidence f WHERE f.transaction_id = t.id
  AND ((f.decision = 'hidden' AND t.hidden = 1) OR (f.decision = 'duplicate' AND t.duplicate_of IS NOT NULL))
  AND (t.amount <> f.amount OR t.currency <> f.currency OR t.direction <> f.direction OR t.date <> f.date
    OR (t.account_identifier IS NOT f.identifier AND (${NAMED_RECORD} IS NULL OR ${NAMED_RECORD} IS NOT f.record))))`;
```

  `NAMED_RECORD` is exported for `overrides.ts`. `rememberMessage` is one `INSERT OR REPLACE ... SELECT` from `ledger_transactions t` with `t.origin = 'line'`. `evidenceOf` gives `accepted: null`, `ASSIGNED_ONLY` has it too. `writeOverride` and `storedOverride` read a missing `accepted` as `null` (`evidence.accepted ?? null`), since tests are not type-checked and older literals lack it. The comment over `EVIDENCE_CHANGED` names the four decisions and the acceptance.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): remember what a message said when the owner decided`.

## Task 1.2: Hide and restore an alert

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{ledger-store,filter-sql,acknowledge,adjustments,filter}.ts`, `src/tools/{adjust-transactions,ledger-status,list-transactions}.ts`, `docs/guide/tools/{adjust_transactions,list_transactions,ledger_status,classify_transactions,analyze_transactions}.md`
- Create: `src/tools/hidden-alerts.test.ts`
- Test: `src/tools/{added-transactions,acknowledge}.test.ts`, `src/ledger/{overrides,acknowledge}.test.ts`, `src/tools/settlement-test-support.ts`, `src/tools/linked-purchases.test.ts` (imports only)

**Interfaces**

- Consumes: `rememberMessage`, `forgetMessage` of 1.1.
- Produces, in `tools/settlement-test-support.ts`, moved from `linked-purchases.test.ts`, which imports them: `retemplate(pattern: string): Promise<void>`, `SECOND`, `changing(later?: Later, sentAt?: number): void`; and new `adjust(id: string, operation: string, more?: Args): Promise<Body>`, which reads the revision, sends one adjustment and returns its element of `adjusted`.

- [ ] **Step 1: Write `hidden-alerts.test.ts`** on `statement-test-support.ts` and `settlement-test-support.ts`. A new read is `changing({...})` followed by `retemplate(SECOND)`; a second change of the same row is `change(id, …)`.
  - The scenarios Alert of a bank message, Linked alert, Transaction of a bank message and Alert that others are duplicates of. For the first, the whole row before the hide and after the restore, without `revision`, are equal, the revision is higher by two, and `summary`, `analyze_transactions` and `ledger_status` are equal; in between a purchase added from a statement has no `possible_duplicates` from the alert and no review for it.
  - The scenarios of Message of a hidden alert. "Other amount, currency, direction, day or account" is an `it.each`: another amount, day and account by `SECOND`; the currency by an alert that says it a second time; the direction by a template with `amount_sign: 'credit'`. "Read again without a change" changes the merchant by `SECOND`, lets the mock of the rates answer, and requests the range of the day again with `manage_accounts`.
  - The scenarios One of two copies hidden, Hidden alert in review, Alert without an entry (`automatic_action: null`), and Hidden alert of Prior decisions, with `add` of the entry refused although its `date` is given.
  - `ledger_status` with a hidden, changed alert and one with a pending correction, `open`, `needs_review` and `proposed_corrections` equal the lengths of the lists with `state: "open"`, `needs_review: true`, and `needs_review: true` with `state: "checked"`.
  - "counts the other side of a pair while one is hidden" (Review Focus 1) and "leaves the review after a rejected correction" (Review Focus 4).
- [ ] **Step 2: Change the others.** `added-transactions.test.ts`, "refuses what does not fit": the entry of the alert is valid now, so the case names it with another revision and expects it in `stale`, and the last lines expect `stale` for `expected_revision: 9`. `overrides.test.ts`, "is on the review list unless hidden, also as a marked duplicate": a hidden row with changed evidence is on the list, so the expected ids are all three and the name loses "unless hidden"; `found()` and `evidence_changed: true` stay without it. `ledger/acknowledge.test.ts`: the fingerprint of rows without a hidden one stays the literal kept there, and a hidden row gives another one. `tools/acknowledge.test.ts`: the token of a page with a hidden `auto` row in review checks that row; restoring the row makes the token stale, and so does hiding an `auto` row after the page was read.
- [ ] **Step 3: Run them**: the hide is refused as `not_added`.
- [ ] **Step 4: Implement** by design 4, 6 and 7.
  - `hidingRefusal` loses its first line; `not_added` leaves `AdjustmentRefusals` and the literal of `requireAdjustable`. `setHidden` calls `rememberMessage` or `forgetMessage` with `'hidden'`.
  - `NEEDS_REVIEW` is `((open part) OR HAS_CORRECTION OR EVIDENCE_CHANGED OR UNANSWERED_LATE_ALERT)`; `OPEN_SHOWN` and `isLateAlert` leave hidden rows out themselves.
  - `visibilityConditions`: `else if (!named && filter.needs_review !== true) where.push(NOT HIDDEN)`.
  - `transactionCounts` counts `HAS_CORRECTION` for `proposed_corrections`.
  - `MESSAGE_COPIES` joins the other transaction and asks `hidden = 0`.
  - `fingerprint` spreads `...(row.hidden ? ['hidden'] : [])` at the end of a row.
- [ ] **Step 5: Write the texts.** Descriptions: `operation` and `transaction_id` in `ADJUSTMENTS_SCHEMA` and `DESCRIPTION` of `adjust-transactions.ts` say that `hide` takes a payment, or a bank alert that is no payment, out of lists, review and totals, only when the owner says so, and that a changed message brings it back into the review and never into totals; "A row of a bank message cannot be hidden." goes. Filter fields: `needs_review` "also a hidden one with a proposed correction or evidence_changed: true", `hidden` "transactions that are hidden", `marked_duplicate` as it is, `evidence_changed` "no longer says what it said at a link, an assignment, a hiding or a duplicate mark"; the sentences of `list-transactions.ts` on hidden rows and of `ledger-status.ts` on `proposed_corrections` likewise. Guides: the rows of `hide` and `restore` say any row; the paragraph under the first example says when to hide an alert and that a double is marked instead; the list `not_added` goes; `list_transactions.md` lines on `needs_review`, `hidden`, `evidence_changed` and `possible_duplicates`; `ledger_status.md` on the three numbers; `classify_transactions.md` where a decision does not end `evidence_changed`; `analyze_transactions.md` where `hidden` is an added payment.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): hide and restore a bank alert that is no payment`.

## Task 1.3: Remember the message at a duplicate mark

**Files:**
- Modify: `packages/bank-mcp/src/ledger/ledger-store.ts` (`classify`), `packages/bank-mcp/docs/guide/tools/classify_transactions.md`
- Test: `src/tools/{duplicates,corrections,hidden-alerts}.test.ts`, `src/ledger/refresh.test.ts`

- [ ] **Step 1: Write the tests** in `duplicates.test.ts`, facts changed by SQL on `database()`: the scenarios of Message of a marked duplicate, the first as an `it.each` over amount, currency, direction, day and account; a mark pointed elsewhere after a change reports nothing; taking it off leaves no row in `ledger_message_evidence`; a mark on a payment added by hand writes none. The scenario Mark from before the upgrade is proved by 1.1 and 1.6.
- [ ] **Step 2: Write in `hidden-alerts.test.ts`** "keeps the evidence of the other decision" (Review Focus 2) and "asks the message and not the adopted amount" (Review Focus 3): a linked baht alert whose original was adopted is hidden and marked: `evidence_changed: false`, also after `unset_settlement`.
- [ ] **Step 3: Change `corrections.test.ts`**, "brings a marked duplicate onto the review list until the owner decides (%s)": after `reject` it is off the list as before; after `accept` the row is still on it with `correction: null` and `evidence_changed: true`, `needs_review` counts 1 and `proposed_corrections` 0. Its name says "until the owner decides" of the correction only. The same rule in `ledger/refresh.test.ts`, "proposes them for a marked duplicate too, whose mark stays through a read and a decision": after the accepted correction `needing()` is one more than `before`, not equal to it; all else there stays.
- [ ] **Step 4: Run them**: no evidence is written.
- [ ] **Step 5: Implement.** `classify` calls `this.rememberMarks(owner, plan.marks ?? [])` after the loop over `plan.decisions`; that method calls `rememberMessage` for an entry with a `duplicate_of` and `forgetMessage` for one without, both with `'duplicate'`. `plan.marks` has the changed entries only.
- [ ] **Step 6: Write the guide**: a marked row whose message then says something else is on the review list with `evidence_changed: true`; ask whether the two are still one payment; taking the mark off ends it.
- [ ] **Step 7: Run Verify.** All pass.
- [ ] **Step 8: Commit** `feat(bank-mcp): report a duplicate whose message changed`.

## Task 1.4: Accept changed evidence

**Files:**
- Modify in `packages/bank-mcp/`: `src/ledger/{adjustments,overrides,statement-links,statement-store,ledger-store}.ts`, `src/tools/adjust-transactions.ts`, `docs/guide/tools/{adjust_transactions,reconcile_transactions,list_transactions,classify_transactions}.md`
- Create: `src/ledger/evidence-acceptance.ts`, `src/tools/accepted-evidence.test.ts`
- Test: `src/contracts.test.ts`, `src/tools/added-transactions.test.ts` (nine operations), builders of `DecidedRow`

**Interfaces**

- Consumes: `Named`, `Evidence.accepted`, `rememberMessage` of 1.1.
- Produces:

```ts
// ledger/overrides.ts
export interface DecidedRow { /* and */ evidence_changed: boolean; message: Named }
export const MESSAGE_DECISIONS: readonly MessageDecision[]; // 'hidden', 'duplicate'
// ledger/statement-links.ts: the three checks as FACT_CHECKS had them, which now spreads them in its order
export const wrongAccount: FactCheck;
export const directionDiffers: FactCheck;
export const amountDiffers: FactCheck;
// ledger/adjustments.ts: AdjustmentValues.evidence_changed?: boolean; the element of `adjusted` gets evidence_changed?: boolean
// ledger/evidence-acceptance.ts
export type AcceptanceRefusal = [
  list: 'stale' | 'correction_pending' | 'no_change' | 'wrong_account' | 'direction_differs' | 'amount_differs',
  more: Record<string, unknown>,
];
/** The entry of the link of each accepted row, with the account of its statement, by transaction. */
export type LinkedEntries = ReadonlyMap<string, Pick<Facing, 'entry' | 'account'>>;
export class EvidenceAcceptance {
  constructor(host: StatementHost, statements: { current(owner: string, statementId: string): CurrentStatement });
  read(owner: string, adjustments: readonly Adjustment[], rows: readonly DecidedRow[]): LinkedEntries;
  refusalOf(entries: LinkedEntries, adjustment: Adjustment, row: DecidedRow): AcceptanceRefusal | undefined;
  apply(owner: string, adjustment: Adjustment, row: DecidedRow): AdjustResult['adjusted'][number];
}
// ledger/statement-store.ts: readonly acceptances: EvidenceAcceptance, beside `settlements`
```

- [ ] **Step 1: Write `accepted-evidence.test.ts`** through the tools:
  - the scenarios of Accepting changed evidence but Unlinked afterwards. In each, `everything()` before and after differs only in `ledger_transactions.revision`, `ledger_adjustments` and the two evidence tables, and `state.asked` stays as it was after the last list. "Day outside the entry" reads the day 20 December by `SECOND`; "Other card" assigns nothing: the alert starts as `x9999`, so that the link ties it to card A, and then names `x2222`;
  - the scenarios of Change after an acceptance and of Refused acceptances; for `wrong_account` a second account with a card `x3333`; "refuses in order": a stale row with a correction is `stale`, one with a correction and another amount `correction_pending`, a linked one with another direction and amount `direction_differs`; each has `link_id` only in the last three lists; a linked row that is also hidden, with a changed day, is accepted;
  - a row that is hidden and marked, both changed: one acceptance ends both;
  - what ends the review: the scenario Checked alert of Message of a hidden alert to its end, In review before to its end, and a marked row that leaves `needs_review: true`;
  - "reports the first text again after an acceptance" (Review Focus 5);
  - the scenario Evidence accepted after the page of Changed pages, and Accepted message of Links that need the owner with `corrected` and the same entry: the review has no item that needs a decision; and its counterpart: a linked and hidden row whose day moved inside the days of the pair needs a decision with `evidence_changed`, and none after the acceptance;
  - beside a `hide` and a `set_settlement` in one call: each has its own history, and a refused acceptance stores none of them.
- [ ] **Step 2: Write the others.** `contracts.test.ts`: the element of `adjusted` is exactly `{ transaction_id, revision, hidden, evidence_changed: false }`; the history entry of the scenario History of an acceptance; the details of the four new lists; `account_id`, `link_id` and `owner_confirmed` with `accept_evidence` are `invalid_argument` with their field; `correct` is refused and the enum has nine values. `added-transactions.test.ts`: "shows nine operations".
- [ ] **Step 3: Run them**: the operation is unknown.
- [ ] **Step 4: Implement** by design 5.
  - `DECIDED` selects `${EVIDENCE_CHANGED} AS evidence_changed`, `t.account_identifier AS identifier` and `${NAMED_RECORD} AS named`.
  - `read` asks `statements.current` once for each statement and only for rows with a link; `entryFactsOf` gets the arguments that `StatementSettlements.offersOf` gives it. It runs before `requireAdjustable`, beside `settlements.read`; hand both on as one object `{ offers, entries }`, so that no signature grows by a parameter.
  - The refusals of a link are the first of `[wrongAccount, directionDiffers, amountDiffers]` that holds over `{ entry, account, row }`, with `link_id`.
  - `apply` writes, when the row has decided evidence `old`: `{ ...old, account: row.card ?? row.account ?? old.account, accepted: row.message }`, and with `old.amount !== null` also amount, currency, direction and date of `row.own`; `day_from` and `day_to` stay. Then `rememberMessage` for each of `MESSAGE_DECISIONS` whose row is there.
  - `LedgerStore.refusalOf` and `adjust` each get one line for the operation, as for a settlement.
- [ ] **Step 5: Write the texts.** `DESCRIPTION` and `operation`: "accept_evidence" keeps what was decided about a row whose message changed (`evidence_changed: true`): a link, an assignment, a hiding or a duplicate mark; send it only after the owner saw what the message says now and said that the decision still holds; it changes no amount, day, account or total. `adjust_transactions.md`: the table of operations, `operation`, an example, the result with `evidence_changed`, the lists `correction_pending` (decide it with `classify_transactions` first), `wrong_account`, `direction_differs`, `amount_differs` (the message is no longer the payment of the entry: offer to `unlink`), `no_change` for this operation, and "a message naming another account or card still shows `evidence_changed: true`" with what ends it. The three other guides: where they say what ends `evidence_changed`, also `accept_evidence`; `reconcile_transactions.md` also at the reason of a comparison and of a review, where it can come from a hiding or a mark.
- [ ] **Step 6: Run Verify.** All pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): accept a changed message without undoing a decision`.

## Task 1.5: Carry an accepted message

**Files:**
- Modify in `packages/bank-mcp/src/ledger/`: `overrides.ts`, `statement-links.ts` (`laidOver`, `release`), `statement-settlements.ts` (`settle`), `statement-replacement.ts` (`Switch.move`)
- Test: `src/tools/accepted-evidence.test.ts`

**Interfaces**

- Consumes: `DecidedRow.message` of 1.4.
- Produces:

```ts
// ledger/overrides.ts
export function evidenceOf(account: string, own: OwnFacts, days: Days | null, accepted?: Named | null): Evidence; // default null
/** What was accepted about the account of a row, while its message still names it; else null. */
export function stillAccepted(row: Pick<DecidedRow, 'message' | 'override'>): Named | null;
// ledger/statement-links.ts
export function laidOver(facing: Facing, accepted?: Named | null): Override; // default: stillAccepted(facing.row)
```

- [ ] **Step 1: Write the tests** through the tools: the scenarios of Accepted message in later decisions, and Unlinked afterwards of Accepting changed evidence with an assignment, a settlement and an accepted message from before the link, which all come back; an accepted message without an identifier, the statement deleted, the message then with an unknown identifier and the row assigned to card A → `evidence_changed: false`; a moved link whose message has changed again since the acceptance takes the present message as its evidence; an accepted message from before a link outlives link and deletion; a statement deleted whose link laid nothing over an unassigned alert leaves no evidence, as today; `assign` after a `revert` starts without an accepted message; the scenarios of Taking a settlement back that name `evidence_changed`, with a hidden row whose message changed: it stays `true`.
- [ ] **Step 2: Run them**: the accepted account is reported again.
- [ ] **Step 3: Implement** by design 3.
  - `stillAccepted`: with `accepted === null`, `null`; with a `message.record`, `accepted` when the two records are equal; without one, `accepted` when the identifiers are equal and `accepted.record` is `null`.
  - `assigned` keeps an accepted message by the same rule: `accepted: stillAccepted(row)`.
  - `Switch.move` calls `laidOver(facing, stillAccepted(before))`, because `restore` has put the older evidence back into the row.
  - `settle` passes `row.override.evidence?.accepted ?? null`.
  - `release` keeps `before.override.evidence` when it has an `accepted`, else gives `replaced.evidence` back; `withoutTrace` stays around both.
- [ ] **Step 4: Run Verify.** All pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): keep an accepted message through links, moves and settlements`.

## Task 1.6: Prove the edges

**Files:**
- Test: `packages/server/src/{ledger-rollback,ledger-isolation}.test.ts`, `packages/bank-mcp/src/tools/{hidden-alerts,accepted-evidence}.test.ts`

- [ ] **Step 1: The upgrade** (`ledger-rollback.test.ts`), with a helper that makes a ledger of a LINE chat from imported messages: two alerts of one payment, of which one is marked, and a third linked to an entry of a bill. `removeSteps22And23` is not enough here: a helper `removeStep23` gives the file of the version before. Opened again: `before-step-23` exists, all rows, links, marks, history and totals are as before, and no row has `evidence_changed: true`. After a template that reads another amount from the marked one it has.
- [ ] **Step 2: The round trip**, beside "keeps a settlement while v0.2.0 uses the root": a hidden alert, a marked one and a linked one with an accepted day. All columns of both evidence tables stay while v0.2.0 uses the root, and the rows, lists and totals are as before. An older writer is played by SQL: it deletes the evidence of the linked row and inserts it without the three columns → `accepted: 0`; and it sets `duplicate_of = NULL` → `evidence_changed: false`.
- [ ] **Step 3: The guard**: on that ledger with a further alert whose message changed, `restart(false)`: the scenario Hidden alerts and accepted evidence, with the stored answer of a repeated key.
- [ ] **Step 4: The other owner** (`ledger-isolation.test.ts`): Bob's `hide`, `restore` and `accept_evidence` of an alert of Alice are `not_found`, her row and his figures stay.
- [ ] **Step 5: Keys and logs** in the two tool tests: a repeat of a `hide` and of an `accept_evidence` gives the stored answer and one history entry; the key with other arguments is refused; `process.stderr.write` as in `linked-purchases.test.ts` gets no merchant, amount, reason or evidence.
- [ ] **Step 6: Run Verify.** A failure here is a defect of an earlier task: fix it in its module, with the smallest test that shows it.
- [ ] **Step 7: Commit** `test(bank-mcp): prove hidden alerts across upgrades, owners and the guard`.

## Task 2.1: The skills

**Files:** modify `packages/bank-mcp/docs/skills/{save-statement,daily-report,record-payment}.md`, and `index.md` beside them when a row says what this changes; test `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the tests.**
  - "runs the calls that hide an alert and bring it back", on `chatLedger` with a bill that lacks the alert: the calls under "Hide an alert that is no payment" are two of `adjust_transactions`, `hide` and `restore`. After the first the comparison has no `ledger_only`, after the second it has one.
  - "runs the call that accepts a changed message": `chatLedger` gets an optional text of its message, for which this test gives one that says two days, `<x1111> PAID 120.00 THB at Shop A on 2026-06-03 now 2026-06-20`, and a template that reads the first; the alert is linked, a changed template then reads the second day, outside the entry; the call under "When a message changed" gives `evidence_changed: false` and the link stays.
  - The texts: the first section names the next bill, says that a missing entry alone is no reason, and asks; the second names `wrong_account`, `direction_differs`, `amount_differs` and `unlink`; `daily-report` names `accept_evidence`, `restore`, `hidden` and that a `correction` comes first; the report names the alerts hidden in this review; `record-payment` no longer says that a bank payment cannot be hidden.
  - `placeholders()` of that file gets values for `<alert id>` and `<alert revision>`, which the check of all skills fills in.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/server/src/skills.test.ts`: the sections are missing.
- [ ] **Step 3: Write `save-statement`** by the delta of `agent-skills` and design 8. After the list of "Compare" stands `### Hide an alert that is no payment`: show each `ledger_only` alert with day, amount and `raw_text`; it may be on the next bill, most of all near the end of the period; ask only what it was, and hide it only when the owner says that it is no payment, such as a check of the card, a code or a declined charge; the two calls with `<alert id>`, `<alert revision>`, `<reason>`, `<evidence>`, `<new key>`; compare again and say that `restore` brings it back. A payment that the owner made stays, also when no bill has it. `### When a message changed` stands under "Link": show what the message says now beside the entry; the call `accept_evidence` after a yes; on `wrong_account`, `direction_differs` or `amount_differs`, or a no, offer `unlink`; a `correction` is decided first. These parts change: "What the ledger has besides" (points to the first section), the table of "Unlink, hide or delete" (a row for an alert), "Report what is left" (each alert hidden in this review), the line on "hiding" under `amount_difference` (stays: no hiding of such a pair).
- [ ] **Step 4: Write the others.** `daily-report`: in the questions, a row with `evidence_changed: true` that is hidden or marked, with the wording of the spec scenarios; "A tie that no longer fits": when the owner says that it is still right, send `accept_evidence` with `adjust_transactions` after the one write of the report and before the final list; on a refusal offer the undoing; the order of a `correction`. `record-payment`: the sentence becomes "Hide a row of a bank message only when the owner says that it is no payment, see `line://skills/save-statement`."
- [ ] **Step 5: Run Verify.** All pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): teach the skills to hide an alert and to accept a changed message`.

## Task 2.2: The compiled server

**Files:** modify `tests/smoke/statement-reconciliation.test.ts`

- [ ] **Step 1: Write** "scenario 2: hides an alert that is no payment and brings it back" after "scenario 2: hides, assigns and pairs, and takes each of them back". It uses the alert `Juice Bar` of 23 July that the test before delivered, which no entry of the bill has. Expected: the comparison has it as `ledger_only`; after `hide` the total of `BOTH` is lower by 60.00 and one payment, `needs_review: true` and the list without a filter lack it, `hidden: true` finds it, and its item in the comparison is `prior_decision` with the reason `hidden` and no `ledger_only`; the same after a restart; after `restore` total and comparison are those of before. When that alert belongs to no card and the comparison therefore leaves it out, deliver a new one, `<x1111> PAY 60.00 THB at Juice Stand on 2026-07-24`, and add its shop to the words of `saysNothingOf`.
- [ ] **Step 2: Run Verify.** It passes at once when 1.1 to 1.5 are right; a failure is a defect of theirs.
- [ ] **Step 3: Commit** `test: hide a bank alert on the compiled server`.

## Task 2.3: Docs

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Run the greps of the Verify command**: they fail.
- [ ] **Step 2: Write.**
  - Overviews: beside "A duplicate is marked, never deleted", that an alert that is no payment is hidden with `adjust_transactions`, never deleted, and comes back into the review when its message changes; that `accept_evidence` ends a changed message whose decision holds.
  - `resources.ts`: the guide of `adjust_transactions` is about hiding and restoring "a payment or an alert that is none", and accepting a changed message.
  - `README.md`: the row of `adjust_transactions`; the list of steps with step 23 and the example `bank.db.before-step-23`; the paragraph on older versions: one before step 23 keeps a hidden alert hidden and cannot bring it back, and asks again about an accepted message.
  - `docs/ARCHITECTURE.md`: the bullet of `adjust_transactions` ("A row of a bank message cannot be hidden." goes); "Added and hidden rows" for any origin and its review; "Duplicate marks" with the remembered message; a bullet "Changed evidence" with step 23, `ledger_message_evidence` and the three columns, `EVIDENCE_CHANGED` as the one definition, `overrides.ts` as the one writer, `evidence-acceptance.ts`, what carries an accepted message, and what an older version does.
- [ ] **Step 3: Run Verify.** All pass.
- [ ] **Step 4: Commit** `docs: describe hidden alerts and accepted messages`.

## Task 3.1: A real older build

- [ ] **Step 1: Prepare** in the scratch folder of the session, never in the repository: `git archive $(git merge-base HEAD origin/main)` into a new folder, `pnpm install --frozen-lockfile` and `pnpm run build` there. This branch makes a synthetic data root with a hidden, a marked and a linked alert, the last with an accepted day; it is copied, and only the copies are opened from here on, by one server at a time.
- [ ] **Step 2: Rehearse** with the old build and `BANK_RECONCILIATION_WRITES=off`: list the rows, hidden ones too, and the totals; take the mark off with `classify_transactions`. Open the copy again with this branch and read the rows, `ledger_status` and the totals.
- [ ] **Step 3: Write** the section `### Older build` of `handoff.md` with the old commit and the three lines that the task names. Expected: hidden stays hidden and out of totals; the unmarked row counts and has `evidence_changed: false`; the accepted one is reported by the old build at most as `evidence_changed: true`. When something else differs from design, Risks, the old behaviour is a finding: decide it by `openspec/decision-policy.md` before going on.
- [ ] **Step 4: Run Verify** and commit `docs: record the rehearsal with an older build`.

## Task 3.2: Gate

- [ ] **Step 1: Bring `handoff.md` up to date** by `openspec/templates/handoff.md`, with the commands that ran and their results. It names `./verify task-end` as run on the commit after it, with its result in the pull request.
- [ ] **Step 2: Commit** it with the ticked tasks as `docs: hand off hidden alerts and accepted messages`.
- [ ] **Step 3: Run Verify** on the clean checkout, with a shell timeout of at least 320 s. When something fails, fix it in a commit of its own and run it again.
