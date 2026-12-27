## Context

`compare` says for each entry of a saved statement what the ledger has for it, reads `ledger_statement_matches`, and nothing writes that table. This change is the first writer.
The decisions and constraints are in `brainstorm.md`; this file adds the contracts. Paths are under `packages/bank-mcp/src` unless said otherwise.

What is there and is used as it is:

- `StatementComparison.requireCurrent(owner, statementId, token)` compares again and throws `conflict` with `details.reason: "stale_comparison"`. Inside `write()` it runs as a part of that database transaction.
- `LedgerStore.write(owner, keys, work)` returns the stored answer of a repeated key, else runs `work` and stores its answer, in one database transaction.
- `ACCOUNT_JOIN` (`ledger/filter-sql.ts`) lets `direct_account` win over the identifier.
- `replaceFacts`, `loggedValues`, `valueLate`, `ratesToAsk`, `checkedRecords`, `crossCheck` read and write `date` and `occurred_at`. They are not changed: those two columns stay what the message, or the owner's addition, says.

Words: the **own** date and time are `t.date` and `t.occurred_at`. The **shown** ones are those of the override when there is one, else the own ones.

## Goals / Non-Goals

**Goals:** links and unlinks that are one-to-one, atomic and exactly reversible; a purchase date and an account beside the facts; changed evidence that is seen; assignment and revert; readable with the writes turned off.

**Non-Goals:** additions from a statement, refund pairs, replacing versions, overlap review, settlements, hiding LINE rows, investigation, closure. No change to how `compare` pairs.

## Decisions

### Schema step 17

```sql
ALTER TABLE ledger_transactions ADD COLUMN purchase_date TEXT NULL;
ALTER TABLE ledger_transactions ADD COLUMN purchase_at INTEGER NULL CHECK (purchase_at IS NULL OR purchase_date IS NOT NULL);
ALTER TABLE ledger_statement_matches ADD COLUMN link_id TEXT NULL;
ALTER TABLE ledger_statement_matches ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ledger_statement_matches ADD COLUMN replaced TEXT NULL;
CREATE UNIQUE INDEX ledger_statement_matches_link ON ledger_statement_matches (link_id);
CREATE TABLE ledger_decided_evidence (
  transaction_id TEXT PRIMARY KEY REFERENCES ledger_transactions(id),
  owner TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES ledger_accounts(id),
  amount INTEGER NULL,
  currency TEXT NULL,
  direction TEXT NULL,
  date TEXT NULL,
  day_from TEXT NULL,
  day_to TEXT NULL,
  CHECK ((amount IS NULL) = (date IS NULL) AND (amount IS NULL) = (currency IS NULL) AND (amount IS NULL) = (direction IS NULL)),
  CHECK ((day_from IS NULL) = (day_to IS NULL))
);
```

- `purchase_date`, `purchase_at`: the override. `purchase_at` is `NULL` for a day without a time.
- `link_id`: a UUID, given at the first link of a pairing and kept. `revision` rises with each link and unlink; a new pairing starts at 1. `state` is `active` or `rejected`.
- `replaced`: for an active link, JSON of an `Override` (below): what the transaction had before. `NULL` when rejected. It holds no text of the bill.
- `ledger_decided_evidence`: one row for each transaction with an active link or an override. `account` is the id of the card, or of the account itself, that it had once the decision was made. The other columns are the own facts at the link and the days of a pair of the entry (`pairDays`); they are `NULL` for a transaction that was only assigned. The days are kept here because the entry may be deleted.

The table's `owner` keeps the rule that every `ledger_` table has one. **A link is an active row with a `link_id`.** Existing tests write active rows by SQL without one; no release did. For the comparison such a row counts as before, with `link: null`; `active`, `release`, the number of links, the deletion token and `statement_links` leave it out, so that its deletion still changes no transaction.

### Shown date and changed evidence in SQL (`ledger/filter-sql.ts`)

```ts
export const SHOWN_DATE = 'COALESCE(t.purchase_date, t.date)';
export const SHOWN_AT = 'CASE WHEN t.purchase_date IS NULL THEN t.occurred_at ELSE t.purchase_at END';
const NAMED_RECORD = '(SELECT i.id FROM ledger_accounts i WHERE i.source = t.source AND i.identifier = t.account_identifier)';
export const EVIDENCE_CHANGED = `EXISTS (SELECT 1 FROM ledger_decided_evidence e WHERE e.transaction_id = t.id AND (
  COALESCE(${NAMED_RECORD} <> e.account, 0)
  OR (e.amount IS NOT NULL AND (
    COALESCE(t.direct_account, ${NAMED_RECORD}) IS NOT e.account
    OR t.amount <> e.amount OR t.currency <> e.currency OR t.direction <> e.direction
    OR (t.date <> e.date AND NOT COALESCE(t.date BETWEEN e.day_from AND e.day_to, 0))))))`;
export const HAS_OVERRIDE = `(t.purchase_date IS NOT NULL OR (t.origin = 'line' AND t.direct_account IS NOT NULL))`;
```

