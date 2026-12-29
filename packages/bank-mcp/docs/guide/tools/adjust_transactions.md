# adjust_transactions

**When to use:** When the owner says so: to undo a payment or a statement entry that was added with [`add_transactions`](add_transactions.md), to hide a bank alert that is no payment, or to bring a hidden one back; to put a bank transaction that belongs to no account under a card; to take back a purchase date or an assignment; to correct a wrong amount, currency, day or time of a payment; to pair a purchase with its full refund, or undo that. Also to settle a linked purchase at the amount the bank billed, with or without the original amount that the bill prints, or take that back.

| Operation | Rows | What it does |
|---|---|---|
| `hide` | any row | Takes a row out of lists, review and totals. |
| `restore` | any hidden row | Shows it again. |
| `assign` | `origin: "line"`, `account: null` | Puts the row under an account or card of its own source. |
| `revert` | any row with `overrides.purchase`, `overrides.assigned: true`, `corrected` or a `settlement` | Takes the purchase date, the correction, the settlement with an adopted original, and, on a row of a bank message, the assigned account or card away. |
| `correct` | a payment of any origin without a link | Lays the right amount, currency, day or time over it; what the message or addition says is kept. |
| `pair_refund` | a purchase (`out`) and its full refund (`in`), from any source | Ties the two, so that neither counts in totals when the period of a question holds both. |
| `unpair_refund` | either side of a pair | Takes the pair off; both count again. |
| `set_settlement` | a linked purchase that does not show the billed amount, or has only the base currency where the bill prints another original | Counts it at the amount billed by the entry of its link; with `adopt_original`, in the original of the entry too. |
| `unset_settlement` | any row with a `settlement` | Takes the billed amount, and an adopted original, off; the row shows what lies under them again. |
| `accept_evidence` | any row with `evidence_changed: true` | Keeps what was decided about it, a link, an assignment, a correction, a hiding or a duplicate mark, and takes what its message says now as what that rests on. |

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** The `id` and the current `revision` of the row, from `list_transactions`. `filter: { "hidden": true }` lists the hidden ones, `filter: { "has_override": true }` the rows that `revert` fits. For `pair_refund`, the `id` and `revision` of both rows. For `assign`, the `account_id` or `card_id` from `manage_accounts`. For `set_settlement`, the `link_id` of `statement_links` of the row, and a `compare` of its statement that offers `settle`.

**Next steps:** `list_transactions` with `include_adjustment_history: true` shows who changed a row, when, why and on what evidence. A wrong amount, day or time of a payment is put right with `correct`; an added payment with a wrong account, direction or description is hidden and added again.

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
| `operation` | `hide`, `restore`, `assign`, `revert`, `pair_refund`, `unpair_refund`, `set_settlement`, `unset_settlement`, `accept_evidence` or `correct`, see above. |
| `reason` | Why, 1 to 500 characters. No full card number. |
| `evidence` | What it rests on, such as what the owner said, 1 to 500 characters. No full card number. |
| `account_id`, `card_id` | For `assign` exactly one of the two: the account, or the card, to put the row under. Other operations refuse both. |
| `refund_id`, `refund_revision` | For `pair_refund` both are required: the `id` and `revision` of the refund, with the purchase as `transaction_id`. Other operations refuse both. A transaction is named at most once in a call, as `transaction_id` or as `refund_id`. |
| `correction` | For `correct`, required: at least one of `amount` (a decimal text such as `"125.00"`), `currency` (ISO 4217, only with `amount`), `date` (YYYY-MM-DD) and `time` (HH:MM or HH:MM:SS, only with `date`). Other operations refuse it. |
| `link_id` | For `set_settlement`, required: the `link_id` of the link of the row. Other operations refuse it. |
| `owner_confirmed` | For `set_settlement` only: `true` when the owner said yes, after you showed them what blocks it. Other operations refuse it. There is no amount field: the server takes the amount from the entry. |
| `adopt_original` | For `set_settlement` only: `true` also adopts the original amount and currency that the entry prints. It needs `owner_confirmed: true`; `false` is as absent. Other operations refuse it. |

To hide a payment:

```json
{ "idempotency_key": "undo-2026-06-05-lunch", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 1, "operation": "hide", "reason": "entered twice", "evidence": "the owner said so on 2026-06-05" }
] }
```

Hide a row of a bank message only when the owner says that its alert is no payment at all. A payment that only misses on a bill may be on the next one. A double of another row is marked with `duplicates` of `classify_transactions` instead. A hidden alert whose message later says another amount, currency, direction, day or account has `evidence_changed: true` and is on the `needs_review` list again; it stays out of totals.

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

