## Context

`brainstorm.md` holds the choices with their reasons, the constraints with their sources and the rejected alternatives. This file fixes
the contracts and says where each part goes. Paths are under `packages/bank-mcp/src` unless they start with another folder.

Today every row of `ledger_transactions` comes from a message through `insertTransaction`, its account is found by `ACCOUNT_JOIN` over
the captured identifier, and visibility is decided by constants of `ledger/filter-sql.ts` (`OPEN_UNMARKED`, `NEEDS_REVIEW`,
`COUNTS_IN_TOTALS`, `LEFT_OUT_REASON`) and by the default for marked duplicates in `filterConditions`.

## Goals / Non-Goals

**Goals:**
- The contract "added transaction": origin, direct account or card id, revision, effective facts, hidden flag, actor history.
- One rule for what a hidden row is left out of, in one file.
- Two writes that a later task can call in a database transaction of its own, since it commits an added purchase together with its match.

**Non-Goals:**
- Statements, links, settlements, `revert`, and any adjustment of a LINE transaction.
- An editor for added rows: a wrong one is hidden and added again.
- Finding the bank message of an added payment. That is the comparison of a later task; until then the skill says what to do.

## Decisions

### Schema step 14

```sql
ALTER TABLE ledger_transactions ADD COLUMN origin TEXT NOT NULL DEFAULT 'line' CHECK (origin IN ('line', 'manual', 'statement'));
ALTER TABLE ledger_transactions ADD COLUMN direct_account TEXT NULL REFERENCES ledger_accounts(id);
ALTER TABLE ledger_transactions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ledger_transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
CREATE TABLE ledger_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
  operation TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence TEXT NOT NULL,
  at INTEGER NOT NULL,
  revision INTEGER NOT NULL,        -- of the transaction after it
  old_values TEXT NOT NULL,         -- JSON with the values that it changed
  new_values TEXT NOT NULL
);
CREATE INDEX ledger_adjustments_transaction ON ledger_adjustments (transaction_id);
```

`direct_account` holds the id of a card or of an account, like `a` in `ACCOUNT_JOIN`. `operation` and `actor` have no CHECK, because later
tasks add values and SQLite cannot change a CHECK without rebuilding the table. `statement` is in the CHECK of `origin` for the same
reason: the RFC fixes the three values. For a hide the values are `{"hidden":false}` and `{"hidden":true}`; a later operation puts its own
fields there.

### Copy before a step

New file `ledger/backup.ts`: `copyBeforeSteps(db, dbPath, steps): string | null`. It returns `null` for `:memory:`, for a database without
`ledger_schema_steps` or without a row in it, and when no step is above the highest recorded one. Otherwise:

1. The name is the first free one of `<dbPath>.before-step-<n>`, `<dbPath>.before-step-<n>.2`, `.3` and so on; `n` is the first pending step.
2. Remove a left `<dbPath>.before-step.tmp`, create it empty with the mode of `dbPath` (`openSync` with `wx` and the mode, then `fchmodSync`, since the umask narrows the first), run `VACUUM INTO` that name, and rename it to the free name. So the copy is never readable by more people than the ledger.
3. Return the name.

The `LedgerStore` constructor calls it after the pragmas and before `applySchemaSteps`. An error of the copy removes the temporary file, closes the
connection and leaves the constructor, so the server does not start. An error of the steps removes the copy that this start made and nothing
else; the ledger is as before, because the steps run in one transaction. A process that is killed between the two leaves one copy, and the next
start makes another one.

`VACUUM INTO` runs outside a transaction and holds a read lock, so it is a consistent copy. One server at a time uses a data root (`AGENTS.md`).
The constructor logs nothing: the file is there to be seen, and `README.md` describes it.

### Account of a row

```sql
LEFT JOIN ledger_accounts a ON a.id = COALESCE(t.direct_account,
  (SELECT i.id FROM ledger_accounts i WHERE i.source = t.source AND i.identifier = t.account_identifier))
LEFT JOIN ledger_accounts p ON p.id = a.parent
```

