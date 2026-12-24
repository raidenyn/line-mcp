## Context

A transaction is stored `unidentified`; only `classify_transactions` gives it a category. Categories exist since schema
step 8, the trace since step 9, and the filter field `merchants` is declared and refuses every name. The decisions,
constraints and rejected alternatives are in `brainstorm.md`; this file adds the contract of the tool, the rule and the
places that apply it. All paths are under `packages/bank-mcp/src` unless they start with another folder.

## Goals / Non-Goals

**Goals:**
- One rule from a merchant code to a classification, used wherever an open transaction gets one.
- A merchant write and its effect on the transactions are one database transaction.
- A guard in one statement that keeps every automatic write off a checked transaction.

**Non-Goals:**
- Acknowledging `auto` or `suggested` rows, tags, the reversal hint (keys 13 to 17).
- A preview of a merchant write, examples in its answer, patterns on other fields, regular expressions.

## Decisions

### Requests and results of `manage_merchants`

| Action | Required | Optional | Result |
| --- | --- | --- | --- |
| `add_merchant` | `name`, `patterns`, `categories` | write keys | `{ merchant, transactions }` |
| `list_merchants` | | `limit`, `cursor` | `{ merchants, next_cursor }` |
| `update_merchant` | `name` and one of `new_name`, `patterns`, `categories` | write keys | `{ merchant, transactions }` |
| `delete_merchant` | `name` | write keys | `{ deleted, transactions }` |

- `merchant`: `{ name, patterns, categories, revision, created_at, updated_at }`; `categories` holds names. No id is shown.
- `transactions`: `{ changed, auto, suggested, unidentified }`, the open transactions whose state, merchant or category is another one now; the last three count them by their new state and add up to `changed`.
- Write keys: `idempotency_key` and `expected_revision`. The latter is the settings' revision for `add_merchant`, else the merchant's.
- An update replaces each given list as a whole. One whose values all equal the stored ones keeps the revision and evaluates nothing; a difference in spelling alone is a change.

Checks in the handler, all `invalid_argument` with `details.field`, before the store is asked, so also before the setup:
an unknown or unused argument; a name that is empty, too long or `uncategorised`; a list that is no list or has not 1 to
100 entries; an entry that is no text of 1 to 200 characters after trimming; a pattern of only `*` and white space;
`uncategorised` among the categories; an update without a change. The 100 are counted as sent; then repeated entries (by `codeKey` for patterns,
`labelKey` for categories) are dropped and the first spelling stays. The input schema is a `z.looseObject`.

Checks in the store, in this order: replay of the idempotency key; `setup_required`; for an update or deletion the unknown
merchant (`not_found`, `details` `field: "name"` and `value`); `expected_revision`; a taken name (`conflict`, `details.merchant`); an unknown
category (`not_found`, `details` `field: "categories"` and `value`); on deletion the checked transactions (`conflict`, `details.uses.transactions`).

### The rule

`ledger/merchants.ts` holds the types, `codeKey`, the matcher and the class `MerchantRules`; it reads no database.

- `codeKey(text)`: each run of white space becomes one blank, then `labelKey` (trim, lower case, NFC). Patterns and codes go through it.
- Matching: the pattern's key is cut at each `*`. Without a `*` the code must be equal. Else the first part must start the code, the last must end it, and the parts between are searched from left to right, each at its first place after the one before; the last may not overlap them. Taking the first place is enough, because it leaves the most room, so nothing is tried twice.
- `MerchantRules.classify(code)` gives `{ state, merchant, category, suggested }`:

| Merchants with a matching pattern | Their categories | `state` | `merchant` | `category` | `suggested` |
| --- | --- | --- | --- | --- | --- |
| exactly one | one | `auto` | it | it | none |
| exactly one | several | `suggested` | it | none | all, in the owner's order |
| none, or more than one; or no code | | `unidentified` | none | none | none |

Several patterns of one merchant that match are one merchant. The object remembers the result per code and lives for one
operation, so no cache can be stale.

### Where the rule is applied

| Place | What it does |
| --- | --- |
| `insertTransaction` | stores state, merchant and category with the row, logs `new`, then traces `auto` |
| `applyReread` | replaces the facts when `rereadValues` gives others, then calls `applyClassification`, then logs `revised` |
| `newValues`, `rereadValues` | the state among the logged values; also used by the effect of a template write |
| `reclassify` | after each merchant write: every open transaction of the owner through `applyClassification` |
| `listTransactions` | the suggestions of the rows in state `suggested`, by the merchants as they are now |

