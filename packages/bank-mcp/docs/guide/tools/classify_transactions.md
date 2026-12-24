# classify_transactions

**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. When its bank message later gives other facts, they are proposed as the `correction` of the row in `list_transactions`, and it needs review again; this tool does not decide a correction. Send only answers the owner gave, never a guess. Also to accept, in one step, the automatic categories on the pages the owner saw ([Acknowledging](#acknowledging)), and to put tags, such as a trip, on transactions or take them off, by id or by filter.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories and tags (`manage_categories`).

**Next steps:** `list_transactions` with `needs_review: true` for what is left. When the answer holds for every transaction of a merchant, `manage_merchants` applies it to the other open ones and to new ones.

## Arguments

| Argument | Meaning |
|---|---|
| `answers` | A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
| `acknowledge` | A list with the `ack_token` of each page of `list_transactions` that the owner accepts, each once and unchanged. See [Acknowledging](#acknowledging). |
| `tags` | A list of entries that add or remove tags, see [Tags](#tags). |
| `idempotency_key` | 1–200 characters. Makes the call safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. |
| `expected_revision` | The `classification_revision` you worked from. When it is no longer the current one, the call is refused with `conflict` and `details.current_revision`. |

At least one of `answers`, `acknowledge` and `tags` is **required**.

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
- All or nothing: when one entry of `answers`, `acknowledge` or `tags` is refused, nothing of the call is stored.
- An internal transfer, a reversal and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
- A `suggested` transaction lists its likely categories in `suggested_categories`; the owner may choose any other.
- **Changing an answer:** send another one for the same transaction. One call changes at most one transaction that was already checked, beside any number of open ones. An entry that repeats the stored answer changes nothing and does not count.
- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry, unless it is a reversal. No answer changes the `reversal` mark.
- Partial refunds and one transaction in several categories are not supported.

## The daily report

1. Read the list: `list_transactions` with `needs_review: true` in `filter` and `include_summary`, every page. Keep the `ack_token` of each page. Show the owner the rows with their categories, and the summary with `unvalued`.
2. Talk with the owner only about the rows without a category (`suggested` and `unidentified`), and about what they want to change.
3. Write everything in one call: `answers` for those rows, and in `acknowledge` the token of every page the owner saw. When every row is `auto`, the tokens alone are enough.
4. Read the same days again without `needs_review` and with `include_summary`, and show the final list and figures.

**Merchants come first.** When an answer holds for every transaction of a merchant, write it with `manage_merchants` before step 3. That changes the shown rows, so the old tokens of their pages no longer work: read the list again (step 1), show what changed, and only then answer and acknowledge.

## Acknowledging

```json
{ "acknowledge": ["<ack_token of page 1>", "<ack_token of page 2>"],
  "answers": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "category": "Groceries" }] }
```

- A token checks exactly the `auto` rows of its page, each with the category it has. Send only tokens of pages that the owner saw and accepted.
- Rows without a category stay open; `open_on_pages` says how many. A transaction that arrived after the page was read is on no page: it stays open and is on the next list.
- An answer for a row of an acknowledged page wins over the token, so the owner can accept a page except for one row.
- When an `auto` row of a page is not as it was shown, or another row became `auto`, the whole call is refused with `conflict`, and neither the answers nor the other pages are stored. Causes are a merchant write, a changed bank message or template, a new name, a rate that arrived for a row without a base amount, or a row that was checked meanwhile. `details.stale_tokens` names each such page, as `{ "field": "acknowledge[1]", "ack_token": "…" }`. Read those pages again (the same `list_transactions` call with the same `cursor`), show the owner what changed, and repeat the call with the new tokens.
- A checked row with a `correction` on a page is not touched by its token: the proposal stays, and one that appears later does not make the token stale.
- Use an `idempotency_key`: a repeated call without one is a `conflict`, because its rows are checked by now.
- A token of `period: "today"` still means that day after midnight. A token works only for the owner who read the page, and the server stores none.

## Tags

An entry of `tags`:

| Field | Meaning |
|---|---|
| `add`, `remove` | Names of tags of `manage_categories`, in any case. One of the two or both, but no tag in both. A tag that does not exist is `not_found`; it is not created. |
| `transaction_ids` | The transactions, each once. About 2,000 ids fit into one request: use a filter for more. |
| `filter` | Instead of `transaction_ids`: a filter with the fields of `list_transactions`. The entry is about every stored transaction that the list returns for it, on all its pages. `{}` means every transaction. |

```json
{ "tags": [
  { "add": ["Japan 2026"], "filter": { "currency": "JPY", "period": "previous_month" } },
  { "remove": ["Japan 2026"], "transaction_ids": ["6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10"] }
] }
```

- One filter does in one call what would take many ids. List with the same filter first to see what it matches: the call itself does not read LINE.
- Every filter matches the state before the call, also when the call has answers. The entries then apply in their order.
- A tag is a label and no answer: it fits a transaction in any state, a checked one included, and changes no state, category, mark or total. It is not in the change log.
- A transaction carries at most 20 tags. More is `conflict`, and nothing is stored.
- The server never sets a tag by itself.

## Result

```json
{ "checked": 3, "changed": 0, "open": 12, "tags": [{ "matched": 240, "changed": 238 }], "classification_revision": 5 }
```

- `checked`: open transactions that this call checked, by an answer or by a token.
- `changed`: transactions that were checked before and have another answer now, 0 or 1.
- `open_on_pages`: only when the call has `acknowledge`: how many of the open ones are on the acknowledged pages. These rows have no category yet: ask the owner.
- `open`: the owner's transactions that are still open, over all sources and dates. Those from before the `review_from` of their source count here and do not need review.
- `tags`: only when the call has `tags`, one result per entry in the same order. `matched` is the number of transactions it named or its filter matched, `changed` how many of them got or lost a tag by it. A repeated call changes none.
- `classification_revision`: rises by one with each call that changed something, a tag included. `list_transactions` returns it too.

The call works on the stored ledger and does not read LINE. Answers are not in the change log of `list_transactions`, which is about the facts of a transaction.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | None of `answers`, `acknowledge` and `tags`, an empty list, a token that is damaged, sent twice or of another account, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`, `acknowledge[0]` or `tags[0].filter.period`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
| `not_found` | This account has no such transaction (`details.transaction_id`) or category, tag or name in a filter (`details.value`, with the place in `details.field`). |
| `conflict` | A page that changed after it was read (`details.stale_tokens`), a stale `expected_revision`, more than 20 tags on a transaction (`details.transactions` counts them), or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