`ACCOUNT_JOIN` uses `NAMED_RECORD` for its lookup, so there is one definition.

These use the shown date and time in place of the own ones: `NEEDS_REVIEW` (review start), `DAY_VALUE`, the period conditions of `filterConditions`, `firstDay`, the select list and the order of `listTransactions`, and `ROWS` of the comparison.
`NEEDS_REVIEW` also gets `OR ${EVIDENCE_CHANGED}` beside `HAS_CORRECTION`: whatever the date and the state, never for a hidden row.

These keep the own ones: everything named under Context, `pendingCorrections` (the list also selects `t.date AS own_date, t.occurred_at AS own_at`, and `old_values` takes these), and the change log.
`fingerprint` in `ledger/acknowledge.ts` takes the shown date with the row and also `evidence_changed`, so that a page is stale when its message no longer fits.
Rates belong to the own day, so an override changes no base amount and no unlink has to change one back.

In `ROWS`, a pending correction does not move a shown date that an override fixes: `next_date` is `COALESCE(t.purchase_date, c.date)`, and the search uses `SHOWN_DATE BETWEEN … OR COALESCE(t.purchase_date, c.date) BETWEEN …`.

### Overrides (new `ledger/overrides.ts`)

Everything that writes the override columns and the evidence is here; no other module does.

```ts
export interface Evidence {
  account: string;
  amount: number | null; currency: string | null; direction: 'in' | 'out' | null; date: string | null;
  day_from: string | null; day_to: string | null;
}
/** What lies over the facts of a transaction. */
export interface Override { purchase_date: string | null; purchase_at: number | null; direct_account: string | null; evidence: Evidence | null }

/** A transaction as links and adjustments see it. */
export interface DecidedRow {
  id: string; source: number; origin: 'line' | 'manual' | 'statement'; revision: number;
  hidden: boolean; duplicate_of: string | null; correction: boolean;   // a pending one
  own: { amount: number; currency: string; direction: 'in' | 'out'; date: string; occurred_at: number | null };
  shown: { date: string; occurred_at: number | null };
  account: string | null; card: string | null;                          // as ACCOUNT_JOIN gives them
  override: Override;
  link: { link_id: string; revision: number; entry_id: string; statement_id: string } | null;  // the active one
}
export function readDecided(prepared: Prepared, owner: string, id: string): DecidedRow | undefined;
export function writeOverride(prepared: Prepared, owner: string, id: string, override: Override): void;
/** For the history and the answers. */
export function shownValues(row: DecidedRow): { date: string; occurred_at: number | null; account_id: string | null; card_id: string | null };
```

`Prepared` is `(sql: string) => Database.Statement`. `writeOverride` sets all three columns and replaces or deletes the evidence row; it does not touch `revision`.

### History and revision

`LedgerStore` gets one private method that raises `revision` by one and inserts a row into `ledger_adjustments`; `hide`, `restore` and all new operations use it. `StatementHost` offers it:

```ts
adjusted(owner: string, id: string, record: { operation: string; actor: 'owner' | 'agent'; reason: string; evidence: string; old_values: object; new_values: object }): number; // the new revision
```

`requireWrites` of the host takes the name of what is refused, as `requireReconciliationWrites` does; the present callers pass `Saving and deleting statements`, the new ones `Linking and unlinking statement entries`.

| Operation | Actor | `reason` | `evidence` | Values |
|---|---|---|---|---|
| `link`, certain pair | `agent` | `The comparison gives this as the only pair that fits.` | `Statement entry <entry_id>` | `linked` and `shownValues` |
| `link`, confirmed | `owner` | the owner's | `Statement entry <entry_id>` | the same |
| `unlink` | `owner` | the owner's | `Link <link_id>` | the same |
| `statement_deleted` | `owner` | `The statement was deleted.` | `Link <link_id>` | the same, `linked` true → false |
| `assign`, `revert` | `owner` | the owner's | the owner's | `shownValues` |

