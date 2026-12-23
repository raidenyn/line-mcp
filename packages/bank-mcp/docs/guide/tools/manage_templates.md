# manage_templates

**When to use:** To save, update, deactivate, delete, or list named regex templates for parsing bank notifications from a chat. Also to manage currency aliases that normalise captured currency strings (e.g. `"บาท"` → `"THB"`). Use `list_presets` / `apply_preset` to bootstrap from a built-in bank preset instead of writing patterns from scratch.

**Prerequisites:** `sample_messages` to inspect the actual message format before writing a pattern. If `sample_messages` returns a `preset_suggestions` field, use `apply_preset` before writing custom patterns.

**Next steps:** `get_transactions` — saved templates and aliases load automatically from `data/templates/<chatMid>.json` in all future sessions.

**Key parameters:**
- `action`: `upsert` | `deactivate` | `reactivate` | `delete` | `list` | `upsert_alias` | `delete_alias` | `list_aliases` | `list_presets` | `apply_preset`
- `pattern`: regex with named capture groups. **Required:** `(?<original_amount>...)`, `(?<original_currency>...)`. Optional: `(?<balance>...)`, `(?<merchant>...)`, `(?<date>...)`, `(?<account>...)`, `(?<amount>...)`, `(?<currency>...)`
- `amount_sign`: `debit` | `credit` — required for `upsert`
- `date_format`: how `(?<date>...)` is written: `DD/MM`, `DD/MM/YYYY` or `DD/MM/YYYY HH:mm`. See **Dates in the ledger**
- `valid_from` / `valid_until`: ISO 8601 with timezone offset — use when a bank changes format so old messages use old templates and new messages use new ones
- `name`: the template to act on (required for `deactivate`, `reactivate` and `delete`)
- `timezone`: IANA name such as `Asia/Tokyo` for dates the message writes without an offset. Omit for the timezone of the source
- `alias`: the raw currency string captured by the regex (required for `upsert_alias` and `delete_alias`)
- `canonical`: the normalised currency code to map to, e.g. `"THB"` (required for `upsert_alias`)
- `preset_name`: name of a built-in preset (required for `apply_preset`); use `list_presets` first to see available names

**Changing templates:** After any change of a chat's templates or aliases, the next refresh of the expense ledger reads every recorded message of the chat again. Open transactions take the new facts and keep their id, messages that no template read before can become transactions, and a transaction whose message no template reads any more keeps its facts. This applies to every owner of the chat, and the first call after a change can take longer. When the bank changes its message format, add a new template with `valid_from` at the time of the change and leave the old one alone; edit a template only to repair a mistake in it. `deactivate` takes a template out of use without deleting it: it reads no message until `reactivate`. Saving a deactivated template or applying a preset over it does not reactivate it, and the answer says so.

**Preset workflow:**
1. Call `list_presets` to see available built-in bank presets.
2. Call `apply_preset` with `preset_name` and `chatMid` to copy all templates and currency aliases into the chat's template file.
3. Call `get_transactions` — templates are now loaded automatically.
4. Add or override individual templates with `upsert` if the preset doesn't cover all message formats in this chat.

**Currency aliases:** When a template captures a non-standard currency string (e.g. Thai `"บาท"` or abbreviated `"บ"`), use `upsert_alias` to map it to a standard code. Aliases are applied at parse time so `get_transactions` and `summarize_transactions` always return the canonical code. Presets include aliases — `apply_preset` loads them automatically.

**Amounts in the ledger:** The ledger keeps every transaction in its own currency and also gives it a base amount in the owner's base currency. `amount` together with `currency` is used as that base amount when `currency` is the base currency, so a bank's own conversion of a foreign purchase wins over an exchange rate; without both, or in another currency, the ledger converts at the published rate. `currency` alone names the account currency. `balance` and `account` serve only the cross-check that flags a converted amount which disagrees with the change of the balance.

**Dates in the ledger:** The expense ledger (`ledger_status` and `list_transactions`) reads a captured date strictly, in the template's `timezone` or else the source's (a captured offset wins); `get_transactions` and `summarize_transactions` read dates as before. With one of the three `date_format` values the date is read by it, and a time after a full date may have seconds, `AM`/`PM` and an offset. Without one, the whole capture must have one of these forms:
- day: `2026-05-31`, `2026/05/31`, `31 May [2026]`, `31-May-2026` or `May 31[, 2026]`, with a short or full English month name and an optional weekday in front; next to a month name the year may have two digits (`31 May 26`)
- then optionally a time: `14:05[:09]`, with `AM`/`PM` if needed
- then optionally an offset: `Z`, `UTC`, `GMT`, `+07:00`, `+0700`, `+7` or `GMT+7`

A slash date such as `05/11/2026` needs a `date_format`. A day without a year takes the year nearest to the message. When the date cannot be read, or lies more than a year from the message (for example a Buddhist-era year such as `2569`), the ledger uses the time of the message.

**Avoid:** Never use literal spaces in patterns — LINE bank messages frequently contain non-breaking spaces (U+00A0) that look identical but break literal-space matches. Always use `\\s+`. The `s` (dotAll) flag is applied automatically so `.` matches newlines in bilingual messages.

**Regex safety:** Template syntax is validated before save, and every match runs in a bounded worker pool (issue #61) with a per-match timeout (default 100 ms, clamped to 10-1000 ms via `BANK_REGEX_TIMEOUT_MS`). `apply_preset` validates all preset templates before writing any, so a malformed preset never partially lands. In `get_transactions` and `summarize_transactions` a timed-out or invalid pattern fails the whole tool call rather than returning partial results. `ledger_status` and `list_transactions` go on instead: they record the message as failed and try at most five such messages per chat again on each later call.
