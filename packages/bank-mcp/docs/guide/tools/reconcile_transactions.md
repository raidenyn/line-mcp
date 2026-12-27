# reconcile_transactions

**When to use:** To check a bank statement or card bill of the owner, to save it, to read saved ones again and to delete one. You read the bill; the ledger gets structured data only. Saving changes no transaction and no figure, and the ledger does not yet compare a statement with its transactions.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The account and its cards, from [`manage_accounts`](manage_accounts.md) `list_accounts` and `list_cards`. Only a statement in the base currency can be saved.

**Next steps:** `list` and `get` show what is saved, also in a later session.

## Actions

| Action | Arguments | What it does |
|---|---|---|
| `preview` | `statement`; `statement_id` for a correction | Checks the statement and writes nothing. |
| `save` | `statement`, `validation_token`, `idempotency_key`; `statement_id` and `expected_revision` for a correction | Stores what was previewed. |
| `list` | `account_id`, `limit`, `cursor`, all optional | The saved statements in the order of saving. |
| `get` | `statement_id`; `version_id`, `limit`, `cursor` optional | One statement with a version and a page of its entries. |
| `delete` | `statement_id`; then also `confirm_token`, `expected_revision`, `idempotency_key` | Removes a statement, in two calls. |

## The statement

| Field | Meaning |
|---|---|
| `account_id` | **Required.** The account the bill is of. |
| `statement_date` | **Required.** `YYYY-MM-DD`. |
| `currency` | **Required.** The billing currency, ISO 4217. |
| `page_count`, `pages` | **Required.** How many pages the bill has, 1 to 200, and which you read, each once. |
| `sections` | **Required.** 1 to 20, one for each card. |
| `bank_reference` | The bank's reference of this statement, 1 to 100 characters. |
| `period_from`, `period_to` | The period, `YYYY-MM-DD`. |
| `period_basis` | Required with a period: `statement` (printed on it), `adjacent_statement` (from the statement before or after) or `owner` (the owner said it). |
| `opening_balance`, `closing_balance` | Balances of the whole statement. |

A section has `entries` (required, may be empty), `card_id` (absent for what belongs to the account itself), `opening_balance` and `closing_balance`. An entry:

| Field | Meaning |
|---|---|
| `page` | **Required.** One of `pages`. |
| `description` | **Required.** As printed, 1 to 200 characters. |
| `direction` | **Required.** `debit` raises what is owed (purchase, fee, interest); `credit` lowers it (payment, refund, reversal). |
| `billed_amount` | **Required.** A decimal above zero as a text, in the billing currency. |
| `transaction_date`, `posting_date` | `YYYY-MM-DD`, or `MM-DD` when the bill shows no year. Do not add a year. |
| `transaction_time` | `HH:MM` or `HH:MM:SS`, only with `transaction_date`. |
| `original_amount`, `original_currency` | The amount of a purchase in another currency, both or none. |

A statement has at most 500 entries. Leave out what the bill does not show; `null` is refused. Amounts are texts, never numbers, with at most the digits of their currency.

```json
{ "action": "preview", "statement": {
  "account_id": "0c1f…", "statement_date": "2027-01-05", "currency": "THB",
  "period_from": "2026-12-06", "period_to": "2027-01-05", "period_basis": "statement",
  "page_count": 2, "pages": [1, 2], "opening_balance": "100.00", "closing_balance": "135.50",
  "sections": [ { "card_id": "5a9e…", "opening_balance": "100.00", "closing_balance": "135.50", "entries": [
    { "page": 1, "transaction_date": "2026-12-10", "posting_date": "2026-12-11", "description": "COFFEE BANGKOK", "direction": "debit", "billed_amount": "50.00" },
    { "page": 1, "posting_date": "2026-12-20", "description": "ANNUAL FEE", "direction": "debit", "billed_amount": "5.50" },
    { "page": 2, "posting_date": "2026-12-28", "description": "PAYMENT RECEIVED", "direction": "credit", "billed_amount": "20.00" }
  ] } ]
} }
```

**Balances** are what the owner owes: opening plus debits minus credits is the closing balance. A balance in the owner's favour is negative. For an account that holds money, send the balances with the opposite sign.

