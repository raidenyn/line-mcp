# reconcile_transactions

**When to use:** To check a bank statement or card bill of the owner, to save it, to compare a saved one with the ledger, to read saved ones again and to delete one. You read the bill; the ledger gets structured data only. Saving and comparing change no transaction and no figure.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The account and its cards, from [`manage_accounts`](manage_accounts.md) `list_accounts` and `list_cards`. Only a statement in the base currency can be saved.

**Next steps:** `compare` says what of a saved statement the ledger has. `list` and `get` show what is saved, also in a later session.

## Actions

| Action | Arguments | What it does |
|---|---|---|
| `preview` | `statement`; `statement_id` for a correction | Checks the statement and writes nothing. |
| `save` | `statement`, `validation_token`, `idempotency_key`; `statement_id` and `expected_revision` for a correction | Stores what was previewed. |
| `compare` | `statement_id`; `include_raw_text`, `limit`, `cursor` optional | Compares a saved statement with the ledger and changes nothing. |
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

## Comparing

`compare` first fetches new messages of the account's LINE chat, then compares the current version of the statement with the transactions and messages of that source. It stores nothing but what the fetch brings, needs no `idempotency_key`, and works with the writes turned off.

```json
{ "action": "compare", "statement_id": "9d2b…", "limit": 50 }
```

It answers `statement`, `base_currency`, `comparison_token`, `automatic_actions`, `scope`, `counts`, `gaps`, `arithmetic`, `items`, `next_cursor`, and on the first page `sources` and, when a fetch failed, `incomplete`. `scope` names the account, the cards and the days that were searched.

`items` are the entries in the order of saving, then the transactions in the period that no entry names. An item has `result`, `reasons`, `entry` (`null` for a transaction without one), at most 10 `transactions` with `transactions_total`, `settlement`, at most 5 blocking `messages` with `messages_total`, and `automatic_action`. Message text of transactions comes only with `include_raw_text`, shortened; a blocking message always shows its text.

### Results

| `result` | Meaning | What to do |
|---|---|---|
| `matched` | One transaction is this entry. | Nothing. |
| `settlement_difference` | One transaction is this entry, but its value in the base currency is not the billed amount, or it has none. | Show `settlement`; the base amount is not changed. |
| `description_difference` | Day and amount fit one transaction, the merchant does not. | Ask the owner whether it is the same purchase. |
| `amount_difference` | One transaction is near, with another amount. | Show both amounts. |
| `ambiguous` | Which transaction it is cannot be said. | Show the candidates and the reasons; never pick one by order. |
| `statement_only` | The ledger has nothing that fits. | See `automatic_action`. |
| `ledger_only` | A transaction of the period that no entry names. | It may belong to the next bill, or not be on this one. |
| `prior_decision` | Decided before: linked, hidden, marked, or its pairing rejected. | Do not add it again. |

### Reasons

| Reason | Meaning |
|---|---|
| `same_day`, `same_time` | Several were alike; the day of purchase or the time told them apart. |
| `date_differs`, `amount_differs`, `currency_differs` | The candidate differs in that. |
| `merchant_differs`, `merchant_missing` | The alert names another merchant, or none. |
| `settlement_differs`, `not_valued` | The base amount is not the billed one, or there is none yet. |
| `several_candidates` | More than one could be it, or one could be another entry's too. |
| `unassigned`, `card_unclear` | The transaction belongs to no record, or it is unclear which card paid. |
| `authorization_hold`, `correction_pending` | Its message shows a hold, or a proposed correction is not decided. |
| `hidden`, `marked_duplicate`, `linked_elsewhere`, `pairing_rejected`, `linked` | A decision made before. |
| `date_incomplete` | The entry has no complete date. |
| `near_cutoff` | A transaction without an entry near the end of the period: it may be on the next bill. |

### What could be done with an entry

`automatic_action` has `action` (`link`, `add` or `null`), `allowed` and `blocked_by`. **No tool links or adds yet**: show the owner what would be possible and why not. `automatic_actions` of the answer lists what blocks the whole statement.

| Code | Blocks | What to do |
|---|---|---|
| `draft` | all | Correct the draft. |
| `overlap` | all | Show the overlapping statements. |
| `refresh_failed` | all | The fetch failed; see `ledger_status` and compare again. |
| `not_caught_up` | all | The last fetch is older than the statement's days; compare again. |
| `unread_messages` | link, add | The refresh did not reach all messages; compare again. |
| `failed_read` | link, add | A message could not be read; show it and check the templates. |
| `deferred_read` | link, add | A message waits to be read again; compare again. |
| `near_cutoff` | link | The alert may be of a posting on the next or the last bill; ask the owner. |
| `unparsed_message` | add | No template reads a message with the amount or the merchant; show it. |
| `card_unidentified` | add | Give the card or account its identifier with `manage_accounts`. |
| `outside_period` | add | The entry is posted outside the period, or the period is not known. |

`gaps` lists every such condition that holds for any entry, whatever its result, with `messages` (a count), `since` or `card_id` where they apply.

### Arithmetic

`arithmetic.extracted` is the arithmetic of the statement as read. `arithmetic.linked` is the same over the same balances with the linked transactions in place of the entries, by their base amounts. `entries`, `linked_entries` and `unvalued` (linked without a base amount, left out) say how much of it is linked. Proposed pairs are not in it.

### Token and pages

`comparison_token` is the same as long as nothing that the comparison shows has changed; a category, tag or comment changes nothing. Later pages take `cursor` with the same `statement_id` and `include_raw_text`, and fetch nothing. When something changed in between, they answer `conflict` with `details.reason` `stale_comparison`: compare again without a cursor.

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
| `conflict` | See `details.reason`: `billing_currency` (not the base currency), `statement_exists` (name the draft with `statement_id` and `expected_revision`, or it is another statement's identity), `statement_open`, `stale_token` (preview again and show what differs), `stale_comparison` (compare again and show what differs), `idempotency_key_reused`, `writes_disabled` (the operator turned these writes off; tell the owner and do not retry). Without a reason, `current_revision` says that `expected_revision` is old. |
| `internal_error` | An unexpected failure. |