replaces the two lines of `ACCOUNT_JOIN`. The inner select uses the unique index on `(source, identifier)`. A LINE row has no
`direct_account`, so it is matched as before; an added row is never matched by an identifier, also when another record of the source has one.

### Revision

A row starts at 1. `replaceFacts`, `valueLate` and the adjustments set `revision = revision + 1`. `replaceFacts` runs for a reread that changed
something and for an accepted correction, so the reversal mark is covered. Classification, tags, comments and duplicate marks do not touch
it. The revision is shown for every row, LINE ones too, because later tasks check LINE rows by it.

### Adding

`ledger/additions.ts` has the argument schema, `parseAdditions(value): AddedTransaction[]` and `exactAmount(text, digits): number | null`.

```ts
interface AddedTransaction {
  account_id: string;
  card_id: string | null;
  date: string;               // YYYY-MM-DD
  time: string | null;        // HH:MM or HH:MM:SS
  description: string;        // 1 to 200 characters, white space as in a captured merchant
  direction: 'in' | 'out';
  amount: number;             // minor units, above zero
  currency: string;           // ISO 4217
}
```

`exactAmount` accepts `^\d+(\.\d+)?$` with at most `digits` digits after the point, and a result above zero and not above
`Number.MAX_SAFE_INTEGER`. It never rounds. An unknown field of an entry is `invalid_argument` with the field `transactions[<i>].<name>`, and so
is every other fault of an entry. A description with a full card number is refused here too (`holdsCardNumber`). Parsing needs no store.

The call:

1. The handler parses the arguments. `idempotency_key` is required.
2. `store.replayed(owner, keys)`: a stored answer is returned, and nothing is asked for.
3. `store.planAdditions(owner, rows)`: the guard, then the settings, then for each row the account, the card and the date limits. It
   returns the facts of each row with the number of its source and its direct account. It writes nothing.
4. `refresher.withRates(owner, keys, write)`: asks for the rates of the rows that are not in the base currency, then calls `write(rates)` at once.
   It is tracked like a refresh, so a stopping server cuts the lookups short, waits for the write and only then closes the store. It uses `store.ratesToAsk`
   with no sources, so a stored rate and one asked for in the last 30 minutes are not asked for again.
5. `store.addTransactions(owner, rows, rates, keys)`: inside `write`, plans again, because the ledger may have changed since step 3, stores the rates,
   and inserts each row in the order of the call. It returns the rows as `listTransactions` reads them.

Each insert takes the next `seq`, `origin = 'manual'`, `direct_account`, no identifier, no balance, and the state, merchant and category that `MerchantRules.classify` gives for the description. The value is `valueOf(facts, null, base, storedRate)`. It writes one `new` entry to the change log
and one trace entry set by `auto`, as `insertTransaction` does. The common part of both moves to one private method `storeTransaction`, so there is one
`INSERT`. No row of `ledger_messages` is written.

`time` is a wall clock in the timezone of the account's source. `dates.ts` exports `instantAt(timezone, day, time)` over the private `instantOf`. A date before
2000-01-01, or after tomorrow in that timezone, is `invalid_argument`.

An unknown `account_id` or `card_id`, another owner's included, is `not_found` with `details.field` and `details.value`, through `requireAccount`; a card given as `account_id` is `invalid_argument` with a message that names `card_id`. A card of
another account is `invalid_argument` on `card_id`. LINE and standalone accounts are treated alike.

### Adjusting

`ledger/adjustments.ts` has the argument schema, `parseAdjustments` and the types.

```ts
interface Adjustment { transaction_id: string; expected_revision: number; operation: 'hide' | 'restore'; reason: string; evidence: string }
interface AdjustmentRecord { operation: string; actor: string; reason: string; evidence: string; at: number; revision: number; old_values: { hidden: boolean }; new_values: { hidden: boolean } }
```

