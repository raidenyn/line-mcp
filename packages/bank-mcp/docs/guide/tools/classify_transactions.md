# classify_transactions

**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories (`manage_categories`).

**Next steps:** `list_transactions` with `needs_review: true` for what is left. When the answer holds for every transaction of a merchant, `manage_merchants` applies it to the other open ones and to new ones.

## Arguments

| Argument | Meaning |
|---|---|
| `answers` | **Required.** A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
| `idempotency_key` | 1–200 characters. Makes the call safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. |
| `expected_revision` | The `classification_revision` you worked from. When it is no longer the current one, the call is refused with `conflict` and `details.current_revision`. |

An entry of `answers`:

| Field | Meaning |
|---|---|
| `transaction_id` | **Required.** The `id` of a row of `list_transactions`. |
| `category` | The name of one of the owner's categories, in any case. `internal transfer` is for money moved between the owner's own accounts, such as the bank debit that pays the card bill. |
| `refunded` | `true` for a purchase that was refunded in full, or for a charge that the bank cancelled. `false` takes the mark off again. |

```json
{ "answers": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "category": "Groceries" },
  { "transaction_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "category": "internal transfer" },
  { "transaction_id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "refunded": true }
] }
```

## Rules

- An open transaction needs a category, `refunded: true` or both. With the mark alone it is checked with the category it has: that of its merchant when the state was `auto`, else none.
- A transaction with `reversal: true`, a message in which the bank reports a cancelled charge, needs neither: an entry with only its `transaction_id` checks it with the category it has. It stays out of the totals. The cancelled charge itself is another transaction, which the ledger does not look for: the owner marks that one with `refunded: true`.
- What an entry leaves out stays as it is: a new category keeps the refunded mark, and the mark keeps the category.
- All or nothing: when one entry is refused, none is stored.
- An internal transfer, a reversal and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
- A `suggested` transaction lists its likely categories in `suggested_categories`; the owner may choose any other.
- **Changing an answer:** send another one for the same transaction. One call changes at most one transaction that was already checked, beside any number of open ones. An entry that repeats the stored answer changes nothing and does not count.
- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry, unless it is a reversal. No answer changes the `reversal` mark.
- Partial refunds and one transaction in several categories are not supported.

## Result

```json
{ "checked": 3, "changed": 0, "open": 12, "classification_revision": 5 }
```

- `checked`: open transactions that this call checked.
- `changed`: transactions that were checked before and have another answer now, 0 or 1.
- `open`: the owner's transactions that are still open, over all sources and dates. Those from before the `review_from` of their source count here and do not need review.
- `classification_revision`: rises by one with each call that changed something. `list_transactions` returns it too.

The call works on the stored ledger and does not read LINE. Answers are not in the change log of `list_transactions`, which is about the facts of a transaction.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | An empty list, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
| `not_found` | This account has no such transaction (`details.transaction_id`) or category (`details.value`). |
| `conflict` | A stale `expected_revision`, or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
