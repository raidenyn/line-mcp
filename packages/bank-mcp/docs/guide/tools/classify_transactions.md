# classify_transactions

**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. When its bank message later gives other facts, they are proposed as the `correction` of the row in `list_transactions`, and it needs review again until the owner accepts or rejects them here ([Corrections](#corrections)). Send only answers the owner gave, never a guess. Also to accept, in one step, the automatic categories on the pages the owner saw ([Acknowledging](#acknowledging)), to mark a transaction as a duplicate of another one ([Duplicates](#duplicates)), to put tags, such as a trip, on transactions or take them off, by id or by filter, and to keep what the owner said about a payment as its comment ([Comments](#comments)).

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories and tags (`manage_categories`).

**Next steps:** `list_transactions` with `needs_review: true` for what is left. When the answer holds for every transaction of a merchant, `manage_merchants` applies it to the other open ones and to new ones.

## Arguments

| Argument | Meaning |
|---|---|
| `answers` | A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
| `acknowledge` | A list with the `ack_token` of each page of `list_transactions` that the owner accepts, each once and unchanged. See [Acknowledging](#acknowledging). |
| `corrections` | A list with the owner's decision on each proposed correction, see [Corrections](#corrections). |
| `duplicates` | A list of transactions to mark as a duplicate of another one, or to unmark, see [Duplicates](#duplicates). |
| `tags` | A list of entries that add or remove tags, see [Tags](#tags). |
| `comments` | A list of comments to set, replace or remove, see [Comments](#comments). |
| `idempotency_key` | 1–200 characters. Makes the call safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. |
| `expected_revision` | The `classification_revision` you worked from. When it is no longer the current one, the call is refused with `conflict` and `details.current_revision`. |

At least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments` is **required**.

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
- A full refund whose credit is a row of the ledger is paired with its purchase by `pair_refund` of [`adjust_transactions`](adjust_transactions.md), so that the credit does not count as income either. `refunded: true` is for a refund whose credit is not in the ledger.
- What an entry leaves out stays as it is: a new category keeps the refunded mark, and the mark keeps the category.
- All or nothing: when one entry of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` or `comments` is refused, nothing of the call is stored.
- An internal transfer, a reversal and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
- A `suggested` transaction lists its likely categories in `suggested_categories`; the owner may choose any other.
- **Changing an answer:** send another one for the same transaction. One call changes at most one transaction that was already checked, beside any number of open ones. An entry that repeats the stored answer changes nothing and does not count.
- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry, unless it is a reversal. No answer changes the `reversal` mark.
- Partial refunds and one transaction in several categories are not supported.

## The daily report

`line://skills/daily-report` says how to do these steps with the owner.

1. Read the list: `list_transactions` with `needs_review: true` in `filter` and `include_summary`, every page. Keep the `ack_token` of each page. Show the owner the rows with their categories, and the summary with `unvalued`.
2. Talk with the owner only about the rows without a category (`suggested` and `unidentified`), about the rows with a `correction`, whose old and new values you show, about the rows with `possible_duplicates` ([Duplicates](#duplicates)), and about what they want to change.
3. Write everything in one call: `answers` for the rows without a category, in `corrections` the decision on each correction, in `duplicates` the rows the owner called duplicates, in `comments` what the owner explained about a payment, and in `acknowledge` the token of every page the owner saw. When every row is `auto`, the tokens alone are enough.
4. Read the same days again without `needs_review` and with `include_summary`, and show the final list and figures.

**Merchants come first.** When an answer holds for every transaction of a merchant, write it with `manage_merchants` before step 3. That changes the shown rows, so the old tokens of their pages no longer work: read the list again (step 1), show what changed, and only then answer, decide and acknowledge.

## Acknowledging

```json
{ "acknowledge": ["<ack_token of page 1>", "<ack_token of page 2>"],
  "answers": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "category": "Groceries" }] }
```

- A token checks exactly the `auto` rows of its page, each with the category it has. Send only tokens of pages that the owner saw and accepted.
- Rows without a category stay open; `open_on_pages` says how many. A transaction that arrived after the page was read is on no page: it stays open and is on the next list.
- An answer for a row of an acknowledged page wins over the token, so the owner can accept a page except for one row.
- When an `auto` row of a page is not as it was shown, or another row became `auto`, the whole call is refused with `conflict`, and neither the answers nor the other pages are stored. Causes are a merchant write, a changed bank message or template, a new name, a rate that arrived for a row without a base amount, or a row that was checked or marked as a duplicate meanwhile. `details.stale_tokens` names each such page, as `{ "field": "acknowledge[1]", "ack_token": "…" }`. Read those pages again (the same `list_transactions` call with the same `cursor`), show the owner what changed, and repeat the call with the new tokens.
- A checked row with a `correction` on a page is not touched by its token: only an entry of `corrections` decides the proposal, and one that appears later does not make the token stale.
- A row that `duplicates` of the same call marks is not checked by the token: it stays open and hidden, and needs review again if it is unmarked.
- Use an `idempotency_key`: a repeated call without one is a `conflict`, because its rows are checked by now.
- A token of `period: "today"` still means that day after midnight. A token works only for the owner who read the page, and the server stores none.

Taking a duplicate mark off a row opens its investigation again when it was resolved as `duplicate`; the answer does not change. See [`reconcile_transactions`](reconcile_transactions.md#opening-again).

## Corrections

A checked row whose bank message now gives other facts carries them as its `correction` in `list_transactions`. An entry of `corrections`:

| Field | Meaning |
|---|---|
| `correction_id` | **Required.** The `id` inside `correction`, not the `id` of the row. Each only once. |
| `decision` | **Required.** `accept` or `reject`. |

```json
{ "corrections": [
  { "correction_id": "2d6c0f0e-8a51-4d0e-9d0a-6a1f0f0c7b11", "decision": "accept" },
  { "correction_id": "9e0b7a52-44c1-4c1b-8a3e-5b8f6d1c2a77", "decision": "reject" }
] }
```

- `accept` stores `new_values` as the facts of the transaction. Its base amount is its own amount in the base currency, else the one the message states, else a conversion at the stored rate. Without any of these the row is `unvalued`, and a later refresh fills the amount in when it finds the rate.
- A decision does not end `evidence_changed: true` of a row: that says that its message no longer fits a link, an assignment, a hiding, a duplicate mark or a correction, and neither an answer nor an `ack_token` ends it. It ends when the owner accepts the message with `accept_evidence` of `adjust_transactions`, when the message fits again, or when a hidden row is restored, a mark is taken off, the link is taken back with `unlink` of `reconcile_transactions` or the assignment or a correction with `revert` of `adjust_transactions`, or when the owner confirms a settlement of the linked payment, which takes the message of now as the evidence (another account or card stays reported). A settled row (`settlement`) keeps the billed amount as `base_amount`, and an adopted original as `amount` and `currency`, through new reads and decisions; `accept` changes what lies under them.
- A row with an open `investigation` is also on the `needs_review` list, whatever its date. No answer and no `ack_token` ends an investigation.
- `reject` keeps the stored facts. The same facts are not proposed again for this transaction until another correction of it is accepted.
- Both take the row off the review list. Category, merchant, marks, tags and the state `checked` stay, also when the merchant code changed: send another answer when the owner wants another category.
- Any number of decisions fits in one call, up to about 1,000 in one request, for example all that a repaired template proposed. Decide only what the owner saw: neither a token nor a filter accepts a correction.
- When a correction was replaced, withdrawn or decided since the list was read, the whole call is refused with `conflict`. `details.not_pending` names each one, as `{ "field": "corrections[1]", "correction_id": "…", "decision": "replaced" }`. Read the list again, show the owner the corrections it has now, and repeat the call with their ids.
- A decision cannot be undone.

## Duplicates

One payment can be in the ledger twice, for example after a chat export was imported. Nothing is merged or deleted; the owner says which row is the copy. An entry of `duplicates`:

| Field | Meaning |
|---|---|
| `transaction_id` | **Required.** The row that is the copy. Each only once. |
| `duplicate_of` | **Required.** The `id` of the row that stays, or `null` to take the mark off again. |

```json
{ "duplicates": [
  { "transaction_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "duplicate_of": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10" },
  { "transaction_id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "duplicate_of": null }
] }
```

**Settling `possible_duplicates`:**

1. A row of `list_transactions` with `possible_duplicates` names the others. Read them with `transaction_ids`; one with a `duplicate_of` is settled already.
2. Show the owner all of them and ask whether they are one payment, and which one stays. Prefer a row that is `checked`: its answer is kept.
3. Mark the others with `duplicate_of` set to the row that stays. When they are separate payments, mark nothing: the flag is only a hint and stays on the rows.

**A late alert** of a purchase added from a statement (`origin: "statement"` on one side): when they are one payment, mark the alert, since the added row has the value of the bill. When they are two, mark nothing. When the alert takes the entry instead (unlink the added row, then link the alert), hide the added row with `adjust_transactions`, else both count.

- A marked row is hidden from lists and their summary, has `counts_in_totals: false` and needs no review, unless its message then says something else: it has `evidence_changed: true` and is on the `needs_review` list. Ask the owner whether the two are still one payment; taking the mark off ends it, and `accept_evidence` of `adjust_transactions` when they are.
- The row that stays does not change; whether it counts depends on its own category and marks.
- Any two transactions of the owner fit, flagged or not. After an export was imported with a wrong timezone, the same payments are there twice, some hours apart and without a flag: mark each copy with the wrong time.
- Each row keeps its own `comment`, and that of a marked row is hidden with it. When the copy has one and the row that stays has none, send it for the row that stays in the same call ([Comments](#comments)).
- The mark changes neither state nor category, so it is no answer: unmarked, the row is as it was, and an open one needs review again.
- `list_transactions` with `marked_duplicate: true` lists the marked rows, and `transaction_ids` finds one by its id. A checked one whose message later gives other facts comes back to the review list with its `correction` until the owner decides.
- The row that stays must not be marked itself or hidden (see [`adjust_transactions`](adjust_transactions.md)), and a row that others point to cannot be marked. The entries of a call are judged together, so one call can turn a group around: unmark the new one that stays, and point all others to it.
- Otherwise the whole call is refused with `conflict`. `details.marked` names each entry whose `duplicate_of` is marked itself, with the row that one points to; `details.pointed_to` names each entry whose `transaction_id` has duplicates of its own, and lists them in `duplicates`; `details.hidden`, only when there are any, names each entry whose `duplicate_of` is hidden: a hidden row is no payment that stays.
- About 700 entries fit into one request.

Taking a duplicate mark off a row also opens its investigation again when it was resolved as `duplicate`; the answer does not change. See [`reconcile_transactions`](reconcile_transactions.md#opening-again).

## Tags

An entry of `tags`:

| Field | Meaning |
|---|---|
| `add`, `remove` | Names of tags of `manage_categories`, in any case. One of the two or both, but no tag in both. A tag that does not exist is `not_found`; it is not created. |
| `transaction_ids` | The transactions, each once. About 2,000 ids fit into one request: use a filter for more. |
| `filter` | Instead of `transaction_ids`: a filter with the fields of `list_transactions`. The entry is about every stored transaction that the list returns for it, on all its pages. `{}` means every transaction but the marked duplicates and the hidden rows, which only a filter with `hidden: true` returns. |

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

## Comments

A comment keeps what a payment was, when category, merchant and tags cannot say it. An entry of `comments`:

| Field | Meaning |
|---|---|
| `transaction_id` | **Required.** The `id` of a row of `list_transactions`. Each only once. |
| `text` | **Required.** The whole comment, at most 500 characters. It replaces the one that is there. An empty text removes it. |

```json
{ "comments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "text": "оплата школы Ники, разбили на два перевода: банк не пропускает больше 50 000 за раз" },
  { "transaction_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "text": "" }
] }
```

- **What belongs in it:** what the owner said about this payment, in their own words and language, and what you know for certain about it from what they told you. No guess, no result of a search, and nothing that the row says already, such as its category, its merchant or the bank message.
- **Do not overwrite it.** The old text is gone and in no log. When the row has a `comment`, replace or remove it only when the owner corrects it. To add to it, send the old text with the addition.
- When one payment was made in several transfers, give each row the comment, so that each explains itself.
- A comment is no answer: it fits a transaction in any state, a checked one included, any number in one call, and changes no state, category, mark or total. It needs no `ack_token`, and an open row stays open.
- It stays with its row when the bank message, the rate or the merchant changes, and when the row is marked as a duplicate.
- White space around the text is removed, and everything inside it stays, line breaks included. A longer text is refused and never cut.
- About 90 comments of full length in Russian fit into one request.
- The server never writes a comment by itself.

## Result

```json
{ "checked": 3, "changed": 0, "open": 12, "tags": [{ "matched": 240, "changed": 238 }], "classification_revision": 5 }
```

- `checked`: open transactions that this call checked, by an answer or by a token.
- `changed`: transactions that were checked before and have another answer now, 0 or 1.
- `open_on_pages`: only when the call has `acknowledge`: how many of the open ones are on the acknowledged pages. These rows have no category yet: ask the owner.
- `open`: the owner's transactions that are still open, over all sources and dates, without marked duplicates and hidden rows. Those from before the `review_from` of their source count here and do not need review.
- `corrections`: only when the call has `corrections`: `{ "accepted": 2, "rejected": 1 }`. These are counted neither in `checked` nor in `changed`.
- `duplicates`: only when the call has `duplicates`: `{ "marked": 1, "unmarked": 0 }`. A marked row that was pointed elsewhere counts as marked, an entry that repeats what is stored not at all.
- `tags`: only when the call has `tags`, one result per entry in the same order. `matched` is the number of transactions it named or its filter matched, `changed` how many of them got or lost a tag by it. A repeated call changes none.
- `comments`: only when the call has `comments`: `{ "set": 2, "removed": 1 }`. `set` counts new and replaced ones. An entry that repeats what is stored counts in neither.
- `classification_revision`: rises by one with each call that changed something, a tag, a comment or a duplicate mark included. `list_transactions` returns it too.

The call works on the stored ledger and does not read LINE. Answers, comments and duplicate marks are not in the change log of `list_transactions`, which is about the facts of a transaction; decisions on corrections are, as `correction_accepted` and `correction_rejected`.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | None of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`, an empty list, a token that is damaged, sent twice or of another account, a transaction or correction named twice, a transaction as a duplicate of itself, a comment without a `text` or over 500 characters, a decision other than `accept` and `reject`, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`, `acknowledge[0]` or `tags[0].filter.period`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
| `not_found` | This account has no such transaction (`details.transaction_id`), correction (`details.correction_id`) or category, tag or name in a filter (`details.value`, with the place in `details.field`). |
| `conflict` | A page that changed after it was read (`details.stale_tokens`), a correction that no longer waits for a decision (`details.not_pending`), a duplicate of a marked transaction or a mark on one that has duplicates (`details.marked`, `details.pointed_to`, `details.hidden`), a stale `expected_revision`, more than 20 tags on a transaction (`details.transactions` counts them), or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
