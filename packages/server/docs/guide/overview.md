# LINE MCP Server — Usage Guide

This MCP server connects to LINE messenger and exposes tools for reading chats, keeping an expense ledger of bank transaction notifications, and importing chat history. It authenticates via OAuth (QR code scan) handled automatically by Claude Code.

## Skills

Read `line://skills` before you report to the owner or answer a question about their spending. It lists the skills: texts that say in which order to work for one job, what to ask the owner and how to word the answer. The map below only names the tools of each workflow.

## Workflow Map

| Workflow | Tool sequence |
|----------|--------------|
| Set up the expense ledger | `line://skills/on-board-owner` has the steps: `ledger_status` (expect `setup_required`) → `sample_messages` → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for the chat, whose effect shows what each template reads → `ledger_status` |
| List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
| Browse chats & messages | `list_chats` → `get_messages` → `get_image` (optional) |
| Report the figures of a period | `line://skills/period-report` has the steps: `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued`, beside `previous`, or `previous_same_span` while the period lasts, and `daily_average` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
| Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
| Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
| Keep categories | `manage_categories` (`list_categories`, then `add_category`) → `list_transactions` with `categories` in `filter` |
| Categorise by merchant | `list_transactions` (read `merchant_code`) → `manage_categories` (`add_category`) → `manage_merchants` (`add_merchant` with `patterns` + `categories`) → `list_transactions` with `merchants` in `filter` |
| Identify an unknown merchant | `line://skills/identify-merchant` has the steps: `list_transactions` with `state: "unidentified"` in `filter`, and `manage_merchants` (`list_merchants`) → search the web for the code → ask the owner → `manage_categories` (`add_category`) → `manage_merchants` (`add_merchant`, or `update_merchant` for another code of a known one) → `classify_transactions` (`answers`) |
| Record the owner's answers | `list_transactions` with `needs_review` in `filter` → ask the owner → `classify_transactions` (`answers` with a `category`, `refunded` or both) |
| Daily report | `line://skills/daily-report` has the steps: `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category, and show both sets of facts of a row with a `correction` → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, `corrections` with the owner's decision on each, `duplicates` for the rows the owner called copies, `comments` for what the owner explained about a payment, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
| Record or undo a payment that no bank message reports | `line://skills/record-payment` has the steps: `list_transactions` with `amount_min` and `amount_max`, also with `hidden: true` → `add_transactions` with a new `idempotency_key` → `classify_transactions` (`answers`) by id; to undo, `adjust_transactions` with `hide` and the `revision` of the row, `restore` to bring it back |
| Keep a bank statement or card bill | `line://skills/save-statement` has the steps: `manage_accounts` (`list_accounts`, `list_cards`) → `reconcile_transactions` with `preview` → show the problems to the owner → `save` with the `validation_token` and a new `idempotency_key` → `compare` to say what the ledger has of it → later `list` and `get`; a corrected bill replaces it with `reconcile_transactions` `stage` and `activate`: with `automatic: true` when only foreign amounts differ, else after the owner's decisions |
| Settle duplicates | `list_transactions` (read `possible_duplicates`), then with `transaction_ids` for the others → ask the owner which row stays → `classify_transactions` (`duplicates` with `transaction_id` and `duplicate_of`) → `list_transactions` with `marked_duplicate` in `filter` to see the marked ones |
| Tag transactions | `manage_categories` (`add_tag`) → `list_transactions` with the `filter` that fits → `classify_transactions` (`tags` with `add` and the same `filter`) → `list_transactions` with `tags` in `filter` for the rows, `analyze_transactions` with it for what they add up to, such as a trip by `category` |
| Write templates for a chat | `sample_messages` → `manage_accounts` (`add_source`, if the chat is not a source yet) → `manage_templates` → `list_transactions` |
| Import historical chat export | `line://skills/on-board-owner` has the steps for a chat of the ledger: `initiate_import` → *(curl upload)* → `complete_import` |

## Key Facts