The row then shows the date of its message and, without an account of its identifier, no account. `revert` takes them away together, a settlement with them: `base_amount` and `rate` are then the value under it again, that of the message, the addition or the rate, and the totals change back. To take away only the settlement and keep the date and account, use `unset_settlement`.

To pair a purchase with its full refund, only when the owner says that they belong together:

```json
{ "idempotency_key": "pair-2026-12-03-shoes", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 1, "operation": "pair_refund", "refund_id": "8c3d4e5f-2222-4c43-9a55-0f1f7d2f9a10", "refund_revision": 1, "reason": "the shoes went back", "evidence": "the owner said so on 2026-12-03" }
] }
```

Both rows then name each other in `refund_pair`. A pair changes no fact, category, tag, comment or link, and statements of both months are compared and linked as before. When the period of a question holds only one side, that one counts: a purchase of November stays in the outcome of November, and its refund of December is income of December. The server pairs nothing by itself, also not for equal amounts. A partial refund is not paired: both count. When the credit is not in the ledger, there is nothing to pair: mark the purchase `refunded` with `classify_transactions`.

To take a pair off, with either side:

```json
{ "idempotency_key": "unpair-2026-12-04-shoes", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 2, "operation": "unpair_refund", "reason": "that credit was for another order", "evidence": "the owner's message of 2026-12-04" }
] }
```

## Closed statements and deferrals

