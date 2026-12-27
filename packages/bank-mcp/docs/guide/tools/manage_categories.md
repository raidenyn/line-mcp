# manage_categories

**When to use:** To keep the owner's categories, such as "Groceries" or "Rent": add, list, rename and delete them. A transaction has at most one category; `list_transactions` shows it on the row and filters by it. Also to keep the owner's tags: free labels such as "Japan 2026" or "AI", of which a transaction can carry several.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** A source (`manage_accounts`, `add_source`). Before the first one every action answers `setup_required`.

**Next steps:** `classify_transactions` to put a transaction in a category or tags on transactions, `manage_merchants` to categorise by merchant, `list_transactions` with `categories` or `tags` in `filter`, `analyze_transactions` for the figures of a category or a tag.

## Actions

`action` is **required**.

| Action | Required fields | Optional fields | Result |
|---|---|---|---|
| `add_category` | `name` | `idempotency_key`, `expected_revision` | `{ category }` |
| `list_categories` | — | `limit`, `cursor` | `{ categories, next_cursor }` |
| `rename_category` | `name`, `new_name` | `idempotency_key`, `expected_revision` | `{ category }` |
| `delete_category` | `name` | `idempotency_key`, `expected_revision` | `{ deleted }`, the name of the deleted category |
| `add_tag` | `name` | `idempotency_key`, `expected_revision` | `{ tag }` |
| `list_tags` | — | `limit`, `cursor` | `{ tags, next_cursor }` |
| `rename_tag` | `name`, `new_name` | `idempotency_key`, `expected_revision` | `{ tag }` |
| `delete_tag` | `name` | `idempotency_key`, `expected_revision` | `{ deleted }`, the name of the deleted tag |

A category is `{ name, built_in, revision, created_at, updated_at }`, with the times in epoch milliseconds. `list_categories` returns up to `limit` rows (1 to 200, default 50), the built-in category first and then in the order they were added; repeat the call with `cursor` set to `next_cursor` until that is `null`.

## Tags

A tag is `{ name, revision, created_at, updated_at }`. The rules for names, paging and write keys below hold for tags too; a tag may have the name of a category, and there is no built-in one. A tag name that is taken is `conflict`, with the existing tag in `details.tag`.

A rename shows on every transaction with the tag at once. A tag that a transaction carries cannot be deleted: `conflict`, with the number in `details.uses.transactions`, which includes marked duplicates. Rename it, or take it off first: `classify_transactions` with `tags: [{ "remove": ["AI"], "filter": { "tags": ["AI"] } }, { "remove": ["AI"], "filter": { "tags": ["AI"], "marked_duplicate": true } }]`. A filter without `marked_duplicate` skips marked duplicates. It also skips hidden rows: when the number is still not zero, send a third call with `tags: [{ "remove": ["AI"], "filter": { "tags": ["AI"], "hidden": true } }]`.

## Names

- A category has no id: use its name in every argument and filter. Names have 1 to 200 characters, without outer white space.
- Names are compared without regard to case, so "groceries" finds "Groceries", and a second one is refused with `conflict` and the existing category in `details.category`. Answers show the name as the owner wrote it.
- `uncategorised` is reserved: in a filter it means the transactions without a category.
- Categories belong to one LINE account. Another account's category is `not_found`, like one that does not exist.

## Built-in category

Every owner has `internal transfer` from the start (`built_in: true`), for money moved between their own accounts, such as the bank debit that pays the card bill. Its transactions are left out of income and spending. It cannot be renamed or deleted: `conflict`.

## Rename and delete

A rename shows on every transaction of the category at once and changes nothing else about them. `new_name` may also be the same name in another case.

A category that a transaction is in, or that a merchant has, cannot be deleted. The answer is `conflict`, with the numbers in `details.uses.transactions` and `details.uses.merchants`; one that is 0 is left out. The number of transactions includes marked duplicates, which `list_transactions` shows with `marked_duplicate: true`, and hidden rows, which it shows with `hidden: true`. Rename it instead, or take it off the merchants first (`manage_merchants`, `update_merchant`).

## Write keys

- `idempotency_key` (1–200 characters) makes a write safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`.
- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match: the `revision` of the category or tag for a rename and a deletion, the revision of the owner settings (`manage_accounts`, `get_settings`) for `add_category` and `add_tag`.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, an empty or too long name, the reserved name `uncategorised`, or a field the action does not use. `details.field` names the argument. |
| `not_found` | This account has no category or tag with that name. |
| `conflict` | A name that is taken, the built-in category, a category or tag in use, a stale `expected_revision`, or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