`AdjustmentRecord.old_values` and `new_values` become a partial record of `hidden`, `linked`, `date`, `occurred_at`, `account_id` and `card_id`. `hide` and `restore` still write `hidden` only.

### Links (new `ledger/statement-links.ts`)

`class StatementLinks`, made by `StatementStore` as `links`, as `comparison` is.

```ts
export interface LinkPair { entry_id: string; transaction_id: string; owner_confirmed: boolean; reason: string | null }
export interface Target { statementId: string; token: string }
link(owner: string, target: Target, pairs: readonly LinkPair[], keys: WriteKeys): LinkAnswer;
unlink(owner: string, target: Target, link: { link_id: string; expected_revision: number; reason: string }, keys: WriteKeys): UnlinkAnswer;
/** The active links of a statement, by id. */
active(owner: string, statementId: string): Array<{ link_id: string; revision: number; transaction_id: string; replaced: Override }>;
/** Called by the deletion of a statement before its matches go. */
release(owner: string, statementId: string): void;
```

**`link`** runs in `host.write` in this order; the first that fails ends the call and nothing is stored:

1. `requireWrites`, then `requireCurrent` (`setup_required`, `not_found` for the statement, `stale_comparison`).
2. A draft or an overlap: `conflict` with `details: { reason: "blocked", blocked_by: [...] }`, from `CurrentStatement.blocked`.
3. Each `entry_id` is an entry of the current version, and each `transaction_id` a transaction of the owner, else `not_found` with `details.field` `links[<i>].entry_id` or `links[<i>].transaction_id`. The sent id is not repeated.
4. Every pair is checked on the state before the call. Those that do not fit: `conflict` with `details.refused`, a list of `{ field: "links[<i>]", entry_id, transaction_id, reason, … }`, each with the first reason that holds:

| `reason` | Holds when | More |
|---|---|---|
| `entry_linked` | the entry has an active link | `link_id` |
| `transaction_linked` | the transaction has one, of any statement | `link_id`, `statement_id` |
| `wrong_source` | its source is not that of the statement's account | |
| `wrong_account` | `relationOf(row, card of the section, account)` is `null`: another account or another card | |
| `hidden`, `marked_duplicate`, `correction_pending` | it is so | `duplicate_of` for the second |
| `direction_differs` | not the direction of the entry | |
| `amount_differs` | the same currency as the entry's original amount (billed when none is printed) and another amount, by the own facts | |
| `not_compared` | no item of the comparison names it | |
| `not_certain` | `owner_confirmed` is false, and the item of the entry has not `automatic_action` `link`, allowed, with this transaction as its only one | `result`, `reasons`, `blocked_by` |

5. Each pair is written: the override, the match row, the history. The answer comes from the rows as they are then.

`relationOf` of `ledger/statement-match.ts` is exported, and so is the function of `ledger/statement-comparison.ts` that gives the `EntryFacts` of a current statement (`entriesOf` with its context), so that a link reads an entry exactly as the comparison does.

**What a link lays over the transaction:**

- *Date.* When the entry has a complete `transaction_date`, always:

| Printed | `purchase_date` | `purchase_at` |
|---|---|---|
| day and `HH:MM:SS` | the day | that instant in the timezone of the source |
| day and `HH:MM` | the day | the shown instant when it lies in that minute, else the printed one |
| day only, equal to the shown date | the day | the shown instant, which may be none |
| day only, not the shown date but the own one | the day | the own instant, which may be none |
| day only, another one | the day | `NULL` |

  Without a complete `transaction_date` the date override stays as it is. The posting date is never read.
- *Account.* When `origin` is `line` and `account` is `null`: the card of the section, or the statement's account for a section without a card. Else `direct_account` stays.
- *Evidence.* `account`: the id that the transaction has after this; the own facts; `pairDays(entry)` or two `NULL`.

The match row is inserted, or the row of a rejected pairing of the same two is set to `active`: `link_id` kept (given when it has none), `revision` + 1, `replaced` the `Override` from before, `updated_at` now.

Answer: `{ statement_id, linked: [{ entry_id, transaction_id, link_id, link_revision, revision, date, occurred_at, account_id, card_id }] }` in the order of the call; `revision` is that of the transaction.

