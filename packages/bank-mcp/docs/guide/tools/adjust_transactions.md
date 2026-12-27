# adjust_transactions

**When to use:** To undo a payment that was added with [`add_transactions`](add_transactions.md), or to bring a hidden one back, when the owner says so. It works on added payments only (`origin: "manual"`): a row of a bank message cannot be hidden.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The `id` and the current `revision` of the row, from `list_transactions`. `filter: { "hidden": true }` lists the hidden ones.

**Next steps:** `list_transactions` with `include_adjustment_history: true` shows who changed a row, when, why and on what evidence. A wrong payment has no editor: hide it and add it again.

## Arguments

| Argument | Meaning |
|---|---|
| `adjustments` | **Required.** 1 to 100 entries, each transaction at most once. |
| `idempotency_key` | **Required.** 1–200 characters, a new one for each request of the owner. A repeat with the same arguments within 24 hours returns the stored answer without writing again. |

An entry of `adjustments`, all fields required:

| Field | Meaning |
|---|---|
| `transaction_id` | The `id` of the row. |
| `expected_revision` | The `revision` of the row that the owner saw. |
| `operation` | `hide` takes it out of lists, review and totals; `restore` shows it again. |
| `reason` | Why, 1 to 500 characters. No full card number. |
| `evidence` | What it rests on, such as what the owner said, 1 to 500 characters. No full card number. |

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

## Result

```json
{ "adjusted": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "revision": 2, "hidden": true }] }
```

The entries are in the order of the call. A hidden row keeps its category, tags, comment and duplicate mark, and gets them back with `restore`.

## Refused adjustments

All entries or none. When one does not fit, the call is `conflict` and `details` has these lists, each entry with its `field` and `transaction_id`, and only the lists that have entries. An entry is in the first list that fits:

| List | Why | What to do |
|---|---|---|
| `not_added` | The row is of a bank message. | Do not hide it. For a double of it, mark it with `duplicates` of `classify_transactions`. |
| `stale` | `expected_revision` is not the current one, given as `current_revision`. | Read the row again, show the owner what changed, and repeat with a new key only when it still holds. |
| `no_change` | It is hidden or shown already (`hidden`). | Tell the owner; nothing is to be done. |
| `pointed_to` | Other rows are marked as duplicates of it (`duplicates`). | Ask the owner which row stays, take the marks off with `classify_transactions`, then hide. |

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field, or a transaction named twice. `details.field` names it. |
| `not_found` | A transaction that this account does not have; another account's looks the same. `details.transaction_id` names it. |
| `conflict` | The lists above, a key used with other arguments, or `writes_disabled`: the operator turned these writes off; tell the owner and do not retry. |
| `internal_error` | An unexpected failure. |
