# Bank Transaction Tools — Usage Guide

These tools turn bank notification messages from a LINE chat into structured, categorized transactions. They read messages through the same LINE connection used by the messenger tools, then parse them locally with regex templates you save per chat.

## Workflow Map

| Workflow | Tool sequence |
|----------|--------------|
| Set up the expense ledger | `ledger_status` (expect `setup_required`) → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for that chat → `ledger_status` |
| List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
| Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
| Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
| Parse bank transactions | `sample_messages` → `manage_templates` → `get_transactions` → `summarize_transactions` |
| Categorize transactions | `manage_categories` (any time) → categorization is applied automatically inside `get_transactions` / `summarize_transactions` |

## Key Facts

- **The ledger is per account:** `ledger_status`, `manage_accounts` and `list_transactions` work on one owner's settings and sources; another account on the same server never sees them. The base currency is set once with the first source.
- **`ledger_status` and `list_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Save and confirm a chat's templates before the first call; after a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
- **Templates persist per chat:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and loaded automatically by `get_transactions` in all future sessions. No need to re-derive patterns each session.
- **Categories are global:** Spending categories saved with `manage_categories` apply across every chat (not per-chat) and are applied automatically to every transaction returned by `get_transactions` and `summarize_transactions`.
- **Templates and categories are shared, not per-account:** on one data root every account sees the same saved templates and categories — the intentional trusted-tenant model.
- **Built-in presets:** `manage_templates` (action: list_presets / apply_preset) bootstraps templates for common banks; `sample_messages` hints when a preset would cover messages your saved templates miss.
- **Filtering:** `get_transactions` and `summarize_transactions` both accept `categories`, `original_currencies`, `merchants` (regex), `amount_min`, and `amount_max` to narrow results — different filter types AND together, multiple values within one type OR together.
- **`since` matters:** without `since`, only the latest 200 messages are checked. Pass `since` to page the full history for an accurate time range.

## Per-Tool Guides

Read these resources for workflow context on each tool:

- `line://guide/tools/sample_messages`
- `line://guide/tools/manage_templates`
- `line://guide/tools/manage_categories`
- `line://guide/tools/get_transactions`
- `line://guide/tools/summarize_transactions`
- `line://guide/tools/ledger_status`
- `line://guide/tools/manage_accounts`
- `line://guide/tools/list_transactions`