An operation that changes what a closed statement of [`reconcile_transactions`](reconcile_transactions.md#when-a-closed-statement-is-opened-again) rests on opens it in the same call. So `hide` of a linked payment opens its bill, and `restore` of a payment of the period does too. `correct` and `assign` end a deferral when the payment then shows another amount, currency, day, account or card, and the closed statement that deferred it opens.

## Correcting a payment

Only when a payment has a wrong amount, currency, day or time, and the owner says what is right after seeing both:

```json
{ "idempotency_key": "correct-lunch", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 1, "operation": "correct", "correction": { "amount": "125.00" }, "reason": "the tip was missing", "evidence": "the owner said so on 2026-12-12" }
] }
```

Send only the fields that are wrong. `amount` without `currency` is in the currency that the row shows. A `date` is the day to show, in the timezone of the source; with `time` the row has that instant, without it no time. A later `correct` replaces the fields that it names, `date` and `time` as one, and a field given its own value again has no correction. An amount in the base currency is its own base amount; another one is converted at the stored rate of the day that the row shows, else the row is `unvalued`. An amount that the message states is not used. A day or time alone changes no value that is there. Category, tags, comment, marks, direction, merchant text and account stay. The call asks neither LINE nor a rate source.

The row then shows the corrected values in every list, figure and comparison, and `corrected.original` says what the message or addition says. `revert` takes the correction away, together with the assigned account and a date left by a deleted statement. A linked row is refused: unlink it first. A corrected bank message that later says something else has `evidence_changed: true`, and `accept_evidence` accepts it with the correction kept.

## Accepting a changed message

A row has `evidence_changed: true` when its message says something else than when the owner decided about it. Show the owner what the message says now and what the decision is. Only when they say that the decision still holds:

```json
{ "idempotency_key": "keep-2026-12-taxi", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 3, "operation": "accept_evidence", "reason": "the same taxi", "evidence": "the owner said so on 2026-12-12" }
] }
```

The link, assignment, hiding, mark or correction stays. No amount, day, account, settlement or total changes, and nothing is asked of LINE. A further change of the message is reported again. When the message no longer is the payment of the entry that the row is linked to, `accept_evidence` is refused (`wrong_account`, `direction_differs` or `amount_differs`): offer to `unlink` it with `reconcile_transactions`. When the row has a proposed `correction`, decide it with `classify_transactions` first.

## Settling a linked purchase

`compare` of [`reconcile_transactions`](reconcile_transactions.md) offers `settle` for a linked entry whose payment does not show the billed amount. An allowed one needs no question; send it without `owner_confirmed`, several in one call if you like:

```json
{ "idempotency_key": "settle-2026-12", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 2, "operation": "set_settlement", "link_id": "d1e2f3a4-5555-4c43-9a55-0f1f7d2f9a10", "reason": "the bill of December", "evidence": "the statement entry of 100.00 USD billed at 3495.00 THB" }
] }
```

The call first fetches the new bank messages of the sources of those rows, so a row that changed since you read it is `stale`. The row then has `base_amount` of the bill, `rate: null` and `settlement`, which holds the value under it. The category, tags, comment and day stay, and so do the amount and currency unless an original was adopted. When the entry is blocked, ask the owner about what blocks it, and send `owner_confirmed: true` only after their yes; the message as it is now then becomes the evidence of the decision, except that a message naming another account or card still shows `evidence_changed: true`, until `accept_evidence`.

To take a settlement back:

```json
{ "idempotency_key": "undo-taxi", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 3, "operation": "unset_settlement", "reason": "the bill line was a fee", "evidence": "the owner's message of 2026-12-10" }
] }
```

The link and the purchase day stay, and the row shows the value of its message, addition or rate. It works on a hidden or marked row too, linked or not. The link remembers it: a `settle` of it is then blocked by `settlement_reversed` until the owner confirms one or the link ends.

While a row has a link (`statement_links`), `assign` and `revert` are refused: take the link back with `unlink` of `reconcile_transactions`, which restores what was there before.

## Adopting the original of the bill

A purchase abroad whose bank message says only the base currency can take the original amount and currency that the bill prints. `compare` offers it as `settle` blocked by `original_unconfirmed`, so it is never done by itself: show the owner the message and the entry, and ask whether the payment is to count with that original. After their yes:

```json
{ "idempotency_key": "adopt-2026-12", "adjustments": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "expected_revision": 2, "operation": "set_settlement", "link_id": "d1e2f3a4-5555-4c43-9a55-0f1f7d2f9a10", "adopt_original": true, "owner_confirmed": true, "reason": "paid in dollars", "evidence": "the owner said yes on 2026-12-10" }
] }
```

The row then has `amount` and `currency` of the entry (100.00 USD), `base_amount` of the bill, and `settlement.original` with what the message or addition says (3485.00 THB). The server takes all three from the entry; there is no field for them. A payment added from a statement cannot adopt. A payment in a refund pair cannot either: unpair it first. Both rows then count again, and they cannot be paired again while one shows the original and the other the base currency (`not_refund`). A pair made with the adopted amount stops to fit (`refund_pair.fits: false`) when the adoption is taken back. `unset_settlement` takes all three back at once.

## Result

```json
{ "adjusted": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "revision": 2, "hidden": true }] }
```

The entries are in the order of the call. For `assign`, `revert` and `correct` an entry also has `date`, `occurred_at`, `account_id` and `card_id`, as the row shows them now. An entry of `correct`, and of a `revert` of a corrected row, also has `amount`, `currency`, `base_amount`, `rate`, `converted`, `settlement` and `corrected` (`null` after the `revert`). A hidden row keeps its category, tags, comment and duplicate mark, and gets them back with `restore`. An entry of `pair_refund` or `unpair_refund` has `refund: { "transaction_id", "revision" }`, the other side, whose revision rose too. A hidden side of a pair does not take the other one out of totals. An entry of `accept_evidence` has `evidence_changed: false`. An entry of `set_settlement` or `unset_settlement`, and of a `revert` of a settled row, also has `base_amount`, `rate`, `converted` and `settlement`, as the row has them now, and `amount` and `currency` when an adoption lies on either side of the change.

A `restore`, `correct` or `revert` can take back what the outcome of an investigation rests on. The same write then opens the investigation again, and the entry of `adjusted` has `investigation: { "investigation_id", "revision" }` and the last `revision` of the row; without a reopening it has no such field. See [`reconcile_transactions`](reconcile_transactions.md#opening-again).

After an outcome `confirmed` on a linked, corrected row, `accept_evidence` ends the offer to investigate the same difference again.

## Refused adjustments

All entries or none. When one does not fit, the call is `conflict` and `details` has these lists, each entry with its `field` and `transaction_id`, and only the lists that have entries. An entry is in the first list that fits:

| List | Why | What to do |
|---|---|---|
| `not_line` | `assign` of an added row, which names its account itself. | To move it, hide it and add it again. |
| `stale` | `expected_revision` is not the current one, given as `current_revision`. | Read the row again, show the owner what changed, and repeat with a new key only when it still holds. |
| `under_investigation` | `set_settlement`, with or without `adopt_original`, of a row with an open investigation (`investigation_id`), also with `owner_confirmed`. | Resolve it first. |
| `linked` | `assign`, `revert` or `correct` of a row with a link (`link_id`, `statement_id`). | Use `unlink` of `reconcile_transactions`, after asking the owner. |
| `has_account` | `assign` of a row that already belongs to an account or card (`account_id`, `card_id`). | Tell the owner where it is. An assigned one can be freed with `revert` first. |
| `wrong_source` | `assign` to an account or card of another source. | Name a record of the chat that the message came from. |
| `no_change` | It is hidden or shown already (`hidden`), `revert` found nothing over the row, or `correct` would change nothing. | Tell the owner; nothing is to be done. |
| `pointed_to` | Other rows are marked as duplicates of it (`duplicates`). | Ask the owner which row stays, take the marks off with `classify_transactions`, then hide. |
| `paired` | `pair_refund` of a row that is in a pair (`refund_pair`: the other id). | Tell the owner what it is paired with; `unpair_refund` first, when they want another pair. |
| `left_out` | `pair_refund` of a row that is left out of totals already (`because`: `hidden`, `duplicate`, `reversal`, `refunded` or `internal_transfer`). | Tell the owner. Restore the row, or take the mark or the category off, only when they say it was wrong. |
| `not_refund` | `pair_refund` of rows that are no full refund (`because`: `direction`, `currency` or `amount`; `refund_id`). | Do not pair them. The purchase is `transaction_id` and the credit `refund_id`. |
| `not_paired` | `unpair_refund` of a row without a pair. | Nothing is to be done. |

A `correct` is refused by the first of these: `stale`; `linked`; `hidden` (restore it first, when the owner says so); `marked_duplicate` (`duplicate_of`); `correction_pending` (decide the proposed correction with `classify_transactions` first); `settled` (a deleted statement left a settlement: `unset_settlement` or `revert` first); `paired` (`refund_pair`: `unpair_refund` first); `no_change`. A day before 2000-01-01 or after tomorrow, and an amount with more digits than its currency, are `invalid_argument`.

A `set_settlement` is refused by the first of these, whoever confirms: `stale`; `under_investigation`; `not_linked` (`link_id` is not the active link of the row, also for an id that nobody has); `hidden`; `marked_duplicate`; `no_change` (at the billed amount already, given as `billed_amount`; with `adopt_original`, only when the row shows the adopted original of the entry too); without `adopt_original`, `not_settleable` (`because`: `direction_differs`, `currency_differs` or `amount_differs`: the entry and the message are not the same payment, so do not settle; but when `compare` offers `settle` blocked by `original_unconfirmed`, `currency_differs` only means that `adopt_original` is missing, see "Adopting the original of the bill"); with it, `not_adoptable` (`because`: `direction_differs`; `added_from_statement`: the row was added from a statement; `corrected_amount`: the owner corrected its amount, so it no longer says what its message said; `payment_foreign`: its message or addition is not in the base currency; `original_not_foreign`: the entry prints no original, or one in the base currency) and `paired` (the row is in a refund pair, given as `refund_pair`: `unpair_refund` first, when the owner wants it); `blocked` (`blocked_by`: `draft`, `overlap` or `correction_pending`: resolve that first). `needs_owner` (`blocked_by`) lists what only the owner's yes lifts: ask, then send `owner_confirmed: true`. An `unset_settlement` is refused with `stale`, or `no_change` without a settlement.

An `accept_evidence` is refused by the first of these: `stale`; `correction_pending` (decide the correction with `classify_transactions` first); `no_change` (there is no changed evidence); and on a linked row `wrong_account`, `direction_differs` or `amount_differs`, each with `link_id`: the message is no longer the payment of the entry, so offer to `unlink`.

An open investigation stops only the steps that would settle the difference it keeps. `unlink`, a dropped link, `correct`, `revert`, `hide`, `restore`, `assign`, `accept_evidence`, `unset_settlement`, a refund pair, a duplicate mark, category, tags, comment and the deletion of the statement work as without it and leave it open.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A missing, unknown or wrong field, or a transaction named twice (as `transaction_id` or `refund_id`). `details.field` names it. A `set_settlement` without `link_id`, `link_id`, `owner_confirmed` or `adopt_original` with another operation, or `adopt_original: true` without `owner_confirmed: true`. |
| `not_found` | A transaction, account or card that this account does not have; another account's looks the same. `details.transaction_id` names the transaction, `details.field` the place of an account, a card or a `refund_id`. |
| `conflict` | The lists above, a key used with other arguments, or `writes_disabled`: the operator turned these writes off; tell the owner and do not retry. |
| `internal_error` | An unexpected failure. |