`reason` and `evidence` are texts of 1 to 500 characters without outer white space and without a full card number. A transaction named twice
is `invalid_argument`. `store.adjustTransactions(owner, adjustments, keys)` runs in `write`: guard, settings, then every entry is checked on the state before the
call, and only then is one written. An unknown transaction is `not_found`. The rest is one `conflict` with these lists in `details`, each entry with
its `field` and `transaction_id`, and only the lists that have entries:

| List | Why | Also in the entry |
| --- | --- | --- |
| `stale` | `expected_revision` is not the current one | `current_revision` |
| `not_added` | the origin is `line` | |
| `no_change` | hidden already, or not hidden | `hidden` |
| `pointed_to` | a hide of a transaction that others are marked as duplicates of | `duplicates`, their ids |

An entry is put into the first list that fits, in the order `not_added`, `stale`, `no_change`, `pointed_to`. The `action` tells the agent to read the rows again and to show the owner what differs.

The answers of `planMarks` get one more list, `hidden`: entries whose `duplicate_of` is hidden. It is answered in the same `conflict` beside `marked` and `pointed_to`, and only when it has entries.

### Visibility

In `ledger/filter-sql.ts`, with `HIDDEN = 't.hidden = 1'`:

- `OPEN_UNMARKED` becomes `OPEN_SHOWN`: open, not marked, not hidden. `ledger_status` and the `open` of `classify_transactions` use it.
- `NEEDS_REVIEW` is false for a hidden row, also with a pending correction, which only M3 can bring about.
- `COUNTS_IN_TOTALS` is false for a hidden row. `LEFT_OUT_REASON` answers `hidden` first, and `LEFT_OUT_REASONS` starts with it.
- `filterConditions` hands both defaults to a new function `visibilityConditions(filter, named)`:

| Filter | Marked duplicates | Hidden rows |
| --- | --- | --- |
| neither field | left out, but with `needs_review: true` or ids as today | left out, unless ids name them |
| `hidden: true` | included, unless `marked_duplicate` says otherwise | only these |
| `hidden: false` | as today | left out, also when named by id |
| `marked_duplicate: true` | only these | left out, unless ids name them or `hidden: true` |

So every query without the new field and without ids gives what it gave before for LINE rows. Tagging by filter, figures, the summary and the page token use
the same function. A hide of an `auto` row on a page that the owner saw makes the token of that page stale, because the row is no longer on it.

`proposed_corrections` of `ledger_status` counts only rows that are not hidden, so that it stays the number of rows of the list.

The refusal to delete a tag in use names a third call, with `hidden: true`, since a hidden row can carry the tag.

`changed_since` matches a change-log entry or an adjustment at or after the day.

### Rows

`list_transactions` adds to each row `origin`, `revision`, `statement_links` (always `[]`), `hidden`, and with `include_adjustment_history: true`
`adjustment_history`, oldest first, with the fields of `AdjustmentRecord`. Like `include_changes`, it is no part of the query of a cursor. `settlement` of the RFC's read model comes with M2. `toRow` moves to `tools/transaction-row.ts`, because two tools use it.

```text
add_transactions    -> { base_currency, unvalued, transactions: [row, ...] }
adjust_transactions -> { adjusted: [{ transaction_id, revision, hidden }, ...] }
```

Both in the order of the call. `add_transactions` goes through `transactionsResult`, the helper that builds `unvalued` for every tool that returns transactions; its totals are made from
the returned rows by `unvaluedOf(rows)` in `tools/transaction-row.ts`, so a replayed answer has them too. The stored answer of its key keeps the rows as the store gave them, and the tool formats them on each reply. `adjust_transactions`
returns no row: a row can hold the owner's comment, and the spec "Refused comments" forbids a comment in the record of a key. The list has the row and its history.

### Guard

