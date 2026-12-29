# reconcile_transactions

**When to use:** To check a bank statement or card bill of the owner, to save it, to compare a saved one with the ledger, to link its entries to payments that are there, to read saved ones again and to delete one. You read the bill; the ledger gets structured data only. Saving and comparing change no transaction and no figure; linking changes the shown date of a payment and, on one of no account, its card. No action adds or removes a payment.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The account and its cards, from [`manage_accounts`](manage_accounts.md) `list_accounts` and `list_cards`. Only a statement in the base currency can be saved.

**Next steps:** `compare` says what of a saved statement the ledger has; `link` ties its entries to those payments. `list` and `get` show what is saved, also in a later session.

## Actions

| Action | Arguments | What it does |
|---|---|---|
| `preview` | `statement`; `statement_id` for a correction | Checks the statement and writes nothing. |
| `save` | `statement`, `validation_token`, `idempotency_key`; `statement_id` and `expected_revision` for a correction | Stores what was previewed. |
| `compare` | `statement_id`; `include_raw_text`, `limit`, `cursor` optional | Compares a saved statement with the ledger and changes nothing. |
| `link` | `statement_id`, `comparison_token`, `links`, `idempotency_key` | Ties entries to payments that are there. |
| `unlink` | `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason`, `idempotency_key` | Takes one link back. |
| `investigate` | `transaction_id`, `expected_revision`, `reason`, `evidence`, `idempotency_key`; `statement_id`, `entry_id` and `comparison_token` together or not at all; `owner_confirmed` optional | Puts a payment whose amount differs from the bill under investigation. |
| `resolve` | `investigation_id`, `expected_revision`, `outcome`, `reason`, `evidence`, `idempotency_key` | Ends an investigation with an outcome that the ledger shows. |
| `close` | `statement_id`, `comparison_token`, `expected_revision`, `idempotency_key` | Marks a statement closed. See [Closing](#closing-a-statement). |
| `defer` | `statement_id`, `comparison_token`, `to`, `transactions`, `reason`, `idempotency_key` | Records that payments are not of this bill. See [Deferring](#deferring-a-payment). |
| `undefer` | as `defer`, without `to` | Takes deferrals of this statement back. |
| `list` | `account_id`, `limit`, `cursor`, all optional | The saved statements in the order of saving. |
| `get` | `statement_id`; `version_id`, `limit`, `cursor` optional | One statement with a version and a page of its entries. |
| `delete` | `statement_id`; then also `confirm_token`, `expected_revision`, `idempotency_key` | Removes a statement, in two calls. |
| `stage` | `statement`, `statement_id`, `expected_revision`, `validation_token`, `idempotency_key` | Keeps a changed bill of an open statement beside the one in force. |
| `activate` | `statement_id`; `limit`, `cursor` optional | Reviews the staged version and changes nothing. |
| `activate` | `statement_id`, `confirm_token`, `expected_revision`, `reason`, `idempotency_key`; `decisions`, `overlap_ids` optional | Puts the staged version in force and settles all links. |
| `discard` | `statement_id`, `version_id`, `expected_revision`, `idempotency_key` | Takes a staged version away. |
| `confirm_overlap` | `statement_id`, `comparison_token`, `overlap_ids`, `reason`, `idempotency_key` | Records that overlapping statements are two bills. |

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
| `transaction_date`, `posting_date` | `YYYY-MM-DD`. When the bill shows no year, work it out from the period and the posting order as `line://skills/save-statement` says; `MM-DD` only for a day whose year is not settled. |
| `transaction_time` | `HH:MM` or `HH:MM:SS`, only with `transaction_date`. |
| `original_amount`, `original_currency` | The amount of a purchase in another currency, both or none. |
| `informational` | `true` for a line that the bill prints and does not post, such as a purchase of an earlier bill shown again; see [Lines that a bill only repeats](#lines-that-a-bill-only-repeats). |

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

## Lines that a bill only repeats

Some bills print a purchase again that an earlier bill posted, for example when they explain an instalment or a dispute. Send such a line with `informational: true`:

```json
{ "page": 1, "transaction_date": "2026-12-04", "posting_date": "2026-12-05", "description": "Starbucks Silom", "direction": "debit", "billed_amount": "3485.00", "informational": true }
```

It counts in no sum of the bill, makes no draft when it has no date, and is never added. `compare` gives it `prior_decision` with the reason `informational` and names the payments that have its amount. It takes none of them away from any other entry. To say that it is one of them, `link` it with `owner_confirmed` and a reason: it then has a reference, with the reason `referenced`, and the payment stays exactly as it was, also when another bill has linked it. `unlink` takes the reference back. An adjustment that the later bill posts by itself is not such a line: it is an entry of its own.

## Preview

`preview` answers `state`, `problems`, `warnings`, `checks` (the arithmetic of each section and of the whole, with `difference` = stated minus worked out), `overlaps`, `automatic_actions`, `entries`, `save_as`, `statement_id`, `current_revision`, `validation_token` and `replacement`.

A problem makes a draft:

| Code | What to do |
|---|---|
| `missing_pages` | Read the pages in `pages`, or ask the owner for them. |
| `period_unknown` | Take the period from a neighbouring statement or ask the owner. Do not guess. |
| `incomplete_date` | The entry at `place` has no day, or one without a year. Work it out from the period; ask the owner when that does not settle it. |
| `balance_missing` | Look for the balance at `place`; leave it out when the bill has none. |
| `arithmetic`, `sections_total` | Read the amounts and directions of that part again. Never change a number only to make it fit. |

The warning `posting_outside_period` gives in `fits` the day of another year that lies in the period: check the year on the bill. It does not make a draft.

`save_as` says what `save` would do:

| `save_as` | Meaning |
|---|---|
| `open` | A statement without a problem. |
| `draft` | Kept with its problems, and can be corrected. |
| `unchanged` | It is saved as it is; `statement_id` names it. |
| `null` | The saved statement is open and this one differs. There is no token for `save`. |

`replacement` is `null` except for a changed submission of an open statement. There it has `save_as` (`staged`, or `unchanged` when this content is staged already) and the `validation_token` that `stage` needs.

## Saving and correcting

`save` needs the `validation_token` of the preview and an `idempotency_key`, new for each request of the owner; a repeat with the same arguments within 24 hours returns the stored answer. It answers `statement_id`, `version_id`, `version`, `revision`, `state`, `reused`, the codes of the problems and the ids of overlapping statements.

A statement is one for its account, statement date, cards and bank reference. Sending the same content again changes nothing and answers `reused: true`.

**A draft** is corrected by previewing with its `statement_id` and saving with `statement_id` and `expected_revision` (its current `revision`). That makes the next version; the older ones stay readable. The correction may change the date, the reference or the cards, but not the account.

**An open statement** is never changed by `save`. Tell the owner what differs; when the new one is right, stage it (see [Replacing an open statement](#replacing-an-open-statement)), or the owner can have the old one deleted and save again.

**A card that was moved** to another account after the statement was saved is refused like any card of another account. The saved statement stays readable. Delete it and save it under the new account.

**Overlaps:** statements that share a card (or are of one account where one has a section for the account itself) and have the same date or a common day. Show them to the owner; they do not stop a save. `automatic_actions` is not allowed while a statement is a draft (`draft`) or has an overlap that the owner has not confirmed (`overlap`).

**The state of a statement** is `draft`, `open` or `reconciled`, which means closed. `list`, `get` and the `statement` of a comparison also show:

- `closed_at`: the time it was closed, a time only while the state is `reconciled`, else `null`.
- `reopened`: `null`, or `reasons` and `at` from the time a closed statement was opened again until it is closed again.

### Two bills that overlap

When the owner looked at both and says they are different bills, `compare` one of them and send `confirm_overlap` with that `comparison_token`, the ids of the others and the reason in the words of the owner:

```json
{ "action": "confirm_overlap", "statement_id": "9d2b…", "comparison_token": "41c7…", "overlap_ids": ["71aa…"], "reason": "The bank issued a second bill for the new card.", "idempotency_key": "overlap-1" }
```

It answers `statement_id`, `confirmed` and `automatic_actions`. A confirmed overlap is still shown, with `reviewed: true`, and blocks neither statement. It holds only while both cover what they covered then (account, cards, statement date and period); corrected entries or links do not end it. It cannot be taken back: a wrong confirmation is settled by deleting or replacing one of the two. A bill saved twice is deleted and not confirmed.

## Replacing an open statement

When a bank reissues a bill or the reading of one was wrong, `preview` the right bill with the `statement_id` and `stage` it. The version in force stays in force for every read, comparison, link and addition: staging changes no transaction, link or figure.

```json
{ "action": "stage", "statement_id": "9d2b…", "expected_revision": 1, "validation_token": "5f0a…", "idempotency_key": "stage-1", "statement": { "account_id": "…", "statement_date": "2027-01-05", "currency": "THB", "page_count": 1, "pages": [1], "sections": [ { "entries": [] } ] } }
```

It answers `statement_id`, its new `revision`, `reused`, `overlaps` (the ids of the statements that the staged version overlaps) and `staged` with `version_id`, `version`, `state`, `problems` and `created_at`. A bill with a problem is staged as a draft. A second changed bill takes the place of the staged one; the earlier one stays readable with `get` and its `version_id`. While a version is staged, `list` and `get` show `staged`, and `get` with its `version_id` returns its entries. The staged version may have another date, reference, period or cards, not another account.

```json
{ "action": "discard", "statement_id": "9d2b…", "version_id": "31c5…", "expected_revision": 2, "idempotency_key": "discard-1" }
```

`discard` takes the staged version away and raises the revision; the version stays readable. Deleting the statement removes staged versions too and counts them.

### The review

`activate` with the `statement_id` only fetches new messages and reviews the staged version against the one in force. It changes nothing, and it can be read while the writes are off.

```json
{ "action": "activate", "statement_id": "9d2b…", "limit": 50 }
```

It answers `statement_id`, `current_revision`, `active` and `staged` (each with `version_id`, `version`, `state`, `problems`, `statement_date`, `bank_reference`, `period_from`, `period_to`, `cards` and `entries`), `changes` (`unchanged`, `removed`, `added`), `links` (`kept`, `to_review`), `items`, `overlaps` of the staged version with `reviewed` where a confirmation holds, `blocked_by`, `automatic`, `confirm_token`, `next_cursor` and the fetch fields of `compare`. A staged draft has `blocked_by: ["draft"]` and no token: stage the bill again with all its pages.

An entry is unchanged when card, dates, time, description, direction, amounts and whether it is informational are the same and both versions have as many such entries. A link of an unchanged entry whose message still says the same is **kept** without a decision. Every other link and reference needs the owner. `items` lists those first, then the entries that disappear, then the new ones:

```json
{ "kind": "link", "link_id": "b3c4…", "reasons": ["entry_changed"], "entry": { "entry_id": "02bc…", "description": "Cafe", "billed_amount": "120.00" },
  "transaction": { "id": "6d21…", "amount": "120.00" }, "added_from_statement": false, "candidates": [ { "entry_id": "5e90…" } ], "candidates_total": 1 }
{ "kind": "reference", "link_id": "c1d2…", "reasons": ["entries_alike"], "entry": {}, "transaction": {}, "added_from_statement": false, "candidates": [], "candidates_total": 0 }
{ "kind": "entry_removed", "entry": { "entry_id": "88f1…", "description": "Old fee" } }
{ "kind": "entry_added", "entry": { "entry_id": "5e90…", "description": "Cafe Silom" } }
```

| `reasons` | Meaning |
|---|---|
| `entry_changed` | The entry is not in the staged version as it was. |
| `entries_alike` | The number of equal entries differs, so which is which cannot be said. |
| `evidence_changed` | The message of the linked payment says something else than when it was linked, or than when it was hidden or marked as a duplicate. |

`transaction` is the payment as `list_transactions` shows it, with amounts as decimals. `candidates` are at most 10 free entries of the same card, direction and kind with the same original amount or description; they only help, any free entry can be chosen. `added_from_statement` says that the payment was added from this bill: it stays counted when its link is dropped. Later pages take `cursor` with the same `statement_id`; when something changed in between they answer `stale_token`.

`automatic` says whether the staged version could be put in force without the owner: `allowed`, and `blocked_by` with every reason against it, each once, in the order below. It is on every page and changes nothing else of the review. `allowed` is `true` when the staged version differs from the one in force only in the billed amounts of purchases and credits that print an original in another currency than the bill, with totals that follow, and nothing stands in the way of settling those. Page numbers, the page count and the order of cards and entries are no difference. `refresh_failed`, `not_caught_up`, `unread_messages` and `deferred_read` can pass by themselves: review again later.

| Code of `blocked_by` | Meaning | What to do |
|---|---|---|
| `draft` | The staged version is a draft. | Stage the bill again with all its pages. |
| `overlap` | It overlaps a statement and nobody confirmed that they are two bills. | Ask the owner. |
| `statement_changed` | Another statement date, reference, currency, period or basis of it, or other cards. | Review with the owner. |
| `entries_changed` | An entry is new, missing, or differs other than in the billed amount of a foreign purchase or credit. | Review with the owner. |
| `totals_changed` | Another opening balance, or a closing balance that does not follow from the entries. | Check the reading of the bill. |
| `entries_alike` | Entries that say the same are billed at amounts that do not say which is which. | Review with the owner. |
| `stale_replay` | It says what a version says that was in force before. | Ask which bill is the newer one. When it is the staged one, go on with the owner's decisions, since no `order_basis` passes this; else `discard` it. |
| `refresh_failed` | The source of the statement could not be read. | Review again later. |
| `not_caught_up` | The source is not read up to today. | Review again later. |
| `unread_messages` | Messages of the days of a changed purchase are not read. | Review again later. |
| `failed_read` | A message of those days failed to be read. | Fix the template with the owner. |
| `deferred_read` | A message of those days waits to be read again. | Review again later. |
| `near_cutoff` | The alert of a changed purchase could be that of the next or last bill. | Review with the owner. |
| `evidence_changed` | The message of a linked payment says something else than when it was linked, hidden or marked. | Review with the owner; `accept_evidence` of `adjust_transactions` ends it when they say the decision still holds. |
| `correction_pending` | A changed purchase has a proposed correction. | Decide about it with the owner. |
| `hidden` | The payment of a changed purchase is hidden. | Ask the owner. |
| `marked_duplicate` | It is marked as a duplicate. | Ask the owner. |
| `settlement_reversed` | The owner took its settlement back. | Ask the owner. |
| `original_differs` | It does not show the original amount and currency of its entry. | Review with the owner. |
| `under_investigation` | The payment or the entry of a changed purchase has an open investigation. | Resolve it first. |

The reasons of a link hold only for a purchase that is billed anew, but for `evidence_changed`. A reference gives no reason.

### Activating

Only when the owner agrees. Every link to review needs one decision, `entry_id` to move it or `drop: true`:

```json
{ "action": "activate", "statement_id": "9d2b…", "confirm_token": "77e1…", "expected_revision": 2, "reason": "The bank sent a corrected bill.",
  "idempotency_key": "activate-1", "decisions": [ { "link_id": "b3c4…", "entry_id": "5e90…" }, { "link_id": "c1d2…", "drop": true } ],
  "overlap_ids": ["41aa…"] }
```

It fetches new messages first, so a message that changes a linked payment refuses the token. The switch happens as a whole or not at all, and adds, hides or deletes no payment. A kept or moved link gets a new `link_id`; an `unlink` with an old one answers `stale_link`, and an old `entry_id` is `not_found`. A moved link lays the printed day of the new entry over the payment and is in its history as `relink`; a dropped one gives the payment back what it had, as `unlink` does. A settled payment (`settlement`) that is moved takes the billed amount of the new entry when that entry prints the original amount and currency of the payment, and else loses the settlement; a kept link keeps it. An adopted payment (its row shows the original of a bill) moves only to an entry that prints the same original amount and currency, else the move is refused with `amount_differs`: drop the link, or take the adoption back with `unset_settlement` first. A dropped link takes the whole adoption with it. `overlap_ids` confirms overlaps of the staged version that are two bills.

It answers `statement_id`, `version_id`, `version`, `previous_version_id`, `revision`, `kept`, `moved` (with `old_link_id`, `entry_id`, `transaction_id`, `link_id`, `link_revision`, `revision`, `date`, `occurred_at`, `account_id`, `card_id`), `dropped` (with `link_id`, `transaction_id`, `revision`, `still_counted`) and `overlaps_confirmed`. An item of `moved` or `dropped` whose payment was or is settled also has `base_amount`, `rate`, `converted` and `settlement`, and `amount` and `currency` when an adoption was or is on it: tell the owner which totals changed.

`still_counted: true` marks a payment that was added from the bill and is still in the totals although no entry has it. Ask the owner. When it was never paid, or its card or direction was wrong, hide it with `adjust_transactions` (the `revision` of `dropped`), compare again and add the right entry. A wrong amount or day is corrected instead (`correct` of `adjust_transactions`), and then compared again and linked. The amount here is `original_amount` of a purchase in another currency, else the billed one. When only the day, the text, or the billed amount of a purchase in another currency changed, move the link instead; a hidden payment can keep the right entry from being added, so `restore` it and link it with `owner_confirmed`.

A refused call changes nothing and answers `conflict` with the first of these in `details.reason`:

| `reason` | Meaning | What to do |
|---|---|---|
| `writes_disabled` | The operator turned these writes off. Only the confirming call answers it. | Tell the owner; do not retry. |
| (none) | `current_revision` says that `expected_revision` is old. | Review again. |
| `nothing_staged` | There is no staged version. | Stage the bill. |
| `blocked` | The staged version is a draft. | Stage the bill again with all its pages. |
| `statement_exists` | Another saved statement has this account, date, cards and reference. | Show the owner that statement. |
| `stale_token` | Something changed since the review. | Review again and show what differs. |
| `not_automatic` | Only with `automatic`: `details.blocked_by` has a reason against it. Nothing changed. | Review again, show the owner the reasons and go on with their decisions. |
| `not_in_review` | A decision names a kept link. | Leave it out. |
| `undecided` | `link_ids` have no decision. | Ask the owner about each. |
| `overlap_unreviewed` | `statement_ids` overlap and are not confirmed. | Ask whether they are other bills, then send `overlap_ids`. |
| `refused` | `details.refused` names each move that does not fit, with `reason` `entry_linked`, `other_kind` (a link moves to a posted entry, a reference to an informational one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` or `amount_differs`, or `under_investigation` with its `investigation_id`, which goes before the others. | Drop the link, or settle the payment first. A pair under investigation waits until it is resolved. |

### Accepting a newer bill

When `automatic.allowed` is `true`, the owner has to decide nothing. Put the staged version in force with `automatic: true` and `order_basis`, without `decisions` or `overlap_ids`:

```json
{ "action": "activate", "statement_id": "9d2b…", "confirm_token": "77e1…", "expected_revision": 2,
  "reason": "The bank billed the purchases abroad again at the rate of the day.", "automatic": true, "order_basis": "printed",
  "idempotency_key": "accept-1" }
```

`order_basis` says who knows that the staged bill is the newer one: `printed` when the bill shows it, such as "revised", a version number or a print date apart from the statement date, and `owner` when the owner said so. The server cannot check it. It is kept in the history of each payment that the switch settles.

It fetches new messages and judges again inside the switch. It puts the version in force, keeps every link and reference, and settles the payment of each link whose entry is billed anew at the new amount. State, category, tags, comment, day and account of a payment stay, and an adopted original stays. No payment is added, removed or hidden. A link whose entry is billed as before changes neither history nor revision.

It answers as `activate` does, with `moved`, `dropped` and `overlaps_confirmed` empty, `kept` counting all links and references, and:

| Field | Meaning |
|---|---|
| `order_basis` | What the call said. |
| `settled` | One element per settled payment, in the order of the entries of the version before: `old_link_id`, `link_id`, `link_revision`, `entry_id`, `transaction_id`, `revision`, `old_base_amount` (what the payment counted with before, `null` without a value), `base_amount`, `rate`, `converted` and `settlement`, and `amount` and `currency` with an adoption. |

Tell the owner the old and new amounts and which totals changed. `unset_settlement` of `adjust_transactions` takes one settlement back, and `unlink` gives a payment what it had before its first link.

## Reading

`list` answers `statements` and `next_cursor`. `get` answers `statement` (the current state), `version`, `versions`, `entries` and `next_cursor`; a cursor belongs to one version. `section` of an entry is the index that `place` uses.

## Comparing

`compare` first fetches new messages of the account's LINE chat, then compares the current version of the statement with the transactions and messages of that source. It stores nothing but what the fetch brings, needs no `idempotency_key`, and works with the writes turned off.

```json
{ "action": "compare", "statement_id": "9d2b…", "limit": 50 }
```

It answers `statement`, `base_currency`, `comparison_token`, `automatic_actions`, `scope`, `counts`, `gaps`, `arithmetic`, `closure`, `items`, `next_cursor`, and on the first page `sources` and, when a fetch failed, `incomplete`. `scope` names the account, the cards and the days that were searched.

`items` are the entries in the order of saving, then the transactions that no entry names: those in the period, and those listed whatever their day or for being unassigned (see below). An item has `result`, `reasons`, `entry` (`null` for a transaction without one), at most 10 `transactions` with `transactions_total`, `settlement`, at most 5 blocking `messages` with `messages_total`, `automatic_action` and `resolved`. Message text of transactions comes only with `include_raw_text`, shortened; a blocking message always shows its text.

### Results

| `result` | Meaning | What to do |
|---|---|---|
| `matched` | One transaction is this entry. | Nothing. |
| `settlement_difference` | One transaction is this entry, but its value in the base currency is not the billed amount, or it has none. | Show `settlement`; the base amount is not changed. |
| `description_difference` | Day and amount fit one transaction, the merchant does not. | Ask the owner whether it is the same purchase. |
| `amount_difference` | One transaction is near, with another amount. | Show both amounts and the bank message. See the action `investigate` of `automatic_action`. |
| `ambiguous` | Which transaction it is cannot be said. | Show the candidates and the reasons; never pick one by order. |
| `statement_only` | The ledger has nothing that fits. | See `automatic_action`. |
| `ledger_only` | A listed transaction that no entry names. | It may belong to the next bill, or not be on this one. |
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
| `evidence_changed` | The message of a linked payment no longer says what it said when it was linked, hidden or marked. Show both, and ask whether the link still holds; `accept_evidence` of `adjust_transactions` ends it when it does. |
| `under_investigation` | The entry or a transaction that it names has an open investigation of a differing amount. It is last among the reasons, and the entry has no action until the investigation is resolved. |
| `deferred_here` | Another statement left the payment to this one. |
| `deferred` | This statement left the payment to another bill. |
| `possible_double` | A late alert and a purchase added from a statement may be one payment (`possible_duplicates` of the transaction names the other). Ask the owner, and mark the alert with `duplicates` of `classify_transactions` when they are one. |

A transaction that is linked to another statement, or marked as a duplicate of one that is, is a candidate of an entry only by its amount: the same amount and currency, or an amount (the base amount for a purchase in another currency) within a tenth on the days of the purchase, or a purchase in another currency that has no base amount. Its merchant alone does not make it one. So an amount more than a tenth apart, such as an adjustment of 10.00 posted beside a purchase of 3485.00, is a posting of its own and can be added. A hidden transaction that was added from a statement is a candidate only of an entry of its own card with exactly its amount and currency.

### What could be done with an entry

`automatic_action` has `action` (`link`, `add`, `settle`, `investigate` or `null`), `allowed` and `blocked_by`. `link` carries out `link`; [`add_transactions`](add_transactions.md) carries out `add`, with the `statement_id`, the `comparison_token` and the `entry_id` of each entry. For an entry that is not allowed, show the owner why; an entry that is not in the ledger at all can be added [at the owner's word](add_transactions.md#at-the-owners-word). An item of an entry with a link has `link` with its `link_id` and `revision`, else `null`. `automatic_actions` of the answer lists what blocks the whole statement.

`settle` is the action of a posted entry with a link whose payment does not show the billed amount, a payment without a value included: the billed amount can then lie over its value, by `set_settlement` of [`adjust_transactions`](adjust_transactions.md) with the `link_id` of the item. It is offered when the direction is the same and the amounts fit: the printed original in another currency than the base one is the amount of the message, and else a payment in the base currency has the printed original, or without one the billed amount. A third offer adopts the original of the bill: the message or the payment as entered has only the base currency, the entry prints another one, and the payment does not show it yet. The amounts need not agree, and the value may be the billed amount already, so `settlement.difference` may be `"0.00"`. It is never allowed by itself (`original_unconfirmed`), and the owner's yes goes with `adopt_original` of `set_settlement`. A payment added from a statement gets none. A hidden or marked payment gets no `settle`, and after a settlement nothing is offered, but for an adopted payment whose next entry has another billed amount. A `settle` that is not allowed changes nothing.

`investigate` is offered where the bill and the bank message disagree about the original amount, and puts the payment under investigation without changing any figure. There are two cases: an entry that is `amount_difference`, with its one candidate; and an entry linked to a payment, neither hidden nor marked, whose message now says another amount than at the link, in the currency of the entry, that is not the amount of the entry. The second goes before `settle`. An entry that is or names something under investigation has no action, and its result and the counts stay as they are.

| Code | Blocks | What to do |
|---|---|---|
| `draft` | all | Correct the draft. |
| `overlap` | all | Show the overlapping statements; when they are two bills, `confirm_overlap`. |
| `refresh_failed` | all | The fetch failed; see `ledger_status` and compare again. |
| `not_caught_up` | all | The last fetch is older than the statement's days; compare again. |
| `unread_messages` | link, add, settle, investigate | The refresh did not reach all messages; compare again. |
| `failed_read` | link, add, settle, investigate | A message could not be read; show it and check the templates. |
| `deferred_read` | link, add, settle, investigate | A message waits to be read again; compare again. |
| `near_cutoff` | link, settle, investigate | The alert may be of a posting on the next or the last bill; ask the owner. For `settle` and for `investigate` of a linked payment the day is that of the message, not the printed one that the link laid over it. |
| `evidence_changed` | link, settle | The message changed since a decision about this payment; show it, and link or settle with `owner_confirmed`, or accept it with `accept_evidence` of `adjust_transactions`, when the owner says so. |
| `unparsed_message` | add | No template reads a message with the amount or the merchant; show it. |
| `card_unidentified` | add | Give the card or account its identifier with `manage_accounts`. |
| `outside_period` | add | The entry is posted outside the period, or the period is not known. |
| `correction_pending` | settle | The payment has a proposed correction; the owner accepts or rejects it first. |
| `original_in_base` | settle | The bill prints the original amount in the base currency; show both amounts and ask whether the billed one is the value. |
| `original_missing` | settle | The bill prints no original amount; ask whether the billed amount is that of this payment. |
| `original_unconfirmed` | settle | The message or the payment as entered has only the base currency and the bill prints another one; show both and ask whether the payment is to count with the original of the bill. After the owner's yes, send `set_settlement` with `adopt_original: true` and `owner_confirmed: true`. |
| `settlement_reversed` | settle | The owner took a settlement of this link back; ask before you settle it again. |

`gaps` lists every such condition that holds for any entry, whatever its result, with `messages` (a count), `since` or `card_id` where they apply. `near_cutoff` and `evidence_changed` of a linked entry are in it only while its `settle` or `investigate` is offered, and the codes of its payment alone only then, and the last five codes, each about one pair, are never in it.

### Arithmetic

`arithmetic.extracted` is the arithmetic of the statement as read. `arithmetic.linked` is the same over the same balances with the linked transactions in place of the entries, by their base amounts. `entries`, `linked_entries` and `unvalued` (linked without a base amount, left out) say how much of it is linked. Proposed pairs are not in it.

### What keeps the statement from being closed

`closure` is `{ closable, unresolved }`. `unresolved` lists every condition that holds, each with `code` and `count`: how many entries or transactions it is about, `null` when it is about the statement or its source as a whole. `closable` is `true` when the list is empty. An item has `resolved: false` when a condition is about it. `closure` changes no `automatic_action`, and it allows and blocks no other action.

A transaction of the bill is one that an entry is linked to, or one of the period that no entry names and no other statement linked. A comparison also lists, whatever their days, the payments that were added from this statement and lost their link, unless they are hidden or marked, those that another statement deferred to this one, and each unassigned one of all searched days that no other statement linked.

| Code | It holds when | Way out |
|---|---|---|
| `draft` | The statement is a draft. | Correct the draft. |
| `overlap` | Another statement overlaps and the two are not confirmed as two bills. | Show both; `confirm_overlap` when they are. |
| `staged_version` | A new version of the statement waits for a decision. | Show it; `activate` or `discard`. It passes once the version is decided. |
| `refresh_failed` | The fetch of the chat failed. | See `ledger_status` and compare again. |
| `not_caught_up` | The last fetch is older than the statement's days. | Compare again. |
| `unread_messages` | Messages of the searched days are not read yet. | Compare again; it passes once the chat is read. |
| `failed_read` | A message of those days, or of a transaction of the bill, could not be read. | Show it and check the templates. |
| `deferred_read` | Such a message waits to be read again. | Compare again; it passes once it is read. |
| `entry_open` | A posted entry has no link. | `link` it, or [add](add_transactions.md) the purchase. |
| `hidden_link` | The payment of an entry is hidden. | `restore` of [`adjust_transactions`](adjust_transactions.md), or `unlink` and link another. |
| `duplicate_link` | The payment of an entry is marked as a duplicate. | Take the mark off with `duplicates` of `classify_transactions`, or `unlink` and link the other. |
| `not_at_billed_amount` | The payment of an entry has no value in the base currency, or another than the billed amount. | `set_settlement` of [`adjust_transactions`](adjust_transactions.md). |
| `possible_double` | A purchase of the bill and a late alert may be one payment, and one of the two came from a statement. | Ask the owner; when they are one, `duplicates` of `classify_transactions`, else answer the alert there, which makes it `checked`. |
| `transaction_open` | A listed transaction has no entry and is neither hidden, marked nor deferred by this statement. | Ask the owner: `link` it to an entry, hide it, mark it, or `defer` it. |
| `evidence_changed` | The message of a transaction of the bill changed since a decision about it. | Show both; `accept_evidence` of `adjust_transactions`, or a new link with `owner_confirmed`. |
| `correction_pending` | A transaction of the bill has a proposed correction. | The owner accepts or rejects it. |
| `under_investigation` | An entry or a transaction of the bill has an open investigation. | `resolve` it. |
| `extracted_difference` | The statement as read does not add up to its closing balance, or cannot be checked. | Correct the statement. |
| `linked_difference` | The linked payments do not add up to the closing balance, or an entry's payment has no value. | Settle the other conditions; a difference that stays means the bill and the ledger disagree. |

### Token and pages

`comparison_token` is the same as long as nothing that the comparison shows has changed; a category, tag or comment changes nothing. Later pages take `cursor` with the same `statement_id` and `include_raw_text`, and fetch nothing. When something changed in between, they answer `conflict` with `details.reason` `stale_comparison`: compare again without a cursor.

## Linking

A link says that one entry of a saved statement is one payment of the ledger. Compare first; `link` takes the `comparison_token` of that comparison.

```json
{ "action": "link", "statement_id": "9d2b…", "comparison_token": "41c7…", "idempotency_key": "link-1", "links": [
  { "entry_id": "77aa…", "transaction_id": "e10f…" },
  { "entry_id": "02bc…", "transaction_id": "6d21…", "owner_confirmed": true, "reason": "Paid at the hotel, the owner has the receipt." }
] }
```

`links` has 1 to 500 pairs, no entry and no transaction twice. A pair of an informational entry changes nothing of the payment and makes a reference. Without `owner_confirmed` a pair is linked only when the comparison has for that entry the action `link`, allowed, with this transaction. With `owner_confirmed: true` and a `reason` the owner can link a pair that is ambiguous, was rejected before, differs in merchant, day or currency, or that a gap blocks. `reason` is refused without `owner_confirmed`.

`link` first fetches new messages, so a message that came since the comparison answers `stale_comparison`. All pairs are stored or none.

**What a link changes:** the payment gets the printed day of purchase, with the time when the bill prints one; an entry with a posting date only gives none. A payment of no account gets the card or account of the bill. Amount, base amount, category, tags, comment and origin stay. `list_transactions` shows the link in `statement_links`, the values of the message in `overrides`, and `evidence_changed` when the message later says something else. A row whose identifier now belongs to another card or account than the one it is tied to keeps `evidence_changed` also after a confirmed link, until its message fits again, the owner accepts it with `accept_evidence` of `adjust_transactions`, the identifier is corrected with `manage_accounts`, or the tie is taken back (`unlink`, then `revert` of an assignment that is left).

It answers `statement_id` and `linked`, each pair in the order of the call with `entry_id`, `transaction_id`, `link_id`, `link_revision`, `revision`, `date`, `occurred_at`, `account_id` and `card_id` as they are after it.

A refused pair makes the answer `conflict`, and `details.refused` has its place, both ids and the first reason that holds:

| `reason` | Meaning | What to do |
|---|---|---|
| `under_investigation` | The entry or the payment has an open investigation (`investigation_id`), also with `owner_confirmed`. | Resolve it first; `unlink` still works. |
| `entry_linked` | The entry has a link. | `unlink` it first, when the owner says it is wrong. |
| `transaction_linked` | The payment has a link; `link_id` and `statement_id` name it. | Show the owner the other statement. |
| `wrong_source` | The payment is of another chat or source. | Do not link; it is not this bill's payment. |
| `wrong_account` | The payment is of another card or account. | Ask the owner which card paid. |
| `hidden` | The payment is hidden. | Restore it with `adjust_transactions` when the owner says so. |
| `marked_duplicate` | It is marked as a duplicate of `duplicate_of`. | Link the other one, or unmark it. |
| `correction_pending` | A proposed correction is not decided. | Let the owner decide it with `classify_transactions`. |
| `direction_differs`, `amount_differs` | The entry and the payment are not the same money. | Do not link. |
| `not_compared` | No item of the comparison names the payment. | Compare again and take a payment that an item names. |
| `not_certain` | Without the owner; `result`, `reasons` and `blocked_by` say why. | Ask, then send `owner_confirmed` and their reason. |

A statement that is a draft or overlaps another cannot be linked, also with confirmation: `details.reason` `blocked` with `blocked_by`.

### Taking a link back

Only when the owner says so.

```json
{ "action": "unlink", "statement_id": "9d2b…", "comparison_token": "8f10…", "link_id": "b3c4…", "expected_revision": 1,
  "reason": "Another purchase of the same amount.", "idempotency_key": "unlink-1" }
```

`expected_revision` is the `revision` of the link, from `statement_links` or the item. The payment gets back what it had before, as its message says it now. The pairing is kept as rejected, so only the owner can have it linked again, under the same `link_id`. It answers `statement_id` and the same fields as one pair of `link`. An old revision answers `conflict` with `stale_link`, `current_revision` and `active`.

An `unlink` also takes a settlement of the link away, an adopted original with it: the payment gets back what it had before the link, its value included, and the next link of the pair begins without the memory of a settlement that was taken back.

## Deferring a payment

A `ledger_only` payment that is not on this bill, only at the owner's word. `to` is `next_bill` when it is on a later bill of this account, and `elsewhere` when it is of another card, account or an earlier bill. `transactions` holds 1 to 100 of `transaction_id` and `expected_revision`, none twice.

```json
{ "action": "defer", "statement_id": "9d2b…", "comparison_token": "…", "to": "next_bill",
  "transactions": [{ "transaction_id": "a41f…", "expected_revision": 1 }],
  "reason": "it will be on the next bill", "idempotency_key": "…" }
```

It answers `statement_id` and `deferred`, each with `transaction_id`, `revision`, `to` and `deferred_at`; `undefer` answers `undeferred` with `transaction_id` and `revision`. Neither fetches. The payment stays in every list and total, and the history of its row keeps both steps. The statement then shows it with the reason `deferred`, and does not ask for it. All are stored or none.

A `next_bill` payment is asked for by the next bill of the account: the saved statement, drafts included, with a known period that ends later and a section that could hold the payment; of several the one with the earliest last day, then the earliest first day, then the first saved. It is worked out at each read, so a bill that is saved later takes it over. That bill lists it with `deferred_here`, whatever its day, until it is linked, hidden, marked or deferred there, or linked elsewhere. An `elsewhere` payment is asked for by no other bill because of that.

A deferral ends with `undefer`, with a link of the payment on this statement, with the deletion of this statement, and when the payment shows another amount, currency, day, direction, account or card than when it was deferred, leaving aside a link and a settlement.

A `defer` is refused with `conflict`: `stale_comparison`, `blocked` with `blocked_by` for a draft or an unconfirmed overlap, else `details.refused` with `field`, `transaction_id` and the first reason of each payment that does not fit. `undefer` works on a draft and has `stale` and `not_deferred`. An id that the owner does not have is `not_found`.

| Reason | Meaning |
|---|---|
| `stale` | The revision is another one (`current_revision`). |
| `under_investigation` | The payment has an open investigation. |
| `already_deferred` | This statement deferred it already (`to`). |
| `not_ledger_only` | The comparison does not give it as a transaction without an entry that is `ledger_only` (`result`, `reasons`, when it lists it). |
| `unassigned` | `next_bill` for a payment of no account; assign it, or use `elsewhere`. |
| `belongs_here` | `elsewhere` for a payment of a card or account of this bill with a day in its period. Defer it to the next bill only when the owner expects it there; for a purchase of an earlier bill, correct its day or link it on that bill. |

## Closing a statement

When `compare` answers `closure.closable: true`, send `close` with its `comparison_token` and the `revision` of the statement. It fetches first, judges everything again and stores the state `reconciled` with `closed_at`; `list`, `get` and `compare` show it as closed. It answers `statement_id`, `state`, `closed_at` and `revision`. No transaction, link or total changes, and nothing else is confirmed: a condition that fails cannot be passed.

```json
{ "action": "close", "statement_id": "9d2b…", "comparison_token": "…", "expected_revision": 3, "idempotency_key": "…" }
```

A `close` is refused with `conflict` by the first of these, and stores nothing: `current_revision` for another revision of the statement; `stale_comparison`; `already_closed` with `closed_at`; `not_closable` with `unresolved`, one object for each [condition](#what-keeps-the-statement-from-being-closed) with `code`, `count` and `items` (`entry_id` and `transaction_id`, at most 100, or `null`), and for `overlap` also `statement_ids`.

A closed statement can still be previewed, staged, discarded, compared, linked and deleted as an open one. `save` of the same content answers `unchanged`, and of another content is refused with `statement_open`.

### When a closed statement is opened again

A call or a refresh that changes something a closed statement rests on sets it back to `open` in the same step: `closed_at` becomes `null`, the `revision` rises, and `reopened` holds `at` and `reasons`. It stays open, with these first reasons, until it is closed again, also when the cause goes away. The writes that stay allowed with the guard off open statements too.

`reasons` lists what changed since the closing, then the [conditions](#what-keeps-the-statement-from-being-closed) that now fail:

| `reasons` | Meaning |
|---|---|
| `version_changed` | Another version of the statement is in force. |
| `coverage_changed` | The period or the cards that the statement covers changed. |
| `linked_row_changed` | A linked payment or its link changed, in the same version. |
| `deferral_ended` | A deferral of this statement ended. |

These leave a statement closed: a category, a tag, a comment, a merchant that makes no late alert, a refund pair, a failed or late fetch, a message that no template reads, a staged version and its `discard`, and a change of a transaction that the statement does not ask for. The conditions `staged_version`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read` and `deferred_read` never open one.

A deferral ends by itself when the payment shows another amount, currency, day, direction, account or card than when it was deferred, with a link of it on the deferring statement, and with that statement.

## Investigating a differing amount

`investigate` keeps the reason and the evidence of a difference between a bill and a bank message and changes no figure. The row then has `investigation` in `list_transactions` and is on the `needs_review` list until the investigation is resolved.

```json
{ "action": "investigate", "statement_id": "…", "entry_id": "…", "comparison_token": "…", "transaction_id": "…",
  "expected_revision": 1, "reason": "The bill says 125.00, the alert 120.00.", "evidence": "Statement of January, page 1",
  "idempotency_key": "…" }
```

`expected_revision` is the `revision` of the transaction. With an entry the server fetches new messages first and judges the `comparison_token` as `link` does. A call takes one pair and makes the token stale: compare again before the next one. There are two ways to open one:

- A pair that the comparison offers with the action `investigate` and `allowed: true`, and only for the one transaction of the item, needs no yes. The history names the actor `agent`.
- Any other pair, and a payment that no bill has (without `statement_id`, `entry_id` and `comparison_token`), needs `owner_confirmed: true` after the owner said so. The actor is `owner`.

The answer is `transaction_id`, the new `revision` and `investigation` with `investigation_id`, `revision`, `statement_id`, `entry_id`, `reason`, `evidence`, `message_id`, `opened_at` and `opened_by`.

A call that does not fit is `conflict`, stores nothing and has in `details.reason` the first of these that holds. Only `needs_owner` ends with `owner_confirmed: true`.

| `details.reason` | Meaning | More in `details` |
|---|---|---|
| `stale_comparison` | The comparison has changed since it was read. | |
| `blocked` | The statement is a draft or overlaps another. | `blocked_by` |
| `stale` | The transaction has another revision. | `current_revision` |
| `under_investigation` | The transaction or the entry has an open investigation. | `investigation_id` |
| `hidden` | The transaction is hidden. | |
| `marked_duplicate` | It is marked as a duplicate. | `duplicate_of` |
| `not_posted` | The entry is informational. | |
| `entry_linked` | The entry is linked to another transaction. | `link_id` |
| `transaction_linked` | The transaction is linked to another entry. | `link_id`, `statement_id` |
| `wrong_source`, `wrong_account`, `direction_differs` | As for `link`: the two can never be one pair. | |
| `currency_differs` | The amount of the payment and that of the entry are in other currencies. | |
| `no_difference` | The payment shows the amount of the entry, and no linked message says another. | |
| `needs_owner` | No `owner_confirmed`, and the pair is not offered. | with an entry `result`, `reasons`, `blocked_by` |

### Resolving

`resolve` ends an investigation. Take the step of the outcome first; `resolve` checks that the ledger shows it, changes no figure and hides nothing, and asks no source.

```json
{ "action": "resolve", "investigation_id": "…", "expected_revision": 1, "outcome": "corrected",
  "reason": "The bank billed 125.00.", "evidence": "The owner said so.", "idempotency_key": "…" }
```

`expected_revision` is the `revision` of the `investigation` of the row.

| `outcome` | What it says | Step first | `missing` |
|---|---|---|---|
| `corrected` | The message was wrong. | `correct` of `adjust_transactions`; with an entry, to its amount and currency | `correction`, `amount` |
| `hidden` | The alert is no payment. | `hide` | `hidden` |
| `duplicate` | It is another row once more. | `duplicates` of `classify_transactions` | `duplicate_mark` |
| `different_payments` | The entry is another payment. It is then kept apart from the row, as after an unlink. | `unlink`, when they are linked | `entry`, `unlink` |
| `confirmed` | The amounts stand. | none; with an entry the row shows its amount and currency, and it is neither hidden nor marked | `restore`, `unmark`, `amount` |

A call that does not fit is `conflict` and stores nothing, with `details.reason`: `already_resolved` (`outcome`, `current_revision`), `stale` (`current_revision`) or `not_resolved` (`outcome`, `missing`, `shown` and, with an entry, `entry`, each `amount` and `currency`). An unknown `investigation_id` is `not_found`. An entry of a version that is no longer in force counts as none.

The answer is `transaction_id`, the new `revision`, `investigation_id`, `investigation_revision`, `outcome`, `resolved_at`, `statement_id` and `entry_id`.

### Opening again

A step of the owner that takes back what an outcome rests on opens the investigation again, with its reason, evidence and opening: `restore` after `hidden`, a mark taken off after `duplicate`, and a `correct` or `revert` that changes the amount or currency after `corrected` or `confirmed`. A `corrected` without an entry also opens when the correction ends. Nothing opens while the payment has another open investigation. It opens without the entry when that entry has another payment or another investigation by now.

### Over a replacement and a deletion

A newer version of the bill carries each investigation, open or resolved, to the entry in the place of its entry; an automatic activation has one for every entry. Where there is none, and after the deletion of the statement, it stays on the payment with `statement_id: null` and `entry_id: null` and is resolved by the rules without an entry: `confirmed` can be accepted, `different_payments` misses `entry`. Both raise the `revision` of the investigation and add nothing to the history of the transaction.

## Deleting

Only when the owner says so. `{ "action": "delete", "statement_id": "…" }` changes nothing and answers `would_delete` (the date and the numbers of versions, entries and links), `warnings`, `confirm_token` and `current_revision`. Show these to the owner. Then send the same `statement_id` with `confirm_token`, `expected_revision` (the `current_revision`) and an `idempotency_key`; the three come together. All versions and entries are removed and `bank.db` is overwritten there.

The two warnings: copies and backups of the ledger may still hold the statement, and the server no longer knows that it was saved, so a later import is not recognised as a repeat. A statement with links has a third: the linked payments keep the purchase date, account and settlement of this statement, an adopted original included, and `revert` of `adjust_transactions` takes them away. No payment is removed. The deletion forgets that a settlement was once taken back.

## What is never sent

No file or part of a file, no full card number (the last digits are enough), no password, PIN, CVV, one-time code, token or key. A description or reference that shows such a thing is refused: leave that part out. A credential without a sign of one cannot be recognised, so look before you send.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field. `details.field` is its path, such as `statement.sections[0].entries[3].billed_amount`. The value is not repeated. |
| `not_found` | An account, card, statement, version, entry, payment or link that the owner does not have. |
| `conflict` | See `details.reason`: `billing_currency` (not the base currency), `statement_exists` (name the draft with `statement_id` and `expected_revision`, or it is another statement's identity), `statement_open`, `stale_token` (preview again and show what differs), `stale_comparison` (compare again and show what differs), `statement_unchanged` (the bill says what the saved statement says; nothing to stage), `statement_draft` (the saved statement is a draft; correct it with `save`), `nothing_staged` (no version is staged, or none of that id; read the statement again), `not_automatic` (see [Activating](#activating)), `not_in_review`, `undecided`, `overlap_unreviewed`, `refused` (see [Activating](#activating)), `stale_link` (the link changed; compare again), `blocked` (nothing of the statement can be linked or deferred), `idempotency_key_reused`, `writes_disabled` (the operator turned these writes off; tell the owner and do not retry). Without a reason, `current_revision` says that `expected_revision` is old. |
| `internal_error` | An unexpected failure. |
