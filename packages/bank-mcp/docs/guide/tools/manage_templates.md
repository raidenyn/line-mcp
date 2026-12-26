# manage_templates

**When to use:** To save, update, deactivate, delete, or list named regex templates (every write is two calls, see below) for parsing bank notifications from a chat. Also to manage currency aliases that normalise captured currency strings (e.g. `"บาท"` → `"THB"`). Use `list_presets` / `apply_preset` to bootstrap from a built-in bank preset instead of writing patterns from scratch.

**Prerequisites:** `sample_messages` to inspect the actual message format before writing a pattern, and the chat as a ledger source (`manage_accounts`, `add_source`): only then does the effect of a write check the pattern on the recorded messages. If `sample_messages` returns a `preset_suggestions` field, use `apply_preset` before writing custom patterns. An account without LINE has no messages to read, so its `source_id` is refused with `invalid_argument`.

**Next steps:** `list_transactions`. Saved templates and aliases load from `data/templates/<chatMid>.json` in all future sessions.

**Key parameters:**
- `action` and `chatMid` (`list_presets` needs no chat): `upsert` | `deactivate` | `reactivate` | `delete` | `list` | `upsert_alias` | `delete_alias` | `list_aliases` | `list_presets` | `apply_preset`
- `pattern`: regex with named capture groups. **Required:** `(?<original_amount>...)`, `(?<original_currency>...)`. Optional: `(?<balance>...)`, `(?<merchant>...)`, `(?<date>...)`, `(?<account>...)`, `(?<amount>...)`, `(?<currency>...)`
- `amount_sign`: `debit` | `credit` — required for `upsert`
- `date_format`: how `(?<date>...)` is written: `DD/MM`, `DD/MM/YYYY` or `DD/MM/YYYY HH:mm`. See **Dates in the ledger**
- `valid_from` / `valid_until`: ISO 8601 with timezone offset — use when a bank changes format so old messages use old templates and new messages use new ones
- `name`: the template to act on (required for `deactivate`, `reactivate` and `delete`)
- `timezone`: IANA name such as `Asia/Tokyo` for dates the message writes without an offset. Omit for the timezone of the source
- `reversal`: `true` when the messages this template reads report a charge that the bank cancelled. See **Cancelled charges**
- `alias`: the raw currency string captured by the regex (required for `upsert_alias` and `delete_alias`)
- `canonical`: the normalised currency code to map to, e.g. `"THB"` (required for `upsert_alias`)
- `preset_name`: name of a built-in preset (required for `apply_preset`); use `list_presets` first to see available names
- `confirm_token`: the token of the effect you accept; with it the call saves
- `idempotency_key` and `expected_revision`: only on the confirming call. `expected_revision` is the text `revision` that the first call and `list` return
- `limit` (1 to 200, default 50) and `cursor`: pages of the list actions, and of the changed transactions of an effect

Every answer is structured: a result, or `error` with a `code`, a `message` and sometimes an `action` and `details`. A field that the action does not use is refused with `invalid_argument`.

## Every write is two calls

`upsert`, `deactivate`, `reactivate`, `delete`, `upsert_alias`, `delete_alias` and `apply_preset` save nothing on the first call. Send the arguments once:

```json
{ "chatMid": "c1", "action": "upsert", "template": { "name": "debit", "pattern": "…" } }
```

```json
{ "status": "not_saved", "action": "upsert", "chatMid": "c1", "revision": "…",
  "effect": { "source_registered": true, "messages_checked": 120, "messages_not_checked": 0,
    "last_caught_up_at": 1780282800000, "last_error": null, "base_currency": "THB",
    "overlaps": { "messages": 0, "pairs": 0, "items": [] }, "failing_templates": [],
    "newly_read": { "count": 3, "examples": [{ "template": "debit", "created_at": 1, "raw_text": "…", "values": {} }] },
    "changed_transactions": { "count": 0, "proposed_corrections": 0, "items": [], "next_cursor": null },
    "no_longer_read": 0 },
  "still_deactivated": [], "blocked_by": [], "confirm_token": "…", "next": "…" }
```

Then repeat the same arguments with `confirm_token` and without `cursor`:

```json
{ "status": "saved", "action": "upsert", "chatMid": "c1", "revision": "…", "still_deactivated": [], "next": "…" }
```

## Reading the effect

The effect is worked out from every message your own expense ledger has recorded for the chat, after it refreshed that chat. It can wait up to 15 seconds for LINE.

- `source_registered`: whether the chat is a source of your ledger. When `false`, nothing was checked; `manage_accounts` `add_source` registers it, and the write is still possible.
- `messages_checked`, `messages_not_checked`: the recorded messages read, and those on which a template failed to run.
- `last_caught_up_at`, `last_error`: how fresh the record is. With `last_error`, the newest messages may be missing.
- `overlaps`: pairs of a written template and another active one that read the same message, with the number of messages and one example. Not given for alias writes.
- `failing_templates`: names of templates that failed to run, at most 20.
- `newly_read`: messages without a transaction that would get one, with up to three examples per template and 15 in all.
- `changed_transactions`: transactions that the write would change or propose to correct, with old and new values, in ingest order. `kind` is `revised` for an open transaction whose facts, reversal mark, base amount or rate would change; its `state` is the one the merchants give. It is `correction_proposed` for a checked transaction whose message would give other facts: it keeps its own, and the new ones wait for the owner as its `correction` in `list_transactions`; one call of `classify_transactions` can decide them all. `count` is the number of both, `proposed_corrections` that of the checked ones. Facts that are already proposed, or that the owner rejected, are not listed. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet.
- `no_longer_read`: open transactions whose message no template would read any more. They keep their facts, and so does a checked one, which is not counted and loses a proposed correction.
- `blocked_by`: why confirming would be refused: `overlap` or `failing_template`.

