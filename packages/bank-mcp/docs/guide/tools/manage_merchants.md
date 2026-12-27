# manage_merchants

**When to use:** To let the ledger categorise transactions by itself. A merchant holds patterns for the merchant codes of bank messages and the categories its transactions can have. Use it after the owner said what a merchant is for, so that nobody has to answer for the same shop again.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** A source (`manage_accounts`, `add_source`); before the first one every action answers `setup_required`. The categories (`manage_categories`): a merchant takes only categories that exist.

**Next steps:** `list_transactions` with `merchants` in `filter` to see what a merchant matched, and with `needs_review: true` for what is left to ask.

## Actions

`action` is **required**.

| Action | Required fields | Optional fields | Result |
|---|---|---|---|
| `add_merchant` | `name`, `patterns`, `categories` | `idempotency_key`, `expected_revision` | `{ merchant, transactions }` |
| `list_merchants` | — | `limit`, `cursor` | `{ merchants, next_cursor }` |
| `update_merchant` | `name` and at least one of `new_name`, `patterns`, `categories` | `idempotency_key`, `expected_revision` | `{ merchant, transactions }` |
| `delete_merchant` | `name` | `idempotency_key`, `expected_revision` | `{ deleted, transactions }`, with the name of the deleted merchant |

```json
{ "action": "add_merchant", "name": "Grab", "patterns": ["Grab*", "WWW.GRAB.COM*"], "categories": ["Taxi", "Food delivery"] }
```

A merchant is `{ name, patterns, categories, revision, created_at, updated_at }`, with the times in epoch milliseconds. `patterns` and `categories` hold 1 to 100 texts each, of 1 to 200 characters, and come back in the order given; a repeated one is kept once. On `update_merchant` a list replaces the whole old list, so send every entry that should stay. `list_merchants` returns up to `limit` rows (1 to 200, default 50) in the order they were added; repeat the call with `cursor` set to `next_cursor` until that is `null`.

## Names

- A merchant has no id: use its name in every argument and filter. Names are compared without regard to case, and a second one is refused with `conflict` and the existing merchant in `details.merchant`. Answers show the name as the owner wrote it.
- Merchants belong to one LINE account. Another account's merchant is `not_found`, like one that does not exist.

## Patterns

- A pattern is compared with the whole `merchant_code` of a transaction, without regard to case; a run of white space counts as one blank.
- `*` stands for any text, also for none: `Grab*` matches `GRAB` and `Grab_1234`, `*coffee*` matches every code with "coffee" in it. A pattern without `*` matches only that exact code.
- A blank next to `*` must be in the code on each side where the pattern has it, also when `*` stands for nothing: `7-11 *` does not match `7-11`, and `Grab * Bangkok` does not match `Grab Bangkok`. Write `7-11*` or `Grab*Bangkok` to match those.
- There are no other special characters. A pattern of `*` alone is refused.

## What a merchant does

| Merchants that match the code | Categories of the merchant | Transaction |
|---|---|---|
| exactly one | one | `auto`: it has the category |
| exactly one | two or more | `suggested`: no category yet; `suggested_categories` of the row lists them for the owner's choice |
| none, or more than one | — | `unidentified`: no merchant and no category |

- A transaction without a merchant code is always `unidentified`.
- A merchant whose only category is `internal transfer` keeps its transactions out of income and spending (`counts_in_totals: false`), for example the code of the monthly card bill payment.
- `auto`, `suggested` and `unidentified` transactions are all open: they need review until the owner answers, or acknowledges an `auto` one, with `classify_transactions`.

## Applying a write

Every write is applied at once to all open transactions, whatever their date, and new ones are classified when they are stored. A `checked` transaction never changes. `transactions` in the answer counts the open transactions whose classification changed, and the state they have now:

```json
{ "changed": 14, "auto": 12, "suggested": 0, "unidentified": 2 }
```

After `add_merchant` or a new pattern, a number above 0 under `unidentified` means that codes now match two merchants: make one of the patterns narrower. A rename changes no classification and shows on every row at once.

In a daily report write merchants first, then read the list again, then answer and acknowledge: a write that changes a row the owner was shown makes the `ack_token` of its page stale.

A merchant that a checked transaction has cannot be deleted. The answer is `conflict`, with the number of those transactions in `details.uses.transactions`, marked duplicates and `hidden` rows included. Otherwise the open transactions of a deleted merchant are classified again without it.

## Write keys

- `idempotency_key` (1–200 characters) makes a write safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`.
- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match: the merchant's `revision` for `update_merchant` and `delete_merchant`, the revision of the owner settings (`manage_accounts`, `get_settings`) for `add_merchant`.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, an empty or too long list or text, a pattern without text besides `*`, the reserved name `uncategorised`, or a field the action does not use. `details.field` names the argument. |
| `not_found` | This account has no merchant, or no category (`details.field` is `categories`), with that name. |
| `conflict` | A name that is taken, a merchant of a checked transaction, a stale `expected_revision`, or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