**`unlink`** runs in `host.write`: `requireWrites`, `requireCurrent`, then the match with this `link_id` whose entry belongs to the statement, else `not_found` with `details.field: "link_id"`.
When it is not active or has another revision: `conflict` with `details: { reason: "stale_link", current_revision, active }`. Drafts, overlaps and gaps do not matter.
It writes back `replaced` as a whole, sets the row to `rejected` with `revision` + 1 and `replaced` `NULL`, and keeps the history. Since `assign` and `revert` are refused while a link is active, nothing but the link has changed the override since.
Answer: `{ statement_id, link_id, link_revision, entry_id, transaction_id, revision, date, occurred_at, account_id, card_id }`.

**`release`**, for each active link: the override stays. The evidence stays too, unless the link laid nothing over the transaction: its entry has no complete `transaction_date`, and `direct_account` is that of `replaced`. Then the evidence from `replaced` comes back, or none. One history entry `statement_deleted` with the new revision. Rejected rows go with the others.

### Deleting a statement (`ledger/statement-store.ts`)

`planDeletion`: `would_delete` gets `links`, the number of active ones. With at least one, `warnings` gets a third: that the linked transactions keep the purchase date and account of the bill, and that `revert` of `adjust_transactions` takes them away.
`deletionToken` also covers the `link_id` and `revision` of the active links, so a link or unlink between the two calls is `stale_token`. `delete` calls `release` before `remove`, and its answer has `links` too.

### Assign and revert (`ledger/adjustments.ts`, `ledger/ledger-store.ts`)

An entry of `adjustments` may have `account_id` or `card_id`: `assign` needs exactly one, any other operation refuses both, all `invalid_argument` with the place. An id that the owner does not have, or of the other kind, is refused as elsewhere, without the id.

Refusals stay lists in `details`, each entry in the first list that fits, checked on the state before the call:

| Operation | Order |
|---|---|
| `hide`, `restore` | `not_added`, `stale`, `no_change`, `pointed_to`, as now |
| `assign` | `not_line` (an added row), `stale`, `linked` (`link_id`, `statement_id`), `has_account` (`account_id`, `card_id`), `wrong_source` |
| `revert` | `stale`, `linked`, `no_change` (nothing lies over it; without `hidden`) |

- `assign` sets `direct_account`, and the evidence to this account: a row that is there keeps its other columns, a new one has `NULL` there.
- `revert` sets `purchase_date` and `purchase_at` to `NULL`, on a LINE row `direct_account` too, and deletes the evidence.

`adjusted[]` keeps `transaction_id`, `revision` and `hidden`; for the two new operations it also has `date`, `occurred_at`, `account_id` and `card_id`. The checks and writes of the two operations live beside the override in `ledger/overrides.ts`; `adjustTransactions` only sends each entry to its operation.

### Comparison

- New code `evidence_changed` in `CODES`, after `near_cutoff`, which blocks `link` when the transaction of a pair has changed evidence. This happens when a bill was deleted, its message changed, and the bill is saved again: the pair fits by the date that the bill left, but the owner has not seen the new message. So only a confirmed link can end that review.
- `RowFacts` and `ComparisonRow` get `evidence_changed`; `compare` answers it with each transaction, beside `duplicate_of`. The reasons of a linked entry are `linked`, then `evidence_changed` and `correction_pending` when they hold. The result stays `prior_decision`.
- `ComparisonItem` gets `link: { link_id, revision } | null`, set for an entry with an active link. It is part of the token.
- A rejected pairing is handled as now, and `automatic_action` keeps its codes. The texts no longer say that nothing carries out `link`; they still say so of `add`.

### Tools

`reconcile_transactions` gets the actions `link` and `unlink`, between `compare` and `list`:

| Action | Required | Allowed too |
|---|---|---|
| `link` | `statement_id`, `comparison_token`, `links`, `idempotency_key` | |
| `unlink` | `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason`, `idempotency_key` | |

`links` is a list of 1 to 500 objects with `entry_id`, `transaction_id` and optionally `owner_confirmed` and `reason`; no entry and no transaction twice; unknown fields refused. `reason` is required with `owner_confirmed: true` and refused without it. Both reasons follow the rule of `parseProof` in `ledger/adjustments.ts` (1 to 500 characters, no full card number), which is exported. All in the handler, as `invalid_argument` with the path.

`link` in the tool: the arguments, then `ledger.replayed(owner, keys)`, then `requireReconciliationWrites`, then `refresher.refresh` of the statement's source, then `links.link`. A failed fetch does not end the call: it is stored with the source, the token no longer matches, and the answer is `stale_comparison`. `unlink` fetches nothing.

`list_transactions` and every other answer with rows (`tools/transaction-row.ts`):

