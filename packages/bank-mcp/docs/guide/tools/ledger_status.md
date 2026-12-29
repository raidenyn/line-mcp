# ledger_status

**When to use:** As the first call of a ledger session, to bring the ledger up to date and learn what it covers. It fetches the new messages of every source (chat) from LINE, stores each bank message that a saved template reads as one transaction, and then reports the owner settings and every source with its label, effective timezone, review start, revision, last successful catch-up and transaction counts.

**Prerequisites:** None to call it. A chat needs saved templates (`manage_templates`) before its messages become transactions. A message that no template reads is recorded without a transaction, and read again when the chat's templates or aliases change, or when LINE later serves another text or time for it. Before setup it answers `setup_required`, which is the signal to call `manage_accounts` with `action: "add_source"`.

**Next steps:** `manage_accounts` (`add_source` or `update_source`) to add a chat or change a source; `list_transactions` for the stored transactions.

**Arguments:** `limit` (sources per page, 1 to 200, default 50) and `cursor` (the `next_cursor` of the page before), both optional. The first call for a chat reads its whole history and can take longer than the call waits: a call waits at most 15 seconds for LINE, the fetch goes on, and a later call shows its result.

**Result:**

```json
{
  "settings": { "base_currency": "THB", "timezone": "Asia/Bangkok", "revision": 1 },
  "sources": [
    {
      "provider": "line",
      "source_id": "C0123456789abcdef",
      "native_id": "C0123456789abcdef",
      "label": "Card",
      "timezone": "Asia/Bangkok",
      "own_timezone": null,
      "review_from": "2026-02-28",
      "last_caught_up_at": 1770000300000,
      "last_error": null,
      "revision": 1,
      "created_at": 1770000000000,
      "updated_at": 1770000000000,
      "transactions": { "open": 12, "needs_review": 9, "proposed_corrections": 1 }
    }
  ],
  "next_cursor": null
}
```

- `timezone` is the effective zone; `own_timezone` is `null` when the source follows the owner timezone.
- `last_caught_up_at` is the time of the last successful catch-up in epoch milliseconds, `null` before the first. When LINE cannot be read, the tool still answers from the stored ledger, this time stays as it was and `last_error` says why.
- `last_error` is `null` when the latest catch-up succeeded or none has run, else `{ code, message, at }`, `at` in epoch milliseconds. `line_session_expired` means the owner must sign in to LINE again; `unavailable` means try again later. Tell the owner about either before you call the counts complete.
- `transactions.open` counts the transactions the owner has not checked, without marked duplicates. `transactions.needs_review` counts those of them that are dated on or after `review_from`, or found by `request_range`, and are not marked as a duplicate, and also every checked transaction with a proposed correction and every transaction with `evidence_changed: true` or an open investigation. Each of the three numbers is that of the rows of its list. Of the rows with `hidden: true`, `open` has none; `needs_review` and `proposed_corrections` have those with a proposed correction, and `needs_review` also those with `evidence_changed: true` or an open investigation.
- `transactions.proposed_corrections` counts the checked transactions whose message now gives other facts. `list_transactions` with `needs_review: true`, `state: "checked"` and the source shows both sets of facts, in the rows that have a `correction`; that list also has checked rows with `evidence_changed: true`, which this number does not count.
- A message that changed in LINE, and every recorded message after a change of the chat's templates or aliases, is read again, so the facts of an open transaction can change, and a checked one can get a proposed correction; `list_transactions` with `changed_since` and `include_changes` shows which and how.
- Sources are ordered by insertion. Repeat the call with `cursor` until `next_cursor` is `null`; every call refreshes all sources. An account without LINE is listed as a source with `provider: "standalone"`; nothing is ever fetched for it, so its `last_caught_up_at` and `last_error` stay `null`.

**Before setup:** the answer is `isError` with `structuredContent.error = { code: "setup_required", message, action }`. The `action` names `manage_accounts`, `add_source`, `base_currency` and `owner_timezone`. Do not guess a base currency: it can never be changed afterwards.

**Errors:** `setup_required` before the first source, `invalid_argument` for a bad `limit` or `cursor`, `internal_error` for an unexpected failure. The answer is always structured, with the same JSON in the text content.
