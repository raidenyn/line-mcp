# add_transactions

**When to use:** To record a payment that no bank message reports, such as cash, when the owner says so, or to add the entries of a saved statement that the ledger does not have. It adds transactions to the ledger; they are listed, classified, tagged, commented and totalled like any other. Never send a payment in `transactions` that a bank message already reports: look with `list_transactions` first, so that nothing counts twice. For a statement, [`reconcile_transactions`](reconcile_transactions.md) `compare` does that look.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** A source and an account (`manage_accounts`). An account without LINE is enough: `add_account` with `provider: "standalone"`.

**Next steps:** The rows of the answer carry their `id`. A row without a category (`suggested` or `unidentified`) is settled with `classify_transactions` by that id.

## Arguments

| Argument | Meaning |
|---|---|
| `transactions` | 1 to 100 payments, stored in this order. |
| `statement_id`, `comparison_token`, `entries` | The other form, in place of `transactions`: entries of a saved statement, see [Entries of a statement](#entries-of-a-statement). All three, or none. |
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

## Entries of a statement

Send `statement_id`, the `comparison_token` of a `compare` of now, and `entries`: 1 to 100 objects with the `entry_id` of the current version of the statement. Without the owner only an entry whose `automatic_action` is an allowed `add` can be added; [at the owner's word](#at-the-owners-word) others can. Balances and totals of the bill have no `entry_id` and are never added. An informational entry, a line that the bill prints and does not post, is never added either: it is refused as `not_addable`. The tool fetches new messages first; rates are not asked for.

| Field of an entry | Meaning |
|---|---|
| `entry_id` | **Required.** As `compare` shows it. |
| `date` | Only for an entry that prints no purchase day: the day the owner gives, `YYYY-MM-DD`. Never take the posting day for it. It has to be within the days that the comparison searched, not before 2000-01-01 and not after tomorrow. |
| `owner_confirmed` | `true` when the owner says that no payment in the ledger is this posting, see [At the owner's word](#at-the-owners-word). |
| `reason` | With `owner_confirmed` only, and then required: why, in their words. 1 to 500 characters and no full card number. |

```json
{ "idempotency_key": "bill-2027-01-add-1", "statement_id": "5e0d0c1e-0b7d-4a0f-9e59-1d6f1b9f4b10", "comparison_token": "000000000000", "entries": [
  { "entry_id": "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
  { "entry_id": "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e", "date": "2026-12-11" }
] }
```

The row of an entry has `origin: "statement"`, `revision: 1` (`2` after a yes), the card of its section or the account of a section without one, the description of the bill as `merchant_code`, the original amount and currency when the bill prints them, else the billed ones, and the billed amount as `base_amount` with no rate. Its day is the printed purchase day, with the time when the bill prints one, or the `date` you sent. It is linked to its entry: `statement_links` names it, and the next `compare` shows it as `prior_decision` with `linked`.

A call with an entry that cannot be added is `conflict` and stores nothing. `details.refused` names each with `field`, `entry_id` and the first `reason` that holds:

| `reason` | Why | What to do |
|---|---|---|
| `under_investigation` | The entry, or a payment that its item names, has an open investigation (`investigation_id`). | Resolve it first. |
| `entry_linked` | It is linked already (`link_id`, `transaction_id`). | Do not add it. |
| `added_before` | With a yes only: the payment that an addition stored for this entry (`transaction_id`) still counts and has no link. | Link it again, or hide it when the owner says it is wrong. |
| `not_addable` | Its `automatic_action` is not an allowed `add` (`result`, `reasons`, `blocked_by`). | Show the owner why; resolve what blocks it and compare again. |
| `date_missing` | The bill prints no purchase day. | Ask the owner for the day. |
| `date_printed` | The bill prints a purchase day. | Send the entry without `date`. |
| `date_outside` | The day is outside the accepted days (`from`, `to`). | Ask the owner again. |

`conflict` with `details.reason: "stale_comparison"` means that the ledger changed since the comparison, for example by a new message: compare again. A call whose entries were all added before returns their rows as they are now and stores nothing, whatever the key, token, `date` or time since. A call that mixes such entries with others is refused.

Deleting the statement keeps the added rows with their descriptions and totals; undo one with `hide` of [`adjust_transactions`](adjust_transactions.md). An unlink keeps the row too, and the rejected pairing keeps the entry from being added again.

### At the owner's word

When the entry has candidates that are other payments, or the evidence has a gap, and the owner says that no payment in the ledger is this posting, send `owner_confirmed: true` with their `reason`. Ask only after you showed them the candidates, and the counts of `unparsed_message`, `failed_read` and `deferred_read` in `gaps` for an entry that lists no messages (`sample_messages` shows them).

The yes passes every result, and `outside_period`, `unparsed_message`, `failed_read` and `deferred_read`. It passes nothing for an entry that is linked or informational, and no `draft`, `overlap`, `refresh_failed`, `not_caught_up`, `unread_messages` or `card_unidentified`: they stay `not_addable` with their codes in `blocked_by`.

The added payment starts with `revision: 2` and `add_confirmed` in its history. Every payment that the item names, those beyond the ten shown included, is then kept apart from it: the pairing is rejected, and neither names the other in `possible_duplicates`, also after an unlink, a replacement or the deletion of the statement. A later alert that was no candidate is named as before.

## Result

`base_currency`, `unvalued` for the stored rows, and `transactions`, their rows as `list_transactions` returns them, in the order of the entries. A row of `transactions` has `origin: "manual"`, `revision: 1`, `hidden: false` and `account_identifier: null`; its `account` and `card` are those of the entry.

## Rules

- All or nothing: when one entry is refused, nothing of the call is stored.
- A payment added with a day in the period of a closed statement opens it, unless the statement does not ask for it: see [`reconcile_transactions`](reconcile_transactions.md#when-a-closed-statement-is-opened-again). One that was added from a statement and then lost its link keeps that statement from being closed, and opens it when it is closed.
- Two equal entries are two payments. The server does not look for a double, so look first.
- The category comes from the owner's merchants, as for a bank message: `auto`, `suggested` or `unidentified`. A row dated before the review start of its account is not on the review list: classify it by its id.
- **Value:** an amount in the base currency is its own base amount. Another one is converted at the published rate of its day; without a rate the row is stored with `base_amount: null` and valued later, as any other. Only `set_settlement` of [`adjust_transactions`](adjust_transactions.md) lays another billed amount over the value of a row, after a link of it was moved to a corrected entry, or after the owner adopts the original of the bill: a payment entered by hand can take the original amount and currency of its entry, one added from a statement cannot.
- **Undo:** put a wrong amount, day or time right with `correct` of [`adjust_transactions`](adjust_transactions.md). For a wrong account, direction or description, hide the row and add it again; `list_transactions` shows hidden rows with `filter: { "hidden": true }`.
- With `transactions` it works on the stored ledger and does not ask LINE.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field, a card sent as `account_id`, a card of another account, or a day out of range. `details.field` names it, such as `transactions[1].amount`. |
| `not_found` | An account or card that this account does not have, or a statement or entry that is not yours, of another statement or of an old version; another account's looks the same. |
| `conflict` | A refused entry or a stale comparison, see above; the key was used with other arguments (`details.reason: "idempotency_key_reused"`), or the operator turned these writes off (`"writes_disabled"`): tell the owner and do not retry. |
| `internal_error` | An unexpected failure. |