The check covers only your own recorded messages, while the write reaches every owner of the chat.

## When a confirmation is refused

The answer is `conflict`, nothing is saved, and `details.current_revision` names the revision now.

- `effect_outdated`: the templates, the recorded messages, the transactions, their proposed corrections, the merchants or the arguments are not those of the effect. Ask for the effect again.
- `overlap`: two active templates would read the same message. Deactivate the other one, then ask again.
- `failing_template`: a template of this write fails to run on recorded messages. Fix its pattern, then ask again.
- Stale `expected_revision`: another write was saved since. Ask for the effect again.

A name, alias or preset that does not exist is `not_found`.

**Taking over from an old template:** `deactivate` the old one, then save the new one. While both are active and read the same messages, the new one cannot be saved.

**Changing templates:** After any change of a chat's templates or aliases, the next refresh of the expense ledger reads every recorded message of the chat again. Open transactions take the new facts and keep their id, messages that no template read before can become transactions, and a transaction whose message no template reads any more keeps its facts. This applies to every owner of the chat, and the first call after a change can take longer. When the bank changes its message format, add a new template with `valid_from` at the time of the change and leave the old one alone; edit a template only to repair a mistake in it. `deactivate` takes a template out of use without deleting it: it reads no message until `reactivate`. Saving a deactivated template or applying a preset over it does not reactivate it; `still_deactivated` names those.

**After an update of a preset:** a chat keeps the templates it has. Call `apply_preset` again to replace those of the same name; the effect shows what changes. The merchant of a flex message (`line://guide/tools/sample_messages`) and a notice without a balance are read by the `scb` preset only in its present form.

**Preset workflow:**
1. Call `list_presets` to see available built-in bank presets.
2. Add the chat as a ledger source (`manage_accounts`, `add_source`) if it is not one yet, so that the effect of the next step checks its messages.
3. Call `apply_preset` with `preset_name` and `chatMid`, read the effect, and confirm it: one write copies all templates and currency aliases into the chat's template file.
4. Add or override individual templates with `upsert` (save and confirm) if the preset doesn't cover all message formats in this chat; `sample_messages` shows them.
5. Call `ledger_status` or `list_transactions` — templates are loaded automatically.

**Currency aliases:** When a template captures a non-standard currency string (e.g. Thai `"บาท"` or abbreviated `"บ"`), use `upsert_alias` to map it to a standard code. Aliases are applied when the ledger reads a message, so it stores the canonical code. Presets include aliases — `apply_preset` loads them automatically.

**Amounts in the ledger:** The ledger keeps every transaction in its own currency and also gives it a base amount in the owner's base currency. `amount` together with `currency` is used as that base amount when `currency` is the base currency, so a bank's own conversion of a foreign purchase wins over an exchange rate; without both, or in another currency, the ledger converts at the published rate. `currency` alone names the account currency. `balance` and `account` serve only the cross-check that flags a converted amount which disagrees with the change of the balance.

**Cancelled charges:** Some banks send a message when a charge is cancelled. Give it a template of its own with `"reversal": true`. The ledger marks the transactions it reads with `reversal: true` and leaves them out of the totals, whatever their merchant and category. Adding or removing the hint on a saved template changes the mark of the open transactions it reads; the effect lists them first. A checked transaction keeps its mark. The ledger does not look for the charge that was cancelled: that one is a transaction of its own and still counts, so the owner marks it with `refunded: true` in `classify_transactions`.

**Dates in the ledger:** The expense ledger (`ledger_status` and `list_transactions`) reads a captured date strictly, in the template's `timezone` or else the source's (a captured offset wins). With one of the three `date_format` values the date is read by it, and a time after a full date may have seconds, `AM`/`PM` and an offset. Without one, the whole capture must have one of these forms:
- day: `2026-05-31`, `2026/05/31`, `31 May [2026]`, `31-May-2026` or `May 31[, 2026]`, with a short or full English month name and an optional weekday in front; next to a month name the year may have two digits (`31 May 26`)
- then optionally a time: `14:05[:09]`, with `AM`/`PM` if needed
- then optionally an offset: `Z`, `UTC`, `GMT`, `+07:00`, `+0700`, `+7` or `GMT+7`

A slash date such as `05/11/2026` needs a `date_format`. A day without a year takes the year nearest to the message. When the date cannot be read, or lies more than a year from the message (for example a Buddhist-era year such as `2569`), the ledger uses the time of the message.

**Avoid:** Never use literal spaces in patterns — LINE bank messages frequently contain non-breaking spaces (U+00A0) that look identical but break literal-space matches. Always use `\\s+`. The `s` (dotAll) flag is applied automatically so `.` matches newlines in bilingual messages.

**Regex safety:** Template syntax is validated before save, and every match runs in a bounded worker pool (issue #61) with a per-match timeout (default 100 ms, clamped to 10-1000 ms via `BANK_REGEX_TIMEOUT_MS`). `apply_preset` validates all preset templates before the effect is worked out, and saves them in one step, so a malformed preset never partially lands. A template that fails on five recorded messages is not run on the others, and a write that saves or turns it on is refused. `ledger_status` and `list_transactions` record a message whose pattern timed out as failed and retry at most five such messages per chat on each later call.
