# list_transactions

**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows, and with `include_summary` the figures by category beside them. For a question about how much, use `analyze_transactions`. Never add amounts up yourself.

**Prerequisites:** A source (`manage_accounts`, `add_source`) and saved templates for its chat (`manage_templates`). Before the first source it answers `setup_required`.

**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row, and that they accept a page (`ack_token`), with `classify_transactions`, and what holds for every transaction of a merchant with `manage_merchants`. When the answer has `incomplete`, tell the owner that the list may not be full.

## Arguments

All are optional. Without any, the answer is the first page of every transaction but the marked duplicates and the hidden ones.

| Argument | Meaning |
|---|---|
| `filter` | An object with the fields below. Every field given must match; within a list, any entry matches. |
| `transaction_ids` | Only these transactions, 1 to 100 ids, marked duplicates included. Together with `filter`, both must match. |
| `order` | `ingest` (default): the order in which the ledger stored them, so new rows always come last. `date`: by the `date` of each row, the shown one. |
| `limit` | Rows per page, 1 to 200, default 50. |
| `cursor` | The `next_cursor` of the page before. |
| `include_summary` | `true` adds `summary`: income, outcome, net and count by category over everything the query matches. See [Summary](#summary). |
| `include_changes` | `true` adds the change log of each row as `changes`. |
| `include_adjustment_history` | `true` adds the adjustments of each row as `adjustment_history`. See [Adjustment history](#adjustment-history). |
| `include_raw_text` | `true` adds the bank message as `raw_text`, at most 500 characters; a shortened text ends with `…`. |

## Filter

| Field | Values |
|---|---|
| `period` | `today`, `yesterday`, `this_week`, `previous_week`, `this_month`, `previous_month`, `this_year`, `previous_year`. Whole days in the owner timezone; a week runs Saturday to Friday. |
| `date_from`, `date_to` | `YYYY-MM-DD`, both included, one or both. Not together with `period`. |
| `sources` | `source_id` values. |
| `accounts` | Account ids of `manage_accounts` `list_accounts`. Returns the transactions of the account and of its cards. |
| `cards` | Card ids of `manage_accounts` `list_cards`. |
| `state` | `auto`, `suggested`, `unidentified`, `checked`, or `open` for the first three. |
| `needs_review` | `true`: open, dated on or after the source's `review_from` or found by `request_range`, and not a marked duplicate; and every checked row with a `correction` and every row with `evidence_changed: true` or an open `investigation`, whatever its date. A hidden row needs review only with a `correction`, `evidence_changed: true` or an open `investigation`. `false`: all others, without marked duplicates and hidden ones. `state: "open"` also returns the older ones. |
| `changed_since` | `YYYY-MM-DD` in the owner timezone: rows with a change-log entry or an adjustment on or after that day, whatever their own date. Includes rows first stored since then. With a past `period` it explains why a total moved. |
| `merchants` | Merchant names of `manage_merchants`, in any case. |
| `categories` | Category names of `manage_categories`, in any case, such as `["Groceries"]`. `uncategorised` stands for the transactions without a category and can be combined with names. |
| `currency` | The currency that the row shows, such as `THB`: the transaction's own, or the adopted original of a bill. |
| `direction` | `in` or `out`. |
| `amount_min`, `amount_max` | Plain decimals, both included, compared in the currency that each row shows. Add `currency` when that matters. |
| `counts_in_totals` | `false`: rows left out of income and spending: internal transfers, refunded ones, reversals and refund pairs that the requested period holds whole; with `marked_duplicate: true` the marked duplicates, with `hidden: true` the hidden rows. |
| `marked_duplicate` | `true`: only the rows the owner marked as a duplicate. `false`: only the others. Without it marked duplicates are hidden, whatever the other fields, with three exceptions: `needs_review: true` returns one with a `correction`, `evidence_changed: true` or an open `investigation`, `hidden: true` returns the marked ones among the hidden rows, and `transaction_ids` returns those it names. |
| `hidden` | `true`: only the rows that are hidden, marked duplicates included. `false`: only the rows that are shown, also among `transaction_ids`. Without it hidden rows are left out, whatever the other fields, except those that `transaction_ids` names and, with `needs_review: true`, those with a `correction`, `evidence_changed: true` or an open `investigation`. |
| `tags` | Tag names of `manage_categories`, in any case. A transaction with any of them matches. |
| `has_account` | `false`: only rows with `account: null`. `true`: only the others. |
| `has_card` | `false`: only rows with `card: null`, those of an account itself included. `true`: only the others. |
| `has_merchant` | `false`: only rows with `merchant: null`. `true`: only the others. |
| `has_tag` | `false`: only rows without a tag. `true`: only the others. |
| `has_comment` | `true`: only rows with a `comment`. `false`: only the others. |
| `has_statement_link` | `true`: only rows with an entry in `statement_links`. `false`: only the others. |
| `statements` | `statement_id` values of `reconcile_transactions`: rows linked to an entry of any of them. An id that this account does not have is `not_found`. |
| `evidence_changed` | `true`: only rows with `evidence_changed: true`. `false`: only the others. |
| `under_investigation` | `true`: only rows with an open `investigation`. `false`: only the others. |
| `has_override` | `true`: only rows with `overrides.purchase`, `overrides.assigned: true`, `corrected` or a `settlement`. `false`: only the others. |
| `report_period` | `{ "from", "to" }`, both required, each `YYYY-MM-DD` or `null` for an open end: the days by which refund pairs are judged in place of the period of the filter. It selects no transaction. The `filter` of a time bucket of `analyze_transactions` has it, so that its list counts what the figure counts. |

For example, what of the current month no statement has confirmed yet:

```json
{ "filter": { "period": "this_month", "has_statement_link": false } }
```

A transaction with a known time belongs to the day of that time in the owner timezone; one whose message states only a day belongs to that day. The day and time are those of the row, which a purchase date can move away from its message. A source with another timezone can therefore show a `date` one day off the period.

## Result

```json
{
  "base_currency": "THB",
  "unvalued": { "count": 3, "totals": [{ "currency": "VND", "count": 3, "in": "0", "out": "1200000" }] },
  "period": { "from": "2026-05-30", "to": "2026-06-05", "timezone": "Asia/Bangkok" },
  "transactions": [
    {
      "id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10",
      "provider": "line",
      "source_id": "C0123456789abcdef",
      "date": "2026-06-05",
      "occurred_at": 1780643100000,
      "first_seen_at": 1780643160000,
      "amount": "1234.50",
      "currency": "THB",
      "direction": "out",
      "base_amount": "1234.50",
      "rate": null,
      "converted": false,
      "settlement": null,
      "balance_mismatch": false,
      "merchant_code": "7-11 BANGKOK",
      "account_identifier": "x1234",
      "account": { "id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "name": "Savings" },
      "card": { "id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "name": "Visa" },
      "state": "suggested",
      "merchant": "7-Eleven",
      "category": null,
      "suggested_categories": ["Groceries", "Snacks"],
      "reversal": false,
      "refunded": false,
      "tags": ["Japan 2026"],
      "comment": "обед с Никой после школы",
      "needs_review": true,
      "counts_in_totals": true,
      "duplicate_of": null,
      "possible_duplicates": [],
      "origin": "line",
      "revision": 1,
      "statement_links": [],
      "evidence_changed": false,
      "overrides": { "purchase": null, "assigned": false },
      "refund_pair": null,
      "hidden": false,
      "correction": null
    }
  ],
  "classification_revision": 4,
  "next_cursor": null,
  "ack_token": "W3sibmVlZHNfcmV2aWV3Ijp0cnVlfSxudWxs…",
  "sources": [{ "provider": "line", "source_id": "C0123456789abcdef", "last_caught_up_at": 1780643160000 }]
}
```

- `occurred_at` is when it happened, `null` when the message states only a day; `first_seen_at` is when the ledger first saw it. Both are epoch milliseconds.
- `amount` is an exact decimal without a sign; `direction` says which way the money went. `amount` and `currency` are those of the message or addition, or, after the owner adopted it from a bill, the original amount and currency of the entry, and else what the owner corrected with `correct` of `adjust_transactions`. Filters, the breakdown by `currency` and `unvalued` use the shown ones.
- `base_amount` is the amount in `base_currency`, without a sign, or `null` when there is none. It is the amount itself, the amount the bank message states in the base currency, or a conversion at the published rate of the transaction's date.
- `converted` is true exactly when a rate was applied, and `rate` is that rate from one unit of `currency`. A converted amount is an estimate at a daily rate and not what the bank charged; a purchase of today keeps the last published rate.
- `settlement` is `null`, or says that the bank billed this purchase and the billed amount lies over its value: `{ "billed_amount": "339.90", "valuation": { "base_amount": "338.35", "rate": "33.835" }, "original": null }`. `base_amount` is then the billed amount, `rate` is `null` and `converted` is false. `valuation` holds what the message, the addition or a rate gives, which stays stored; either of its two can be `null`. `original` is `null`, or, when the row shows the adopted original of a bill, the amount and currency of the message or addition: `{ "amount": "3485.00", "currency": "THB" }`. Lists, summaries, `analyze_transactions`, comparisons of a statement and the hints of a late alert all use the billed amount.
- `balance_mismatch` says that the converted amount and the change of the account balance disagree by more than 15%, for example after a missed message. It does not say that the amount is wrong, and it changes nothing.
- `unvalued` counts the transactions that the query matches and that have no base amount, on every page, with their incoming and outgoing totals per currency. Report it to the owner next to any figure. A rate is asked for again after half an hour, and a transaction that gets one is valued then.
- `account_identifier` is what the message says about its account. `account` and `card` are the records of `manage_accounts` that hold that identifier: `card` is `null` for a transaction of the account itself, both are `null` when nothing holds it. They follow every change made there, for old rows too.
- `possible_duplicates` holds the ids of other transactions that may be the same payment: the same message text in the same minute, where the ledger could not tell which stored message a new one replaced. It happens after a chat export was imported or the message store was restored. All of them count until the owner decides: show them to the owner (`transaction_ids` fetches them) and do not leave any out on your own. When the owner says that they are one payment, mark the copies with `duplicates` of `classify_transactions`, whose guide has the steps. The flag stays after that. It also names a late alert: a bank message and a row of `origin: "statement"`, a purchase added from a statement, name each other when they have one source, direction and account, a day at most one apart, and the same amount or a base amount within a tenth with no two different merchants. Both count until the owner marks one. It ends when both are proven by entries of their own. A hidden row is named by no other one, and a payment that an addition at the owner's word told apart is not named.
- `duplicate_of` is the id of the row that this one is a duplicate of, by the owner's word, else `null`. Such a row has `counts_in_totals: false` and is hidden, see `marked_duplicate` under [Filter](#filter).
- `origin` is `line` for a row of a bank message, `manual` for an added payment, one that the owner reported and no bank message does, and `statement` for an entry of a saved statement that the ledger did not have. [`add_transactions`](add_transactions.md) stores both of the latter. An added row has `account_identifier: null`: it names its `account` and `card` itself.
- `revision` is 1 for a new row and rises when a new read or an accepted correction changes its facts, when it is valued later, and with each adjustment. Classification, tags, comments and duplicate marks leave it.
- `statement_links` is empty, or names the one entry of a saved statement that the row is linked to with `reconcile_transactions`: `{ "link_id": "…", "revision": 1, "statement_id": "…", "statement_date": "2026-07-05", "entry_id": "…", "linked_at": 1783400000000 }`. `linked_at` is epoch milliseconds. When a new version of a statement is put in force, a kept link gets a new `link_id` and `entry_id` and keeps its `linked_at`; the row's `revision` stays.
- `date` and `occurred_at` are the shown ones. A link can lay the purchase date that a statement prints over the date of the message. `overrides.purchase` then keeps the `date` and `occurred_at` of the message or addition, and is `null` otherwise; with a printed day alone, `occurred_at` of the row can be `null`. Periods, figures, the review start and comparisons use the shown ones; `base_amount` and `rate` stay those of the day of the message.
- `overrides.assigned` is `true` when the row of a bank message was given its account or card by a link or by [`adjust_transactions`](adjust_transactions.md); its `account_identifier` stays what the message says.
- `corrected` is `null`, or `{ "original": { "amount", "currency", "date", "occurred_at", "base_amount", "rate" } }`: what the message or addition says on a row whose amount or day the owner corrected. Every other field of the row, the figures and the filters use the corrected values.
- `evidence_changed` is `true` when a message no longer says what a decision of the owner rests on. For a linked row: another amount, currency or direction than at the link, another day outside the days of the statement entry, or another account or card; for a row that was only assigned, another account or card. For a hidden row, a marked duplicate or a corrected payment of a bank message: another amount, currency, direction or day, or an identifier of another account or card, than when it was hidden, marked or corrected. Such a row has `needs_review: true` whatever its date and state, until the owner accepts the message with `accept_evidence` of `adjust_transactions`, its message fits again or the decision is taken back.
- `hidden` is `true` for a row that was hidden with [`adjust_transactions`](adjust_transactions.md). Such a row has `counts_in_totals: false`, `needs_review: false` unless it has a `correction`, `evidence_changed: true` or an open `investigation`, and is left out unless asked for, see `hidden` under [Filter](#filter).
- `investigation` is `null`, or the open investigation of a payment whose amount differs from the bill, with the fields `investigation_id`, `revision`, `statement_id`, `entry_id`, `reason`, `evidence`, `message_id`, `opened_at` and `opened_by` (`agent` or `owner`). `statement_id` and `entry_id` are `null` when the investigation has no statement entry, and `message_id` is `null` for an added payment. A row under investigation is listed and counted as before, and is on the `needs_review` list whatever its day and state.
- `deferrals` lists the bills that the owner left this payment out of, in the order of deferring, `[]` without one: `statement_id` of the bill that left it, `to` (`next_bill`, on a later bill of the account, or `elsewhere`, on another card, account or an earlier bill), the owner's `reason` and `deferred_at`. A deferred payment stays listed and counted.
- `correction` is `null`, or facts proposed for a checked row. See [Proposed corrections](#proposed-corrections).
- `period` is the resolved period, `null` without one.
- `sources` holds the last successful catch-up of every source in the query. `filter.sources` also takes the `source_id` of an account without LINE, but `sources` and `incomplete` name LINE sources only.
- `state` says how the transaction got its category: `auto` from its merchant, `suggested` when its merchant has several, `unidentified` when no merchant or more than one matches its `merchant_code`, `checked` by the owner.
- `merchant` is the name of the merchant that matches, `null` without one. A checked transaction keeps the merchant it had.
- `suggested_categories` lists the categories to choose from, in the owner's order. It is empty unless the state is `suggested`.
- `category` is the name of the transaction's category, `null` without one. A category or merchant that was renamed shows its new name on every row.
- `refund_pair` is `null`, or `{ "transaction_id", "date", "fits" }`: the other side of a pair of a purchase and its full refund ([`adjust_transactions`](adjust_transactions.md)), and its shown day. `fits` is `false` when a later reading or correction changed an amount, currency or direction: both then count, so tell the owner. `adjustment_history` has the pairing and its undoing.
- `reversal` is `true` when the row is a message in which the bank reports a cancelled charge: its template has the `reversal` hint (`manage_templates`). The cancelled charge is a row of its own that still counts until the owner marks it as refunded.
- `refunded` is `true` when the owner marked the transaction as refunded in full. Such a row, a reversal, a marked duplicate and one in `internal transfer` have `counts_in_totals: false`.
- A side of a refund pair (`refund_pair`) has `counts_in_totals: false` when the period asked for has the days of both sides, and counts when it has one only; a request without a period, also one with `transaction_ids`, has all days. Only the period and `report_period` of the filter decide this, no other field.
- `tags` holds the names of the transaction's tags, in the order in which the owner added the tags, and is empty without one. `classify_transactions` puts them on and takes them off; they change neither `state` nor `counts_in_totals`, and are not in the change log.
- `comment` is what the owner said about the transaction, `null` without one. Show it unchanged, in its own language, beside the row. `comments` of `classify_transactions` stores it; it changes neither `state` nor any figure, makes no `ack_token` stale unless the list was filtered by `has_comment`, and is not in the change log.
- `ack_token` stands for this page as it was shown. It comes with every page that has rows of a list with `needs_review: true` or `state: "open"`, with any other filter fields, in `ingest` order; other lists, `date` order and `transaction_ids` give none. When the owner accepts the `auto` rows of the page, send it in `acknowledge` of `classify_transactions`, whose guide describes the daily report. Keep the token of each page; it is long and must stay unchanged.
- `classification_revision` rises with each `classify_transactions` call that changed something; pass it there as `expected_revision`.

## Proposed corrections

The facts of a checked transaction never change by themselves. When its bank message, the chat's templates or LINE's copy of an imported message now gives other facts, the row keeps its own, every figure keeps counting them, and the row carries the others as `correction`:

```json
"correction": {
  "id": "2d6c0f0e-8a51-4d0e-9d0a-6a1f0f0c7b11",
  "at": 1780729560000,
  "old_values": { "amount": "1234.50", "currency": "THB", "direction": "out", "date": "2026-06-05", "occurred_at": 1780643100000, "account_identifier": "x1234", "merchant_code": "7-11 BANGKOK", "base_amount": "1234.50", "rate": null },
  "new_values": { "amount": "1243.50", "currency": "THB", "direction": "out", "date": "2026-06-05", "occurred_at": 1780643100000, "account_identifier": "x1234", "merchant_code": "7-11 BANGKOK", "base_amount": "1243.50", "rate": null }
}
```

- `old_values` are the facts of the row, `new_values` the proposed ones. `base_amount` and `rate` of `new_values` are what the proposed facts are worth now, `null` while their rate is not known. `at` is when they were proposed, epoch milliseconds.
- Such a row is `checked` and has `needs_review: true`, also when it is dated before `review_from`. A marked duplicate is on the review list too while its correction waits. `filter: { "needs_review": true, "state": "checked" }` lists these rows and the checked ones with `evidence_changed: true`. `old_values` and `new_values` hold the dates of the message, not a purchase date laid over them.
- Show the owner both sets. `classify_transactions` takes their decision in `corrections`, with this `id` and `accept` or `reject`, any number in one call. Until then the proposal waits on the list; neither an answer nor an `ack_token` decides it.
- The latest read counts. Other facts replace the proposal under a new `id`. It goes away when the message gives the stored facts again or when no template reads it any more; a template that failed to run leaves it. Facts the owner rejected are not proposed again until another correction of the row is accepted.
- A changed `reversal` hint, merchant or category is never proposed.

## Summary

With `include_summary`, the answer has `summary`, computed over everything that `filter` and `transaction_ids` match and not only over the page. It is the same on every page as long as nothing changes, so ask for it once:

```json
"summary": {
  "total": { "income": "52120.00", "outcome": "9120.50", "net": "42999.50", "count": 61 },
  "groups": [
    { "category": "Salary", "income": "52000.00", "outcome": "0.00", "net": "52000.00", "count": 1 },
    { "category": "Groceries", "income": "120.00", "outcome": "7240.50", "net": "-7120.50", "count": 38 },
    { "category": "uncategorised", "income": "0.00", "outcome": "1880.00", "net": "-1880.00", "count": 22 }
  ],
  "other": null,
  "left_out": [
    { "reason": "refunded", "income": "0.00", "outcome": "890.00", "net": "-890.00", "count": 1 },
    { "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }
  ]
}
```

- All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
- `groups` names at most 20 categories, the ones with the most money moved in and out first. `uncategorised`, the transactions without a category, comes last and is always named when there are any. Open transactions count with the category they have now.
- `other` sums the categories beyond those 20 and says how many they are in `categories`; it is `null` when all are named. Narrow the filter with `categories` to see one of them.
- `total` sums all groups, `other` included.
- `left_out` holds what is no income or spending (`counts_in_totals: false`) and in no other figure. Each transaction is there once, under the first reason that holds: `hidden` (a hidden transaction, only when the query returns hidden rows), `duplicate` (marked as the copy of another transaction, only when the query returns marked duplicates), `reversal`, `refunded`, `refund_pair` (a side of a refund pair whose other side is inside the requested period too), `internal_transfer`.
- The `count` of `total` and those of `left_out` together are the number of transactions that the query matches.
- A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included: report it next to the figures. When a rate arrives, the figures include the transaction.

To see the rows behind a figure, repeat the call with the category in `categories` and `counts_in_totals: true`. Other breakdowns, shares and more than 20 groups come from `analyze_transactions`.

## Adjustment history

With `include_adjustment_history`, each row has `adjustment_history`, oldest first, empty for a row that was never adjusted:

```json
{ "operation": "hide", "actor": "owner", "reason": "entered twice", "evidence": "the owner said so on 2026-06-05", "at": 1780729560000, "revision": 2, "old_values": { "hidden": false }, "new_values": { "hidden": true } }
```

| Field | Meaning |
|---|---|
| `operation` | `hide` or `restore`; `link`, `unlink` or `relink` of a statement entry. `relink` is a link that a new version of the bill moved to another entry. `investigate` opens an investigation of a differing amount, `resolve` ends it with an `outcome`, and `reopen_investigation` opens it again after a step that takes the outcome back. `add_confirmed` is the addition of an entry at the owner's word. `defer` and `undefer` leave a payment to another bill and take that back, with `deferred`, `statement_id` and `to`. |
| `actor` | Who did it: `owner`, or `agent` for a certain `link`, a settlement made without `owner_confirmed` (also one that `activate` makes by itself), and an `investigate` that the comparison offered and that needed no yes. |
| `reason` | Why, as given with the adjustment. |
| `evidence` | What it rests on, as given with the adjustment. |
| `order_basis` | Only on a settlement that a newer bill made (`activate` with `automatic`): `printed` when the bill shows that it is the newer one, `owner` when the owner said so. |
| `at` | When, epoch milliseconds. |
| `revision` | The revision of the row after it. |
| `old_values`, `new_values` | What it changed. |

## When LINE cannot be read

A call waits at most 15 seconds for LINE and then answers from the stored ledger; asking for exchange rates can add up to about 15 seconds. For each source of the query that could not be caught up, the answer also has an entry in `incomplete`:

```json
"incomplete": [{
  "provider": "line",
  "source_id": "C0123456789abcdef",
  "last_caught_up_at": 1780643160000,
  "error": { "code": "unavailable", "message": "LINE unavailable: network error" },
  "message": "The transaction list may not be full: LINE could not be read, so messages after last_caught_up_at may be missing. Tell the owner."
}]
```

Tell the owner. `code` is `line_session_expired` (the owner signs in to LINE again) or `unavailable` (try later); a first catch-up that takes longer than the call goes on, so call again. `last_caught_up_at` is `null` when the source has never been read to the end. Without a failure the field is absent, and LINE was read up to each source's `last_caught_up_at`; that is no proof that a period is complete, because a bank message that no template reads is not listed. Messages imported from a chat export are listed even while LINE is down.

## Change log

With `include_changes`, each row has `changes`, oldest entry first:

```json
{ "kind": "revised", "at": 1780729560000, "old_values": { "amount": "1234.50", "currency": "THB" }, "new_values": { "amount": "1243.50", "currency": "THB" } }
```

The example is shortened: the values are `amount`, `currency`, `direction`, `date`, `occurred_at`, `account_identifier`, `merchant_code`, `state`, `reversal`, `base_amount` and `rate`. The last two are `null` when there is none, also in entries written before the ledger had base amounts.

| Kind | Meaning | Values |
|---|---|---|
| `new` | The transaction was stored. | new |
| `revised` | The bank message or the chat's templates changed, and with it the facts, the reversal mark or the base amount of the transaction. A change of `state` alone, by a merchant or an answer, is not logged. | old and new |
| `valued` | A rate was found later for a transaction without a base amount, also for a checked or a corrected one. | old and new |
| `correction_proposed` | The bank message or the chat's templates gave other facts for a checked transaction. The transaction kept the old ones; the new ones were only proposed. | old and new |
| `correction_accepted` | The owner accepted the proposed facts; the transaction has the new values since then. | old and new |
| `correction_rejected` | The owner rejected the proposed facts; the transaction kept the old values, and the new ones are those rejected. | old and new |
| `unreadable` | The bank message or the chat's templates changed and no template reads it now. The row keeps its last facts: check the templates of the chat. | none |

## Paging

Repeat the call with `cursor` set to `next_cursor` and the same `filter`, `transaction_ids` and `order`, until `next_cursor` is `null`; `limit`, `include_summary`, `include_changes`, `include_adjustment_history` and `include_raw_text` may change. In `ingest` order no row is repeated or skipped, and a transaction that arrives meanwhile comes last. In `date` order one that arrives meanwhile can be missed: the next pass shows it, and a row whose date is revised between two pages can appear twice or be missed, while `ingest` order is not affected. The days of a `period` stay those of the first page.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A wrong type or value, an unknown argument, a card id in `accounts` or an account id in `cards`, a filter field outside `filter`, or a cursor of another list, filter or order. `details.field` names it. |
| `not_found` | A source, transaction or name this account does not have; another account's looks the same. |
| `internal_error` | An unexpected failure. |
