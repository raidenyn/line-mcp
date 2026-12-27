# adjust_transactions

**When to use:** When the owner says so: to undo a payment or a statement entry that was added with [`add_transactions`](add_transactions.md) or bring a hidden one back; to put a bank transaction that belongs to no account under a card; to take back a purchase date or an assignment.

| Operation | Rows | What it does |
|---|---|---|
| `hide` | `origin: "manual"` or `"statement"` | Takes an added row out of lists, review and totals. |
| `restore` | `origin: "manual"` or `"statement"` | Shows a hidden row again. |
| `assign` | `origin: "line"`, `account: null` | Puts the row under an account or card of its own source. |
| `revert` | any row with `overrides.purchase` or `overrides.assigned: true` | Takes the purchase date and, on a row of a bank message, the assigned account or card away. |

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The `id` and the current `revision` of the row, from `list_transactions`. `filter: { "hidden": true }` lists the hidden ones, `filter: { "has_override": true }` the rows that `revert` fits. For `assign`, the `account_id` or `card_id` from `manage_accounts`.

**Next steps:** `list_transactions` with `include_adjustment_history: true` shows who changed a row, when, why and on what evidence. A wrong payment has no editor: hide it and add it again.

## Arguments

| Argument | Meaning |
|---|---|
| `adjustments` | **Required.** 1 to 100 entries, each transaction at most once. |
| `idempotency_key` | **Required.** 1–200 characters, a new one for each request of the owner. A repeat with the same arguments within 24 hours returns the stored answer without writing again. |

An entry of `adjustments`, the first five fields required:

| Field | Meaning |
|---|---|
| `transaction_id` | The `id` of the row. |
| `expected_revision` | The `revision` of the row that the owner saw. |
| `operation` | `hide`, `restore`, `assign` or `revert`, see above. |
| `reason` | Why, 1 to 500 characters. No full card number. |
| `evidence` | What it rests on, such as what the owner said, 1 to 500 characters. No full card number. |
| `account_id`, `card_id` | For `assign` exactly one of the two: the account, or the card, to put the row under. Other operations refuse both. |

To hide a payment:

```json
{ "idempotency_key": "undo-2026-06-05-lunch", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 1, "operation": "hide", "reason": "entered twice", "evidence": "the owner said so on 2026-06-05" }
] }
```

To restore it later, with the revision that the list shows then:

```json
{ "idempotency_key": "restore-2026-06-06-lunch", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 2, "operation": "restore", "reason": "it was a second lunch after all", "evidence": "the owner's message of 2026-06-06" }
] }
```

To put a transaction of an unknown card under the owner's card:

```json
{ "idempotency_key": "assign-2026-06-06-taxi", "adjustments": [
  { "transaction_id": "7a2b3c4d-1111-4c43-9a55-0f1f7d2f9a10", "expected_revision": 1, "operation": "assign", "card_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "reason": "the new number of my Visa", "evidence": "the owner said so on 2026-06-06" }
] }
```

The row keeps its `account_identifier`, facts, category and comment. It then belongs to the card, also in every comparison of a statement. Should another account or card later get the identifier, the row stays where it is and has `evidence_changed: true`.

To take back what a deleted statement left on a row:

```json
{ "idempotency_key": "revert-2026-07-06-taxi", "adjustments": [
  { "transaction_id": "7a2b3c4d-1111-4c43-9a55-0f1f7d2f9a10", "expected_revision": 4, "operation": "revert", "reason": "the bill was wrong", "evidence": "the owner's message of 2026-07-06" }
] }
```

The row then shows the date of its message and, without an account of its identifier, no account. `revert` takes both away together. The `base_amount` and `rate` never change: they are those of the day of the message.

While a row has a link (`statement_links`), `assign` and `revert` are refused: take the link back with `unlink` of `reconcile_transactions`, which restores what was there before.

## Result

```json
{ "adjusted": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "revision": 2, "hidden": true }] }
```

The entries are in the order of the call. For `assign` and `revert` an entry also has `date`, `occurred_at`, `account_id` and `card_id`, as the row shows them now. A hidden row keeps its category, tags, comment and duplicate mark, and gets them back with `restore`.

## Refused adjustments

All entries or none. When one does not fit, the call is `conflict` and `details` has these lists, each entry with its `field` and `transaction_id`, and only the lists that have entries. An entry is in the first list that fits:

| List | Why | What to do |
|---|---|---|
| `not_added` | `hide` or `restore` of a row of a bank message. | Do not hide it. For a double of it, mark it with `duplicates` of `classify_transactions`. |
| `not_line` | `assign` of an added row, which names its account itself. | To move it, hide it and add it again. |
| `stale` | `expected_revision` is not the current one, given as `current_revision`. | Read the row again, show the owner what changed, and repeat with a new key only when it still holds. |
| `linked` | `assign` or `revert` of a row with a link (`link_id`, `statement_id`). | Use `unlink` of `reconcile_transactions`, after asking the owner. |
| `has_account` | `assign` of a row that already belongs to an account or card (`account_id`, `card_id`). | Tell the owner where it is. An assigned one can be freed with `revert` first. |
| `wrong_source` | `assign` to an account or card of another source. | Name a record of the chat that the message came from. |
| `no_change` | It is hidden or shown already (`hidden`), or `revert` found nothing over the row. | Tell the owner; nothing is to be done. |
| `pointed_to` | Other rows are marked as duplicates of it (`duplicates`). | Ask the owner which row stays, take the marks off with `classify_transactions`, then hide. |

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field, or a transaction named twice. `details.field` names it. |
| `not_found` | A transaction, account or card that this account does not have; another account's looks the same. `details.transaction_id` names the transaction, `details.field` the place of an account or card. |
| `conflict` | The lists above, a key used with other arguments, or `writes_disabled`: the operator turned these writes off; tell the owner and do not retry. |
| `internal_error` | An unexpected failure. |
