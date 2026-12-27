# manage_accounts

**When to use:** To set up the expense ledger for the signed-in LINE account and to manage its sources (chats). A source is a chat whose bank messages will feed the ledger; money that no chat reports is kept as an [account without LINE](#accounts-without-line). The first call registers the base currency and the owner timezone; later calls add more chats or change a source's label, own timezone and review start. Also use it to keep the accounts of a source with the cards under them, and to read or change the owner settings.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** None for `add_source` and for `add_account` without LINE; sign in through the same LINE account that owns the chats.

**Next steps:** `manage_templates` for the new chat, then `ledger_status` to fetch its messages and list the sources.

## Actions

`action` is **required**. The tool schema cannot mark it required (validation runs inside the tool so every wrong value still gets a structured error), so always send it.

| Action | Required fields | Optional fields | Result |
|---|---|---|---|
| `add_source` | `provider: "line"`, `source_id`; on the first source also `base_currency` and `owner_timezone` | `label`, `timezone`, `review_from`, `idempotency_key`, `expected_revision` | `{ settings, source }` |
| `get_source` | `provider`, `source_id` | — | `{ source }` |
| `list_sources` | — | `limit`, `cursor` | `{ settings, sources, next_cursor }` |
| `update_source` | `provider`, `source_id`, and at least one of `label`, `timezone`, `review_from` | `idempotency_key`, `expected_revision` | `{ source }` |
| `add_account` | with `provider: "line"`: `source_id`, `name` | `identifier`, `idempotency_key`, `expected_revision` | `{ account }` |
| `add_account` | with `provider: "standalone"`: `name`; on the first record also `base_currency` and `owner_timezone` | `identifier`, `timezone`, `review_from`, `idempotency_key`, `expected_revision` | `{ settings, source, account }` |
| `list_accounts` | — | `provider` and `source_id` together, `limit`, `cursor` | `{ accounts, next_cursor }` |
| `update_account` | `account_id`, and at least one of `name`, `identifier` | `idempotency_key`, `expected_revision` | `{ account }` |
| `add_card` | `account_id`, `name`, `identifier` | `provider`, `idempotency_key`, `expected_revision`; `identifier` too with `provider: "standalone"` | `{ card }` |
| `list_cards` | — | `account_id`, `limit`, `cursor` | `{ cards, next_cursor }` |
| `update_card` | `card_id`, and at least one of `name`, `identifier`, `account_id` | `idempotency_key`, `expected_revision` | `{ card }` |
| `request_range` | `provider`, `source_id`, `date_from`, `date_to` | — | `{ range }` |
| `get_settings` | — | — | `{ settings }` |
| `update_settings` | at least one of `timezone`, `base_currency` | `idempotency_key`, `expected_revision` | `{ settings }` |

Read actions (`get_source`, `get_settings` and the `list_` actions) and `request_range` refuse `idempotency_key` and `expected_revision`. `update_source` refuses `base_currency`. `get_source`, `update_source` and `list_accounts` take `provider: "standalone"` too; `add_source` and `request_range` refuse it. The `list_` actions return up to `limit` rows (1 to 200, default 50), in the order they were added; repeat the call with `cursor` set to `next_cursor` until that is `null`.

## Setup flow

1. Call `add_source` with `provider: "line"`, `source_id` (the chat MID), `base_currency` (an ISO 4217 code such as `THB`) and `owner_timezone` (an IANA name such as `Asia/Bangkok`). This creates the owner settings and the first source together.
2. Save the chat's templates with `manage_templates` (`list_presets` and `apply_preset`, or `upsert`), then confirm each with its `confirm_token`. The first call of a write already fetches the messages of the chat, so the effect shows what the templates read. `ledger_status` in step 3 reads the whole history of the chat. A message that no template reads is recorded without a transaction and read again when the chat's templates or aliases change, or when LINE later serves another text or time for it.
3. Call `ledger_status`. It fetches the chat, stores its transactions and confirms the setup. Before the first source it answers `setup_required` with an `action`.

**The base currency is set once.** A later `add_source` or `update_settings` with another value is refused with `conflict`; repeating the same value is accepted. Changing it would silently rewrite the meaning of every stored amount.

**The owner timezone changes only through `update_settings`.** A later `add_source` that passes a different `owner_timezone` is refused with `conflict` and an `action` naming `update_settings`.

## Sources

`source_id` is the LINE chat MID, matching `^[a-zA-Z0-9_-]{1,100}$`. It is immutable, like `provider`; the `native_id` is the same value. Adding the same `(provider, source_id)` twice is `conflict`. Two LINE accounts on one server may register the same chat, and each sees only their own row.

Optional `label` is free text up to 200 characters. On `update_source`, `label: null` clears it.

**Timezone inheritance.** A source may have its own `timezone`; without one it follows the owner timezone, including later `update_settings` changes. Results show `timezone` (effective) and `own_timezone` (`null` when inherited). On `update_source`, `timezone: null` returns the source to the owner timezone, and passing the owner's own zone pins the source to it (it stops following changes).

**Review start.** `review_from` is the first date the ledger reviews, written `YYYY-MM-DD`; it can be set and changed. Without a value it defaults to today in the source's effective timezone minus three calendar months, with the day clamped to the month's end (31 May → 28 or 29 February). When an imported history is shorter, pass an explicit date.

**Freshness fields.** `last_caught_up_at` is the time of the last successful catch-up in epoch milliseconds, set by `ledger_status`, `list_transactions` and the hourly refresh, and `null` before the first one. `last_error` is `null` when the latest catch-up succeeded or none has run, else `{ code, message, at }` with `line_session_expired` (the owner signs in to LINE again) or `unavailable` (try later).

## Accounts and cards

An account belongs to one source; a card sits under one account, one level deep. Both have a `name` for the owner and an `identifier`: the text that the bank's messages carry for them, such as `x1234`.

1. Call `list_transactions` and look at `account_identifier` of the rows. The templates of the chat capture it with the `account` group; without that group no transaction can be tied to an account.
2. Ask the owner what each identifier is: an account or a card, of which account.
3. `add_account` with `provider`, `source_id`, `name` and the `identifier`. Leave `identifier` out when messages only ever name the cards of the account.
4. `add_card` with the `account_id`, `name` and `identifier` of each card.

**Matching.** Every transaction of the source whose `account_identifier` equals the `identifier` belongs to that account or card, whether it was stored before or after. The texts are compared exactly (`x1234` and `X1234` differ), only outer white space is removed. A transaction that matches nothing has no account. Nothing is written to the transactions, so their change log has no entry for it.

**One holder per identifier.** Within a source, an identifier belongs to one account or card; giving it to a second one is `conflict`, with the holder in `details.account` or `details.card`. To hand it over, first clear it on the holder with `identifier: null`.

**Changes.** `update_card` with `account_id` moves the card, and its transactions with it, to another account of the same source. Accounts and cards cannot be deleted: rename one that was added by mistake, or clear its identifier.

## Accounts without LINE

Use an account without LINE for money that no chat reports: cash, or a bank that sends nothing to LINE. Its `provider` is `standalone`, and `add_account` makes it together with a source of its own, whose `source_id` the server chooses. Nothing arrives there by itself: the owner reports each payment, and `add_transactions` stores it, as `line://skills/record-payment` describes.

It can be the first record of a ledger. Then the call also takes the two settings, as the first `add_source` does:

```json manage_accounts
{ "action": "add_account", "provider": "standalone", "name": "Cash", "base_currency": "THB", "owner_timezone": "Asia/Bangkok", "idempotency_key": "add-cash-1" }
```

Later, leave the settings out:

```json manage_accounts
{ "action": "add_account", "provider": "standalone", "name": "Savings book", "identifier": "x9876", "review_from": "2026-01-01", "idempotency_key": "add-savings-1" }
```

- **Answer.** `{ settings, source, account }`. Keep `source.source_id` for `get_source`, `update_source`, `list_accounts` and the `sources` filter, and `account.id` for the cards.
- **Cards.** A card needs no identifier: `add_card` with `provider: "standalone"`, the `account_id` and a `name`. Without `provider`, `identifier` is still required.
- **Review start and timezone.** `review_from` and `timezone` work as for a chat: they default to three calendar months before today and to the owner timezone, and `update_source` changes them.
- **No LINE.** Nothing is fetched for it, so `last_caught_up_at` and `last_error` stay `null`. `request_range`, `sample_messages` and `manage_templates` refuse it.
- **Names** of accounts without LINE are unique for the owner, and the cards of one such account differ in name, without regard to case. So a repeated call makes no second account; send an `idempotency_key` to get the first answer again instead of `conflict`.
- **No full card number is stored:** a name, identifier or label that holds one is refused with `invalid_argument`. The last digits are enough.

**`conflict` with `details.reason: "writes_disabled"`** means that the operator of the server has turned off new writes (`BANK_RECONCILIATION_WRITES`): new records of accounts without LINE, `add_transactions` and `adjust_transactions` on every account, those of LINE chats included, and the `save` and `delete` of `reconcile_transactions`. Everything can still be read, and the ledger of the LINE chats goes on as before. Tell the owner and do not retry.

## Ask for a time range again

Use `request_range` when the stored history has a gap, or to reach history from before the ledger. `date_from` and `date_to` are days `YYYY-MM-DD` in the owner timezone, both included; `date_to` may not be before `date_from`, and a range of any length is accepted.

The answer is `{ range: { provider, source_id, date_from, date_to, timezone, status, … } }`:

- `status: "done"` carries `messages_found` (text and flex messages LINE served from the range), `transactions_added` (transactions made from them since the request started) and `reached_start`. Added transactions need review whatever their date; stored ones keep their id.
- `status: "running"` comes after 15 seconds. The work goes on and stores its result; repeat the same call to get it. The result waits ten minutes and is given once.
- `status: "failed"` carries `error: { code, message }` with `line_session_expired` or `unavailable`. Tell the owner: no later answer repeats it, and the source's `last_error` is not changed.

`reached_start: false` means that LINE serves nothing as old as `date_from`: import a chat export for that part. LINE is read back from today, so a long or old range is slow; a fetch ends after ten minutes. A refresh of the same chat goes first and makes the range start again. A fetch that runs out of time or is stopped is `failed` and caches nothing.

## Write keys

- `idempotency_key` (1–200 characters) makes a write safe to retry. A repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. Keys are per account, so two owners may use the same key. Only successful writes are remembered, so a refused write can be retried with the same key after fixing the cause.
- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match the current row revision: the source's revision for `update_source`, the account's or card's for `update_account` and `update_card`, the settings' revision for `update_settings` and the `add_` actions. Before any settings exist, any `expected_revision` is refused with `current_revision: null`.
- An update whose values all equal the stored ones is a no-op: the revision does not rise.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | Any action except `add_source` and `add_account` without LINE before the first source exists. The `action` field says how to set up. |
| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, a bad currency (`ABC`), a fixed-offset timezone (`+07:00`), a malformed `YYYY-MM-DD`, a `source_id` containing `/`, a card where an account is needed (a card under a card) or the reverse, a card moved to another source, an unknown field for the action, or a refused write key on a read action. `details.field` names the argument. |
| `not_found` | The source, account or card does not exist for this LINE account (one of another LINE account looks identical). |
| `conflict` | A duplicate source, an identifier that another account or card of the source holds, a base-currency change, an `owner_timezone` change through `add_source`, a stale `expected_revision`, an idempotency key reused with other arguments, the name of another account without LINE, or `details.reason: "writes_disabled"`. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
| `line_session_expired` | Never an error of this tool; it appears in a source's `last_error` and in the answer of `request_range`. |

JSON types are checked inside the tool, not by the transport: sending `provider: 5` or `label: null` on `add_source` returns `invalid_argument`, not a transport-level failure.
