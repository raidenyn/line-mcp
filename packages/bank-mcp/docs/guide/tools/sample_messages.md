# sample_messages

**When to use:** Before writing a regex template — to inspect the raw text format of bank notification messages in a chat.

**Prerequisites:** `list_chats` to get the `chatMid`. An account without LINE has no messages: its `source_id` is refused with `invalid_argument`.

**Next steps:** Add the chat as a ledger source (`manage_accounts`, `add_source`) if it is not one yet: only then does the effect of a template write check the patterns on the recorded messages. Then, if `preset_suggestions` has entries, call `manage_templates` with `action: apply_preset, preset_name: <name>` (then confirm with the `confirm_token`) to bootstrap from a built-in preset. Otherwise, write patterns manually with `manage_templates` (action: upsert, then confirm).

**Key parameters:**
- `since` / `until` (ISO 8601: `2026-05-01`, `2026-05`, `2026`, or a day with a time and optional offset) — critical for reaching older messages if a bank changed its format months ago. A time without an offset is UTC, and a day alone is a day in UTC: for a day of the owner give both ends with a time and their offset. `until` includes the whole day, month or year it names.
- `count` (default 20, max 50) — the most messages in one answer. Without `since`, the newest `count` messages of the chat are read and those without a text are left out, so fewer can come back.
- `cursor` — with `since` only: the `next_cursor` of the page before, with the same `chatMid`, `since` and `until`. `count` may change.

**Response format:** a structured result.
- `messages`: text messages and flex messages, oldest first, each `{ time, raw_text }`. `time` is ISO 8601 in UTC. `raw_text` has at most 500 characters; a shortened text ends with `…`. Templates read the full text, so do not end a pattern at the `…`.
- `next_cursor`: `null` when no more messages follow. Without `since` it is always `null`: pass `since` to read further back.
- `preset_suggestions`: `[{ preset_name, matched_count, description }]`, empty when no gap was found.

**Flex messages:** Some banks send a notice as a flex message, a card with a short text. It is read as this short text in square brackets, the form that a LINE chat export gives it, and as a second line `รายการ <merchant>` when the card has that line:

```text
[รายการเงินออก 100.00 บาท จากบัญชี X-0000 วันที่ 01/12/2026 @10:00 ยอดเงินที่ใช้ได้ 1,000.00 บาท]
รายการ DSC-Top-Up EXAMPLE
```

An imported message never has the second line, so make it optional in a pattern: `\](?:\nรายการ (?<merchant>[^\n]+))?`. When a message is in LINE and in an imported export, only LINE's copy is shown.

**Preset suggestion logic:** A preset is suggested when at least one message of this answer matches a preset pattern but no saved template of the chat. This detects coverage gaps — messages that look like bank notifications but have no template yet. Each page has its own suggestions.

**Errors:** `{ error: { code, message, action?, details? } }`.
- `invalid_argument` — `details.field` names the argument, for example a `since` that is no real date.
- `line_session_expired` — the owner must sign in to LINE again.
- `internal_error` with `details.reason: line_unavailable` — LINE could not be read; try later.
- `internal_error` with `details.reason: template_check_failed` — a saved template or a preset could not be run on a message; the message names it. Correct or delete a saved template with `manage_templates`; deactivating does not help, because every saved template is run. Nothing is returned rather than partial suggestions.

**Avoid:** Don't skip this step before writing templates — message formats vary significantly between banks and change over time. Use `since` whenever you need to capture historical format variations.

**Regex safety:** Saved templates and presets run isolated in a bounded worker pool (issue #61) with a per-match timeout (default 100 ms, clamped to 10-1000 ms via `BANK_REGEX_TIMEOUT_MS`).