**Sections:** give a section to every card the bill prints, also one with zero balances or without entries. The balances of the sections have to add up to those of the statement, but a card that opens and closes at zero cannot be missed by arithmetic.

## Preview

`preview` answers `state`, `problems`, `warnings`, `checks` (the arithmetic of each section and of the whole, with `difference` = stated minus worked out), `overlaps`, `automatic_actions`, `entries`, `save_as`, `statement_id`, `current_revision` and `validation_token`.

A problem makes a draft:

| Code | What to do |
|---|---|
| `missing_pages` | Read the pages in `pages`, or ask the owner for them. |
| `period_unknown` | Take the period from a neighbouring statement or ask the owner. Do not guess. |
| `incomplete_date` | The entry at `place` has no date with a year. Ask the owner when it matters. |
| `balance_missing` | Look for the balance at `place`; leave it out when the bill has none. |
| `arithmetic`, `sections_total` | Read the amounts and directions of that part again. Never change a number only to make it fit. |

The warning `posting_outside_period` gives in `fits` the day of another year that lies in the period: check the year on the bill. It does not make a draft.

`save_as` says what `save` would do:

| `save_as` | Meaning |
|---|---|
| `open` | A statement without a problem. |
| `draft` | Kept with its problems, and can be corrected. |
| `unchanged` | It is saved as it is; `statement_id` names it. |
| `null` | The saved statement is open and this one differs. There is no token. |

## Saving and correcting

`save` needs the `validation_token` of the preview and an `idempotency_key`, new for each request of the owner; a repeat with the same arguments within 24 hours returns the stored answer. It answers `statement_id`, `version_id`, `version`, `revision`, `state`, `reused`, the codes of the problems and the ids of overlapping statements.

A statement is one for its account, statement date, cards and bank reference. Sending the same content again changes nothing and answers `reused: true`.

**A draft** is corrected by previewing with its `statement_id` and saving with `statement_id` and `expected_revision` (its current `revision`). That makes the next version; the older ones stay readable. The correction may change the date, the reference or the cards, but not the account.

**An open statement** is never replaced. Tell the owner what differs; when the new one is right, the owner can have the old one deleted and save again.

**A card that was moved** to another account after the statement was saved is refused like any card of another account. The saved statement stays readable. Delete it and save it under the new account.

**Overlaps:** statements that share a card (or are of one account where one has a section for the account itself) and have the same date or a common day. Show them to the owner; they do not stop a save. `automatic_actions` is not allowed while a statement is a draft (`draft`) or has an overlap (`overlap`).

## Reading

`list` answers `statements` and `next_cursor`. `get` answers `statement` (the current state), `version`, `versions`, `entries` and `next_cursor`; a cursor belongs to one version. `section` of an entry is the index that `place` uses.

## Deleting

Only when the owner says so. `{ "action": "delete", "statement_id": "…" }` changes nothing and answers `would_delete` (the date and the numbers of versions and entries), `warnings`, `confirm_token` and `current_revision`. Show these to the owner. Then send the same `statement_id` with `confirm_token`, `expected_revision` (the `current_revision`) and an `idempotency_key`; the three come together. All versions and entries are removed and `bank.db` is overwritten there.

The two warnings: copies and backups of the ledger may still hold the statement, and the server no longer knows that it was saved, so a later import is not recognised as a repeat. Transactions and totals stay as they are.

## What is never sent

No file or part of a file, no full card number (the last digits are enough), no password, PIN, CVV, one-time code, token or key. A description or reference that shows such a thing is refused: leave that part out. A credential without a sign of one cannot be recognised, so look before you send.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field. `details.field` is its path, such as `statement.sections[0].entries[3].billed_amount`. The value is not repeated. |
| `not_found` | An account, card, statement or version that the owner does not have. |
| `conflict` | See `details.reason`: `billing_currency` (not the base currency), `statement_exists` (name the draft with `statement_id` and `expected_revision`, or it is another statement's identity), `statement_open`, `stale_token` (preview again and show what differs), `idempotency_key_reused`, `writes_disabled` (the operator turned these writes off; tell the owner and do not retry). Without a reason, `current_revision` says that `expected_revision` is old. |
| `internal_error` | An unexpected failure. |