`requireReconciliationWrites(what = 'New writes for accounts without LINE')` puts `what` at the start of its message; both new tools pass `'Adding and adjusting transactions'`.
Code, action and `details` stay. It is called first inside `planAdditions` and `adjustTransactions`, after the replay. Classification, tags, comments and marks of added rows are writes that existed before, so they go on.

### Tools, guides and skill

`tools/add-transactions.ts` and `tools/adjust-transactions.ts` follow `classify-transactions.ts`: `z.looseObject`, `runTool`, checks in the handler, `requestHash`. Neither fetches from
LINE. Their schemas name only what works: no saved entry id, and `operation` has two values. Both get a guide under `packages/bank-mcp/docs/guide/tools/` and a place in `TOOL_GUIDES`.

The skill `record-payment` has this order: read the two guides; look for the payment by its day and amount, hidden rows and other accounts included; ask only for what is
missing, never guess an amount, a day or an account; `add_transactions` with a new key per owner request; show the row, and settle its category by id as `daily-report` and
`identify-merchant` say, also when it is older than the review start; undo by `adjust_transactions` with the revision that the list shows. When a bank message for an added payment arrives later, it tells the agent to show both and, if the owner
says that they are the same payment, to give the bank row the category and comment that only the added one has and then to hide the added one. `daily-report` leads to it for such a pair, instead of `duplicates`: an added row that others are marked as duplicates of cannot be hidden.
`daily-report` ends "A payment is missing" with the way to `record-payment`, for a payment that no message has, and explains a total that moved by a hidden or restored row: its call
with `changed_since` also asks for `include_adjustment_history`, which shows a restored row, and a second one with `hidden: true` finds the rows hidden since then, which the first leaves out.

### Tests

- New `tools/added-transactions.test.ts`, on a file database with the real tools: "added transaction scenario 1" to "4" of the task. Scenario 1 opens a ledger with 13 steps written by SQL, with a comment, a category, a mark and a rate, and compares rows, figures and trace with those that the store of the 13 steps gives by SQL.
- `ledger/backup.test.ts`: a copy with the old rows, no copy for a new or current ledger, a second copy beside the first, a failed step, a folder that cannot be written.
- `contracts.test.ts`: the contract "added transaction", the two writes in the guard list, the new columns and the filter field `hidden`.
- `ledger-store.test.ts`: the lists of steps grow by 14; a case for a ledger at step 13.
- `packages/server`: skills, composition, two owners, the rollback guard and the restart with a copy in the folder. The smoke test adds, hides and reads with the writes off on the compiled server.

## Risks / Trade-offs

- [An older version counts hidden rows and shows added rows without an account] → `README.md`: turn the writes off instead, and which copy to put back when an older version is needed; what was written since is lost with it.
- [The copy doubles the disk use of the ledger, and holds the same private data] → one copy per upgrade that has a step, with the mode of the original; `README.md` says when to delete it.
- [A big ledger starts later once, because of the copy] → it is one sequential write of a file that holds one person's bank messages.
- [The same payment is added twice, after 24 hours or under another key] → the skill looks first; both rows are listed, and one can be hidden. The server does not refuse it, since equal payments are real.
- [A LINE message for an added payment arrives later and both count] → the skill shows both and hides the added one. The comparison of m1/4 finds these.
- [`revision` rises by a late valuation between a list and a hide] → the `conflict` has the current revision, and a list values before it answers, so a second try succeeds.
- [The lookups make a call slow] → at most 15 seconds, the limits of a refresh; without a rate the row is stored all the same.

## Migration Plan

1. Start the new version. It writes `bank.db.before-step-14`, then applies step 14 in one transaction.
2. To stop the new writes: `BANK_RECONCILIATION_WRITES=off` and a restart. All rows can still be read.
3. To go back to an older version: stop the server, keep `bank.db` under another name, put the copy in its place, start the older version. Payments, answers and messages stored since are not in the copy; the messages are read again from LINE as far as it still has them.
4. Delete the copy when the new version has proved itself.

## Open Questions

None.