`applyClassification(id, classification, now)` is one `UPDATE` with the conditions "is open" (`OPEN` of `filter-sql.ts`) and
"state, merchant or category differs"; when it changed the row, it writes the trace. So no caller can change a checked
transaction, and none traces a non-change. `applyReread` leaves a checked transaction before that, as today.

`LedgerStore.merchantRules(owner)` loads the rules. A refresh loads them inside its write transaction, so a merchant write
is either before it and used, or after it and applied to its rows. SQLite serialises the two.

Every arrow of Appendix A between open states follows from evaluating again: a merchant added, changed, made ambiguous or
deleted, and a new merchant code. `deleteMerchant` first removes the patterns and categories, evaluates, and then deletes the
row, so no transaction refers to it; another merchant that matched too may now be the only one and give `auto`.

### Trace, change log and revisions

- Every new transaction gets an entry `auto` in any of the three states. Later entries come only with a change of state, merchant or category; a rename of a merchant or category, or other suggestions, change none of them.
- `traceClassification` also writes the merchant's name, for `auto` and `owner` entries.
- `ledger_changes` gets nothing from a merchant write. The values of `new` and `revised` carry the state, as before.
- The classification revision rises only with `classify_transactions`. A merchant has its own revision.

An answer leaves `merchant_id` as it is. `refunded: true` alone on an `auto` transaction keeps the category it has.

### Schema step 10

- `ledger_merchants(id, owner, name, name_key, revision, created_at, updated_at)`, unique `(owner, name_key)`; `id` is `INTEGER PRIMARY KEY AUTOINCREMENT`, the list order and the position in a cursor, and is never used again.
- `ledger_merchant_patterns(id, owner, merchant_id, pattern)` with an index on `merchant_id`; the pattern as the owner wrote it.
- `ledger_merchant_categories(id, owner, merchant_id, category_id)`, unique `(merchant_id, category_id)`, with an index on `category_id`.
- `ledger_transactions.merchant_id INTEGER NULL` with an index. All references are foreign keys, which better-sqlite3 enforces.

The ids of the two part tables keep the owner's order: a changed list is deleted and inserted again. Existing
transactions get no merchant and no trace entry; no merchant exists at that moment.

### List, filter and labels in use

- A row gets `merchant` before `category` and `suggested_categories` after it. The latter is `[]` unless the state is `suggested`.
- `resolveFilter` turns the names in `merchants` into ids before any fetch; an unknown one is `not_found` with `field: "filter.merchants"`. `comparedFilter` compares them by `labelKey` and without order, so a cursor survives another spelling. `tags` still refuses every name.
- `deleteCategory` counts transactions and merchants and refuses with `details.uses`, holding only the kinds above 0.

### Effect of a template write

`snapshotWrite` also holds the owner's rules: the effect shows the state a transaction would get, and the fingerprint
behind `confirm_token` covers, for a chat that is a source of the owner, each merchant's id, name, patterns and the ids of its categories. There any merchant
write between the two calls that changes something, a rename of the merchant included, makes the confirmation `conflict`; a rename of a category does not. For another
chat merchants cannot matter and are not covered.

### Tests

- `ledger/merchants.test.ts` (new): the matcher, the rule, one case per arrow of Appendix A with the counts and the trace, checked rows compared before and after, an injected failure that rolls all back, two owners.
- `tools/manage-merchants.test.ts` (new): the tool with two principals, the filter, revisions, keys, refused arguments, setup.
- `ledger/refresh.test.ts`: the five kinds of codes at ingest, internal transfer, a changed message and a changed template.
- `ledger/ledger-store.test.ts`: step 10 on a ledger at step 9. `ledger/template-check.test.ts`: the effect and its token.
- `contracts.test.ts` gets the tool, its write keys, the tables and the column. The smoke test adds and deletes a merchant on the compiled server.

## Risks / Trade-offs

- [A wide pattern such as `*a*` classifies much at once] → the answer gives the numbers, an update or deletion evaluates everything again, and nothing checked changes.
- [Two merchants match one code, and rows fall back to `unidentified`] → intended (RFC). The answer counts them, and the guide says to narrow a pattern.
- [A merchant write reads all open transactions and blocks the event loop] → each code is evaluated once; 20,000 rows with 5,000 codes against 5,000 patterns take 3 to 5 s, far above what an owner has.
- [Suggestions follow the merchant, so a `suggested` row can show other ones later without a trace entry] → intended: they are not stored, and its state, merchant and category did not change.
- [A checked transaction can keep a merchant whose patterns no longer match its code] → intended (Checked-is-final).

## Migration Plan

Step 10 runs at the first start, in one transaction with its record; a failure leaves the file as it was. A rollback needs
nothing: the released code has no ledger. No release is dispatched before the end of M4.

## Open Questions

None.