- `date`, `occurred_at`: the shown ones.
- `statement_links`: `[]` or one `{ link_id, revision, statement_id, statement_date, entry_id, linked_at }`, read for the rows of a page in one query, as `adjustmentsOf` does.
- `evidence_changed`: boolean.
- `overrides`: `{ purchase: { date, occurred_at } | null, assigned: boolean }`. `purchase` has the own values, and is `null` without a date override. `assigned` is true for a LINE row with a `direct_account`.

Filter fields (`ledger/filter.ts`): booleans `has_statement_link`, `evidence_changed`, `has_override`; `statements`, a list of statement ids, any of which matches by an active link. An id that the owner does not have is `not_found` with `details.field: "filter.statements"`, as for `accounts`.

### Guides, skill and docs

- `docs/guide/tools/reconcile_transactions.md`: both actions with arguments, what a link changes, refusals, one JSON example each; no sentence that nothing links. `adjust_transactions.md`, `list_transactions.md`; both overviews.
- `docs/skills/save-statement.md`: a section "Link" after "Compare": link all allowed pairs in one call without asking; ask about the others and link them with `owner_confirmed`; compare again; how to take a link back; never add. One executable call each of `link` and `unlink`. `packages/server/src/skills.test.ts` takes values for their placeholders from a comparison of a statement with a matching payment.
- `docs/skills/daily-report.md`: a row with `evidence_changed` gets a question of its own, since neither an answer nor a page token ends that state: show the row and what its message says (`overrides.purchase`, `correction`, the message text), and after a no lead to `unlink` or `revert`, after the report's one write and before its final list, since both make a page token stale. When the owner says that the tie is right, the agent changes nothing: undoing a tie to make it again would often be refused at the second step (`amount_differs`, `wrong_account`, `has_account`) and leave the row without it. The row then stays on the list until its message fits; no action accepts the new message in place, which the task does not ask for.
- `docs/guide/tools/ledger_status.md`: the list with `needs_review: true` and `state: "checked"` also has rows with changed evidence, so the count of proposed corrections is that of the rows with a `correction`. `docs/guide/tools/classify_transactions.md`: what ends a review of changed evidence.
- The descriptions of `tools/list-transactions.ts`, `tools/adjust-transactions.ts` and `resources.ts`, where they say that no statement is reconciled or name only hiding and restoring.
- `README.md`, `docs/ARCHITECTURE.md` (both tools, the guarded writes, modules, step 17, own and shown date, evidence) and the Purpose of `openspec/specs/expense-ledger/spec.md`.

### Tests

`tools/linked-purchases.test.ts` has `describe` blocks "linked purchase scenario 1" to "4", one for each criterion, through the MCP client with the fake port that `tools/compare-statements.test.ts` uses. The shared setup of the two moves to `tools/statement-test-support.ts` without changing an expectation.
`ledger/overrides.test.ts` covers the table of dates and the SQL of changed evidence. The step, table, action, filter and field lists of the existing tests grow. Three entries change, because this change makes them valid: the operation `revert` among the refused ones in `tools/added-transactions.test.ts` becomes `set_settlement`; in `tools/reconcile-transactions.test.ts` the action `link` goes from the unknown ones (`replace` stays), and the row `{ action: 'link' }` of the refused arguments names `replace` instead.

## Risks / Trade-offs

- [A reader of the day is forgotten and shows the own date] → one pair of constants; a test lists, orders, filters, groups and compares a transaction whose shown day is in another month than its own.
- [The own date stops being "the date" for a future writer] → the comment of step 17, `docs/ARCHITECTURE.md` and the names `SHOWN_*` say which is which.
- [`EVIDENCE_CHANGED` runs for every row of a review query] → it starts at the primary key of a small table and ends there for a transaction without a row; the existing speed test of a comparison stays.
- [A purchase moves to another month, so a total that the owner saw changes] → that is the purpose; the history has the old and new day, and the guide says so.
- [The rate stays that of the message's day] → stated in the guide; M2 brings the bank's own value.
- [The text of the bill gets into the history through the owner's reason] → the guide and the skill say that a reason is not a copy of the bill; the texts that the server writes hold ids only.

## Migration Plan

Step 17 is applied when the ledger opens, after the copy `bank.db.before-step-17`. It adds columns, one index and an empty table; no row changes.

Rollback: `BANK_RECONCILIATION_WRITES=off` refuses `link`, `unlink`, `assign` and `revert` and leaves everything readable. An older version opens the file: its lists show the own date and no link, its `compare` still names a link, and its deletion of a statement removes links without a history entry; no linked statement should be deleted then.

## Open Questions

None.