- **The ledger is per account:** `ledger_status`, `ledger_health`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `analyze_transactions`, `classify_transactions`, `add_transactions`, `adjust_transactions` and `reconcile_transactions` work on one owner's base currency, timezone, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
- **Money without a chat:** cash, or a bank that sends nothing to LINE, is kept as an account without LINE with `manage_accounts` (`add_account` with `provider: "standalone"`), also in a ledger with no chat. Nothing is fetched for it, and its payments are added with `add_transactions` when the owner reports them.
- **Saved statements:** when the owner gives a bank statement or card bill to keep, `reconcile_transactions` checks and saves it as structured data, and `compare` says of each entry whether the ledger has it. Saving and comparing change no transaction and no figure. `link` ties entries to payments that are there, which can change their shown date and, on one of no account, their card, and `unlink` takes such a tie back. `add_transactions` adds the entries of a statement that the comparison shows as surely missing, and these rows stay when the statement is deleted. A corrected bill of an open statement is staged beside it with `stage` and replaces it with `activate`, only after the owner decided about every link that changes; `discard` drops it. Only a newer bill that differs in nothing but what foreign purchases were billed at is put in force with `automatic: true`, without a question about its links. Two overlapping statements block each other until the owner says with `confirm_overlap` that they are two bills. With `adjust_transactions`, `assign` puts a payment of no account under a card or account and `revert` takes away an assigned one or a date that a link left. `pair_refund` of `adjust_transactions` ties a purchase to its full refund, so that a period that holds both counts neither, and a period with one side counts that side. A linked purchase from abroad can count at the amount that the bank billed: `set_settlement` of `adjust_transactions`, after a comparison that offers `settle`, and `unset_settlement` takes it back. A payment whose message has only the base currency can take the original amount and currency of the bill in the same call (`adopt_original`), after the owner's yes; `unset_settlement` takes all of it back. When a payment and a bill differ in amount, `investigate` of `reconcile_transactions` puts the payment under investigation: its pair is not linked, settled or added until `resolve` records the outcome that the owner said and that the ledger shows. An entry that is not added by itself is added by `add_transactions` at the owner's word, with `owner_confirmed` and a `reason`, when no payment in the ledger is it. When everything of a bill is resolved and both sums are exact, `close` of `reconcile_transactions` closes it, and it is opened again by itself when something it rests on changes. A payment that belongs to another bill is left to it with `defer`, and `undefer` takes that back. All of these writes are refused when the operator turned off the new writes.
- **Categories have no id:** use their names, in any case. Every owner has the built-in `internal transfer`, and `uncategorised` is reserved for transactions without a category.
- **Merchants categorise open transactions:** `manage_merchants` ties patterns for `merchant_code` to categories. One matching merchant with one category sets it (`auto`), with several it suggests them (`suggested`); no match, or two matching merchants, leaves the transaction `unidentified`. Every write is applied at once to all open transactions and to none that is checked.
- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. Other facts from a later read are only proposed: the row needs review again, with both sets in `correction`, and every figure keeps the stored ones until the owner accepts them (`corrections` of `classify_transactions`). An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
- **A duplicate is marked, never deleted:** `possible_duplicates` of a row is only a hint. When the owner says that two rows are one payment, `duplicates` of `classify_transactions` marks the copy: it is hidden from lists, counts in no figure and needs no review, until it is unmarked. Any row can be marked, such as the copies of an export that was imported with a wrong timezone.
- **An alert that is no payment is hidden, never deleted:** when the owner says that an alert of the bank was no payment, such as a check of the card, `adjust_transactions` hides it and `restore` brings it back. A hidden or marked row whose message changes afterwards is in the review again. When the owner says that what they decided about a changed message still holds, `accept_evidence` ends that.
- **A wrong amount, day or time is corrected:** when the owner says so, `adjust_transactions` corrects it with `correct`. The row keeps what its message said in `corrected`, and `revert` takes the correction back.
- **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
- **A comment keeps the owner's words:** `comments` of `classify_transactions` stores what a payment was when a category cannot say it, as the owner said it, and each row of `list_transactions` returns its `comment`. It fits any state and changes neither state nor totals. The server never writes one by itself.
- **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year, with the figures of the period before and the average per day. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
- **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
- **Message cache:** Every message fetched is stored in a local SQLite database under the server's data folder. The cache persists history beyond LINE's ~2-week API window — `since` dates from months ago work without special configuration.
- **`ledger_health` changes nothing:** it reports from stored state how the catch-up is doing, for a script or monitor. It fetches no messages and is no live check of LINE; `check_line_auth: true` asks LINE once whether the sign-in is accepted.
- **Templates persist:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
- **Auth:** On first use, Claude Code opens a browser QR page. Scan with the LINE mobile app. Tokens refresh automatically; no manual intervention is needed after initial setup.

## Per-Tool Guides

Read these resources for workflow context on each tool:

- `line://guide/tools/list_chats`
- `line://guide/tools/get_messages`
- `line://guide/tools/get_image`
- `line://guide/tools/sample_messages`
- `line://guide/tools/manage_templates`
- `line://guide/tools/initiate_import`
- `line://guide/tools/complete_import`
- `line://guide/tools/ledger_status`
- `line://guide/tools/ledger_health`
- `line://guide/tools/manage_accounts`
- `line://guide/tools/manage_categories`
- `line://guide/tools/manage_merchants`
- `line://guide/tools/list_transactions`
- `line://guide/tools/analyze_transactions`
- `line://guide/tools/classify_transactions`
- `line://guide/tools/add_transactions`
- `line://guide/tools/adjust_transactions`
- `line://guide/tools/reconcile_transactions`
