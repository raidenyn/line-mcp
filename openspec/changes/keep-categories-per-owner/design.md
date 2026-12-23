## Context

The ledger of M1 stores transactions with a column `category_id` that nothing writes, shows `category: null` on every row
and refuses every category name in a filter. The decisions, the constraints and the rejected alternatives are in
`brainstorm.md`; this file adds the contract of the tool and how the parts work together. All paths are under
`packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- One tool to add, list, rename and delete categories, with a contract that tags and merchants can repeat.
- Transactions shown and filtered by the name of their category, right after a rename too.
- An M1 ledger that opens with the built-in category and otherwise unchanged.

**Non-Goals:**
- Giving a transaction a category; tests write `category_id`.
- Leaving internal transfers out of totals, merchants, tags, totals per category.
- Reading, moving or deleting legacy categories.

## Decisions

### Actions and answers of `manage_categories`

| `action` | Arguments besides `action` | Result |
| --- | --- | --- |
| `add_category` | `name`, `idempotency_key?`, `expected_revision?` | `{ category }` |
| `list_categories` | `limit?` (50, at most 200), `cursor?` | `{ categories, next_cursor }` |
| `rename_category` | `name`, `new_name`, `idempotency_key?`, `expected_revision?` | `{ category }` |
| `delete_category` | `name`, `idempotency_key?`, `expected_revision?` | `{ deleted: <name as written> }` |

A category is `{ name, built_in, revision, created_at, updated_at }`, the times in epoch milliseconds as on an account.
An argument the action does not use is `invalid_argument`. The arguments are declared to clients with their types and
checked in the handler, as in the other bank tools. The input schema is `z.looseObject`, as in `list_transactions`, so that
an argument the tool does not declare, such as the `pattern` of the old tool, reaches that check and is not dropped; the
other two tools with an `action` keep their behaviour.

| Refusal | Code | Details |
| --- | --- | --- |
| wrong, missing or unused argument | `invalid_argument` | `field` |
| new name is `uncategorised`, in any case | `invalid_argument` | `field`: `name` or `new_name` |
| no source yet | `setup_required` | the action hint |
| no such category of this owner | `not_found` | `field: "name"`, `value` |
| `expected_revision` differs | `conflict` | `current_revision` |
| rename or deletion of the built-in category | `conflict` | `category` |
| name taken | `conflict` | `category`: the one that has it |
| deletion of a category in use | `conflict` | `uses: { transactions: <n> }` |

The order is: arguments, replay of an idempotency key, setup, `not_found`, revision, built-in, then name taken or in use.
On an add: arguments, replay, setup, revision of the settings, name taken. `uses` is an object so that the merchants of a
category can be counted beside the transactions later. A name that is not the owner's is answered from the lookup in the
owner's own rows, so another owner's name cannot be told from one that nobody has.

### Name and its key

`labelKey(name)` in `ledger/validation.ts` trims, lowers the case without a locale and then normalises to Unicode NFC, in
this order because the lower case of a normalised text need not be normalised. It is
the only comparison: for the unique constraint, every lookup, the reserved name and the filter. SQLite's `NOCASE` folds
ASCII only, and names here can be Thai or Cyrillic, so the key is a stored column. `parseText` trims and bounds the name to
1 to 200 characters. A rename to another case of the own name is allowed; one to exactly the current name keeps the revision.

### Table and schema step 8

`ledger_categories(id INTEGER PRIMARY KEY AUTOINCREMENT, owner, name, name_key, built_in, revision, created_at, updated_at)`
with `UNIQUE (owner, name_key)`. The step then inserts the row "internal transfer" with `built_in = 1` for every row of
`ledger_owners`, with the `created_at` of that row as both times. For a new owner `addSource` inserts it in the transaction that inserts the settings, so no owner is
without it. The step holds the name as a literal: a merged step never changes, also when the constant would.

`AUTOINCREMENT` keeps the id of a deleted category from being used again: a filter resolved before the deletion can then
never match a new category. `ledger_transactions.category_id` keeps no foreign key: the column exists since step 2, SQLite
adds a constraint only by rebuilding the table, and steps are additive. The check of the uses and the deletion are one
write transaction of the only process on the file, so no transaction can be left with a deleted category.

No index is added: the uses are counted by the owner's transactions, only on a deletion.

### Rows and filter

`CATEGORY_JOIN` in `ledger/filter-sql.ts` ties a transaction to its category by id **and owner**; `LedgerTransaction.category`
is the name from it. A rename therefore changes one row, no transaction, and logs nothing: the category of the transaction
is the same one.

`resolveFilter` turns the names into `ResolvedFilter.categories = { ids, uncategorised }` once, before the fetch, and throws
`not_found` for the first unknown one. `filterConditions` gets that choice and matches
`category_id IN (ids)`, `OR category_id IS NULL` with `uncategorised`. The rows, the counts and the change log use the same
resolved filter already. The cursor is bound to the filter as it is compared: `comparedFilter` in
`ledger/filter.ts` replaces the category names by their sorted keys, without repeats, before `queryHash`, so the same names in
another case or order keep the cursor. The filter itself keeps the names as sent, for `details.value`. A later page that names
a category renamed since is `not_found`, like a filter with any other name that is gone.

The SQL parameter is `@category_ids`: a test asserts that no statement of the ledger names the word `categories`.

### Shared modules

- `ledger/categories.ts` holds the type, the row mapping and the name of the built-in category, as `ledger/accounts.ts` does for accounts.
- `tools/actions.ts` takes `field`, the parsing of `action` and the check of unused arguments out of `manage-accounts.ts`
  and `manage-templates.ts`. Their messages stay the same; their tests are the proof.
- `planAccountPage` in `tools/paging.ts` becomes `planListPage`, because it no longer serves accounts only.

### Contract and legacy tests

`contracts.test.ts` gets the tool, its actions, its list, its writes and `ledger_categories` in the lists it loops over.
Its case for names that M1 has none of covers merchants and tags only and stays. The assertions that `manage_categories`
is an unknown tool (`packages/server/src/composition.test.ts`, `tests/support/smoke-helpers.ts`) are replaced, not
weakened: the two other removed names stay in them. The test on legacy categories calls the new tool too, and the smoke
test starts the compiled server on a data root with a legacy row.

## Risks / Trade-offs

- [A client that still sends the arguments of the old `manage_categories`] → the actions have other names and an argument
  the tool does not know is `invalid_argument`; nothing is written.
- [Code of an earlier step opens a ledger at step 8] → it ignores the table. An owner whose first source is added by such code
  gets no built-in category, since step 8 does not run again. Accepted: no released version has the ledger, and none is
  released before the end of M4.
- [A Unicode lower case that differs from what a reader expects, such as Turkish i] → accepted: one rule without a locale, equal on every machine.
- [The number of uses is counted over all transactions of the owner] → only on a deletion; an index can come with the tools that assign categories.

## Migration Plan

Step 8 runs at the first start, in one transaction with its record; a failure leaves the file as it was. A rollback needs
nothing: the released code has no ledger and ignores the table. No release is dispatched before the end of M4.

## Open Questions

None.
