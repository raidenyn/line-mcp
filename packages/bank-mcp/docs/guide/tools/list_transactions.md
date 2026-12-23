# list_transactions

**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows and never totals: do not add the amounts up.

**Prerequisites:** A source (`manage_accounts`, `add_source`) and saved templates for its chat (`manage_templates`). Before the first source it answers `setup_required`.

**Next steps:** Follow `next_cursor` for more rows. When the answer has `incomplete`, tell the owner that the list may not be full.

## Arguments

All are optional. Without any, the answer is the first page of every transaction.

| Argument | Meaning |
|---|---|
| `filter` | An object with the fields below. Every field given must match; within a list, any entry matches. |
| `transaction_ids` | Only these transactions, 1 to 100 ids. Together with `filter`, both must match. |
| `order` | `ingest` (default): the order in which the ledger stored them, so new rows always come last. `date`: by transaction date. |
| `limit` | Rows per page, 1 to 200, default 50. |
| `cursor` | The `next_cursor` of the page before. |
| `include_raw_text` | `true` adds the bank message as `raw_text`, at most 500 characters; a shortened text ends with `…`. |

## Filter

| Field | Values |
|---|---|
| `period` | `today`, `yesterday`, `this_week`, `previous_week`, `this_month`, `previous_month`, `this_year`, `previous_year`. Whole days in the owner timezone; a week runs Saturday to Friday. |
| `date_from`, `date_to` | `YYYY-MM-DD`, both included, one or both. Not together with `period`. |
| `sources` | `source_id` values. |
| `state` | `auto`, `suggested`, `unidentified`, `checked`, or `open` for the first three. |
| `needs_review` | `true`: open, dated on or after the source's `review_from`, and not a marked duplicate. `false`: all others. `state: "open"` also returns the older ones. |
| `categories` | `["uncategorised"]`: transactions without a category. |
| `currency` | The transaction's own currency, such as `THB`. |
| `direction` | `in` or `out`. |
| `amount_min`, `amount_max` | Plain decimals, both included, compared in each transaction's own currency. Add `currency` when that matters. |
| `counts_in_totals` | `false`: rows left out of income and spending. |
| `accounts`, `cards`, `merchants`, `tags`, named `categories` | Declared, but none can exist yet: any name is answered with `not_found`. |
| `changed_since` | Declared, not available yet: answered with `invalid_argument`. |

A transaction with a known time belongs to the day of that time in the owner timezone; one whose message states only a day belongs to that day. A source with another timezone can therefore show a `date` one day off the period.

## Result

```json
{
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
      "merchant_code": "7-11 BANGKOK",
      "account_identifier": "x1234",
      "state": "unidentified",
      "category": null,
      "needs_review": true,
      "counts_in_totals": true
    }
  ],
  "next_cursor": null,
  "sources": [{ "provider": "line", "source_id": "C0123456789abcdef", "last_caught_up_at": 1780643160000 }]
}
```

- `occurred_at` is when it happened, `null` when the message states only a day; `first_seen_at` is when the ledger first saw it. Both are epoch milliseconds.
- `amount` is an exact decimal without a sign; `direction` says which way the money went.
- `period` is the resolved period, `null` without one.
- `sources` holds the last successful catch-up of every source in the query.

## When LINE cannot be read

A call waits at most 15 seconds for LINE and then answers from the stored ledger. For each source of the query that could not be caught up, the answer also has an entry in `incomplete`:

```json
"incomplete": [{
  "provider": "line",
  "source_id": "C0123456789abcdef",
  "last_caught_up_at": 1780643160000,
  "error": { "code": "unavailable", "message": "LINE unavailable: network error" },
  "message": "The transaction list may not be full: LINE could not be read, so messages after last_caught_up_at may be missing. Tell the owner."
}]
```

Tell the owner. `code` is `line_session_expired` (the owner signs in to LINE again) or `unavailable` (try later); a first catch-up that takes longer than the call goes on, so call again. `last_caught_up_at` is `null` when the source has never been read to the end. Without a failure the field is absent, and the list is complete up to each source's `last_caught_up_at`. Messages imported from a chat export are listed even while LINE is down.

## Paging

Repeat the call with `cursor` set to `next_cursor` and the same `filter`, `transaction_ids` and `order`, until `next_cursor` is `null`; `limit` and `include_raw_text` may change. In `ingest` order no row is repeated or skipped, and a transaction that arrives meanwhile comes last. In `date` order one that arrives meanwhile can be missed: the next pass shows it. The days of a `period` stay those of the first page.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. |
| `invalid_argument` | A wrong type or value, an unknown argument, a filter field outside `filter`, or a cursor of another list, filter or order. `details.field` names it. |
| `not_found` | A source, transaction or name this account does not have; another account's looks the same. |
| `internal_error` | An unexpected failure. |
