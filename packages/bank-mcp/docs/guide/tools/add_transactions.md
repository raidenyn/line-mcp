# add_transactions

**When to use:** To record a payment that no bank message reports, such as cash, when the owner says so. It adds transactions to the ledger; they are listed, classified, tagged, commented and totalled like any other. Never use it for a payment that a bank message already reports: look with `list_transactions` first, so that nothing counts twice.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** A source and an account (`manage_accounts`). An account without LINE is enough: `add_account` with `provider: "standalone"`.

**Next steps:** The rows of the answer carry their `id`. A row without a category (`suggested` or `unidentified`) is settled with `classify_transactions` by that id.

## Arguments

| Argument | Meaning |
|---|---|
| `transactions` | **Required.** 1 to 100 payments, stored in this order. |
| `idempotency_key` | **Required.** 1–200 characters, a new one for each request of the owner. A repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. |

An entry of `transactions`:

| Field | Meaning |
|---|---|
| `account_id` | **Required.** An account of `manage_accounts` `list_accounts`, with or without LINE. |
| `card_id` | The card of that account that paid, when one did. |
| `date` | **Required.** `YYYY-MM-DD`, from 2000-01-01 to tomorrow in the timezone of the account. |
| `time` | `HH:MM` or `HH:MM:SS` in the timezone of the account. Without it the row has only its day. |
| `description` | **Required.** What was paid, 1 to 200 characters. It becomes the `merchant_code` of the row, which the merchants of `manage_merchants` match. No full card number. |
| `direction` | **Required.** `out` for money paid, `in` for money received. |
| `amount` | **Required.** A decimal above zero, sent as a text such as `"350.00"`, with at most the digits of the currency. It is never rounded. |
| `currency` | **Required.** ISO 4217, such as `THB`. |

Ask the owner for what is missing. Never guess an amount, a day or an account.

```json
{ "idempotency_key": "cash-2026-06-05-lunch", "transactions": [
  { "account_id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "date": "2026-06-05", "time": "12:30", "description": "Som Tam Nua", "direction": "out", "amount": "350.00", "currency": "THB" },
  { "account_id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "date": "2026-06-05", "description": "Taxi", "direction": "out", "amount": "120", "currency": "THB" }
] }
```

## Result

`base_currency`, `unvalued` for the stored payments, and `transactions`, their rows as `list_transactions` returns them, in the order of the entries. An added row has `origin: "manual"`, `revision: 1`, `hidden: false` and `account_identifier: null`; its `account` and `card` are those of the entry.

## Rules

- All or nothing: when one entry is refused, nothing of the call is stored.
- Two equal entries are two payments. The server does not look for a double, so look first.
- The category comes from the owner's merchants, as for a bank message: `auto`, `suggested` or `unidentified`. A row dated before the review start of its account is not on the review list: classify it by its id.
- **Value:** an amount in the base currency is its own base amount. Another one is converted at the published rate of its day; without a rate the row is stored with `base_amount: null` and valued later, as any other.
- **Undo:** an added row has no editor. Hide a wrong one with [`adjust_transactions`](adjust_transactions.md) and add it again; `list_transactions` shows hidden rows with `filter: { "hidden": true }`.
- It works on the stored ledger and does not ask LINE.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field, a card sent as `account_id`, a card of another account, or a day out of range. `details.field` names it, such as `transactions[1].amount`. |
| `not_found` | An account or card that this account does not have; another account's looks the same. |
| `conflict` | The key was used with other arguments (`details.reason: "idempotency_key_reused"`), or the operator turned these writes off (`"writes_disabled"`): tell the owner and do not retry. |
| `internal_error` | An unexpected failure. |
