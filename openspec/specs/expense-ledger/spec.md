# expense-ledger Specification

## Purpose

The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts without LINE, the accounts of a chat with the cards under them, the owner's categories, tags, merchants, answers and comments, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, the payments that the owner adds and can hide again, the bank statements that the owner has saved, without effect on the figures, the replacement of a saved statement by a corrected one at the owner's decisions, or without them when only the billed amounts of foreign entries differ, the informational entries that another statement posts, the overlaps that the owner has confirmed, the comparison of a saved statement with the ledger, the links of statement entries with purchases that are there and the date and account that lie over them, the payments added from a statement's missing entries, the pairs of a purchase and its full refund, the read-only report of how the catch-up is doing, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.

## Requirements

### Requirement: Bank tool envelope
The answers of all thirteen bank tools, those beside the five messenger tools, SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a bank tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a bank tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field

### Requirement: Unexpected failures
An exception that is not a ledger error SHALL be answered as `internal_error` with a fixed message that contains no stack trace, SQL or original error text.

#### Scenario: Unexpected failure
- **WHEN** the ledger store throws an error that is not a ledger error
- **THEN** the answer is `isError: true` with `code: internal_error` and a message that does not contain the original error text

### Requirement: Validation inside the envelope
The ledger tools SHALL check every argument rule — JSON type, allowed values, formats, required fields per action, and fields an action does not use — in the handler and answer a violation with `invalid_argument`, so that no argument value produces an answer outside the envelope. The tools' input schemas SHALL still advertise each field's JSON type in `tools/list`, and the tool description SHALL state that `action` is required.

#### Scenario: Wrong type
- **WHEN** `manage_accounts` is called with `provider: 5` or `label: null` on `add_source`
- **THEN** the answer is a structured `invalid_argument`

#### Scenario: Missing or unknown action
- **WHEN** `manage_accounts` is called without `action`, or with an unknown `action`
- **THEN** the answer is a structured `invalid_argument`

#### Scenario: Field the action does not use
- **WHEN** a read action (`get_source`, `list_sources`, `get_settings`) receives `idempotency_key` or `expected_revision`, also before setup
- **THEN** the answer is a structured `invalid_argument` (argument checks run before `setup_required`)

#### Scenario: Types stay advertised
- **WHEN** a client lists tools
- **THEN** `manage_accounts`'s input schema shows `provider` with type `string` and `expected_revision` with type `integer`, and its description says `action` is required

### Requirement: Owner-scoped ledger
Every ledger row and lookup SHALL be scoped to the calling owner, identified by the principal's `subject`. Another owner's source SHALL be answered exactly like an unknown source (`not_found`) and SHALL NOT appear in any list. Two owners MAY register the same chat; each SHALL see only their own row.

#### Scenario: Another owner's source
- **WHEN** owner B, who has their own settings and a source, calls `get_source` or `update_source` for a chat only owner A registered
- **THEN** the answer is `not_found`, owner A's source is unchanged, and neither B's `list_sources` nor B's `ledger_status` contains A's chat

#### Scenario: Same chat, two owners
- **WHEN** owners A and B both register the same chat MID with different labels
- **THEN** each owner's `get_source` shows only their own label

#### Scenario: Idempotency keys are per owner
- **WHEN** owner B sends a write with the same `idempotency_key` that owner A used
- **THEN** B's write is applied as a new write

### Requirement: Setup required before the first source
Before an owner has a source, `ledger_status`, `list_transactions`, `analyze_transactions`, `classify_transactions`, `add_transactions`, `adjust_transactions`, every `reconcile_transactions` action, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source`, and except `add_account` with `provider: "standalone"`, SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

#### Scenario: Status before setup
- **WHEN** a signed-in owner with no source calls `ledger_status`
- **THEN** the answer is `setup_required` with a non-empty `action`

#### Scenario: List before setup
- **WHEN** a signed-in owner with no source calls `list_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Categories before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_categories` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Answers before setup
- **WHEN** a signed-in owner with no source calls `classify_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Merchants before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_merchants` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Figures before setup
- **WHEN** a signed-in owner with no source calls `analyze_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Added payment before setup
- **WHEN** a signed-in owner with no source calls `add_transactions` or `adjust_transactions` with valid arguments
- **THEN** the answer is `setup_required`, no rate is asked for and nothing is stored

#### Scenario: Statement before setup
- **WHEN** a signed-in owner with no source calls any action of `reconcile_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

### Requirement: Sources
`manage_accounts` SHALL add, get, list and update an owner's sources. A source SHALL be identified by immutable `provider` (`line` or `standalone`), `native_id` and `source_id`. For `line` both ids are the chat MID, which SHALL match `^[a-zA-Z0-9_-]{1,100}$`; for `standalone` both are one random id that the server makes. `add_source` SHALL add LINE sources only. Adding a source whose `source_id` this owner already has, under either provider, SHALL be refused with `conflict`.

#### Scenario: Add and list
- **WHEN** an owner adds a chat as a source with a base currency and an owner timezone, then calls `ledger_status`
- **THEN** the result lists that source with `provider: line`, `source_id` and `native_id` equal to the chat MID, `revision: 1`, and the owner's settings

#### Scenario: Duplicate source
- **WHEN** an owner adds a chat they already registered, without an idempotency key
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Id of a standalone source
- **WHEN** an owner calls `add_source` with `provider: "line"` and the `source_id` of their own standalone source
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Standalone source without an account
- **WHEN** `add_source` is called with `provider: "standalone"`
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is stored

### Requirement: Source attributes
A source SHALL have an optional label, an optional own IANA timezone (when absent it follows the owner's timezone, also after that changes), a `review_from` date, `last_caught_up_at` (epoch milliseconds of the last successful catch-up, `null` before the first), `last_error` (`{ code, message, at }`; `null` when the latest catch-up succeeded or none has run), and an integer `revision` that starts at 1 and rises by 1 on each change the owner makes.

#### Scenario: Inherited timezone
- **WHEN** a source was added without its own timezone and the owner later changes their timezone with `update_settings`
- **THEN** the source's effective `timezone` is the new owner timezone and its `own_timezone` is `null`

#### Scenario: Clear label and own timezone
- **WHEN** `update_source` is called with `label: null` and `timezone: null`
- **THEN** the source has no label and follows the owner's timezone

#### Scenario: Bad source id
- **WHEN** `add_source` is called with a `source_id` containing `/`
- **THEN** the answer is `invalid_argument`

### Requirement: Review start per source
Each source SHALL have a `review_from` date that the owner can set and change. When none is given at `add_source`, it SHALL default to today in the source's effective timezone minus three calendar months, with the day clamped to the end of that month. Any real calendar date `YYYY-MM-DD` SHALL be accepted.

#### Scenario: Default review start
- **WHEN** a source is added without `review_from` on 2026-05-31 in its timezone
- **THEN** its `review_from` is `2026-02-28`

#### Scenario: Change review start
- **WHEN** `update_source` sets `review_from` to `2026-01-01`
- **THEN** the source's `review_from` is `2026-01-01` and its `revision` rose by 1

### Requirement: Base currency set once
The first `add_source` of an owner, or a standalone `add_account` that comes first, SHALL create the settings from `base_currency` and `owner_timezone`, both required then. The base currency SHALL be an ISO 4217 code known to the runtime (`Intl.supportedValuesOf('currency')`), stored uppercase, and SHALL NOT change: a later call with another one SHALL be refused with `conflict` and write nothing; the same value SHALL be accepted.

#### Scenario: Base currency set again to another value
- **WHEN** an owner whose base currency is `THB` calls `update_settings` with `base_currency: USD`
- **THEN** the answer is `conflict` and the base currency stays `THB`

#### Scenario: Same base currency
- **WHEN** an owner whose base currency is `THB` adds another source with `base_currency: thb`
- **THEN** the source is added and the base currency stays `THB`

#### Scenario: Non-ISO currency
- **WHEN** the first `add_source` passes `base_currency: ABC`
- **THEN** the answer is `invalid_argument` and no settings exist

### Requirement: Owner timezone
The owner timezone SHALL be an IANA name, stored in its canonical form; fixed offsets SHALL be refused. It SHALL be changed only through `update_settings`; a later `add_source` with another `owner_timezone` SHALL be refused with `conflict`.

#### Scenario: Fixed-offset timezone
- **WHEN** a timezone `+07:00` is passed
- **THEN** the answer is `invalid_argument`

#### Scenario: Canonical name
- **WHEN** the first `add_source` passes `owner_timezone: asia/bangkok`
- **THEN** the settings' timezone is `Asia/Bangkok`

#### Scenario: Equal zones under different names
- **WHEN** the owner timezone was stored from `Asia/Kolkata` and a later `add_source` passes `owner_timezone: Asia/Calcutta`
- **THEN** the source is added (no `conflict`)

#### Scenario: Owner timezone changed through add_source
- **WHEN** an owner with timezone `Asia/Bangkok` adds a source with `owner_timezone: Europe/Berlin`
- **THEN** the answer is `conflict` and the owner timezone stays `Asia/Bangkok`

### Requirement: Idempotent writes
A write of `manage_accounts`, `manage_categories`, `manage_merchants`, `classify_transactions`, `add_transactions` or `adjust_transactions`, or a confirming `manage_templates` call, that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer; one with others SHALL be `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

#### Scenario: Replay applied once
- **WHEN** `update_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the source's `revision` rose by exactly 1, and its `updated_at` did not change on the second call

#### Scenario: Retried add
- **WHEN** `add_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** the second answer equals the first, not `conflict`

#### Scenario: Retried template write
- **WHEN** a confirming call is sent twice with the same `idempotency_key`, and the templates were changed again in between
- **THEN** both answers are identical and the later change is kept

#### Scenario: One key, two tools
- **WHEN** a confirming `manage_templates` call uses a key that the owner used for `manage_accounts`
- **THEN** it is applied as a new write

#### Scenario: Key reused with other arguments
- **WHEN** a write reuses an `idempotency_key` with different arguments
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Expired key
- **WHEN** a write reuses an `idempotency_key` more than 24 hours after it was recorded
- **THEN** it is applied as a new write

#### Scenario: Retried category writes
- **WHEN** `add_category`, `rename_category` or `delete_category` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical and the write was applied once

#### Scenario: Retried answers
- **WHEN** `classify_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the answers was changed by another call in between
- **THEN** both answers of the tool are identical, and the later answer of the owner and the trace are unchanged by the second call

#### Scenario: Retried merchant writes
- **WHEN** `add_merchant`, `update_merchant` or `delete_merchant` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the numbers of changed transactions included, and merchants, transactions and trace are unchanged by the second call

#### Scenario: Retried tag writes
- **WHEN** `add_tag`, `rename_tag` or `delete_tag`, or a `classify_transactions` call with `tags`, is sent twice with the same `idempotency_key` and arguments, and the tags of the transactions were changed by another call in between
- **THEN** both answers are identical, and tags and transactions are unchanged by the second call

#### Scenario: Retried acknowledgement
- **WHEN** a call with `acknowledge` is sent twice with the same `idempotency_key` and arguments, and then without the key
- **THEN** the first two answers are identical and the pages were checked once, and the third call is `conflict`

#### Scenario: Retried addition
- **WHEN** `add_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the added transactions was answered in between
- **THEN** both answers are identical, ids included, each payment is stored once, and no rate is asked for by the second call

#### Scenario: Retried adjustment
- **WHEN** a hide is sent twice with the same `idempotency_key` and arguments, and the transaction was restored in between
- **THEN** both answers are identical, the transaction stays restored, and the second call adds nothing to its history

#### Scenario: Retried settlement
- **WHEN** a `set_settlement` is sent twice with the same `idempotency_key` and arguments, and the statement was deleted in between
- **THEN** both answers are identical, and the second call fetches nothing and adds nothing to the history

### Requirement: Optimistic revisions
A write with the argument `expected_revision`, except a `save` of an unchanged statement, SHALL be refused with `conflict` and `details.current_revision` and write nothing when the value differs from the current revision: that of the record which is updated, renamed or deleted, of the settings for `update_settings` and actions that add a record, or the classification revision for `classify_transactions`. An update whose given values all equal the current ones SHALL leave the revision unchanged.

#### Scenario: Stale revision
- **WHEN** `update_source` is sent with `expected_revision: 1` after the source reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the source is unchanged

#### Scenario: No-op update
- **WHEN** `update_source` sets a label equal to the current one
- **THEN** the answer is the current source and its revision is unchanged

#### Scenario: Add before any settings exist
- **WHEN** the first `add_source` carries an `expected_revision`
- **THEN** the answer is `conflict` with `details.current_revision: null` and nothing is stored

#### Scenario: Stale settings revision on an add
- **WHEN** `add_account` or `add_card` carries an `expected_revision` that is not the revision of the settings
- **THEN** the answer is `conflict` with the settings' revision in `details.current_revision`, and nothing is stored

#### Scenario: Stale revision of a card
- **WHEN** `update_card` is sent with `expected_revision: 1` after the card reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the card is unchanged

#### Scenario: Stale revision of a category
- **WHEN** `rename_category` or `delete_category` is sent with `expected_revision: 1` after the category reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the category is unchanged

#### Scenario: Stale settings revision on a new category
- **WHEN** `add_category` carries an `expected_revision` that is not the revision of the settings
- **THEN** the answer is `conflict` with the settings' revision in `details.current_revision`, and nothing is stored

#### Scenario: Stale classification revision
- **WHEN** `classify_transactions` is sent with `expected_revision: 1` after the owner's classification revision reached 2
- **THEN** the answer is `conflict` with `details.current_revision: 2`, and no transaction, trace entry or revision changed

#### Scenario: Stale revision of a merchant
- **WHEN** `update_merchant` or `delete_merchant` is sent with an `expected_revision` that is not the merchant's, or `add_merchant` with one that is not the settings'
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no merchant and no transaction changed

#### Scenario: Merchant update without a change
- **WHEN** `update_merchant` sets the name, patterns and categories that the merchant has
- **THEN** the answer is the merchant with the same revision, and no transaction changed

#### Scenario: Stale revision of a tag
- **WHEN** `rename_tag` or `delete_tag` is sent with an `expected_revision` that is not the tag's, or `add_tag` with one that is not the settings'
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no tag changed

#### Scenario: Stale revision of a statement
- **WHEN** a `save` with changed content that names a statement, or a confirming `delete`, is sent with an `expected_revision` that is not the statement's
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no statement changed

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, step 23 creates `ledger_message_evidence` and extends `ledger_decided_evidence`, step 24 extends `ledger_transactions`, step 25 creates `ledger_investigations` and `ledger_distinct_payments` and extends `ledger_statement_matches`, step 26 extends `ledger_statements` and creates `ledger_statement_deferrals`, `ledger_schema_steps` records all twenty-six steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 26 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 26 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 26 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 26 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 26 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 26 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 26 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 26 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 26 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 26 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 26 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 26 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 26 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 26 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 26 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 26 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 26 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 26 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 26 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 to 26 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only steps 22 to 26 run, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

#### Scenario: Database at step 22
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 22 with a linked, an assigned and a hidden added transaction, a marked alert and a marked added one
- **THEN** only steps 23 to 26 run, a copy `bank.db.before-step-23` with twenty-two steps exists, only the marked alert has a remembered message, no evidence counts as accepted, no transaction has changed evidence that had none, and the values and totals of all rows are unchanged

#### Scenario: Database at step 23
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 23 with a linked, a settled, an adopted and an assigned transaction, a hidden and a marked alert, an added row, one without a rate and one that kept the day of a deleted statement
- **THEN** only steps 24 to 26 run, a copy `bank.db.before-step-24` with twenty-three steps exists, no transaction has a correction, and the values, links, history and totals of all rows are unchanged

#### Scenario: Database at step 24
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 24 with a linked, an added, a corrected, a hidden and a settled transaction, a rejected pairing of an alert and one of an added payment
- **THEN** only steps 25 and 26 run, a copy `bank.db.before-step-25` with twenty-four steps exists, there is no investigation, only the pairs of added payments count as added, and the values, links, history and totals of all rows are unchanged

#### Scenario: Database at step 25
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 25 with an open statement and a draft, a linked, an added, a corrected and a hidden transaction, and an open and a resolved investigation
- **THEN** only step 26 runs, a copy `bank.db.before-step-26` with twenty-five steps exists, no statement was closed or opened again, there is no deferral, and the values, links, history and totals of all rows are unchanged

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are eighteen: the five messenger tools and `ledger_status`, `ledger_health`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions`, `analyze_transactions`, `add_transactions`, `adjust_transactions` and `reconcile_transactions`

### Requirement: Ledger import boundary
No file under `packages/bank-mcp/src/ledger/`, nor any file it reaches through relative imports, SHALL import `@raidenyn/line-client` or any of its subpaths, in any import form. The architecture suite SHALL fail when this rule is broken.

#### Scenario: Direct, type-only, re-export or subpath import
- **WHEN** a checked file imports `@raidenyn/line-client` directly, with `import type`, with `export … from`, or through a subpath
- **THEN** the architecture check reports the file

#### Scenario: Indirect import
- **WHEN** a checked file imports a relative module outside the directory that imports `@raidenyn/line-client`
- **THEN** the architecture check reports the chain that reaches it

#### Scenario: Current tree
- **WHEN** the architecture suite runs on the repository
- **THEN** `packages/bank-mcp/src/ledger/` exists, contains at least one `.ts` file, and has no violation

### Requirement: Source port
The ledger SHALL reach a message source only through the source port: `catchUp`, `fetchRange` and `read`. `catchUp(source, deadlineMs, signal?)` SHALL fetch from the source's last successful catch-up to now and return the messages with the end of the range, or a typed error `session_expired` or `unavailable`. `read(source, range)` SHALL return the stored messages as `{ id, createdAtMs, text, imported }` without any network call. Only the ledger's refresh SHALL call the port; a tool SHALL NOT.

#### Scenario: Read needs no session
- **WHEN** `read` is called for an owner without LINE credentials
- **THEN** it returns the text and flex messages the LINE cache holds for that owner and chat, and no LINE request is made

#### Scenario: Read returns text messages
- **WHEN** the cache holds a text message, an image and an imported text message of the chat
- **THEN** `read` returns the two text messages, and only the imported one has `imported: true`

#### Scenario: Fetch is stopped
- **WHEN** the signal is aborted or the deadline passes during `catchUp` or `fetchRange`
- **THEN** it returns `unavailable` and nothing of the fetch is in the cache

### Requirement: LINE catch-up range
The LINE adapter SHALL fetch from ten minutes before the source's `last_caught_up_at` to the time taken before the fetch starts, and from the start of the history when there is no `last_caught_up_at` or it lies in the future. It SHALL store what it fetched in the LINE cache without changing the cache's schema, and SHALL treat a history walk that was cut short as `unavailable`. An owner without LINE credentials SHALL get `session_expired`.

#### Scenario: First catch-up
- **WHEN** a source was never caught up
- **THEN** the fetch starts at 0 and ends at the time taken before it started, which is returned as the new last catch-up

#### Scenario: Later catch-up
- **WHEN** a source was last caught up at time T
- **THEN** the fetch starts at T minus ten minutes

#### Scenario: Truncated walk
- **WHEN** the LINE read reports its history walk as truncated
- **THEN** the catch-up is `unavailable` and nothing of it is stored in the cache

#### Scenario: No credentials
- **WHEN** the owner has no stored LINE credentials
- **THEN** the catch-up is `session_expired` and no LINE request is made

### Requirement: Refresh
The ledger SHALL have one refresh function that, for an owner and a set of sources, fetches each LINE source, compares its stored messages with the ledger's record, writes all changes of all sources in one database transaction, and returns per LINE source `last_caught_up_at` and any fetch error. The compare SHALL run for every LINE source whose templates can be loaded, also after a failed fetch. A failed fetch SHALL NOT stop the other sources.

#### Scenario: Publish whole
- **WHEN** a refresh fails while it writes
- **THEN** no message, transaction, change entry or `last_caught_up_at` of that refresh is visible afterwards, for any source

#### Scenario: One source cannot be fetched
- **WHEN** an owner has two sources and the fetch of the first fails with `session_expired`, while the cache holds an unrecorded message of the first
- **THEN** the result carries `session_expired` and the unchanged `last_caught_up_at` for the first source, its cached message is ingested, and the second source is caught up and ingested

#### Scenario: Overlapping refreshes
- **WHEN** two refreshes of the same source overlap and both find the same new message
- **THEN** the message is recorded once and has one transaction

### Requirement: Last catch-up time
A successful catch-up SHALL set the source's `last_caught_up_at` to the end of the fetched range, unless a later time that is not in the future is stored. A failed catch-up and a re-request of a time range SHALL leave it unchanged. A refresh SHALL NOT change a source's `revision` or `updated_at`.

#### Scenario: Slow refresh
- **WHEN** a refresh whose range ended at 10:00 writes after one whose range ended at 10:05
- **THEN** `last_caught_up_at` stays 10:05

#### Scenario: Clock set back
- **WHEN** the stored `last_caught_up_at` is later than the current time and a fetch succeeds
- **THEN** `last_caught_up_at` is the end of the new range

#### Scenario: Revision stays
- **WHEN** a refresh ingests messages of a source with `revision: 1`
- **THEN** the source still has `revision: 1`, and an `update_source` with `expected_revision: 1` is accepted

### Requirement: Ingest record
The refresh SHALL record each text message of a source once per owner, with its id, creation time, text, whether it was imported, and the transaction it produced, if any. A message no template reads SHALL be recorded without a transaction. A recorded message SHALL NOT be read again, except after a failed read, a change or a first or other template revision. Besides the ledger's own tables, a refresh SHALL write no database but the LINE cache, and that only through the fetch.

#### Scenario: Repeated refresh
- **WHEN** a source holds three messages that a template reads and one that none reads, and the owner's sources are refreshed twice
- **THEN** four messages are recorded and three transactions exist after the first refresh, and the same three with the same ids after the second

#### Scenario: Imported message
- **WHEN** a chat export was imported into the cache and LINE cannot be reached
- **THEN** the refresh records the imported messages with `imported` set and ingests those a template reads

### Requirement: Failed template reads
When a template fails to run on a message, the refresh SHALL record the message as failed, distinct from one no template reads, and SHALL NOT try later templates on it. A later retry SHALL add at most one transaction to the message. When the regex executor is closed because the server stops, the refresh SHALL fail and write nothing instead.

#### Scenario: Failure then success
- **WHEN** a template times out on a message in one refresh and reads it in the next
- **THEN** the message is recorded as failed after the first, and has one transaction and no failure mark after the second

#### Scenario: Overlapping retries
- **WHEN** two refreshes overlap and both retry the same failed message with success
- **THEN** the message has one transaction

#### Scenario: Server stops
- **WHEN** the regex executor is closed while a refresh reads messages
- **THEN** the refresh fails and nothing of it is stored

### Requirement: Bounded retries
Each refresh SHALL read the new and changed messages of a source first, then those that a template change makes due, then retry failed ones, the first two oldest first, and SHALL read each message at most once. It SHALL retry at most five failed ones per source, the least recently tried first, and SHALL stop reading a source after five failures in a row. New messages not reached SHALL stay unrecorded, and changed, due and failed ones not reached SHALL stay as they are.

#### Scenario: Failed message that changed
- **WHEN** a message recorded as failed changes its text
- **THEN** the next refresh reads it once, with the new text

#### Scenario: Old failures do not block new messages
- **WHEN** a source has five recorded messages whose template always fails, and a new message arrives that a template reads
- **THEN** the next refresh stores a transaction for the new message

#### Scenario: Retries take turns
- **WHEN** a source has seven failed messages and is refreshed twice while the template still fails
- **THEN** the first refresh retries five of them, and the second starts with the other two

#### Scenario: Five failures in a row
- **WHEN** a source has six new messages on which the template fails
- **THEN** the refresh records the five oldest as failed, the sixth stays unrecorded, and the next refresh reads it first

### Requirement: Unloadable templates
When the templates of a source cannot be loaded, the refresh SHALL skip reading that source, record none of its messages and leave its template revision. Templates of which one has a timezone that is not an IANA name SHALL count as templates that cannot be loaded. The other sources SHALL go on.

#### Scenario: Template file is not valid
- **WHEN** the template file of one of two sources is not valid JSON
- **THEN** no message of that source is recorded, and the other source is ingested

#### Scenario: Unknown timezone in the file
- **WHEN** a template file edited by hand holds the timezone `Mars/Base`, and is repaired after one refresh
- **THEN** the first refresh skips the source with one line on stderr that does not hold the chat id or file content, and ingests the others; the next one reads the source

### Requirement: Transactions
Each message that a template reads SHALL become one transaction, unless it takes over the record of an imported one, with a random id that never changes, the owner, the source, the time the ledger first saw it, its facts, the classification that its merchant code gives, and no mark but that of a reversal. Each transaction SHALL get the next value of a per-owner sequence number, in the order of message creation time within one refresh, and a change entry `new` that holds the stored values.

#### Scenario: Late message sorts last
- **WHEN** a message with an old creation time is ingested by a later refresh
- **THEN** its transaction has a higher sequence number than every earlier transaction of the owner

#### Scenario: Two owners, one chat
- **WHEN** two owners follow the same chat and both refresh
- **THEN** each has their own transactions with other ids, each owner's sequence starts at 1, and neither owner's counts include the other's

#### Scenario: Change entry
- **WHEN** a transaction is stored
- **THEN** the change log has exactly one entry for it, of kind `new`, with its facts, state, reversal mark, base amount and rate as new values and no old values

#### Scenario: Owner without merchants
- **WHEN** an owner has no merchant and a transaction is stored
- **THEN** its state is `unidentified`, and it has no merchant and no category

### Requirement: Amount of a transaction
The amount SHALL be stored as a non-negative integer in the minor unit of its currency, computed from the captured original amount without floating-point arithmetic. The number of minor digits SHALL come from a fixed ISO 4217 table, with two for a currency it does not list. Digits beyond the minor unit SHALL round half up. A captured amount that is not a number, or is above `Number.MAX_SAFE_INTEGER` in minor units, SHALL give no transaction.

#### Scenario: Minor units
- **WHEN** the amounts `1,234.50` THB, `1,234` JPY and `1.234` KWD are read
- **THEN** they are stored as 123450, 1234 and 1234

#### Scenario: Rounding
- **WHEN** the amounts `1.005` THB and `0.5` JPY are read
- **THEN** they are stored as 101 and 1

#### Scenario: Not a number
- **WHEN** a template captures `N/A` or `99999999999999999.00` as a THB amount
- **THEN** the message is recorded without a transaction

### Requirement: Direction and currency
A transaction SHALL have a direction, `in` or `out`: a sign in the captured text decides, else the template's `amount_sign`, else it is `in`. Its currency SHALL be the captured original currency after the chat's aliases, uppercase when it is a three-letter code.

#### Scenario: Direction
- **WHEN** a template with `amount_sign: debit` reads `100.00` and `+50.00` THB
- **THEN** the first is stored as 10000 `out` and the second as 5000 `in`

#### Scenario: Alias
- **WHEN** the chat has the alias `บาท` for `THB` and a template captures `บาท`
- **THEN** the currency is `THB` and the amount has two minor digits

### Requirement: Date of a transaction
A transaction SHALL have a date and the instant when it happened, or no instant when the message states only a day. A captured date without an offset SHALL be read as wall-clock time in the timezone of the template, else of the source, its day stored as written; otherwise the date SHALL be the day of the instant in the source's effective timezone. Neither the timezone of the server process nor a later change of the source's timezone alone SHALL alter it.

#### Scenario: Wall clock
- **WHEN** a source in `Asia/Bangkok` captures `31 May 2026 23:30`
- **THEN** the date is `2026-05-31` and the instant is `2026-05-31T16:30:00Z`, whatever the timezone of the server process

#### Scenario: Offset in the text
- **WHEN** a source in `Asia/Bangkok` captures `2026-05-31T23:30:00Z`
- **THEN** the instant is `2026-05-31T23:30:00Z` and the date is `2026-06-01`

#### Scenario: Timezone changed later
- **WHEN** the owner changes the source's timezone after a message was ingested
- **THEN** the stored date and instant are unchanged

#### Scenario: Timezone of the template
- **WHEN** a template with the timezone `America/New_York` captures `31 May 2026 23:30` for a source in `Asia/Bangkok`
- **THEN** the date is `2026-05-31` and the instant is `2026-06-01T03:30:00Z`

#### Scenario: Offset or no date with a template timezone
- **WHEN** that template captures `2026-05-31T23:30:00Z`, or no date from a message created at `2026-06-01T03:00:00Z`
- **THEN** the date is `2026-06-01`, the day in `Asia/Bangkok`, and the instant is the captured one or the message's creation time

### Requirement: Reading a captured date
A template's `date_format` of `DD/MM`, `DD/MM/YYYY` or `DD/MM/YYYY HH:mm` SHALL decide how a captured date is read. Any other or no format SHALL accept only the forms listed in the `manage_templates` guide: a numeric year-first day or a day with an English month name, optionally with a time and an offset. A day without a year SHALL take the year nearest to the message.

#### Scenario: Day only
- **WHEN** a template with `date_format: DD/MM/YYYY` captures `31/05/2026`
- **THEN** the transaction's date is `2026-05-31` and it has no instant

#### Scenario: Day without a year
- **WHEN** a template with `date_format: DD/MM` captures `31/12` in a message created on 2027-01-01
- **THEN** the date is `2026-12-31`

### Requirement: Fallback to the message time
When a template captures no date, or the captured date cannot be read, is not a real day and time, or names a day more than 366 days from the message's day, the transaction's date and instant SHALL come from the message's creation time.

#### Scenario: Date that cannot be read
- **WHEN** a template without a `date_format` captures `30 Feb 2026`, `05/11/2026` or `31 May 2026 14:30 EST`, or one with `date_format: DD/MM/YYYY` captures `31/05/26`
- **THEN** the date and the instant come from the message's creation time

#### Scenario: Year of another calendar
- **WHEN** a template with `date_format: DD/MM/YYYY` captures `31/05/2569` in a message created in 2026
- **THEN** the date and the instant come from the message's creation time

### Requirement: Merchant code and account
A transaction SHALL keep the captured merchant as its merchant code, with outer white space removed and inner white space runs replaced by one space, and the captured account as its account identifier, with outer white space removed. An absent or empty capture SHALL be stored as absent.

#### Scenario: Merchant white space
- **WHEN** a template captures the merchant `  7-11   BANGKOK `
- **THEN** the merchant code is `7-11 BANGKOK`

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open`, the transactions that the filter `state: "open"` matches, `transactions.needs_review`, those that the filter `needs_review: true` matches, and `transactions.proposed_corrections`, the checked ones with a pending correction. After a failed fetch it SHALL still answer, with the `last_error`. Before setup it SHALL answer `setup_required` without a fetch.

#### Scenario: Older than the review start
- **WHEN** a source has two open transactions and one is dated before its `review_from`
- **THEN** `ledger_status` reports `open: 2` and `needs_review: 1` for it

#### Scenario: New messages are counted
- **WHEN** three new bank messages arrived since the last call
- **THEN** the next `ledger_status` counts them and its `last_caught_up_at` is later than before

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** `ledger_status` succeeds with the counts of the stored ledger, the unchanged `last_caught_up_at` and a `last_error` with code, message and time

#### Scenario: Pending corrections in two sources
- **WHEN** two checked transactions of one source, dated before its `review_from`, and one of another source have pending corrections, and each source has one more open transaction, of which only that of the second is dated after `review_from`
- **THEN** `ledger_status` reports `open: 1, needs_review: 2, proposed_corrections: 2` for the first source and `open: 1, needs_review: 2, proposed_corrections: 1` for the second, and each last number is that of the rows of `list_transactions` with that source, `needs_review: true` and `state: "checked"`

#### Scenario: Marked duplicates
- **WHEN** open and checked transactions of a source are marked as duplicates, some dated before its `review_from`, and one of the checked ones has a pending correction
- **THEN** `open`, `needs_review` and `proposed_corrections` are the numbers of rows of the lists with `state: "open"`, with `needs_review: true`, and with `needs_review: true` and `state: "checked"`

#### Scenario: Hidden alerts
- **WHEN** one open alert is hidden, one hidden open alert has changed evidence, and one hidden checked alert has a pending correction
- **THEN** `open` counts none of them, `needs_review` counts the last two and `proposed_corrections` the last, and each number is that of the rows of its list

### Requirement: Private failure log
A failed fetch, a re-request's included, failed template reads and templates that cannot be loaded SHALL each leave one line on stderr per source and refresh. A refresh or re-request without a caller that fails as a whole SHALL leave one line with the kind of the error. No line SHALL contain a chat id, message text, a template pattern, content of a template file, a credential or the cause of a LINE error.

#### Scenario: Failed fetch
- **WHEN** a source's fetch fails with `unavailable`
- **THEN** stderr gets one line that names the ledger's own number of the source and `unavailable`, and does not contain the chat id

#### Scenario: Template failures
- **WHEN** a template times out on two messages of one source, and the template file of another source is not valid JSON
- **THEN** stderr gets one line with the count 2 for the first and one line for the second, without a chat id, message text, pattern or file content

#### Scenario: Timed refresh fails
- **WHEN** a timed refresh fails with an error whose message quotes private data
- **THEN** stderr gets one line that names the kind of the error and not its message

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder, the owner's classification revision and, per LINE source in the query, the last successful catch-up. It SHALL carry no other totals than the summary by category, on request. Its description SHALL tell the agent not to add amounts up.

#### Scenario: No totals
- **WHEN** a list without a filter is returned without `include_summary`
- **THEN** the answer has only `base_currency`, `unvalued`, `period`, `transactions`, `classification_revision`, `next_cursor` and `sources`, and `incomplete` when a catch-up failed

#### Scenario: One transaction
- **WHEN** a source holds one stored transaction of 1,234.50 THB going out
- **THEN** its row has `amount: "1234.50"`, `currency: "THB"`, `direction: "out"`, `occurred_at`, `first_seen_at` and `counts_in_totals: true`, and `sources` names the source with its `last_caught_up_at`

#### Scenario: New message
- **WHEN** a bank message arrived since the last refresh and `list_transactions` is called
- **THEN** its transaction is in the list

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** the stored rows are returned and the source's `last_caught_up_at` is unchanged

### Requirement: Transaction row
A row SHALL have id, source, `overrides`, `evidence_changed`, origin, revision, hidden, `statement_links`, date, instant, first seen, amount, currency, direction, money fields, `settlement`, `corrected`, `investigation`, merchant code, account identifier, `account` and `card` (`{ id, name }`), state, `merchant`, `category`, `suggested_categories`, `reversal`, `refunded`, `refund_pair`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of`, `possible_duplicates` and `correction`.

#### Scenario: The amount of a row
- **WHEN** a row is listed
- **THEN** its amount is exact unsigned text in the currency's digits

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction names no other transaction
- **THEN** its row has `possible_duplicates: []`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

#### Scenario: No account
- **WHEN** no account or card of the source holds the account identifier of a transaction
- **THEN** its row has the `account_identifier`, `account: null` and `card: null`

#### Scenario: Category of a transaction
- **WHEN** one transaction has a category, another has none, and the category is renamed
- **THEN** the first row has the category's new name as `category` and the second has `category: null`

#### Scenario: Refunded transaction
- **WHEN** one transaction has the refunded mark and another has not
- **THEN** their rows have `refunded: true` and `refunded: false`, and both have the amount of the bank message

#### Scenario: Reversal
- **WHEN** one transaction has the reversal mark and another has not
- **THEN** their rows have `reversal: true` and `reversal: false`

#### Scenario: Tags
- **WHEN** one transaction carries the tags "AI" and "Trip", of which "Trip" was the first to be added with `add_tag` and the last to be put on the transaction, another carries none, and "Trip" is renamed to "Japan"
- **THEN** the first row has `tags: ["Japan", "AI"]` and the second has `tags: []`

#### Scenario: Comment
- **WHEN** one transaction has the comment "обед с Никой" and another has none
- **THEN** the first row has `comment: "обед с Никой"` and the second has `comment: null`

#### Scenario: No correction
- **WHEN** a transaction has no pending correction
- **THEN** its row has `correction: null`

#### Scenario: Marked duplicate
- **WHEN** a transaction is marked as a duplicate of another one
- **THEN** its row has the id of the other one as `duplicate_of`, and the row of the other one has `duplicate_of: null`

#### Scenario: Row of a bank message
- **WHEN** a transaction was made from a bank message and nothing changed it since
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `settlement: null`, `corrected: null`, `investigation: null`, `evidence_changed: false` and `hidden: false`

#### Scenario: Row without a refund pair
- **WHEN** a transaction is in no refund pair
- **THEN** its row has `refund_pair: null`

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter`: `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `hidden`, `has_account`, `has_card`, `has_merchant`, `has_tag`, `has_comment`, `report_period` and those of "Reconciliation filters". A transaction SHALL match each; in a list any entry.

#### Scenario: Combined
- **WHEN** a filter names a period, two sources, a state, a currency, a direction and an amount range
- **THEN** exactly the rows that match all of them are returned

#### Scenario: Amount range
- **WHEN** `amount_min: "100"` is given and the ledger holds 100.00 THB, 100 JPY and 20.50 USD
- **THEN** the first two are returned, each compared in its own currency

#### Scenario: Field outside the filter
- **WHEN** `period` or another filter field is given next to `filter` instead of inside it
- **THEN** the answer is `invalid_argument` and names the field

#### Scenario: Unknown filter field
- **WHEN** the filter has a field that the filter set does not declare
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Review and totals filters
The state `open` SHALL match all not `checked`. `needs_review: true` SHALL match unmarked open ones dated from their source's `review_from`, or found by a re-request, any with an open late alert, and any, hidden or not, with a correction, changed evidence or an open investigation. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one, an internal transfer and a cancelled refund pair. With `false` both SHALL match the others that `marked_duplicate` and `hidden` leave.

#### Scenario: Older than the review start
- **WHEN** an open transaction that no re-request found is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

#### Scenario: Internal transfer
- **WHEN** a transaction without a base amount is in the category "internal transfer"
- **THEN** `counts_in_totals: false` returns it and counts it as unvalued, and `counts_in_totals: true` does neither

#### Scenario: Checked transaction with a correction
- **WHEN** a checked transaction dated before its source's `review_from` gets a proposed correction
- **THEN** `needs_review: true` and the state filter `checked` return it, and `needs_review: false` and the state filters `open`, `auto`, `suggested` and `unidentified` do not

#### Scenario: Marked duplicate with a correction
- **WHEN** a checked transaction marked as a duplicate gets a proposed correction that is withdrawn later
- **THEN** `needs_review: true` returns it until the withdrawal and not after it

#### Scenario: Changed evidence
- **WHEN** a checked transaction dated before its source's `review_from` gets changed evidence, hidden or not
- **THEN** `needs_review: true` returns it and `needs_review: false` does not

#### Scenario: Investigation
- **WHEN** a checked transaction dated before its source's `review_from` is put under investigation and resolved
- **THEN** `needs_review: true` returns it until the outcome and not after it

### Requirement: Names in a filter
A source, account, card, merchant, tag or named category in a filter that this owner does not have, and a requested transaction id that is not this owner's, SHALL be answered with `not_found`, before any fetch, and alike whether it belongs to another owner or to nobody. An own card in `accounts`, or an own account in `cards`, SHALL be answered with `invalid_argument`, also before any fetch. The category value `uncategorised` SHALL match the transactions without a category.

#### Scenario: Another owner's source
- **WHEN** owner B filters by a chat that only owner A registered
- **THEN** the answer is `not_found`

#### Scenario: Another owner's transaction
- **WHEN** owner B requests the id of a transaction of owner A in `transaction_ids`
- **THEN** the answer is `not_found`

#### Scenario: No name given
- **WHEN** owner B lists transactions without naming a source, and both owners follow the same chat
- **THEN** only owner B's transactions are returned

#### Scenario: Another owner's account or card
- **WHEN** owner B, who has their own settings and a source, filters by the id of an account or a card of owner A
- **THEN** the answer is `not_found`, the same as for an id that nobody has, and nothing is fetched

#### Scenario: Card in the account filter
- **WHEN** an owner gives the id of their own card in `accounts`
- **THEN** the answer is `invalid_argument` and names `filter.accounts`

#### Scenario: Unknown category
- **WHEN** a filter names a category that the owner does not have, also next to one that the owner has
- **THEN** the answer is `not_found`, names `filter.categories`, and nothing is fetched

#### Scenario: Unknown merchant
- **WHEN** a filter names a merchant that the owner does not have, also next to one that the owner has
- **THEN** the answer is `not_found`, names `filter.merchants`, and nothing is fetched

#### Scenario: Names that cannot exist yet
- **WHEN** a filter names a tag that the owner adds only later
- **THEN** the answer is `not_found` before the tag is added, and an empty list after it

#### Scenario: Unknown tag
- **WHEN** a filter names a tag that the owner does not have, also next to one that the owner has
- **THEN** the answer is `not_found`, names `filter.tags`, and nothing is fetched

### Requirement: Periods
A period SHALL be a preset (`today`, `yesterday`, `this_week`, `previous_week`, `this_month`, `previous_month`, `this_year`, `previous_year`) or dates, as whole calendar days in the owner's timezone with both ends included. A week SHALL run from Saturday to Friday. A transaction with an instant SHALL belong to the day of that instant in the owner's timezone; one without SHALL belong to its date.

#### Scenario: Week
- **WHEN** it is Friday 2026-06-05 23:00 in the owner's timezone and `period: this_week` is asked for
- **THEN** the period is 2026-05-30 to 2026-06-05

#### Scenario: Source in another timezone
- **WHEN** the owner is in `Asia/Bangkok` and a source in `Asia/Tokyo` has a transaction at 01:30 on Saturday, Tokyo time
- **THEN** it belongs to the week that ends on Friday

#### Scenario: Clock change at midnight
- **WHEN** a clock change skips midnight at the start of a day in the owner's timezone
- **THEN** the day starts at the instant of the change

### Requirement: Order and cursor
Rows SHALL come in ingest order, or in transaction-date order on request, in pages of 50 by default and 200 at most. Each page SHALL carry `next_cursor`, `null` when no further row exists, and a cursor SHALL continue after the last row returned. In ingest order a row SHALL NOT be returned twice, also when transactions are added between pages. The period of the first page SHALL hold for all its pages.

#### Scenario: Message between pages
- **WHEN** 25 transactions are paged by 10 in ingest order and a message with an older date is ingested after the first page
- **THEN** each of the 25 is returned exactly once and the new one comes last

#### Scenario: Date order
- **WHEN** transactions with equal and different dates are paged in date order and nothing changes
- **THEN** each is returned exactly once, sorted by date

#### Scenario: Midnight between pages
- **WHEN** the first page of `period: today` is read before midnight and the second after it
- **THEN** both pages cover the same day

### Requirement: Cursor of another query
A cursor used with another list, filter, id list or order, or a text that is no cursor, SHALL be answered with `invalid_argument`. Page size, raw text, the change log, the adjustment history and the summary MAY change between pages, and the same query written differently SHALL be accepted.

#### Scenario: Same filter written differently
- **WHEN** the next page is asked for with the same sources in another order
- **THEN** the cursor is accepted

#### Scenario: Other filter
- **WHEN** a cursor is used with a filter other than the one it was made with
- **THEN** the answer is `invalid_argument`

#### Scenario: Summary on a later page
- **WHEN** the first page is read without the summary and the second one with `include_summary: true`
- **THEN** the cursor is accepted and the summary covers all pages

### Requirement: Paged source lists
`ledger_status` and the `list_sources` action of `manage_accounts` SHALL return the owner's sources in the order they were added, in pages with `limit`, `cursor` and `next_cursor` as in the transaction list. `ledger_status` SHALL still accept a call without arguments.

#### Scenario: More sources than one page
- **WHEN** an owner has 51 sources and another is added after the first page
- **THEN** the pages return each source exactly once and the added one last

#### Scenario: Paging another action
- **WHEN** `manage_accounts` is called with `limit` and an action that is not a list
- **THEN** the answer is `invalid_argument`

### Requirement: Raw message text
A row SHALL carry the text of its bank message only when the request asks for it, and then at most 500 characters, a shortened text ending with an ellipsis. One helper SHALL shorten raw message text for the bank tools.

#### Scenario: Not asked for
- **WHEN** `list_transactions` is called without the raw-text option
- **THEN** no part of the answer carries message text

#### Scenario: Long text
- **WHEN** the option is set and a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`

### Requirement: Last fetch error
When a catch-up fails or a refresh stops waiting for it, the refresh SHALL store the error on the source as `last_error` with `code`, `message` and the time `at`, in the same transaction as its other changes. A displaced session SHALL have the code `line_session_expired`, every other failure `unavailable`. A successful catch-up SHALL clear `last_error`. A re-request of a time range SHALL neither set nor clear it. `revision` and `updated_at` SHALL NOT change.

#### Scenario: Session displaced
- **WHEN** the fetch of a source fails with `session_expired`
- **THEN** the source has `last_error` with the code `line_session_expired`, the message and the time, and its `last_caught_up_at` and `revision` are unchanged

#### Scenario: LINE is back
- **WHEN** the next fetch of that source succeeds
- **THEN** its `last_error` is `null` and `last_caught_up_at` is set

### Requirement: Latest result wins
The stored `last_error` SHALL reflect the latest news of a source's catch-up: a result SHALL NOT replace that of a later fetch, and a passed deadline SHALL NOT replace the result of the fetch it waited for. A successful catch-up SHALL set `last_caught_up_at` also when its other news is out of date.

#### Scenario: Slow compare after a passed deadline
- **WHEN** a refresh passes its deadline and the fetch succeeds while that refresh is still comparing
- **THEN** after both have written, `last_error` is `null`

#### Scenario: Success stored late
- **WHEN** a success of a source is written after a later call has stored a passed deadline for it
- **THEN** `last_caught_up_at` is set and `last_error` keeps the passed deadline

### Requirement: One fetch per source
At most one fetch SHALL run per owner and source at a time. A refresh that needs a source whose fetch is running SHALL share that fetch. A fetch of an owner whose turn has come SHALL start when that owner's fetch before it has ended or has run for five seconds; a re-request may have to wait longer for its turn. A fetch SHALL end after ten minutes at the latest, as `unavailable`. A refresh SHALL NOT share the fetch of a re-request.

#### Scenario: Second call during a fetch
- **WHEN** a second tool call needs a source while its fetch is still running
- **THEN** no second fetch starts for that source

#### Scenario: One slow chat
- **WHEN** the fetch of one source has run for five seconds and a call needs another source of the owner
- **THEN** the other fetch starts, and that source is not reported as failed because of the slow one

#### Scenario: After the fetch
- **WHEN** the fetch has ended and another call needs the source
- **THEN** a new fetch starts

### Requirement: Fetch deadline of a tool call
A tool call that refreshes SHALL wait at most 15 seconds for all its catch-ups together and SHALL then go on with the stored messages, treating each source whose fetch has not ended as failed with `unavailable`. The fetch SHALL go on. When it ends and no refresh waits for it, its messages SHALL be ingested and its result stored without a further call.

#### Scenario: Slow fetch
- **WHEN** a fetch takes longer than the deadline
- **THEN** the call answers at the deadline from the stored ledger, and stored messages not yet recorded are ingested

#### Scenario: Late success
- **WHEN** that fetch succeeds after every waiting call has answered
- **THEN** its messages are ingested, `last_caught_up_at` is set and `last_error` is `null`, without another tool call

#### Scenario: Late result cannot be stored
- **WHEN** that fetch ends after every waiting call has answered and its messages cannot be written to the cache
- **THEN** `last_error` is `unavailable` and stderr gets one line with the kind of the error

#### Scenario: Several sources
- **WHEN** the first of two sources is caught up before the deadline and the second is not
- **THEN** only the second is reported as failed

### Requirement: Incomplete transaction list
When the catch-up of a source in the query failed or passed the deadline, `list_transactions` and `analyze_transactions` SHALL carry an `incomplete` list with one entry per such source: `provider`, `source_id`, `last_caught_up_at`, `error` with `code` and `message`, and a `message` that the transaction list may not be full. Without a failure the field SHALL be absent. No tool that neither returns nor totals transactions SHALL carry it.

#### Scenario: LINE is down
- **WHEN** LINE cannot be reached and `list_transactions` is called
- **THEN** the stored rows are returned with an `incomplete` entry that names the source, the error and the last successful catch-up

#### Scenario: LINE is back
- **WHEN** LINE can be reached again and `list_transactions` is called
- **THEN** the answer has no `incomplete` field

#### Scenario: Source outside the query
- **WHEN** LINE is down and the filter names one of two sources
- **THEN** `incomplete` has one entry, for the named source

#### Scenario: Export imported during an outage
- **WHEN** a chat export is imported with the messenger tools while LINE is down and `list_transactions` is called
- **THEN** the imported bank messages are in the list

#### Scenario: Figures while LINE is down
- **WHEN** LINE cannot be reached and `analyze_transactions` is called
- **THEN** the figures of the stored transactions are returned with the same `incomplete` entries as those of `list_transactions`

### Requirement: Timed refresh
The composed server SHALL refresh every source of every owner each time an interval passes, without a tool call, the first time one interval after the start. The interval SHALL be one hour unless `BANK_REFRESH_INTERVAL_MS` holds a number, which is held between one minute and one day. A timed refresh SHALL wait for its fetches without the deadline of a tool call. An interval that passes during a run SHALL start no second run. A failure for one owner SHALL NOT stop the others.

#### Scenario: Interval passes
- **WHEN** a server with one registered source runs for one interval without a tool call
- **THEN** the source is caught up

#### Scenario: Setting out of range
- **WHEN** the setting is `0`, larger than a day, or not a number
- **THEN** the interval is one minute, one day, or one hour

#### Scenario: Run longer than the interval
- **WHEN** the interval passes again while a timed refresh is running
- **THEN** no second run starts, and one starts at the first interval after it has ended

### Requirement: Stop during a refresh
When the composed server stops, it SHALL start no further fetch, end the running ones, and close its databases only after every running refresh and re-request has settled. A fetch ended by the stop SHALL NOT be stored as `last_error`.

#### Scenario: Stop during a timed refresh
- **WHEN** the server stops while a timed refresh waits for LINE
- **THEN** the fetch is ended, the refresh writes, and only then the ledger and the message cache close; the source's `last_error` is unchanged

#### Scenario: Stop during a re-request
- **WHEN** the server stops while a re-request waits for LINE
- **THEN** its fetch is ended and not started again, a waiting call is answered as failed with `unavailable`, and only then the databases close

### Requirement: Changed message
A recorded message whose stored text or creation time differs from the ledger's record SHALL be read again, and its record SHALL take the new text and time. A message without a transaction that a template now reads SHALL get one. Texts SHALL be compared in the form the ledger stores.

#### Scenario: Becomes readable
- **WHEN** a recorded message that no template read changes to a text that one reads
- **THEN** it gets a transaction with a `new` entry

#### Scenario: Text that cannot be stored unchanged
- **WHEN** a message holds half of a surrogate pair, which the ledger's database replaces, and the source is refreshed twice
- **THEN** the second refresh does not read the message again

### Requirement: Revised transaction
When a changed message gives other facts, another base amount, rate or reversal mark, its open transaction SHALL take them and the classification of its merchant code now, and keep its id, its place in ingest order, the time first seen and its other marks, and the log SHALL get one entry `revised` with the facts, state, reversal mark, base amount and rate before and after. When it gives the same of these, nothing SHALL be logged. The facts of a checked one SHALL NOT be replaced.

#### Scenario: Text changed
- **WHEN** the text of the message of an open transaction changes from an amount of 1 THB to 2.50 THB and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with 1 THB as old and 2.50 THB as new amount

#### Scenario: Only the time changed
- **WHEN** the creation time of a message changes and its transaction takes its instant from it
- **THEN** the transaction has the new instant and the log has a `revised` entry

#### Scenario: Same facts
- **WHEN** the text changes and the template reads the same facts and the same amount in the base currency from it
- **THEN** the transaction and the log are unchanged, and the next refresh does not read the message again

#### Scenario: Checked transaction
- **WHEN** the message of a checked transaction changes to other facts
- **THEN** the facts stay, no `revised` entry is written, and the log gets one `correction_proposed` entry

#### Scenario: Another merchant code
- **WHEN** the message or the template of an `auto` transaction changes so that it gives a code of a merchant with several categories
- **THEN** after the same refresh the transaction is `suggested` with that merchant and without a category, the `revised` entry has both states, and the trace has one more `auto` entry

#### Scenario: Other facts, same merchant
- **WHEN** the message of an `auto` transaction changes to another amount and another code of the same merchant
- **THEN** the amount is the new one, state, merchant and category are the same, and the trace has no new entry

#### Scenario: Another template reads the message
- **WHEN** the message of an open transaction changes so that a template with the reversal hint reads it, with the code of another merchant
- **THEN** the transaction has the mark and the new classification, with one `revised` entry and one new trace entry

### Requirement: Changed message that no template reads
When no template reads the message of a transaction any more, after a change of the message or of the templates, the transaction SHALL keep its id and its facts, and the change log SHALL get one entry `unreadable`. A pending correction of the transaction SHALL be withdrawn. No further entry SHALL be written until a template has read the message again.

#### Scenario: Unreadable text
- **WHEN** the text of a message with a transaction changes so that no template reads it, the templates are unchanged, and the source is refreshed twice
- **THEN** the transaction has its id and facts, and the log has exactly one `unreadable` entry

#### Scenario: Still unreadable
- **WHEN** the message of an unreadable transaction changes to another text that no template reads, or another template change leaves it unreadable
- **THEN** the log gets no further `unreadable` entry

#### Scenario: Pending correction
- **WHEN** a checked transaction has a pending correction, and its message changes to a text that no template reads or the only template that reads it is deactivated
- **THEN** the transaction has `correction: null` and its stored facts, and the log gets one `unreadable` entry

### Requirement: Failed re-read
When a template fails to run on the changed message of a transaction, the transaction SHALL keep its facts and the change log SHALL get no entry. The read SHALL be retried like other failed ones, from the ledger's own copy of the message.

#### Scenario: Failure then success
- **WHEN** a template times out on the changed message of a transaction, the message then leaves the cache, and the next refresh reads it
- **THEN** the transaction has its old facts after the first refresh and the new ones after the second

### Requirement: One compare per owner at a time
The compares of one owner SHALL run one after the other, each from reading the stored messages to the write, also after one that failed. One owner SHALL NOT wait for another.

#### Scenario: Fetched copy arrives during a refresh
- **WHEN** a refresh is reading an imported message, LINE's copy replaces it in the cache, and a second refresh starts
- **THEN** after both, one transaction exists and its record names the fetched message

#### Scenario: Failed refresh and another owner
- **WHEN** a second refresh of an owner waits for a first one that then fails, and another owner refreshes meanwhile
- **THEN** the other owner's refresh ends without waiting, and the second one runs after the failure

### Requirement: Gone message
A recorded message that the source no longer holds SHALL change nothing by itself. A stored transaction SHALL NOT be deleted by a refresh.

#### Scenario: Message gone
- **WHEN** a recorded message is gone from the cache and the source is refreshed
- **THEN** its transaction, its record and the change log are unchanged

### Requirement: Imported message served by LINE
A new message SHALL take over the record of a gone one, and so its transaction, only when the gone one was imported, the new one was fetched, both have the same text in the same minute, and no other recorded or stored message of the source has that text in that minute. It SHALL then be treated as a changed message. A message the source still holds SHALL count with its current text and time, a gone one with the recorded ones. The line `รายการ` SHALL NOT count.

#### Scenario: One imported, one fetched
- **WHEN** a chat export with one bank message was imported and ingested, and LINE later serves the same text in the same minute
- **THEN** one transaction exists with the id it had, its record names the fetched message, and it takes the more precise time

#### Scenario: Another text or minute
- **WHEN** an imported message is gone and a fetched one has another text or lies in another minute
- **THEN** the fetched message gets its own transaction and nothing is carried over

#### Scenario: Another message left the text
- **WHEN** an imported message is gone, another recorded one of the same text and minute now holds another text, and one fetched message with the old text is new
- **THEN** the fetched message takes over the record of the gone one

#### Scenario: Checked transaction
- **WHEN** the transaction of the imported message is checked and takes its instant from the message, and the fetched copy has a more precise time
- **THEN** the transaction keeps its id and its instant, and its proposed correction has the instant of the fetched copy

#### Scenario: Card with a merchant
- **WHEN** one notice in square brackets was imported and ingested and the owner answered its transaction, and LINE later serves its card with a merchant
- **THEN** the transaction keeps its id, its answer and its facts, and the merchant code is proposed as a correction

### Requirement: Possible duplicates
When a new message has the same text in the same minute as a gone one and does not take over its record, every transaction SHALL stay, and the transactions of all recorded messages that count with that text and minute SHALL be flagged as possible duplicates of each other. This flag SHALL NOT change the state, the review or the totals of a transaction. It SHALL stay when the owner marks or unmarks one of them. Messages with the same text and minute of which none is gone SHALL NOT be flagged.

#### Scenario: Two identical imported messages
- **WHEN** two identical messages of one minute were imported and ingested, and LINE serves one copy
- **THEN** three transactions exist, the two old ones with their ids, and each names the other two as possible duplicates

#### Scenario: Copies in two refreshes
- **WHEN** LINE serves the second copy in a later refresh
- **THEN** four transactions exist and each names the other three

#### Scenario: Restored cache
- **WHEN** a fetched message is gone and an imported one with the same text and minute is new
- **THEN** both transactions exist and name each other

#### Scenario: Two equal payments
- **WHEN** LINE serves two messages with the same text in one minute and holds both
- **THEN** both transactions exist and neither is flagged

#### Scenario: Settled by the owner
- **WHEN** three transactions name each other as possible duplicates and the owner marks two of them as duplicates of the third
- **THEN** the third is the only one in the list, unchanged, and still names the other two in `possible_duplicates`

### Requirement: Change log in the list
`list_transactions` SHALL return the change log of each row, oldest entry first, when `include_changes` is true, and SHALL leave it out otherwise. An entry SHALL carry its kind, its time and the old and new values, `null` where the kind has none, with the names of the row, the amount as exact decimal text in the entry's own currency, the base amount and rate as in the row, `null` where the entry has none, and the reversal mark, `false` where it has none.

#### Scenario: Revised row
- **WHEN** a transaction of 1,234.50 THB was revised to 7 JPY and is listed with `include_changes`
- **THEN** its `changes` are a `new` entry and a `revised` entry with the old amount `"1234.50"` THB and the new amount `"7"` JPY

#### Scenario: Not asked for
- **WHEN** `include_changes` is not given
- **THEN** no row has `changes`

#### Scenario: Entry from before base amounts
- **WHEN** an entry was written before the ledger had base amounts
- **THEN** its values have `base_amount: null` and `rate: null`

#### Scenario: Entry from before reversals
- **WHEN** an entry was written before the ledger logged the reversal mark
- **THEN** its values have `reversal: false`

### Requirement: Changed since a day
The filter `changed_since` SHALL take a real date `YYYY-MM-DD` and match the transactions with a change-log entry of any kind, or an adjustment, at or after the start of that day in the owner's timezone, whatever their own date.

#### Scenario: Revised later
- **WHEN** one of two transactions stored on 5 June is revised on 6 June
- **THEN** `changed_since: 2026-06-06` returns only the revised one and `changed_since: 2026-06-05` returns both

#### Scenario: Midnight of the owner
- **WHEN** the owner is in `Asia/Bangkok` and one transaction is stored just before midnight there and one at midnight
- **THEN** `changed_since` with the new day returns only the second

#### Scenario: Not a date
- **WHEN** `changed_since` is `2026-02-30` or a number
- **THEN** the answer is `invalid_argument` and names `filter.changed_since`

#### Scenario: Hidden and restored later
- **WHEN** two transactions were added on 5 June, and on 6 June one is hidden and the other is hidden and restored
- **THEN** `changed_since: 2026-06-06` returns the restored one, and with `hidden: true` the hidden one

### Requirement: Accounts and cards
`manage_accounts` SHALL add, list and change accounts of a source and cards under an account. A record SHALL have a random id that never changes, a name, an identifier or none, a `revision` that starts at 1 and rises by 1 on each change, and its times; a card SHALL also name its account and, under an account of a LINE source, be added with an identifier. Names and identifiers SHALL have 1 to 200 characters after outer white space is removed.

#### Scenario: Add and list
- **WHEN** an owner adds an account to a source and a card under it, and calls `list_accounts` and `list_cards`
- **THEN** the account and the card are listed with their name, identifier, source and `revision: 1`, and the card names the account

#### Scenario: Account without an identifier
- **WHEN** an account is added without an identifier and two cards with one are added under it
- **THEN** all three are stored, and the account has `identifier: null`

#### Scenario: Retried add
- **WHEN** `add_card` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical and one card exists

#### Scenario: Outer white space
- **WHEN** a card is added with the identifier ` x1234 `
- **THEN** its identifier is `x1234`

#### Scenario: Card without an identifier
- **WHEN** `add_card` is called without `identifier` and without `provider: "standalone"`, or with an identifier of only white space
- **THEN** the answer is `invalid_argument`

### Requirement: One level of cards
A card SHALL sit under one account of its own source, never under a card. `update_card` MAY move it to another account of the same source. An own id of the wrong kind, and a move to an account of another source, SHALL be refused with `invalid_argument` and write nothing.

#### Scenario: Card under a card
- **WHEN** `add_card` or `update_card` names a card of the owner as `account_id`
- **THEN** the answer is `invalid_argument`, names `account_id`, and nothing changes

#### Scenario: Move to another source
- **WHEN** `update_card` names an account of another source of the owner
- **THEN** the answer is `invalid_argument` and the card is unchanged

#### Scenario: Move within the source
- **WHEN** `update_card` names another account of the same source
- **THEN** the card and its transactions are listed under that account

### Requirement: Accounts are private to their owner
Another owner's account or card SHALL be answered exactly like an unknown one, with `not_found`, in every action, and SHALL NOT appear in any list.

#### Scenario: Another owner's id in a write
- **WHEN** owner B, who has their own settings and a source, sends `update_account`, `update_card` or `add_card` with an id of owner A
- **THEN** the answer is the `not_found` that an unknown id gets, and owner A's records are unchanged

### Requirement: Identifier of an account or card
Two records of one source, accounts and cards together, SHALL NOT hold the same identifier; a write that would cause it SHALL be refused with `conflict` that names the holder. Records of other sources and owners SHALL NOT count, nor SHALL records without an identifier. An update SHALL be able to clear an identifier, which frees it.

#### Scenario: Taken by a card
- **WHEN** an account is added to a source with the identifier that a card of that source holds
- **THEN** the answer is `conflict`, `details.card` is that card, and nothing is stored

#### Scenario: Same identifier in another source
- **WHEN** the owner adds an account with the same identifier to another source
- **THEN** it is stored

#### Scenario: Hand an identifier over
- **WHEN** the identifier of a card is cleared with `identifier: null` and then given to an account of the source
- **THEN** both writes succeed

### Requirement: Account of a transaction
A transaction of a bank message SHALL belong to the card or account of its source whose identifier equals its account identifier, compared exactly; a transaction of a card SHALL also belong to the card's account. One that was added, or that a link or the owner assigned, SHALL belong to the card or account given then, whatever the identifiers. This SHALL hold for transactions stored before and after the record changed. It SHALL change no fact of a transaction and add no entry to the change log.

#### Scenario: Transaction of a card
- **WHEN** an account has two cards and a message is ingested that carries the identifier of one
- **THEN** its row shows that card and the account

#### Scenario: Account added later
- **WHEN** transactions are stored and an account with their identifier is added afterwards
- **THEN** they are listed under it, and their change log still has only its `new` entry

#### Scenario: Almost the same identifier
- **WHEN** a card has the identifier `x1234` and a transaction the account identifier `X1234`, or the same `x1234` in another source
- **THEN** the transaction does not belong to the card

#### Scenario: Added transaction and identifiers
- **WHEN** a payment is added to a card without an identifier, and later the card gets the identifier `x1` and another account of its source `x2`
- **THEN** its row has that card, the account of the card and `account_identifier: null` throughout

#### Scenario: Card moved
- **WHEN** a card of a LINE source with an added transaction and one of a bank message is moved to another account of the source
- **THEN** both transactions belong to the card and to its new account

### Requirement: Account and card filters
The filter `accounts` SHALL match the transactions of the accounts named and of their cards; `cards` SHALL match those of the cards named. With both given, a row SHALL match both. They SHALL NOT narrow the sources that the query covers.

#### Scenario: Card and account
- **WHEN** an account has a transaction of its own and one on each of two cards
- **THEN** the account filter returns all three and the filter with one card returns only that card's

#### Scenario: Filter that excludes itself
- **WHEN** `accounts` names one account and `cards` a card of another
- **THEN** no row is returned

#### Scenario: Sources of the query
- **WHEN** an owner with two LINE sources filters by an account of one, without `sources`
- **THEN** both sources are refreshed and listed in `sources`

### Requirement: Paged account and card lists
`list_accounts` and `list_cards` SHALL return the owner's records in the order they were added, in pages with `limit`, `cursor` and `next_cursor` as in the transaction list. `list_accounts` MAY be narrowed to one source and `list_cards` to one account. A cursor of another list or another narrowing SHALL be answered with `invalid_argument`.

#### Scenario: More accounts than one page
- **WHEN** a source has 51 accounts and another is added after the first page
- **THEN** the pages return each account exactly once and the added one last

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_accounts` for one source is used with `list_cards`, or with `list_accounts` without that source
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Base amount
Each stored transaction SHALL have an amount in the owner's base currency, or none. But for a settlement or a corrected amount, which lie over it, it SHALL be the billed amount of an entry that was added from a statement; else the transaction's own amount when that is in the base currency; else the amount the message states in the base currency, when the template captures `amount` and `currency`; else its converted amount. A balance or a difference of balances SHALL NOT be used as an amount.

#### Scenario: Base currency
- **WHEN** a transaction that was not added from a statement is in the base currency
- **THEN** its base amount equals its amount, it has no rate and `converted: false`, and the provider is not asked

#### Scenario: Stated by the message
- **WHEN** a message gives 10 USD and also an amount of 352.00 in the account currency THB, the base currency
- **THEN** the base amount is 352.00 with no rate and `converted: false`, and the provider is not asked

#### Scenario: Only a foreign amount and no rate
- **WHEN** a message gives a foreign amount and a balance, the balance before it is known, and there is no rate
- **THEN** the transaction has no base amount

### Requirement: Conversion
A conversion SHALL use the provider's rate for the date that the message or the addition states, also while another day lies over it, or for a corrected amount the day of "Value of a corrected amount", and store it with the base amount. It SHALL be exact and rounded half up to the base currency's minor unit. Without a rate, with an unknown currency, or when the result is above `Number.MAX_SAFE_INTEGER`, the transaction SHALL have no base amount.

#### Scenario: Converted once
- **WHEN** the base currency is THB, a transaction of 10.00 USD is ingested, the provider gives 33.835 for its date, and it is listed twice
- **THEN** both lists show the base amount 338.35, the rate 33.835 and `converted: true`, and the provider was asked once

#### Scenario: Half a minor unit
- **WHEN** 1.00 USD is converted to THB at 1.005
- **THEN** its base amount is 1.01

#### Scenario: Too large
- **WHEN** the converted amount is above `Number.MAX_SAFE_INTEGER` in minor units
- **THEN** the transaction has no base amount and no rate

#### Scenario: Other minor digits
- **WHEN** a transaction of 1000 JPY is converted to THB at 0.21164
- **THEN** its base amount is 211.64

### Requirement: Base amount follows the facts
When the changed message of an open transaction gives other facts or another stated amount in the base currency, its base amount and rate SHALL be worked out again and written with them. The base amount of a checked transaction SHALL change only by late valuation or when the owner accepts a correction; a settlement and a corrected amount SHALL change what is shown and not this amount.

#### Scenario: Amount changed
- **WHEN** the message of an open transaction of 10 USD, valued at 33.835, changes to 20 USD on the same date
- **THEN** its base amount is 676.70, and the `revised` entry holds both base amounts

#### Scenario: Only the stated amount changed
- **WHEN** a message keeps its 10 USD and its stated amount changes from 352.00 to 353.00 THB
- **THEN** the base amount is 353.00 and the log gets a `revised` entry

#### Scenario: New currency without a rate
- **WHEN** the message of a valued open transaction changes to a currency without a rate
- **THEN** the transaction has no base amount and no rate, and counts as unvalued

### Requirement: Stored rates
A rate SHALL be stored per owner for its date and pair of currencies in the same database transaction as the refresh that asked for it, SHALL be used for every later conversion of that owner, date and pair, and SHALL NOT be replaced or asked for again.

#### Scenario: Two transactions of one day
- **WHEN** two USD transactions of one date are ingested in two refreshes, also with the ledger reopened between them
- **THEN** the provider is asked once and both have the same rate

#### Scenario: Two owners
- **WHEN** two owners each ingest a USD transaction of one date
- **THEN** each has a stored rate of their own

#### Scenario: Refresh that fails
- **WHEN** a refresh fails while it writes, after a rate was fetched
- **THEN** neither the rate nor any valuation of that refresh is stored

### Requirement: Bounded rate lookup
A refresh SHALL ask the provider, before it writes, for the rates its new and changed messages and the unvalued transactions of its sources need. It SHALL end each lookup after five seconds, run at most five at a time, and start none once ten seconds have passed since the first. A failed lookup SHALL count as no rate and SHALL NOT fail the refresh.

#### Scenario: Provider hangs
- **WHEN** the provider does not answer
- **THEN** the refresh ends within its time limits, and the transaction is stored without a base amount

#### Scenario: More pairs than time
- **WHEN** ten seconds have passed since the first lookup of a refresh and pairs are left
- **THEN** they are not asked for in this refresh, and the next refresh asks for them first

### Requirement: Rates asked for
A refresh SHALL ask for never-tried rates first, and again for a missing one at the earliest 30 minutes after the last try. It SHALL NOT ask for a currency that is not a three-letter code.

#### Scenario: Asked again later
- **WHEN** a refresh finds no rate, a second one runs 29 minutes later and a third one 30 minutes after the first
- **THEN** the second does not ask for that rate and the third does

#### Scenario: Unknown currency
- **WHEN** a transaction has the currency text `บาท` without an alias
- **THEN** the provider is not asked, and the transaction is unvalued

#### Scenario: Clock set back
- **WHEN** the time of the last try lies in the future
- **THEN** the rate is asked for

### Requirement: Late valuation
When a refresh has the rate of an unvalued transaction of its sources, it SHALL store the base amount and the rate and log one entry `valued` with the values before and after, also for a checked or a settled transaction, of which only the value under the settlement is judged and changed. Nothing else of the transaction but its revision SHALL change. A corrected amount SHALL be valued apart, as "Late rate of a corrected amount" says.

#### Scenario: Rate arrives
- **WHEN** a transaction was stored without a rate, and a later refresh gets the rate
- **THEN** the transaction has a base amount and the rate, the log has one `valued` entry after `new`, and it is no longer counted as unvalued

#### Scenario: Checked transaction
- **WHEN** the unvalued transaction is checked
- **THEN** it is valued and its facts, state and marks are unchanged

### Requirement: Balance cross-check
A converted transaction SHALL be compared once, when it is first stored, with the difference between its balance and the balance of the transaction just before it on the same account, and SHALL be flagged `balance_mismatch` when the two sizes differ by more than 15% of the base amount. Two transactions are on the same account when they have the same source and the same account identifier. The flag SHALL NOT change the base amount and SHALL NOT be worked out again.

#### Scenario: Wide disagreement
- **WHEN** a THB account is known to have its balance in THB, the balance falls from 10,000.00 to 9,000.00 and the message states 10 USD, converted to 338.35 THB
- **THEN** the transaction is flagged and its base amount stays 338.35

#### Scenario: Small disagreement
- **WHEN** the balance falls by 350.00 instead
- **THEN** the transaction is not flagged

#### Scenario: Valued late
- **WHEN** a transaction was stored without a rate and is valued later
- **THEN** no comparison is made

### Requirement: Transactions that can be cross-checked
The cross-check SHALL be made only when the transaction has an account identifier and a base amount above zero, its message is later than every other one of its account and not flagged as a possible duplicate, its date is not before that of the transaction before it, and both have a balance.

#### Scenario: Out of order
- **WHEN** a message older than another one of its account is ingested later
- **THEN** it is not compared

#### Scenario: Two sources, one identifier
- **WHEN** two sources carry the same account identifier and a converted transaction is the first of its source
- **THEN** it is not compared with the transactions of the other source

#### Scenario: No account identifier
- **WHEN** two messages of one source name no account, and the second is a converted transaction
- **THEN** no comparison is made

#### Scenario: Neighbour without a balance
- **WHEN** the transaction just before it on the account has no balance
- **THEN** no comparison is made

### Requirement: Currency of a balance
The cross-check SHALL be made only when the balances of the account are established to be in the base currency: among the message and the 50 messages before it on the account none names another account currency, and either one names the base currency or two neighbouring balances differ by exactly the amount, above zero, of the later transaction in the base currency.

#### Scenario: Account in another currency
- **WHEN** the base currency is THB, an account's balance is in USD, and a purchase of 10 USD lowers it by 10.00
- **THEN** the transaction is valued in THB and not flagged

#### Scenario: Not established
- **WHEN** no message of the account names a currency for it and no difference of balances equals an amount in the base currency
- **THEN** no comparison is made

#### Scenario: Two currencies on one identifier
- **WHEN** one recent message of the account names THB and another one USD as the account currency
- **THEN** no comparison is made

### Requirement: Money fields of a row
A row SHALL carry the money fields `base_amount`, `rate`, `converted` and `balance_mismatch`. The base amount SHALL be exact decimal text in the digits of the base currency, without a sign, and the rate the exact decimal text of the provider's number, without an exponent; each SHALL be `null` when there is none. `converted` SHALL be true exactly when a rate was applied. For a settled transaction `base_amount` SHALL be the billed amount, without a rate.

#### Scenario: Unvalued row
- **WHEN** a transaction has no base amount
- **THEN** its row has `base_amount: null`, `rate: null`, `converted: false` and `balance_mismatch: false`

#### Scenario: Converted row
- **WHEN** a transaction of 10 USD was converted to THB at 33.835
- **THEN** its row has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Settled row
- **WHEN** this transaction is settled at 339.90
- **THEN** its row has `base_amount: "339.90"`, `rate: null` and `converted: false`

### Requirement: Unvalued remainder
Every ledger bank tool that returns or totals transactions SHALL report the base currency, the number of transactions without a base amount or a settlement, and per original currency their number and their incoming and outgoing totals as exact decimal text. These SHALL cover everything the request matches, whatever the page. One helper SHALL build them.

#### Scenario: Unvalued row on another page
- **WHEN** a list of three transactions is read in pages of one and only the last one, 100 VND going out, is unvalued
- **THEN** every page reports a count of 1 and for `VND` the count 1, `in: "0"` and `out: "100"`

#### Scenario: Filter
- **WHEN** the filter does not match the unvalued transaction
- **THEN** the count is 0 and there are no totals

#### Scenario: Several currencies
- **WHEN** 5.000 KWD coming in, 1.000 KWD going out and 100 VND going out are unvalued
- **THEN** the count is 3, `KWD` has `in: "5.000"` and `out: "1.000"`, and `VND` has `in: "0"` and `out: "100"`

#### Scenario: Settled transaction
- **WHEN** one of two unvalued transactions is settled
- **THEN** the count is 1, and the totals are those of the other

### Requirement: Template revision
Each chat's set of templates and currency aliases SHALL have a revision that depends only on its content, the order of the templates included. A write that changes the set SHALL change it; saving equal content SHALL NOT. The ledger SHALL store per source of an owner the revision it applied last.

#### Scenario: Every kind of write
- **WHEN** a template is saved, changed, deactivated or deleted, or an alias is saved, changed or deleted
- **THEN** the chat's revision differs from the one before the write

#### Scenario: Equal content
- **WHEN** a template is saved again with the same content
- **THEN** the revision is the same, and the next refresh reads no recorded message again

### Requirement: Reading again after a template change
When the revision of a chat differs from the one last applied to a source, or none was applied yet, the next refresh SHALL read every recorded message of that source again, from the ledger's own copy, also one that no template read before and one the source no longer holds. The rules for a changed message SHALL apply to each. The revision SHALL be stored in the same database transaction as the results.

#### Scenario: Edited template
- **WHEN** the template of an open transaction of 1 THB is edited so that it reads 2.50 THB, and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with both amounts

#### Scenario: Newly readable message
- **WHEN** a template that reads a recorded message without a transaction is saved and the source is refreshed
- **THEN** the message has a transaction with a `new` entry, last in ingest order

#### Scenario: Template no longer reads
- **WHEN** the only template that reads the message of a transaction is deactivated and the source is refreshed twice
- **THEN** the transaction keeps its id and facts, and the log has exactly one `unreadable` entry

#### Scenario: Alias
- **WHEN** an alias is saved that maps the captured currency of an open transaction to another code
- **THEN** the next refresh gives the transaction that currency, with a `revised` entry

#### Scenario: Checked transaction
- **WHEN** a template edit would give a checked transaction other facts
- **THEN** its facts stay, no `revised` entry is written, and the other facts are its proposed correction

#### Scenario: Write fails
- **WHEN** the refresh after a template change fails while it writes
- **THEN** no fact, change entry or revision of it is stored, and the next refresh reads every recorded message again

#### Scenario: Ledger from before template revisions
- **WHEN** a ledger whose source has recorded messages and no template revision is refreshed twice, with unchanged templates
- **THEN** the first refresh reads each recorded message once, and the second reads none

### Requirement: Template change for every owner
Templates SHALL stay shared per chat. A template write by one owner SHALL reach every owner who has the chat as a source, each in their own next refresh and only through their own recorded messages.

#### Scenario: Two owners
- **WHEN** two owners follow one chat and the first saves an edited template
- **THEN** the second owner's next refresh gives their own transactions the new facts, with their own ids

### Requirement: Interrupted reading after a template change
When a refresh stops reading a source before it has read every message that a template change made due, the next refresh SHALL go on with the messages not yet read. A due message whose template fails SHALL count as read and be retried like other failed ones.

#### Scenario: Five failures in a row
- **WHEN** a template change makes seven messages due and the template fails on the five oldest
- **THEN** the first refresh stores the other new messages and tries those five, and the next one reads the two left before it retries the five

### Requirement: Deactivated template
`manage_templates` SHALL deactivate and reactivate a saved template by name; an unknown name SHALL be an error. A deactivated template SHALL read no message for any tool that uses saved templates to find transactions, SHALL keep its place and all its fields, and SHALL be listed with `active: false`. Saving a template or applying a preset SHALL NOT reactivate one, and the answer SHALL name the templates that stay deactivated.

#### Scenario: Off and on again
- **WHEN** a template with a `valid_until` is deactivated and then reactivated
- **THEN** it reads no message in between, and afterwards the list shows it as it was, in the same place

#### Scenario: Saved while deactivated
- **WHEN** a deactivated template is saved again, alone or by a preset
- **THEN** its new content is stored, it stays deactivated, and the answer says so

### Requirement: Timezone of a template
A template SHALL have an optional IANA timezone, stored in its canonical form; another value SHALL be refused and nothing saved.

#### Scenario: Canonical name
- **WHEN** a template is saved with the timezone `asia/tokyo`
- **THEN** it is listed with `Asia/Tokyo`

#### Scenario: Fixed offset
- **WHEN** a template is saved with the timezone `+09:00`
- **THEN** the answer is an error and the stored templates are unchanged

### Requirement: Timezone of a read
A message that is read again, because it or the templates changed, SHALL be read in the timezone in effect at that time.

#### Scenario: Template changed afterwards
- **WHEN** a template is edited after the source's timezone was changed
- **THEN** the next refresh reads the wall-clock dates of all recorded messages in the new timezone, unless their template has its own

### Requirement: Template files after a rollback
The previous release, v0.2.0, SHALL be able to read every template file that this release writes: it SHALL find the active templates and the aliases, and SHALL use no deactivated template. A file that v0.2.0 wrote SHALL load, with the timezone, reversal hint, deactivation and own end of the templates it did not save itself.

#### Scenario: Old loader on a new file
- **WHEN** the loader of v0.2.0 reads a file with an active template that has a timezone, a deactivated template and an alias
- **THEN** the active template and the alias come back and parse a representative message, and the deactivated template is not valid at any message's time

#### Scenario: Old release writes
- **WHEN** v0.2.0 adds a template to that file and this release loads it
- **THEN** the other templates are as they were, and the revision has changed

#### Scenario: Reversal hint
- **WHEN** the loader of v0.2.0 reads a file with a template that has the reversal hint
- **THEN** the template comes back, is valid and parses a message as it does without the hint

### Requirement: Guidance for a new message format
The description of `manage_templates` SHALL tell the agent to add a new template, valid from the time of the change, when the bank changes its message format, and to edit a template only to repair a mistake in it. The effect of saving a template SHALL say so too.

#### Scenario: Tool description
- **WHEN** a client lists the tools
- **THEN** the description of `manage_templates` names `valid_from` for a new format and says that an edit is for a mistake

#### Scenario: Effect of an edit
- **WHEN** the first call of an `upsert` names a template that exists
- **THEN** its answer names `valid_from` for a new format and says that an edit is for a mistake

### Requirement: Re-request of a time range
`manage_accounts` SHALL have the action `request_range`, which needs `provider`, `source_id`, `date_from` and `date_to` and fetches the source again from the first instant of `date_from` to the last millisecond of `date_to` in the owner's timezone, but nothing before 1970. It SHALL NOT refuse a range for its length.

#### Scenario: Before 1970
- **WHEN** a range that ends before 1970 is requested, in any timezone
- **THEN** the answer is `done` with `messages_found: 0`

#### Scenario: Exact bounds
- **WHEN** an owner in `Asia/Bangkok` requests `2026-01-01` to `2026-01-31`
- **THEN** the fetch covers 2026-01-01T00:00:00+07:00 to 2026-01-31T23:59:59.999+07:00

### Requirement: Effect of a re-request
After its fetch, also a failed one, a re-request SHALL compare the source's stored messages with the ledger's record and value its transactions by the usual rules, and write all changes in one database transaction. It SHALL NOT change the source's `last_caught_up_at`, `last_error`, `revision` or `updated_at`.

#### Scenario: Older messages are found
- **WHEN** the ledger holds transactions of March and the range January is requested, for which LINE serves two more bank messages
- **THEN** two transactions are added and those of March keep their ids

#### Scenario: Range already stored
- **WHEN** a range is requested whose messages are all recorded and unchanged, the templates are unchanged since the last refresh, and no transaction of the source is unvalued
- **THEN** no transaction is added or changed and no change is logged

#### Scenario: Foreign currency
- **WHEN** a re-request adds a transaction of 10 USD, the base currency is THB and the provider gives 33.835 for its date
- **THEN** its base amount is 338.35 with the rate 33.835

#### Scenario: Changed message in the range
- **WHEN** LINE serves one message of the range with another text
- **THEN** its open transaction is revised with a `revised` entry and keeps its id

### Requirement: Arguments of a re-request
`request_range` SHALL refuse a missing or unreal date, a `date_to` before `date_from`, a write key and any other field of the tool that it does not use with `invalid_argument`, before setup too. It SHALL answer `setup_required` without a source and `not_found` for a source the owner does not have. None of these SHALL fetch.

#### Scenario: Bad arguments
- **WHEN** `date_to` is missing, a date is `2026-02-30`, `date_to` is before `date_from`, or an `idempotency_key` is given
- **THEN** the answer is `invalid_argument` and `details.field` names the argument

#### Scenario: Another owner's source
- **WHEN** an owner requests a range of a source that only another owner has
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Answer of a re-request
The answer SHALL carry `range` with `provider`, `source_id`, `date_from`, `date_to`, the `timezone` of the days and a `status`. With `done` it SHALL have `messages_found`, the number of text and flex messages LINE served from the range, `transactions_added`, the number of transactions made from them since the re-request started, and `reached_start`, which is `false` when LINE serves nothing older than the range's start.

#### Scenario: Found
- **WHEN** LINE serves two bank messages and one other text message of the range, all new, and older messages exist
- **THEN** the answer has `status: done`, `messages_found: 3`, `transactions_added: 2` and `reached_start: true`

#### Scenario: LINE's history is shorter
- **WHEN** LINE serves nothing older than the start of the range
- **THEN** `reached_start` is `false`

### Requirement: Failed re-request
When the fetch of a re-request fails, the answer SHALL be a result, not a tool error, with `status: failed` and an `error` with the code `line_session_expired` or `unavailable` and a message. Only the calls of that re-request SHALL report the failure.

#### Scenario: LINE fails
- **WHEN** the LINE session is displaced during a re-request
- **THEN** the answer has `status: failed` with `line_session_expired`, `last_caught_up_at` and `last_error` of the source are unchanged, and a following `list_transactions` has no `incomplete` entry because of it

### Requirement: Long re-request
A call SHALL wait at most 15 seconds for the re-request and then answer with `status: running` and a message to repeat the call, while the re-request goes on and stores its result. A call with the same owner, source and days SHALL join a running re-request, or take the result of one that ended within the last ten minutes and that no call has taken, instead of starting another.

#### Scenario: Result taken later
- **WHEN** a re-request ends after its call answered `running`, and the same call is repeated
- **THEN** the transactions were stored without a further call, the repeated call reports the result without a fetch, and a third same call fetches again

#### Scenario: Failure taken later
- **WHEN** the fetch fails after the call answered `running`, and the same call is repeated
- **THEN** the repeated call answers `failed`, the source's `last_error` is unchanged, and a third same call fetches again

#### Scenario: Repeated while running
- **WHEN** the same call is repeated while the re-request runs
- **THEN** no second fetch starts

#### Scenario: Result not taken
- **WHEN** ten minutes have passed since an untaken result and the same call is repeated
- **THEN** a new fetch starts

### Requirement: Re-request and catch-up
A catch-up SHALL go before a re-request of the same source: it SHALL stop a running range fetch, and the re-request SHALL start its fetch again when the catch-up has ended. The two SHALL NOT fetch one source at the same time. One range per owner SHALL be fetched at a time. The ten minutes of a range fetch SHALL count from its first start over all its attempts.

#### Scenario: List during a re-request
- **WHEN** `list_transactions` is called while a range of its source is being fetched
- **THEN** the range fetch stops, the catch-up runs and the list has no `incomplete` entry, and then the range is fetched again and the re-request ends as `done`

#### Scenario: Re-request during a catch-up
- **WHEN** a range is requested while the source is being caught up
- **THEN** its fetch starts after the catch-up has ended

#### Scenario: Two ranges
- **WHEN** an owner requests ranges of two sources at once
- **THEN** the second is fetched after the first has ended

### Requirement: Found by a re-request
A transaction SHALL count as found by a re-request when it was made from a message that a re-request returned and was stored after that re-request started, whichever refresh stored it. It SHALL then be eligible for review whatever its date. A transaction stored before the re-request SHALL NOT count, also when its imported message takes the id of the fetched one.

#### Scenario: Older than the review start
- **WHEN** a re-request adds two transactions dated before the source's `review_from`
- **THEN** `needs_review: true` returns both and `ledger_status` counts them, while an older open transaction that was stored before is neither returned nor counted

#### Scenario: Another refresh stores it first
- **WHEN** another refresh ingests a message of the range while the re-request runs
- **THEN** its transaction needs review and `transactions_added` counts it

#### Scenario: Read later
- **WHEN** no template reads a found message, or the templates cannot be loaded, and a later refresh makes a transaction from it
- **THEN** that transaction needs review whatever its date

#### Scenario: Imported message served by LINE
- **WHEN** an old transaction was imported from an export and a re-request returns LINE's copy of its message, compared at once or only by a later refresh
- **THEN** the transaction keeps its id and does not need review

### Requirement: Range fetch of the source port
`fetchRange(source, sinceMs, untilMs, deadlineMs, signal?)` of the source port SHALL fetch exactly the messages created from `sinceMs` to `untilMs`, both included, store them like `catchUp`, and return them with whether the source serves anything older than `sinceMs`, or a typed error `session_expired` or `unavailable`. A history walk that was cut short SHALL be `unavailable` and store nothing.

#### Scenario: Range below newer messages
- **WHEN** the cache holds messages newer than the range and the range is fetched
- **THEN** the text messages of the range are returned and in the cache

#### Scenario: Truncated walk
- **WHEN** the LINE read reports its history walk as truncated
- **THEN** the range fetch is `unavailable` and nothing of it is stored in the cache

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide, no skill and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are the overview, one guide for each of the eighteen tools, and the skills with their index, and no other

#### Scenario: Text that agents read
- **WHEN** a client reads every guide, every skill and every tool description of either server
- **THEN** none names a removed tool

### Requirement: Legacy categories table
The composed server SHALL leave the legacy `categories` table of `bank/bank.db` and its rows unchanged. On a data root that is already migrated, neither the start of the server nor a bank tool SHALL read or write the table. The one-time persistence migration SHALL still copy legacy categories into it, so that the previous release finds them after a rollback.

#### Scenario: Data root with legacy categories
- **WHEN** the server runs on a migrated data root whose `bank/bank.db` holds legacy categories, and every bank tool is called
- **THEN** no statement on that database names the `categories` table, and its definition and rows are the same afterwards

#### Scenario: First start on a legacy data root
- **WHEN** the server starts for the first time on a data root whose combined database holds categories
- **THEN** `bank/bank.db` holds them in the `categories` table with their ids, names and patterns

#### Scenario: Legacy categories are not shown
- **WHEN** the owner lists their categories on a data root whose legacy `categories` table holds rows
- **THEN** none of the legacy categories is among them, and a category with the name of a legacy one can be added

### Requirement: Template writes in two calls
Every writing action of `manage_templates` (`upsert`, `deactivate`, `reactivate`, `delete`, `upsert_alias`, `delete_alias`, `apply_preset`) SHALL save nothing on its first call and return `status: not_saved`, the effect and a `confirm_token`. The same call with that token, and without a `cursor`, SHALL save the write as one replacement of the chat's templates and return `status: saved` with the new revision.

#### Scenario: First call saves nothing
- **WHEN** each writing action is called once without a `confirm_token`
- **THEN** each answer has `status: not_saved` and an effect, and the template file is unchanged

#### Scenario: Confirmed
- **WHEN** the call is repeated with the token of its effect and nothing changed in between
- **THEN** the answer has `status: saved`, and the templates hold the write

#### Scenario: Preset
- **WHEN** a preset with several templates and aliases is applied
- **THEN** one effect covers all of them and one confirmation saves all of them

#### Scenario: Unknown name
- **WHEN** a template, an alias or a preset that does not exist is named
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Basis of the effect
The effect SHALL be computed from every message the writer's own ledger has recorded for the chat, after a refresh of that chat with the saved templates. Neither messages nor transactions of another owner SHALL be read for it or shown. For a chat that is no source of the writer the effect SHALL say that nothing was checked, and the write SHALL still be possible. The effect is no transaction list and SHALL carry neither `unvalued` nor `incomplete`.

#### Scenario: Two owners
- **WHEN** two owners follow one chat with different messages and each requests the same write
- **THEN** the effect of each has only their own messages and transactions, and an overlap in the messages of one does not block the other

#### Scenario: New source
- **WHEN** a chat was just added as a source and a first template is requested
- **THEN** the effect shows examples from the messages the refresh recorded

#### Scenario: Chat that is no source
- **WHEN** an owner without a ledger requests and confirms a template write
- **THEN** the effect has `source_registered: false` and no message checked, and the template is saved

#### Scenario: LINE cannot be read
- **WHEN** the refresh of the first call cannot reach LINE
- **THEN** the effect covers the recorded messages and carries the source's `last_error`

### Requirement: Overlaps block a template write
The effect SHALL list each pair of a template this write saves or turns on and another active template that both read a recorded message within their validity, with the number of messages and one example. A confirmation of such a write SHALL be refused with `conflict`. A deactivated template SHALL NOT overlap, and overlaps between templates the write does not touch SHALL NOT block it.

#### Scenario: Competing template
- **WHEN** a new template reads messages that an active template reads, and the write is confirmed
- **THEN** the effect lists the pair, the confirmation is `conflict`, and nothing is saved

#### Scenario: Old group names
- **WHEN** the new template names its groups `amount` and `currency` and reads messages that an active template reads
- **THEN** the effect lists the pair and the confirmation is `conflict`

#### Scenario: Other template deactivated
- **WHEN** the other template is then deactivated and the write is requested and confirmed again
- **THEN** the effect has no overlap and the template is saved

#### Scenario: Validity
- **WHEN** a new template with `valid_from` would read older messages of an active template but no newer ones
- **THEN** there is no overlap

#### Scenario: Reactivation
- **WHEN** a deactivated template that reads the same messages as an active one is reactivated
- **THEN** the effect lists the overlap and the confirmation is refused

#### Scenario: Alias write
- **WHEN** an alias is saved while two active templates overlap
- **THEN** the effect has no overlap part and the write can be confirmed

### Requirement: Newly read messages in the effect
The effect SHALL count the recorded messages without a transaction that would get one, and show the newest three per template and 15 at most, each with its text, shortened like all raw text, and the values read from it.

#### Scenario: Three messages
- **WHEN** a new template reads three recorded messages that no template read
- **THEN** the effect counts three and shows each with its original text and the parsed amount, currency, date and merchant

#### Scenario: Many messages
- **WHEN** a new template reads 20 such messages, one with more than 500 characters among the newest
- **THEN** the effect counts 20 and shows the newest three, and the long text has 500 characters

#### Scenario: State of a newly read message
- **WHEN** a new template reads a recorded message whose merchant code one merchant with one category matches
- **THEN** the example shows the state `auto`

### Requirement: Changed transactions in the effect
The effect SHALL give the full count of the open transactions whose facts, reversal mark, base amount or rate would change, and list them in ingest order with old and new values, in pages of 50 by default and 200 at most. Repeating the first call with `cursor` SHALL continue after the last one returned, and SHALL return no `confirm_token`. The effect SHALL also count the open transactions whose message no template would read any more, which keep their facts.

#### Scenario: Edited amount
- **WHEN** an edit changes the amount that two open transactions were read with
- **THEN** the effect shows both with old and new values, and they are unchanged until the write is confirmed and the chat refreshed

#### Scenario: First match deleted
- **WHEN** the template that reads a message first is deleted and a later one reads it with other facts
- **THEN** the effect shows the transaction with old and new values

#### Scenario: Changed alias
- **WHEN** an alias is changed to another code
- **THEN** the effect shows the transactions that would take the other currency

#### Scenario: More than one page
- **WHEN** a write would change more transactions than the limit
- **THEN** the count is the full number, and following `next_cursor` returns each exactly once

#### Scenario: Only reader deleted
- **WHEN** the only template that reads a transaction's message is deleted
- **THEN** the transaction counts as no longer read and not as changed

#### Scenario: Another state
- **WHEN** an edit makes an `auto` transaction give a merchant code that no merchant matches
- **THEN** the effect shows it with the old state `auto` and the new state `unidentified`

#### Scenario: Only the reversal hint
- **WHEN** the reversal hint is added to the template of an open and a checked transaction and nothing else is edited
- **THEN** the first call saves nothing and shows the open one with `reversal: false` as old and `reversal: true` as new value, and not the checked one

### Requirement: Template that fails in the check
The check SHALL run every template in the bounded executor and SHALL stop running a template after it failed on five messages. The effect SHALL name each failing template and count the messages that could not be checked. A write that saves or turns on a template that was stopped SHALL be refused on confirmation with `conflict`; another template that fails SHALL NOT block the write.

#### Scenario: Pattern that times out
- **WHEN** a new template times out on the recorded messages and the write is confirmed
- **THEN** it was run on five of them, the effect names it, and the confirmation is `conflict`

#### Scenario: Removing one of two bad templates
- **WHEN** two saved templates time out on every message and one of them is deactivated
- **THEN** the effect names the other one and the write can be confirmed

#### Scenario: Failure that passes
- **WHEN** a template timed out on five messages in one first call, and the same first call is made again when the executor answers in time
- **THEN** the new effect names no failing template and the write can be confirmed

### Requirement: Refused confirmations
A confirmation SHALL be refused with `conflict`, saving nothing, when its token does not belong to the effect as it would be computed now: other arguments, changed templates, or, for a chat that is a source of the writer, changed messages, transactions, corrections in force or merchants. It SHALL also be refused, with `details.current_revision`, when `expected_revision` is given and is not the revision of the chat's templates. That revision is the text that the first call and `list` return.

#### Scenario: Templates changed
- **WHEN** another write is saved between the effect and its confirmation
- **THEN** the confirmation is `conflict` and the templates hold only the other write

#### Scenario: Template gone
- **WHEN** another write deletes the template between the effect of its deactivation and the confirmation
- **THEN** the confirmation is `conflict`, not `not_found`

#### Scenario: Messages changed
- **WHEN** a refresh records a new message between the effect and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Other arguments
- **WHEN** a token is used with another template than the one it was given for
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Stale expected revision
- **WHEN** a fresh effect is confirmed with an `expected_revision` from before the last write
- **THEN** the answer is `conflict` with the current revision, and the template file is unchanged

#### Scenario: Keys on the first call
- **WHEN** `idempotency_key` or `expected_revision` is given without a `confirm_token`
- **THEN** the answer is `invalid_argument`

#### Scenario: Merchants changed
- **WHEN** a merchant is added between the effect of a write for a source and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Corrections changed
- **WHEN** a correction of a checked transaction is proposed, or a pending one is decided, between the effect and its confirmation
- **THEN** the confirmation is `conflict` with `details.reason: "effect_outdated"` and nothing is saved

### Requirement: Template lists
`list`, `list_aliases` and `list_presets` SHALL need no confirmation and SHALL return structured pages with `limit`, `cursor` and `next_cursor`: the templates in saved order and the aliases, each with the chat's revision, and the presets with their numbers of templates and aliases.

#### Scenario: More templates than one page
- **WHEN** a chat has three templates and they are listed with `limit: 2`
- **THEN** two pages return each template exactly once, in saved order

#### Scenario: Empty chat
- **WHEN** the templates of a chat without any are listed
- **THEN** the answer is a success with an empty list and `next_cursor: null`

### Requirement: Message sample
`sample_messages` SHALL read a LINE chat through the message cache, never the transactions of the ledger, and answer `messages`, `next_cursor` and `preset_suggestions`. `messages` SHALL hold text and flex messages only, oldest first, each with its `time` as ISO 8601 text in UTC and its `raw_text`, shortened by the rule of the other bank tools. Without `since` it SHALL read the newest `count` messages of the chat; with `since`, the messages from that date. `until` SHALL leave out later messages.

#### Scenario: Newest messages
- **WHEN** a chat has 60 text messages and `sample_messages` is called without `since` and `count`
- **THEN** the answer has the newest 20, oldest first, and `next_cursor: null`

#### Scenario: Long message
- **WHEN** a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`, as in `list_transactions`

#### Scenario: Nothing found
- **WHEN** no text or flex message matches
- **THEN** the answer is a success with empty `messages` and `preset_suggestions` and `next_cursor: null`

### Requirement: Pages of a message sample
An answer of `sample_messages` SHALL hold at most `count` messages, 20 by default and 50 at most. With `since`, `next_cursor` SHALL continue after the last message returned and SHALL be `null` when none follows. Following it SHALL return each message once, also when messages have equal times or a newer message arrives between pages; a message that appears behind the cursor is left to the next pass.

#### Scenario: More messages than the bound
- **WHEN** a chat has 120 text messages since a date and `sample_messages` is called with that `since` and `count: 50`
- **THEN** the answer has 50 messages and a cursor, and following it returns the other 70, none twice

#### Scenario: Equal times
- **WHEN** five messages have the same time and are read in pages of two
- **THEN** each is returned exactly once

#### Scenario: Message between pages
- **WHEN** a newer message arrives after the first page
- **THEN** the following pages return the rest and the new message, each once

### Requirement: Cursor of a message sample
A cursor without `since`, or used with another chat, `since` or `until`, SHALL be answered with `invalid_argument`; `count` MAY change between pages.

#### Scenario: Cursor of another call
- **WHEN** a cursor is used with another `since`, or without one
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Preset suggestions of a sample
`preset_suggestions` SHALL name each built-in preset that reads a message of the answer which no saved template of the chat reads, a deactivated one included, with `preset_name`, `matched_count` and `description`. Messages SHALL be matched with their full text. When a template or preset cannot be run, the call SHALL fail with `internal_error`, `details.reason: template_check_failed` and a message that names the template, and SHALL return no messages.

#### Scenario: Match after the shortened part
- **WHEN** a preset reads a message only by text after its first 500 characters
- **THEN** the preset is suggested

#### Scenario: Suggestions of a page
- **WHEN** a preset reads messages on two pages
- **THEN** each page suggests it with the number of its own messages

#### Scenario: Template that times out
- **WHEN** a saved template passes its time limit on a message
- **THEN** the answer is `internal_error` with the reason `template_check_failed` and names the template

### Requirement: Arguments of a message sample
`sample_messages` SHALL check its arguments before it reads anything and answer a violation with `invalid_argument` that names the argument: a missing or malformed `chatMid`, a `count` that is no integer from 1 to 50, a `since` or `until` that is no ISO 8601 date or names a day that does not exist, and any argument it does not have. A time without an offset SHALL be read as UTC, and a bare year, month or day in `until` SHALL include all of it.

#### Scenario: Invalid date
- **WHEN** `since` is `yesterday`, `2026-02-31` or `2026/02/28`
- **THEN** the answer is `invalid_argument`, names `since`, and LINE is not asked

#### Scenario: Time without an offset
- **WHEN** `since` is `2026-05-01T07:00`
- **THEN** it is 07:00 UTC, whatever the server's time zone

#### Scenario: Year as the end
- **WHEN** `until` is `2026`
- **THEN** messages of December 2026 are included

#### Scenario: Unknown argument
- **WHEN** `sample_messages` is called with `limit`
- **THEN** the answer is `invalid_argument` and names `limit`

### Requirement: Failed read of a message sample
When LINE refuses the session or the owner has no LINE credentials, `sample_messages` SHALL fail with `line_session_expired` and an `action`. Any other failure to read the messages SHALL be `internal_error` with `details.reason: line_unavailable`. Neither the answer nor stderr SHALL carry the text of the failure.

#### Scenario: Session displaced
- **WHEN** LINE answers the read with HTTP 401
- **THEN** the answer is a structured `line_session_expired`

#### Scenario: No credentials
- **WHEN** the owner's LINE credentials are gone
- **THEN** the answer is `line_session_expired` and does not name the account

#### Scenario: LINE is down
- **WHEN** LINE answers with HTTP 503
- **THEN** the answer is `internal_error` with the reason `line_unavailable`

### Requirement: Databases after a rollback
The previous release, v0.2.0, SHALL find both databases of a data root as it left them after this release has used that root. The LINE message cache SHALL keep the tables, indexes and `user_version` that v0.2.0 creates, without any addition. `bank/bank.db` SHALL keep them too; the only additions SHALL be tables and indexes whose names start with `ledger_`.

#### Scenario: Data root used by the ledger
- **WHEN** the server has migrated a legacy data root, a source was added, an export was imported, a time range was requested again, templates and an alias were saved, a template was deactivated, transactions were listed, and the server stopped
- **THEN** the message cache has exactly the definitions and `user_version` of v0.2.0, and so has `bank/bank.db` when names that start with `ledger_` are left out

#### Scenario: Data of the previous release
- **WHEN** v0.2.0 reads that data root
- **THEN** the `categories` rows are the ones of the legacy data root, and its template loader returns the saved templates, with the deactivated one not valid at any time, and the alias

### Requirement: Categories
`manage_categories` SHALL add, list, rename and delete the owner's categories with the actions `add_category`, `list_categories`, `rename_category` and `delete_category`. An answer SHALL show a category as `name`, `built_in`, `revision`, `created_at` and `updated_at`, and no answer SHALL show an id of a category. An argument that the action does not use, also one the tool does not have, SHALL be refused with `invalid_argument`.

#### Scenario: Add and list
- **WHEN** an owner adds the category "Eating out" and then lists the categories
- **THEN** the list has "internal transfer" and "Eating out", in this order, the second with `built_in: false` and `revision: 1`

#### Scenario: Rename
- **WHEN** an owner renames "Eating out" to "Restaurants"
- **THEN** the answer has the category as "Restaurants" with its revision raised by 1, and "Eating out" is `not_found`

#### Scenario: Delete
- **WHEN** an owner deletes a category that no transaction is in and no merchant has
- **THEN** the answer is `deleted` with its name as the owner wrote it, it is no longer listed, and the name can be added again

#### Scenario: Unknown category
- **WHEN** an owner renames or deletes a category that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_category` is sent with `new_name`, `list_categories` with `name`, or `add_category` with `pattern`, which the tool does not have
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Category names
A category name SHALL be 1 to 200 characters after trimming, unique within its owner, and compared without regard to case and to the Unicode encoding of an accented letter, in every argument and filter. It SHALL be returned as the owner wrote it. Adding a name that is taken, or renaming to one, SHALL be refused with `conflict` and the category that has it in `details.category`. `uncategorised`, in any case, SHALL be refused as a new name with `invalid_argument`.

#### Scenario: Same name in another case
- **WHEN** an owner who has "Food" adds " food "
- **THEN** the answer is `conflict`, its `details.category.name` is "Food", and nothing is stored

#### Scenario: Name in another case
- **WHEN** an owner who has "Food" filters by, renames or deletes "FOOD"
- **THEN** the call is about "Food"

#### Scenario: Letters outside ASCII
- **WHEN** an owner who has "Продукты" adds "продукты"
- **THEN** the answer is `conflict`

#### Scenario: Accent in another encoding
- **WHEN** an owner who has "Café" with a single letter é adds or filters by "Café" with e and a combining accent
- **THEN** the add is `conflict` and the filter matches the category

#### Scenario: Another case of the own name
- **WHEN** an owner renames "food" to "Food"
- **THEN** the category is shown as "Food"

#### Scenario: Reserved name
- **WHEN** an owner adds "Uncategorised", or renames a category to it
- **THEN** the answer is `invalid_argument`, names the argument, and nothing changes

### Requirement: Built-in category
Every owner SHALL have the category "internal transfer" with `built_in: true` from the first source on, also an owner whose ledger was set up before categories existed. Renaming or deleting it SHALL be refused with `conflict`.

#### Scenario: New owner
- **WHEN** an owner adds their first source and lists the categories
- **THEN** the list is exactly "internal transfer" with `built_in: true`

#### Scenario: Built-in category cannot change
- **WHEN** an owner renames or deletes "Internal Transfer"
- **THEN** the answer is `conflict` and the category is unchanged

### Requirement: Category in use
Deleting a category that a transaction of the owner is in or a merchant of the owner has SHALL be refused with `conflict` and `details.uses`, which holds the number of those `transactions` and `merchants`, each only when it is above 0. Renaming it SHALL be possible, SHALL NOT change a stored transaction and SHALL NOT be recorded in the change log.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a category that two of their transactions are in
- **THEN** the answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and the category and the transactions are unchanged

#### Scenario: Rename of a category in use
- **WHEN** an owner renames a category that a transaction is in
- **THEN** the row of the transaction shows the new name and the change log has no new entry

#### Scenario: Category of a merchant
- **WHEN** an owner deletes a category that no transaction is in and one merchant has
- **THEN** the answer is `conflict` with `details.uses` equal to `{ merchants: 1 }`, and after the merchant got other categories the deletion succeeds

### Requirement: Category filter
The `categories` filter SHALL match the transactions whose category is one of the named ones, and with `uncategorised`, in any case, also those without a category.

#### Scenario: By name
- **WHEN** a filter names one category
- **THEN** exactly the transactions in it are returned

#### Scenario: Name and uncategorised
- **WHEN** a filter names a category and `uncategorised`
- **THEN** the transactions in it and those without a category are returned, and no others

#### Scenario: Next page with the names written differently
- **WHEN** the next page is asked for with the same category names in another order, case or encoding
- **THEN** the cursor is accepted

### Requirement: Categories are private to their owner
A category SHALL belong to one owner. Another owner's category SHALL never be listed, and its name in an argument or a filter SHALL be answered exactly like a name that nobody has. Two owners MAY each have a category with the same name.

#### Scenario: Another owner's category
- **WHEN** owner A has "Food" and owner B, who has a source, renames, deletes or filters by "Food"
- **THEN** each answer is `not_found`, the same as for a name that nobody has, and owner A's category is unchanged

#### Scenario: Same name for two owners
- **WHEN** both owners have a category "Food" with transactions in it, and owner B filters by "Food"
- **THEN** only owner B's transactions are returned

### Requirement: Paged category list
`list_categories` SHALL return the categories in the order they were added, the built-in one first, in pages of 50 by default and 200 at most, with `next_cursor`, `null` when no further category exists. A cursor of another list SHALL be refused with `invalid_argument`, and a cursor SHALL never show a category of another owner.

#### Scenario: Pages of categories
- **WHEN** an owner has added 51 categories, and another is added and one of the first page is deleted after the first page was read
- **THEN** the two pages return "internal transfer" and each of the 51 exactly once, the added one last, and the second page has `next_cursor: null`

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_categories` is used with `list_accounts`
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Time limit of a template match
The time limit of a template match SHALL start when the worker that runs it can take the job; the start of a worker SHALL NOT count. A result that has arrived SHALL be used even when the server could only read it after the limit had passed. A match without a result at the limit SHALL be stopped and count as a template that failed to run.

#### Scenario: Slow start of a worker
- **WHEN** a worker needs longer than the limit to start and the template then matches within the limit
- **THEN** the match succeeds

#### Scenario: Server busy while the result waits
- **WHEN** the result of a match arrives within the limit while the server is busy with other work until after the limit
- **THEN** the match succeeds

#### Scenario: Pattern that does not end
- **WHEN** a template backtracks for longer than the limit
- **THEN** the match is stopped and reported as a timeout, and the next match runs

### Requirement: Answers of the owner
`classify_transactions` SHALL take at least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`. `answers` has at least one entry with a `transaction_id` and a `category`, `refunded` or both; a reversal needs only the `transaction_id`. The call SHALL be stored in one database transaction or not at all, set no limit of its own on entries, and fetch nothing. An answer SHALL take any of the owner's categories, change no fact and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Answer of an open transaction
An open transaction that is answered with a category or with `refunded: true` SHALL become `checked`, and one with the reversal mark with any entry, also its id alone. What the entry leaves out SHALL stay as it is, so a transaction with a mark alone keeps the category it has, or none. The transaction SHALL keep its merchant.

#### Scenario: Mark alone
- **WHEN** an open transaction without a category is answered with `refunded: true` only
- **THEN** it is `checked`, refunded and without a category

#### Scenario: Category and mark
- **WHEN** an entry has a category and `refunded: true`
- **THEN** the transaction is `checked` with both

#### Scenario: Mark alone on an automatic category
- **WHEN** an `auto` transaction is answered with `refunded: true` only
- **THEN** it is `checked`, refunded and in the category of its merchant

#### Scenario: Reversal by its id alone
- **WHEN** an open transaction with the reversal mark and without a category is answered with its `transaction_id` alone
- **THEN** it is `checked` without a category, still has the mark and `counts_in_totals: false`, and no longer needs review

#### Scenario: Reversal of a merchant
- **WHEN** an `auto` transaction with the reversal mark is answered with its `transaction_id` alone
- **THEN** it is `checked` in the category of its merchant

#### Scenario: Reversal not refunded
- **WHEN** an open transaction with the reversal mark is answered with `refunded: false` only
- **THEN** it is `checked`, not refunded, and still has the reversal mark

### Requirement: Result of a classify call
The answer of `classify_transactions` SHALL give `checked`, the number of open transactions that became checked; `changed`, the number of checked ones whose answer is another one now; `open`, the number of the owner's transactions still open over all sources, without marked duplicates and hidden ones; and `classification_revision`.

#### Scenario: Numbers
- **WHEN** an owner with four open transactions answers three of them in the first call
- **THEN** the result is `checked: 3`, `changed: 0`, `open: 1` and `classification_revision: 2`

#### Scenario: Marked duplicate
- **WHEN** an open transaction is marked as a duplicate
- **THEN** `open` does not count it

#### Scenario: Hidden transaction
- **WHEN** an open transaction is hidden
- **THEN** `open` does not count it

### Requirement: Refused answers
A call with an entry that cannot be stored SHALL be refused whole, and no transaction, trace entry or revision SHALL change. A transaction or category that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody.

#### Scenario: Unknown transaction
- **WHEN** the second of two entries names the id of another owner's transaction, or an id that nobody has
- **THEN** the answer is `not_found` with the id in `details.transaction_id`, and the first transaction is still open

#### Scenario: Unknown category
- **WHEN** the second of two entries names a category that only another owner has, or that nobody has
- **THEN** the answer is `not_found` with `details.field: "answers[1].category"` and the name in `details.value`, and the first transaction is still open

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with none of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

#### Scenario: Empty list and reserved category
- **WHEN** a call has `answers: []`, or its first entry the category `uncategorised`, or `acknowledge: []`
- **THEN** the answer is `invalid_argument` with `details.field` `answers`, `answers[0].category` or `acknowledge`

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1].transaction_id"`

#### Scenario: Not refunded alone
- **WHEN** an entry for an open transaction without the reversal mark has only `refunded: false`
- **THEN** the answer is `invalid_argument` with `details.field: "answers[0].category"`

#### Scenario: Argument of a later version
- **WHEN** a call has an argument that the tool does not have, such as `filter`, beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has none of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`
- **THEN** the answer is `invalid_argument` with `details.field: "answers"`

### Requirement: Changed answers
An answer for a checked transaction SHALL replace the category, the mark or both that it gives and keep the other. One call SHALL change the answer of at most one transaction that was checked before it; more SHALL be `invalid_argument` with their ids in `details.transaction_ids`. An entry that repeats the stored answer SHALL change nothing and SHALL NOT count. Taking the refunded mark off a transaction without a category SHALL be `invalid_argument` unless the entry has one or it is a reversal.

#### Scenario: Another category
- **WHEN** a checked transaction in "Food" is answered with "Travel"
- **THEN** it is in "Travel" and still `checked`, and the result has `checked: 0` and `changed: 1`

#### Scenario: Two changed answers
- **WHEN** one call gives two checked transactions another answer
- **THEN** the answer is `invalid_argument` and neither changed

#### Scenario: One changed among others
- **WHEN** one call changes a checked transaction, repeats the answer of another one and answers an open one
- **THEN** the call is applied, with `checked: 1` and `changed: 1`

#### Scenario: Mark taken off
- **WHEN** a checked transaction without a category is answered with `refunded: false`, first alone and then with a category
- **THEN** the first call is `invalid_argument`, and after the second the transaction is `checked`, not refunded and in that category

#### Scenario: Checked reversal
- **WHEN** a checked reversal without a category is answered with its `transaction_id` alone, then with `refunded: true` and then with `refunded: false`
- **THEN** the first call changes nothing, and after the last the transaction is `checked`, not refunded and still a reversal

### Requirement: Checked transactions
A transaction SHALL become `checked` only through `classify_transactions`, and nothing SHALL take it out of that state. A merchant write, a changed bank message, a changed template, a refresh and a restart SHALL leave the merchant, the category, the marks and the state of a checked transaction as they are.

#### Scenario: Message, template and restart
- **WHEN** the messages of a categorised and of a refunded transaction change to other amounts, the template of the chat is edited, the server is restarted, and the source is refreshed after each
- **THEN** both have the same category, mark, state and facts as before, and the trace has no new entry

#### Scenario: Merchant writes
- **WHEN** merchants whose patterns match the codes of checked transactions are added, get other patterns or categories, or are deleted
- **THEN** every checked transaction and its trace entries are unchanged, and the answers of these writes do not count it

#### Scenario: Merchant code changed
- **WHEN** the message of a checked transaction changes to the code of another merchant
- **THEN** the transaction keeps its merchant code, merchant and category, and the trace has no new entry

### Requirement: Classification revision
Each owner SHALL have one classification revision, an integer that starts at 1 and rises by 1 with each `classify_transactions` call that changed something, and with nothing else. `list_transactions` SHALL return it on every page and `classify_transactions` in its result, as `classification_revision`. It SHALL be apart from the revision of the settings.

#### Scenario: Nothing changed
- **WHEN** every entry of a call repeats the stored answer
- **THEN** the call succeeds with `checked: 0`, `changed: 0` and the same `classification_revision`

#### Scenario: Two owners
- **WHEN** owner A answers a transaction
- **THEN** the classification revision of owner B is unchanged

#### Scenario: Merchant write
- **WHEN** a merchant write changes the state of open transactions
- **THEN** the classification revision is unchanged

#### Scenario: Tags
- **WHEN** an owner adds a tag with `manage_categories`, puts it on two transactions in one `classify_transactions` call, sends that call again without a key, and renames the tag
- **THEN** the classification revision rose by 1 in total

#### Scenario: Comments
- **WHEN** an owner sets the comments of two transactions in one call, and sends that call again without a key
- **THEN** the classification revision rose by 1 in total

### Requirement: Classification trace
Each time the classification of a transaction is set or changed, one entry SHALL be stored in the same database transaction: the transaction, what set it (`auto` for the merchants and the reversal hint, also when a transaction is stored, or `owner` for the owner's call), the time, and the resulting state, merchant, category and marks, with the names as they are at that moment. What changes no state, merchant, category or mark SHALL store none. No tool SHALL decide anything by the trace.

#### Scenario: Answered and changed
- **WHEN** a transaction is answered with "Food" and later with "Travel"
- **THEN** the trace has exactly two entries set by `owner` for it, both with the state `checked`, the first with "Food" and the second with "Travel"

#### Scenario: Mark alone
- **WHEN** an open transaction without a category is answered with `refunded: true` only
- **THEN** the entry set by `owner` has no category and the refunded mark

#### Scenario: Stored transactions
- **WHEN** a transaction with the code of a merchant with one category and one without a code are stored
- **THEN** each has exactly one entry, set by `auto`: the first with the state `auto`, the merchant and the category, the second with `unidentified` and neither

#### Scenario: Renamed merchant
- **WHEN** a merchant is renamed and then a transaction of it is answered with a category
- **THEN** the rename stores no entry, and the entry of the answer is set by `owner` and has the new name of the merchant

#### Scenario: Reversal hint
- **WHEN** a template with the hint reads a new message, and later the hint is removed and the source is refreshed
- **THEN** the trace has two `auto` entries for the transaction, the first with the reversal mark and the second without it

#### Scenario: Answered and marked in one call
- **WHEN** one call answers an open transaction and marks it as a duplicate
- **THEN** the trace has one entry set by `owner` for it, with the answer and the mark

### Requirement: Merchants
`manage_merchants` SHALL add, list, update and delete the owner's merchants with the actions `add_merchant`, `list_merchants`, `update_merchant` and `delete_merchant`. An answer SHALL show a merchant as `name`, `patterns`, `categories`, `revision`, `created_at` and `updated_at`, and SHALL NOT show an id of a merchant. A list that an update gives SHALL replace the whole old one, and what it leaves out SHALL stay. An argument that the action does not use SHALL be `invalid_argument`.

#### Scenario: Add
- **WHEN** an owner adds " Grab " with the patterns "GRAB*", "grab*" and " my  grab " and the categories "taxi", "FOOD" and "Taxi"
- **THEN** the answer has the merchant "Grab" with the patterns "GRAB*" and "my  grab", the categories "Taxi" and "Food" as the owner named them, and `revision: 1`

#### Scenario: Update
- **WHEN** an owner updates only the categories of a merchant
- **THEN** it has exactly the given categories, the same name and patterns, and its revision raised by 1

#### Scenario: Unknown merchant
- **WHEN** an owner updates or deletes a merchant that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_merchant` is sent with `new_name`, `list_merchants` with `name`, or `update_merchant` with nothing to change
- **THEN** the answer is `invalid_argument` and names the argument, or `action` when nothing is to change

### Requirement: Patterns and categories of a merchant
A merchant SHALL have 1 to 100 patterns and 1 to 100 categories, each a text of 1 to 200 characters after trimming, in the order the owner gave them; a repeated one SHALL be kept once. A category SHALL be one the owner has, the built-in one included, else the write is `not_found`. A pattern with no text besides `*` and the category `uncategorised` SHALL be `invalid_argument`.

#### Scenario: Limits
- **WHEN** a merchant is sent without patterns, with 101 of them, with an empty list of categories or with a pattern of 201 characters
- **THEN** the answer is `invalid_argument`, names the argument, and nothing changes

#### Scenario: Pattern that matches everything
- **WHEN** a merchant is sent with the pattern "*" or " * *"
- **THEN** the answer is `invalid_argument` with `details.field: "patterns"`

#### Scenario: Unknown category
- **WHEN** a merchant is added or updated with a category that nobody has, next to one that the owner has
- **THEN** the answer is `not_found` with `details.field: "categories"` and the name in `details.value`, and nothing changes

### Requirement: Merchant names
A merchant name SHALL be 1 to 200 characters after trimming, unique within the owner's merchants, compared as category names are, and returned as the owner wrote it. A name that is taken SHALL be refused with `conflict` and the merchant that has it in `details.merchant`. `uncategorised`, in any case, SHALL be refused as a name with `invalid_argument`. A rename SHALL show on every row and SHALL change no classification.

#### Scenario: Taken name
- **WHEN** an owner who has "Grab" adds " GRAB ", or renames another merchant to "grab"
- **THEN** the answer is `conflict`, its `details.merchant.name` is "Grab", and nothing changes

#### Scenario: Rename
- **WHEN** an owner renames "Grab" to "GRAB" and transactions have this merchant
- **THEN** their rows show "GRAB", no transaction counts as changed, and the trace has no new entry

#### Scenario: Reserved name
- **WHEN** an owner adds "Uncategorised", or renames a merchant to it
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Matching a merchant code
A pattern SHALL match a merchant code when it is equal to the whole code, `*` in the pattern standing for any text, also none. Case, the Unicode encoding of an accented letter, outer white space and the length of a run of white space SHALL NOT matter. White space beside a `*` SHALL be in the code. No other character SHALL have a special meaning, and the time to decide SHALL NOT grow beyond the product of the lengths of pattern and code.

#### Scenario: Whole code
- **WHEN** the pattern is "Grab" and the codes are "GRAB", "Grab_1234" and "My Grab"
- **THEN** only the first matches

#### Scenario: Wildcard
- **WHEN** the pattern is "grab*" and the codes are "Grab", "GRAB_1234" and "My Grab"
- **THEN** the first two match

#### Scenario: White space
- **WHEN** the pattern is "  7-11   bangkok " and the code "7-11 Bangkok"
- **THEN** it matches

#### Scenario: White space beside a wildcard
- **WHEN** the pattern is "grab *" and the code "Grab"
- **THEN** it does not match, since the code lacks the white space before the `*`

#### Scenario: Characters of a regular expression
- **WHEN** the pattern is "a.c" and the codes are "A.C" and "abc"
- **THEN** only the first matches

#### Scenario: Many wildcards
- **WHEN** a pattern of 99 times "a*" and then "b" meets a code of 100,000 letters "a"
- **THEN** it is decided as no match in less than a second

### Requirement: Classification by merchant
An open transaction SHALL have the classification that the owner's merchants give to its merchant code. When exactly one merchant has a matching pattern, the transaction has this merchant, and is `auto` with its category when the merchant has one, or `suggested` without a category when it has several. When no merchant or more than one matches, or the transaction has no merchant code, it is `unidentified` without merchant and category.

#### Scenario: Messages with different codes
- **WHEN** messages arrive with the code of a merchant with one category, of one with several, of two merchants at once, of none, and without a code
- **THEN** their transactions are `auto` with the merchant and the category, `suggested` with the merchant and no category, and three times `unidentified`

#### Scenario: Internal transfer by merchant
- **WHEN** a message arrives with the code of a merchant whose only category is "internal transfer"
- **THEN** its transaction is `auto` in that category, still needs review, and has `counts_in_totals: false`

#### Scenario: Two patterns of one merchant
- **WHEN** two patterns of the same merchant match a code
- **THEN** the transaction has this merchant

### Requirement: Merchant writes apply to open transactions
Adding, updating or deleting a merchant SHALL classify all open transactions of the owner again, whatever their date, in the same database transaction as the write, without a fetch. The answer SHALL give in `transactions` how many have another state, merchant or category now, as `changed`, and how many of these are `auto`, `suggested` and `unidentified`. The change log SHALL get no entry.

#### Scenario: Merchant added
- **WHEN** an owner with two open `unidentified` transactions of one shop adds a merchant for it with one category
- **THEN** both are `auto` with that category, and the answer has `changed: 2` and `auto: 2`

#### Scenario: Between the open states
- **WHEN** a merchant with one category gets a second, one with two loses one, one loses the pattern that matched, a new merchant matches the same code, or the merchant is deleted
- **THEN** its open transactions become `suggested`, `auto`, and in the last three cases `unidentified`, each with one new `auto` entry in the trace

#### Scenario: Pattern added
- **WHEN** a merchant with several categories gets a pattern that matches an `unidentified` transaction
- **THEN** the transaction is `suggested` with this merchant

#### Scenario: Ambiguity removed
- **WHEN** two merchants match a code and one of them is deleted
- **THEN** the transactions with this code get the classification of the other

#### Scenario: Failure in the middle
- **WHEN** storing the second of two changed transactions fails during any merchant write
- **THEN** merchants, transactions, trace and stored keys are as before the call

### Requirement: Suggested categories
Each row of `list_transactions` SHALL carry `suggested_categories`: for a transaction in the state `suggested` the names of all categories of its merchant, in the order the owner gave them, and an empty list in every other state.

#### Scenario: Candidates
- **WHEN** a merchant with the categories "Taxi" and "Food", in this order, matches an open transaction
- **THEN** its row has `category: null` and `suggested_categories: ["Taxi", "Food"]`, and the category filter `uncategorised` returns it

#### Scenario: Answered
- **WHEN** the transaction is answered with any category
- **THEN** its row has that category, the merchant and `suggested_categories: []`

### Requirement: Merchant in use
Deleting a merchant that a checked transaction has SHALL be refused with `conflict` and the number of those transactions in `details.uses.transactions`. A merchant that only open transactions have SHALL be deleted, and they SHALL be classified again without it.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a merchant that two checked transactions and an open one have
- **THEN** the answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and nothing changes

#### Scenario: Only open transactions
- **WHEN** an owner deletes a merchant that only two open transactions have, and no other merchant matches them
- **THEN** the answer is `deleted` with its name as the owner wrote it and `transactions` with `changed: 2` and `unidentified: 2`

### Requirement: Merchant filter
The `merchants` filter SHALL match the transactions that have one of the named merchants, checked ones included.

#### Scenario: One and several names
- **WHEN** a filter names one merchant, and then two of them in another case
- **THEN** exactly the transactions of the one are returned, and then those of both

#### Scenario: Next page with the names written differently
- **WHEN** the next page is asked for with the same merchant names in another order or case
- **THEN** the cursor is accepted

### Requirement: Merchants are private to their owner
A merchant SHALL belong to one owner and classify only this owner's transactions. Another owner's merchant SHALL never be listed, and its name in an argument or a filter SHALL be answered exactly like a name that nobody has, as SHALL another owner's category in a merchant write.

#### Scenario: Another owner's merchant
- **WHEN** owner A has "Grab" and owner B, who has a source, updates, deletes or filters by "Grab"
- **THEN** each answer is `not_found`, the same as for a name that nobody has, and owner A's merchant is unchanged

#### Scenario: Another owner's category
- **WHEN** owner B adds a merchant with a category that only owner A has
- **THEN** the answer is `not_found` and nothing is stored

#### Scenario: Same chat
- **WHEN** both owners follow one chat and only owner A has a merchant for the code of a message
- **THEN** the transaction of owner A is classified by it and that of owner B is `unidentified`

### Requirement: Paged merchant list
`list_merchants` SHALL return the merchants in the order they were added, in pages of 50 by default and 200 at most, with `next_cursor`, `null` when no further merchant exists. A cursor of another list SHALL be refused with `invalid_argument`.

#### Scenario: Pages of merchants
- **WHEN** an owner has 51 merchants and follows `next_cursor`
- **THEN** two pages return each exactly once, in the order they were added, and the second has `next_cursor: null`

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_merchants` is used with `list_categories`
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Reversal hint of a template
A template SHALL have an optional boolean `reversal`, which says that the messages it reads report a charge that the bank cancelled. Anything but a boolean SHALL be refused and nothing saved. The description of `manage_templates` SHALL say that the owner marks the cancelled charge itself as refunded.

#### Scenario: Saved and listed
- **WHEN** a template is saved with `reversal: true` and the templates are listed
- **THEN** the template has `reversal: true`

#### Scenario: Not a boolean
- **WHEN** a template is given with `reversal: "yes"`
- **THEN** the answer is `invalid_argument` with `details.field: "template.reversal"`, and the stored templates are unchanged

#### Scenario: Tool description
- **WHEN** a client lists the tools
- **THEN** the template argument of `manage_templates` declares `reversal`, and its text names the refunded mark for the cancelled charge

### Requirement: Reversal mark of a transaction
A transaction SHALL have the reversal mark when the template that read its message last has the hint, whatever its merchant and category. An open transaction SHALL get or lose the mark with the next successful read of its message, also when nothing else changes. A checked transaction, a merchant write and a read without a result SHALL leave the mark as it is. No argument of a tool SHALL set or remove it, and the ledger SHALL NOT look for the cancelled charge.

#### Scenario: Cancellation message
- **WHEN** a template with the hint reads a message of a merchant with one category, and a template without it reads another message of that merchant
- **THEN** both transactions are `auto` in that category, the first with `reversal: true` and `counts_in_totals: false`, the second with `reversal: false` and `counts_in_totals: true`

#### Scenario: Hint added and removed
- **WHEN** the hint is added to the template of an open transaction, the source is refreshed, the hint is removed and the source is refreshed again
- **THEN** the transaction has `reversal: true` and `counts_in_totals: false` after the first refresh and the opposite after the second, and the log has two `revised` entries, each with the old and the new mark

#### Scenario: Checked transactions
- **WHEN** the hint is added to or removed from the template of checked transactions and the source is refreshed
- **THEN** mark, state, category, log and trace of each are as before

#### Scenario: Merchant deleted, template deactivated
- **WHEN** the merchant of an open reversal is deleted and then the template with the hint is deactivated
- **THEN** the transaction still has the mark

### Requirement: Tags
`manage_categories` SHALL add, list, rename and delete the owner's tags with the actions `add_tag`, `list_tags`, `rename_tag` and `delete_tag`. An answer SHALL show a tag as `name`, `revision`, `created_at` and `updated_at`, and no answer SHALL show an id of a tag. An argument that the action does not use SHALL be refused with `invalid_argument`. The server SHALL NOT add a tag, or put one on a transaction, by itself.

#### Scenario: Add and list
- **WHEN** an owner without tags adds " Trip " and then "AI" and lists the tags
- **THEN** the list has "Trip" and "AI", in this order, each with `revision: 1`

#### Scenario: Rename and delete
- **WHEN** an owner renames "Trip" to "Japan" and then deletes "japan"
- **THEN** the first answer has the tag "Japan" with `revision: 2`, the second is `deleted: "Japan"`, and the tag is no longer listed

#### Scenario: Unknown tag
- **WHEN** an owner renames or deletes a tag that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_tag` is sent with `new_name`, or `list_tags` with `name`
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Tag names
A tag name SHALL be 1 to 200 characters after trimming, unique within the owner's tags, compared as category names are, and returned as the owner wrote it. A name that is taken SHALL be refused with `conflict` and the tag that has it in `details.tag`. `uncategorised`, in any case, SHALL be refused as a new name with `invalid_argument`. A tag MAY have the name of a category or a merchant.

#### Scenario: Taken name
- **WHEN** an owner who has the tag "Trip" adds "TRIP", or renames another tag to "trip"
- **THEN** the answer is `conflict`, its `details.tag.name` is "Trip", and nothing changes

#### Scenario: Name of a category
- **WHEN** an owner who has the tag "Trip" adds the category "Trip"
- **THEN** both exist

#### Scenario: Reserved name
- **WHEN** an owner adds the tag "Uncategorised", or renames a tag to it
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Tag in use
Deleting a tag that a transaction of the owner carries SHALL be refused with `conflict` and the number of those transactions in `details.uses.transactions`. Renaming it SHALL be possible and SHALL change no transaction.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a tag that two transactions carry, then takes it off both and deletes it again
- **THEN** the first answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and the last is `deleted`

### Requirement: Tags are private to their owner
A tag SHALL belong to one owner. Another owner's tag SHALL never be listed, and its name in an argument or a filter SHALL be answered exactly like a name that nobody has. Two owners MAY each have a tag with the same name.

#### Scenario: Another owner's tag
- **WHEN** owner A has the tag "Trip" and owner B, who has a source, renames it, deletes it, filters by it, or names it in `classify_transactions`
- **THEN** each answer is `not_found`, the same as for a name that nobody has, and owner A's tag is unchanged

#### Scenario: Same name for two owners
- **WHEN** both owners have a tag "Trip" and only owner A's transactions carry it
- **THEN** owner B's filter by "Trip" returns nothing

### Requirement: Paged tag list
`list_tags` SHALL return the tags in the order they were added, in pages of 50 by default and 200 at most, with `next_cursor`, `null` when no further tag exists. A cursor of another list SHALL be refused with `invalid_argument`.

#### Scenario: Pages of tags
- **WHEN** an owner has added 51 tags, and another is added and one of the first page is deleted after the first page was read
- **THEN** the two pages return each of the 51 exactly once and the added one last, and the second page has `next_cursor: null`

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_tags` is used with `list_categories`
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Tags on transactions
`classify_transactions` SHALL take `tags`, a list of at least one entry that adds tags, removes tags or both, on the transactions of `transaction_ids` or on those that `filter` matches. A tag SHALL fit a transaction in any state, and adding or removing one SHALL change no state, category, merchant, mark, fact or total of it, no trace entry and no entry of the change log. It SHALL set no limit of its own on the number of entries, names or ids. Entries SHALL apply in their order.

#### Scenario: Every state
- **WHEN** transactions in the states `auto`, `suggested`, `unidentified` and `checked` get two tags by their ids, and later lose them
- **THEN** each row has both tags in between, and all other fields of the rows, the trace and the change log are the same before, in between and after

#### Scenario: Add and remove in one entry
- **WHEN** an entry adds "AI" and removes "Trip" on a transaction that carries "Trip"
- **THEN** the transaction carries "AI" only and counts once in `changed`

#### Scenario: Later entry
- **WHEN** the first entry adds "Trip" to a transaction and the second removes it from the same one
- **THEN** the transaction does not carry it, both entries have `changed: 1`, and the classification revision rose by 1

### Requirement: Order of the tags in a row
The `tags` of a row SHALL be names in the order in which the owner added the tags with `add_tag`.

#### Scenario: Put on in another order
- **WHEN** an owner adds the tag "Trip" and then "AI", and puts "AI" on a transaction before "Trip"
- **THEN** its row has `tags: ["Trip", "AI"]`

### Requirement: Result of tagging
With `tags` in the call, the answer of `classify_transactions` SHALL give `tags`, one object per entry in their order: `matched`, the number of transactions the entry named or its filter matched, and `changed`, the number of those that got or lost a tag by it. Without `tags` in the call it SHALL have no `tags`. `checked` and `changed` of the call SHALL NOT count tagged transactions.

#### Scenario: Tags without answers
- **WHEN** a call has one entry of `tags` that names three transactions, of which one carries the tag already
- **THEN** the result has `checked: 0`, `changed: 0` and `tags: [{ matched: 3, changed: 2 }]`

#### Scenario: No tags in the call
- **WHEN** a call has only `answers`
- **THEN** the result has no `tags`

### Requirement: Tagging by filter
The `filter` of an entry SHALL take the filter set of `list_transactions` and match every stored transaction that the list returns for it over all its pages, whatever their number. It SHALL be matched on the state before the call, also when the call has answers or other entries, and nothing SHALL be fetched. An empty filter SHALL match every transaction of the owner that is neither marked as a duplicate nor hidden.

#### Scenario: More than one page
- **WHEN** a filter matches more transactions than a page of the list holds, and one call adds a tag by this filter
- **THEN** exactly the transactions on the pages of the list for this filter carry the tag, and `matched` and `changed` are their number

#### Scenario: Second call
- **WHEN** the same call is sent again without a key
- **THEN** `matched` is the same, `changed` is 0, and the classification revision is unchanged

#### Scenario: Answer in the same call
- **WHEN** a call answers an open transaction and adds a tag by the filter `needs_review: true`, which matched it before the call
- **THEN** the transaction is `checked` and carries the tag

#### Scenario: Entry before it
- **WHEN** the first entry adds "AI" to transactions without a tag and the second removes "Trip" by the filter `tags: ["AI"]`
- **THEN** the second entry has `matched: 0`

#### Scenario: Marked duplicates
- **WHEN** a tag is added by a filter with or without `marked_duplicate` while some transactions are marked as duplicates
- **THEN** exactly the rows of the list for this filter carry the tag

### Requirement: Refused tags
A call with an entry of `tags` or `answers` that cannot be stored SHALL be refused whole. An unknown tag or transaction, another owner's included, SHALL be `not_found`, and an unknown tag SHALL NOT be created.

#### Scenario: Unknown tag beside an answer
- **WHEN** a call has a valid answer, a valid entry of `tags` and a second entry that names a tag the owner does not have
- **THEN** the answer is `not_found` with `details.field: "tags[1].add"` and the name in `details.value`, the answered transaction is still open, and no tag, trace entry or revision changed

#### Scenario: Unknown transaction
- **WHEN** an entry names an id of another owner's transaction, or one that nobody has, beside a valid one
- **THEN** the answer is `not_found` with the id in `details.transaction_id`, and nothing of the call is stored

#### Scenario: Bad answer beside a tag
- **WHEN** a call has a valid entry of `tags` and an answer for an unknown transaction
- **THEN** the answer is `not_found` and no transaction got a tag

### Requirement: Invalid tags
These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry with nothing to add or remove, one with both or neither of `transaction_ids` and `filter`, the same tag in `add` and `remove`, a transaction twice in one entry, and an unknown field. A filter SHALL be refused as `list_transactions` refuses it, with the place of the entry before the field, where the refusal names one.

#### Scenario: Ids and a filter
- **WHEN** an entry has both `transaction_ids` and `filter`, or neither
- **THEN** the answer is `invalid_argument` with `details.field: "tags[0]"`, and nothing of the call is stored

#### Scenario: Added and removed
- **WHEN** an entry has "Trip" in `add` and "trip" in `remove`
- **THEN** the answer is `invalid_argument` with `details.field: "tags[0].remove"`

#### Scenario: Bad filter
- **WHEN** the filter of the second entry has an unknown period, or names a tag that the owner does not have
- **THEN** the answer is `invalid_argument` with `details.field: "tags[1].filter.period"`, or `not_found` with `details.field: "tags[1].filter.tags"`

### Requirement: Number of tags on a transaction
A transaction SHALL carry at most 20 tags, counted after the whole call. A call that would leave more on any transaction SHALL be refused with `conflict`, the limit in `details.limit` and the number of those transactions in `details.transactions`, and nothing of it SHALL be stored.

#### Scenario: One too many
- **WHEN** a transaction carries 20 tags and a call adds another
- **THEN** the answer is `conflict` with `details.limit: 20` and `details.transactions: 1`, and the transaction carries the same 20

#### Scenario: Room made in the same call
- **WHEN** a transaction carries 20 tags and one call adds another in its first entry and removes one in its second
- **THEN** the call is applied

### Requirement: Tag filter
The `tags` filter SHALL match the transactions that carry any of the named tags, in any state.

#### Scenario: One or both
- **WHEN** one transaction carries "Trip", one carries "AI", one carries both and one none
- **THEN** a filter by "trip" returns the first and the third, and a filter by "Trip" and "AI" returns the first three, each once

#### Scenario: Next page with the names written differently
- **WHEN** the next page is asked for with the same tag names in another order or case
- **THEN** the cursor is accepted

### Requirement: Summary by category
With `include_summary: true`, and only then, `list_transactions` SHALL return `summary`: `groups` with the figures `income`, `outcome`, `net` and `count` per category, and `total` with their sum. It SHALL cover everything the query matches, whatever the page, in the same state as the page. Transactions without a category SHALL be the group `uncategorised`.

#### Scenario: Several pages
- **WHEN** open and checked transactions, incoming and outgoing, of two categories and of none are listed in three pages with `include_summary`
- **THEN** every page has the same summary, each group has the sums and the number of all its transactions, `uncategorised` is its own group, and `total` is the sum of the groups

#### Scenario: Filter
- **WHEN** a filter or `transaction_ids` match only some transactions
- **THEN** the summary covers exactly those

#### Scenario: Nothing matches
- **WHEN** the query matches no transaction
- **THEN** `groups` and `left_out` are empty, `other` is `null`, and `total` has zero amounts and the count 0

#### Scenario: Not asked for
- **WHEN** `include_summary` is not given
- **THEN** the answer has no `summary`

#### Scenario: Another owner
- **WHEN** another owner of the same chat asks for a summary
- **THEN** it covers only their own transactions, in their own base currency

### Requirement: Amounts of the summary
The amounts of the summary SHALL be exact decimal text in the digits of the base currency. `net` SHALL be `income` minus `outcome`, with a `-` when it is negative.

#### Scenario: More going out than coming in
- **WHEN** a category has 20.00 THB coming in and 150.15 THB going out
- **THEN** its group has `income: "20.00"`, `outcome: "150.15"` and `net: "-130.15"`

#### Scenario: Base currency without decimals
- **WHEN** the base currency is JPY and 5 JPY go out
- **THEN** the group has `income: "0"`, `outcome: "5"` and `net: "-5"`

### Requirement: Transactions left out of the summary
A transaction that does not count in totals SHALL be in no group, in neither `other` nor `total`, and SHALL be in `left_out` exactly once, under the first reason that holds of `hidden`, `duplicate`, `reversal`, `refunded`, `refund_pair` and `internal_transfer`. Each reason that has transactions SHALL carry the same four figures as a group.

#### Scenario: Each reason
- **WHEN** a list with `transaction_ids` holds a purchase, an internal transfer, a reversal, a refunded purchase and a marked duplicate
- **THEN** only the purchase is in a group, each of the others is in `left_out` under its reason, and the counts of `total` and `left_out` add up to the number of rows of the list

#### Scenario: Several reasons
- **WHEN** a transaction in the category "internal transfer" also has the refunded mark
- **THEN** it is in `left_out` once, under `refunded`

#### Scenario: Marked duplicates hidden
- **WHEN** the same transactions are summed up without `transaction_ids` and without `marked_duplicate`, and then with `marked_duplicate: true`
- **THEN** the first summary has no reason `duplicate`, and the second has only that one

#### Scenario: Hidden transactions
- **WHEN** a hidden transaction that is also a marked duplicate is summed up with `hidden: true`, and then the same days without `hidden`
- **THEN** the first summary has it in `left_out` once, under `hidden`, and the second does not have it

### Requirement: Unvalued transactions in the summary
A transaction without a base amount SHALL be in the `count` of its group or reason and in no amount of the summary.

#### Scenario: Unvalued row on another page
- **WHEN** the first page is asked for with the summary and a transaction of a later page has no base amount
- **THEN** the amounts of its group leave it out, the `count` includes it, and `unvalued` has its amount

#### Scenario: Rate arrives
- **WHEN** the rate of that transaction arrives
- **THEN** the amounts of its group include it and the `count` is unchanged

### Requirement: Size of the summary
The summary SHALL name at most 20 categories, those with the largest sum of `income` and `outcome` first, equal ones by count and then by name, and after them `uncategorised` whenever it has transactions. `other` SHALL carry the four figures of the remaining categories and their number as `categories`, and SHALL be `null` when there are none.

#### Scenario: More categories than the limit
- **WHEN** the query matches transactions of 23 categories and one without a category
- **THEN** the 20 largest categories and `uncategorised` are in `groups`, `other` has the sums of the three smallest and `categories: 3`, and `total` is the sum of all

#### Scenario: Large in both directions
- **WHEN** a category has 50.00 coming in and 50.00 going out, and every other category has less than 100.00 in both together
- **THEN** it comes first, with a `net` of `"0.00"`

#### Scenario: Exactly the limit
- **WHEN** the query matches transactions of 20 categories
- **THEN** all are in `groups` and `other` is `null`

### Requirement: Token of a page
Each page of `list_transactions` that has rows SHALL carry `ack_token` when its filter has `needs_review: true` or `state: "open"`, with any other fields, and its order is ingest order. Every other answer SHALL have no `ack_token`: another list, date order, a list with `transaction_ids`, and a page without rows. The server SHALL store nothing about a token.

#### Scenario: Review and open lists
- **WHEN** the pages of a list with `needs_review: true`, of one with `state: "open"`, and of one that also names a period, a currency or the state `auto` are read
- **THEN** each page has an `ack_token`, and no two pages of a list have the same

#### Scenario: Other lists
- **WHEN** a list has no filter, only the state `auto`, `needs_review: false`, `order: "date"` or `transaction_ids`, or no row
- **THEN** its answer has no `ack_token`

### Requirement: Acknowledged pages
`classify_transactions` SHALL take `acknowledge`, a list of at least one `ack_token`. Each `auto` transaction of these pages SHALL become `checked` with its merchant, category and marks unchanged, and get one trace entry set by `owner`, except one that an entry of `duplicates` in the call marks. Every other transaction SHALL stay as it is, also one without a category on these pages and one stored after the page was read. A transaction on two of the pages SHALL count once.

#### Scenario: Several pages and answers
- **WHEN** a review list of three pages has `auto`, `suggested` and `unidentified` rows, and one call sends the tokens of all pages and an answer for the `suggested` row
- **THEN** every shown `auto` row and the answered one are `checked`, the categories of the `auto` rows are unchanged, and the `unidentified` rows are still open

#### Scenario: Arrived later
- **WHEN** a message is stored as an `auto` transaction after the pages were read, and their tokens are sent
- **THEN** the call succeeds and the new transaction is still open and needs review

#### Scenario: Preset after midnight
- **WHEN** a page of `period: "today"` is read before midnight and its token is sent after it
- **THEN** the `auto` rows of the day before are `checked`

#### Scenario: Page without an automatic row
- **WHEN** a token of a page without an `auto` row is sent alone and nothing changed
- **THEN** the call succeeds with `checked: 0` and the same `classification_revision`

#### Scenario: Reversal
- **WHEN** an acknowledged page has two transactions with the reversal mark, one `auto` and one without a merchant
- **THEN** the first is `checked` in the category of its merchant, and the second stays open

### Requirement: Result of an acknowledgement
With `acknowledge` in the call, the answer SHALL also give `open_on_pages`, the number of transactions on the acknowledged pages that are still open, without marked duplicates and hidden ones. Without it the answer SHALL have no `open_on_pages`. `checked` SHALL count the acknowledged transactions together with the answered ones.

#### Scenario: Numbers of an acknowledgement
- **WHEN** an owner with seven open transactions acknowledges one page of three rows, of which one is `auto`
- **THEN** the result has `checked: 1`, `open: 6` and `open_on_pages: 2`

#### Scenario: Call without tokens
- **WHEN** a call has only `answers` or `tags`
- **THEN** the result has no `open_on_pages`

### Requirement: Changed pages
A call SHALL be `conflict`, storing nothing, when the `auto` rows of an acknowledged page are not those shown, or differ in amount, currency, direction, date, instant, account identifier, merchant code, base amount, rate, what lies under a settlement or correction, merchant, category, a mark, changed evidence, an investigation, the hidden flag or `duplicate_of`. `details.stale_tokens` SHALL name exactly these, as `{ field, ack_token }`. A page whose filter name is gone SHALL be stale too.

#### Scenario: One page changed
- **WHEN** two pages are acknowledged beside an answer, and since they were read one row of the second page got another category by a merchant write, another amount or another stated base amount by a new read, or its missing rate
- **THEN** the answer is `conflict` with only the second token in `details.stale_tokens`, and no transaction of either page, no answered one, no trace entry and no revision changed

#### Scenario: New automatic row
- **WHEN** a merchant added after the page was read makes a shown `unidentified` row `auto`
- **THEN** the token of that page is refused with `conflict`

#### Scenario: Page read again
- **WHEN** the changed page is read again and the call is repeated with its new token
- **THEN** the call succeeds and the `auto` rows have the categories and amounts shown last

#### Scenario: Several stale pages
- **WHEN** a call has a token whose filter names a tag that was renamed since, a valid one, and one whose row was checked since
- **THEN** `details.stale_tokens` has the first and the third, with the fields `acknowledge[0]` and `acknowledge[2]`

#### Scenario: Row without a category changed
- **WHEN** the amount of an `unidentified` row changed after the page was read and the row is still `unidentified`
- **THEN** the token is accepted

#### Scenario: Tags changed
- **WHEN** the tags of an `auto` row changed after two pages with it were read, one of a filter without `tags` and one of a filter by the tag that the row lost
- **THEN** the token of the first page is accepted, and that of the second is refused with `conflict`

#### Scenario: Marked after the page
- **WHEN** an `auto` row of a page is marked as a duplicate after the page was read, and the token is sent
- **THEN** the token is refused with `conflict`

#### Scenario: Pointed elsewhere after the page
- **WHEN** a page of `state: "open", marked_duplicate: true` shows an `auto` row, which is then marked as a duplicate of another transaction
- **THEN** its token is refused with `conflict`

#### Scenario: Evidence changed after the page
- **WHEN** a linked `auto` row was shown, and a new read of its message then gives a day that does not fit the link
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Settled after the page
- **WHEN** a linked `auto` row was shown and is then settled, or was shown settled and the settlement is taken back
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Message changed under an adoption
- **WHEN** an adopted `auto` row was shown, and a new read then changes the amount of its message
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Hidden after the page
- **WHEN** an `auto` alert of a page was shown and is then hidden
- **THEN** the token of the page is refused with `conflict`, and the alert is not checked

#### Scenario: Evidence accepted after the page
- **WHEN** a linked `auto` row was shown with changed evidence, and the owner then accepts the evidence
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token from before the upgrade
- **WHEN** a page without a hidden row was read before the upgrade to step 23, and nothing changed since
- **THEN** its token is accepted

#### Scenario: Corrected after the page
- **WHEN** an `auto` row of a page was shown and its amount or day is then corrected, or it was shown corrected and is reverted or its message changes
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token of a page without a correction
- **WHEN** a page without a corrected row was read before the upgrade to step 24, and nothing changed since
- **THEN** its token is accepted

#### Scenario: Investigated after the page
- **WHEN** an `auto` row of a page was shown and is then put under investigation, or its investigation is resolved
- **THEN** the token of the page is refused with `conflict`

#### Scenario: Token of a page without an investigation
- **WHEN** a page without a row under investigation was read before the upgrade to step 25, and nothing changed since
- **THEN** its token is accepted

### Requirement: Refused tokens
A damaged token, a text that is no token, a token that another owner got and a token that the call already has SHALL be `invalid_argument` with `details.field: "acknowledge[<index>]"`, and nothing of the call SHALL be stored. The first three SHALL be answered alike.

#### Scenario: Damaged or of another owner
- **WHEN** the second of two tokens was shortened or changed, or belongs to another owner, beside a valid answer
- **THEN** the answer is `invalid_argument` with `details.field: "acknowledge[1]"`, and no transaction of either owner changed

#### Scenario: Same token twice
- **WHEN** the third token of a call equals the first
- **THEN** the answer is `invalid_argument` with `details.field: "acknowledge[2]"`

### Requirement: Answers beside an acknowledgement
Tokens SHALL be compared, and filters of `tags` matched, on the state before the call. An answer for a transaction of an acknowledged page SHALL win over the acknowledgement. A refused answer, token or entry of `tags` SHALL refuse the whole call.

#### Scenario: Another category for an automatic row
- **WHEN** a call acknowledges a page and answers one of its `auto` rows with another category
- **THEN** that row is `checked` with the category of the answer and has one trace entry set by `owner`, and the other `auto` rows are `checked` with theirs

#### Scenario: Tags in the same call
- **WHEN** a call acknowledges a page of the filter `tags: ["Trip"]`, takes "Trip" off its rows, and adds a tag by the filter `state: "auto"`
- **THEN** the call succeeds, and the second entry matched the rows that were `auto` before the call

#### Scenario: Refused tag
- **WHEN** a call has a valid token and an entry of `tags` with an unknown tag
- **THEN** the answer is `not_found` and no transaction is `checked`

### Requirement: Proposed correction
When a read of the message of a checked transaction gives other facts, the refresh SHALL store them as a pending correction with an id of its own and the time, and SHALL log one entry `correction_proposed` with the values before and the proposed ones, both with the stored state and reversal mark. This SHALL hold after a changed message, a changed template or alias, and an imported message replaced by its fetched copy. The transaction, its state and every figure SHALL stay as they are.

#### Scenario: Each cause
- **WHEN** the message of a checked transaction changes to another amount, date, merchant code or stated base amount, or its template gives another direction
- **THEN** its stored values and the summary are unchanged, it has a pending correction with the new values, the log has one `correction_proposed` entry with both sets, and `changed_since` of that day finds it

#### Scenario: Two owners
- **WHEN** two owners follow one chat, the transaction of its message is checked for one and open for the other, and the message changes
- **THEN** only the first has a proposed correction, and the transaction of the other has the new facts

#### Scenario: Write fails
- **WHEN** a refresh that would replace a pending correction fails while it writes
- **THEN** the pending correction is as it was

### Requirement: Compared facts
The compare of a checked transaction with a new read SHALL cover amount, currency, direction, date, instant, account identifier and merchant code and, for a transaction in another currency than the base currency, the base amount that the message states. For one in the base currency a stated account amount SHALL NOT be compared. The reversal mark, the merchant and the category SHALL NOT be proposed, and a late valuation SHALL NOT cause a proposal.

#### Scenario: Reversal hint
- **WHEN** only the reversal hint of the template of a checked transaction changes
- **THEN** no correction is proposed and nothing is logged, and a later correction of the amount is logged with the stored mark on both sides

#### Scenario: Account amount in the base currency
- **WHEN** the message of a checked transaction in the base currency changes so that it states another account amount and the same facts
- **THEN** no correction is proposed

#### Scenario: Rate arrives
- **WHEN** the missing rate of a checked transaction arrives and its message is read again with the same facts
- **THEN** the log has a `valued` entry and no correction is proposed

### Requirement: Latest read of a checked transaction
A transaction SHALL have at most one pending correction, and the latest read SHALL count. Other facts than the pending ones SHALL replace it by a new one with a new id; the same facts SHALL leave it as it is. The stored facts, facts the owner rejected, or no template that reads the message SHALL withdraw it. A template that failed to run SHALL be no read and SHALL leave it. A replaced or withdrawn correction SHALL be kept with that decision and its time, and SHALL get no entry in the change log.

#### Scenario: Other facts
- **WHEN** a checked transaction of 1 THB has a pending correction to 2 THB and its message changes to 3 THB
- **THEN** the pending correction is 3 THB under another id, and the first one is `replaced`

#### Scenario: Same facts
- **WHEN** the message changes in a way that gives the facts already proposed, and the source is refreshed twice
- **THEN** the pending correction has the same id and time, and the log has no further entry

#### Scenario: Stored facts
- **WHEN** the message changes back to the stored facts
- **THEN** no correction is pending and the transaction no longer needs review

#### Scenario: Failed template run
- **WHEN** the template fails to run on the message that changed again, and a later refresh reads it with other facts
- **THEN** the pending correction is unchanged after the first refresh and replaced after the second

### Requirement: Rejected facts
Facts that the owner rejected for a transaction SHALL NOT be proposed for it again as long as its stored facts are those they were rejected against. When another correction of the transaction is accepted, every earlier rejection of it SHALL end.

#### Scenario: Read again
- **WHEN** a correction to 2 THB was rejected and the message is read again with 2 THB
- **THEN** nothing is proposed

#### Scenario: Back to rejected facts
- **WHEN** a correction to 2 THB was rejected, one to 3 THB is pending, and the message changes to 2 THB
- **THEN** the pending correction is withdrawn and nothing is proposed

#### Scenario: After an accepted correction
- **WHEN** a correction to 2 THB was rejected, one to 3 THB was accepted, and the message changes to 2 THB
- **THEN** 2 THB is proposed

### Requirement: Correction in the row
The row of a transaction with a pending correction SHALL have `correction`: `id`, `at` (epoch milliseconds), `old_values`, its stored facts with the value under a settlement, and `new_values`, the proposed ones, both with base amount and rate and in the form of the change log, without state and reversal mark. The base amount of `new_values` SHALL follow from the proposed facts: the own amount in the base currency, else the stated one, else a conversion at the stored rate, else `null`.

#### Scenario: Both sets
- **WHEN** a checked transaction of 10 USD with a stated 352.00 THB gets a correction to a stated 353.00 THB
- **THEN** the row has `base_amount: "352.00"`, `old_values.base_amount: "352.00"` and `new_values.base_amount: "353.00"`

#### Scenario: Base currency
- **WHEN** a checked transaction of 1 THB of an owner with the base currency THB gets a correction to 2 THB
- **THEN** `new_values` has `amount: "2.00"`, `base_amount: "2.00"` and `rate: null`

#### Scenario: Rate stored later
- **WHEN** the proposed currency has no rate at first and its rate is stored later
- **THEN** `new_values` has `base_amount: null` before and the converted amount with its rate after, under the same correction id

### Requirement: Corrections and answers
Neither an `ack_token` nor an answer in `classify_transactions` SHALL decide a pending correction. A correction that is proposed after a page was read SHALL NOT make the token of that page stale.

#### Scenario: Token of the page
- **WHEN** a review page has two `auto` rows and a checked row with a correction, and its token is sent
- **THEN** the `auto` rows are `checked`, and the correction is still pending with the same id

#### Scenario: Correction after the page
- **WHEN** a page is read, a checked transaction between its rows then gets a proposed correction, and the token of the page is sent
- **THEN** the call succeeds

#### Scenario: Answer
- **WHEN** a checked transaction with a pending correction is answered with `refunded: true`
- **THEN** it has the mark and the same pending correction, and still needs review

### Requirement: Corrections in the effect
The changed transactions of the effect SHALL include the checked ones that would get a proposed correction, in the same order, count and pages as the open ones. Each entry SHALL have a `kind`, `revised` or `correction_proposed`, and the effect SHALL give the number of the latter as `proposed_corrections`. Their values SHALL be those of the change log. Facts already proposed or rejected SHALL NOT be listed, and nothing of another owner.

#### Scenario: Open and checked transactions
- **WHEN** an edit changes the amounts of one open and two checked transactions, and leaves that of a third checked one, and the effect is asked for with `limit: 2`
- **THEN** `count` is 3 and `proposed_corrections` is 2, two pages give the three transactions with old and new values and their kinds, nothing is changed before the confirmation, and after it the open one has its new amount and the pending corrections are exactly the ones shown

#### Scenario: Already proposed or rejected
- **WHEN** a write would give a checked transaction the facts of its pending correction, or facts that the owner rejected
- **THEN** the effect does not list it

#### Scenario: Another owner's checked transaction
- **WHEN** another owner of the chat has a checked transaction that the write would read with other facts
- **THEN** the effect neither counts nor lists it, and that owner's next refresh proposes the correction to them

### Requirement: Decisions on corrections
`corrections` of `classify_transactions` SHALL be a list of entries with a `correction_id` and a `decision`, `accept` or `reject`, one per pending correction. A decision SHALL end the correction, take the transaction off the review list unless something else keeps it there, and write one change-log entry, `correction_accepted` or `correction_rejected`, with the stored values as old and the proposed ones as new. Merchant, category, marks, tags, state and trace SHALL stay as they are.

#### Scenario: Several in one call
- **WHEN** five checked transactions, one of them refunded and tagged, have pending corrections, and one call accepts two and rejects two
- **THEN** the accepted ones have the proposed facts and a base amount for them, the rejected ones their old values, all four keep category, marks, tags and state, have `correction: null`, no longer need review and have one log entry each, and the fifth is still pending

#### Scenario: Another merchant code
- **WHEN** a correction to the code of another merchant is accepted
- **THEN** the transaction has the new merchant code, and its merchant and category are unchanged

### Requirement: Accepted correction
Accepting SHALL replace the stored amount, currency, direction, date, instant, account identifier and merchant code with the proposed ones, and the base amount and rate with those that follow from them: the own amount in the base currency, else the one the message states, both without a rate, else a conversion at the stored rate, else none. It SHALL wait for no rate; a missing one is filled in by late valuation. A later read of the same message SHALL propose nothing.

#### Scenario: Stated amount
- **WHEN** a correction of a USD charge whose message states 353.00 THB is accepted by an owner with the base currency THB, and the message is read again with the same facts
- **THEN** the transaction has `base_amount: "353.00"` and `rate: null`, and nothing is proposed

#### Scenario: Stored rate
- **WHEN** a correction to 10 EUR without a stated amount is accepted and the rate 40 of that day is stored
- **THEN** the transaction has `base_amount: "400.00"` and `rate: "40"`

#### Scenario: No rate yet
- **WHEN** a correction to a foreign amount without a stated amount and without a stored rate is accepted, and a later refresh gets the rate
- **THEN** the transaction counts as unvalued at first, then has the converted amount and the rate with one `valued` entry after `correction_accepted`, and nothing is proposed

### Requirement: Result of decisions
When a call has `corrections`, the result SHALL have `corrections` with `accepted` and `rejected`, the numbers decided by the call. Decisions SHALL count neither in `checked` nor in `changed`, and SHALL raise the classification revision.

#### Scenario: Numbers
- **WHEN** a call without other lists accepts two corrections and rejects two
- **THEN** the result has `checked: 0`, `changed: 0` and `corrections: { accepted: 2, rejected: 2 }`, and the classification revision is one higher

#### Scenario: Repeated call
- **WHEN** a call with an `idempotency_key` is sent twice
- **THEN** both answers are equal and the log has one entry for the decision

### Requirement: Decisions beside other lists
Decisions may stand in one call with `answers`, `acknowledge` and `tags`. Tokens SHALL be compared and tag filters matched on the state before the decisions. A refused entry of any list SHALL refuse the whole call.

#### Scenario: All lists
- **WHEN** a call has the token of a page, an answer for an open row and one for the checked row with a correction, accepts that correction, and adds a tag by the filter `needs_review: true, state: "checked"`
- **THEN** the call succeeds, the corrected transaction has the new facts, the new answer and the tag, and nothing needs review

#### Scenario: Write that fails
- **WHEN** the write of the second of two decisions fails
- **THEN** neither is stored, and both corrections are still pending

### Requirement: Refused decisions
A correction that was replaced, withdrawn or decided SHALL be `conflict` with `details.not_pending`, a list of all such entries of the call with `field`, `correction_id` and `decision`, what became of it. A correction that this owner does not have SHALL be `not_found` with `details.correction_id`, alike whether it belongs to another owner or to nobody. Either SHALL refuse the whole call.

#### Scenario: Not pending any more
- **WHEN** a call has a valid answer, a pending correction, and one that was replaced, withdrawn, rejected or accepted
- **THEN** the answer is `conflict` and names the last one with its place and `replaced`, `withdrawn`, `rejected` or `accepted`, the transaction of the answer is still open, and the first correction is still pending

#### Scenario: Unknown correction
- **WHEN** a call beside a valid answer names the id of another owner's correction, one that nobody has, or the id of a transaction
- **THEN** the answer is `not_found` with that id, and nothing is stored

### Requirement: Invalid decisions
These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry without a `correction_id`, a `decision` that is neither `accept` nor `reject`, a field that an entry does not have, and a correction named twice.

#### Scenario: Correction twice
- **WHEN** the second of two entries names the same correction with another decision
- **THEN** the answer is `invalid_argument` with `details.field: "corrections[1].correction_id"`

#### Scenario: Unknown decision
- **WHEN** an entry has no `decision`, or `accepted`
- **THEN** the answer is `invalid_argument` with `details.field: "corrections[0].decision"`

### Requirement: Duplicate marks
`duplicates` of `classify_transactions` SHALL be a list of entries with a `transaction_id` and a `duplicate_of`. The id of another transaction of the owner that is not hidden, flagged or not, SHALL mark the first as a duplicate of it or point a marked one to it; `null` SHALL take the mark off. But for "Investigation opened again", a mark SHALL change nothing else of either, and write one trace entry set by `owner` and nothing to the change log. The server SHALL mark nothing by itself.

#### Scenario: Marked and unmarked
- **WHEN** an open transaction dated after `review_from` is marked as a duplicate of another one, and unmarked later
- **THEN** while marked it has the same state and category, `counts_in_totals: false` and `needs_review: false`, the row of the other one is unchanged but for a hint about the marked one, and after the second call its row is as it was before the first and needs review again

#### Scenario: Checked transaction
- **WHEN** a checked transaction that counts is marked and unmarked
- **THEN** it is `checked` with its category throughout, and the figures are the same before and after

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except those with a pending correction, changed evidence or an open investigation under `needs_review: true`, those named in `transaction_ids`, and those that `hidden: true` finds. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, after the owner rejected the correction only its mark is left and `needs_review: true` does not return it, and after the owner accepted it the row has `evidence_changed: true` and is returned until the evidence is accepted or the mark is taken off

#### Scenario: Changed evidence
- **WHEN** an unchecked linked transaction is marked as a duplicate and its message is then read with another amount
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `evidence_changed: true`, and the list without a filter does not

### Requirement: Marks of one call together
A marked transaction SHALL never be the duplicate of a marked one. The entries of a call SHALL be judged by their joint result, not by their order. Entries that would leave such a pair SHALL be `conflict` with, in `details`: `marked`, `{ field, transaction_id, duplicate_of }` of each `duplicate_of` that would be marked itself, and `pointed_to`, `{ field, transaction_id, duplicates }` of each transaction to mark to which others without an entry point.

#### Scenario: Duplicate of a marked one
- **WHEN** the second of two entries names a `duplicate_of` that is marked, or that the other entry marks
- **THEN** the answer is `conflict`, `details.marked` names that entry's place, the marked transaction and what it points to, and nothing is stored

#### Scenario: Others point to it
- **WHEN** a call marks a transaction to which two others point
- **THEN** the answer is `conflict` and `details.pointed_to` names the transaction and the ids of the two, and after one is pointed elsewhere and the other unmarked, also in the same call, the mark is accepted

#### Scenario: Group turned around
- **WHEN** B and C are duplicates of A, and one call unmarks B and marks A and C as duplicates of B
- **THEN** the call succeeds, B is not marked, and A and C point to B

### Requirement: Result of marks
When a call has `duplicates`, the result SHALL have `duplicates` with `marked`, the number of transactions marked or pointed elsewhere, and `unmarked`. An entry that repeats what is stored SHALL change nothing and count in neither. Marks SHALL count neither in `checked` nor in `changed`, and a changed one SHALL raise the classification revision.

#### Scenario: Repeated mark
- **WHEN** a call sends a stored mark again and unmarks a transaction that has no mark
- **THEN** the result has `duplicates: { marked: 0, unmarked: 0 }` and the same `classification_revision`, and the trace has no new entry

#### Scenario: Repeated call
- **WHEN** a call with an `idempotency_key` marks a transaction, another call unmarks it, and the first is sent again
- **THEN** the third answer equals the first, and the transaction is not marked

### Requirement: Marks beside other lists
Tokens SHALL be compared and filters of `tags` matched on the state before the marks. A transaction that an entry marks SHALL NOT be checked by a token of the same call. An answer for it SHALL be stored together with the mark. A refused entry of any list SHALL refuse the whole call.

#### Scenario: Token of its page
- **WHEN** a call has the token of a page and marks one of its `auto` rows as a duplicate
- **THEN** the call succeeds, the other `auto` rows are `checked`, the marked one is still `auto`, neither `open` nor `open_on_pages` counts it, and it needs review again once it is unmarked

#### Scenario: Answer for it
- **WHEN** a call answers an open transaction with a category and marks it as a duplicate
- **THEN** it is `checked` in that category and marked

### Requirement: Refused marks
A `transaction_id` or `duplicate_of` that this owner does not have SHALL be `not_found` with `details.transaction_id`, alike whether it belongs to another owner or to nobody. These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry without a `transaction_id` or without `duplicate_of`, a field that an entry does not have, a transaction named by two entries, and a transaction marked as a duplicate of itself.

#### Scenario: Another owner
- **WHEN** a call beside a valid answer names the id of another owner's transaction on either side of an entry, or an id that nobody has
- **THEN** the answer is `not_found` with that id, and nothing of either owner is changed

#### Scenario: Itself
- **WHEN** the second of two entries has the same id on both sides
- **THEN** the answer is `invalid_argument` with `details.field: "duplicates[1].duplicate_of"`

#### Scenario: Left out
- **WHEN** the first entry has no `duplicate_of`
- **THEN** the answer is `invalid_argument` with `details.field: "duplicates[0].duplicate_of"`, and no mark is taken off

### Requirement: Decisions after a rollback
When the previous release, v0.2.0, has used a data root of this release and this release opens it again, every decision of the owner SHALL be as it was: categories, tags, merchants, answers, comments, refund marks, acknowledged transactions, decisions on corrections, duplicate marks and the classification trace. Templates and `categories` rows that v0.2.0 wrote in between SHALL be kept.

#### Scenario: Rollback and return
- **WHEN** a data root holds a category, a tag, a merchant and transactions that were answered, acknowledged, tagged, commented and marked as a duplicate, one proposed correction was accepted and one rejected, v0.2.0 saves a template and a legacy category on it, and this release opens it again
- **THEN** the lists, the summary, the labels, the comments and the trace are the same as before, no correction is proposed again, the templates are the earlier ones with their reversal hints and the new one, and the legacy category is in the `categories` table

#### Scenario: Previous release on the data root
- **WHEN** v0.2.0 opens a data root with decisions of the owner and a template with a reversal hint
- **THEN** both databases have its definitions beside the tables whose names start with `ledger_`, and its loader returns every active template

#### Scenario: Settled purchase and the version before
- **WHEN** a ledger with a settled, linked purchase is opened by the previous version, read, and opened by this version again
- **THEN** the columns that the previous version reads hold the value and rate under the settlement, and afterwards the settlement, the link, the history and every total are as before

### Requirement: Figures of a query
`analyze_transactions` SHALL take the `filter` of `list_transactions`, refresh the sources it covers and return `total`, with `income`, `outcome`, `net` and `count` of every matching transaction that counts in totals, in exact decimal text of the base currency. Transactions that do not count SHALL be in no other figure than `left_out`, by the reasons and in the form of the summary.

#### Scenario: Same as the summary
- **WHEN** a week holds transactions in and out, open and checked, one without a base amount, an internal transfer, a reversal and a refunded purchase, and `analyze_transactions` gets the filter `period: this_week` and no `group_by`
- **THEN** `total` and `left_out` have the sums of these transactions and equal those of `list_transactions` with `include_summary` for the same filter

#### Scenario: No filter
- **WHEN** it is called without arguments
- **THEN** it totals everything but marked duplicates, and `period` is `null`

#### Scenario: Without a base amount
- **WHEN** a matching transaction of 10.00 USD has no base amount
- **THEN** it is in `count` and in no amount of `total`, and `unvalued` has its 10.00 USD

### Requirement: Fields beside the figures
The answer of `analyze_transactions` SHALL carry `base_currency`, `unvalued`, `period` and `sources` as `list_transactions` does, and no transaction. Everything in it SHALL show one state of the ledger. It SHALL also carry `previous_same_span` and, without a time bucket, `previous_period`. Without a breakdown it SHALL have neither `groups` nor `other`.

#### Scenario: Same as the list
- **WHEN** `analyze_transactions` without `group_by` and `list_transactions` are called with the same filter
- **THEN** `base_currency`, `unvalued`, `period` and `sources` are equal, and the first answer has besides them only `filter`, `previous_period`, `previous_same_span`, `total` and `left_out`

### Requirement: Breakdown of the figures
With `group_by`, a list of `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag` or a time bucket, the answer SHALL have `groups` with the four figures, one for each value with transactions that count in the period or, without a time bucket, the previous one; buckets follow "Buckets of a period" and "Same groups in every bucket". Those without a value SHALL be a group of their own, with the category `uncategorised` and otherwise `null`. An empty list SHALL equal no `group_by`.

#### Scenario: Each breakdown
- **WHEN** the same week is broken down by each of the seven values in turn
- **THEN** every group, the one without a value included, has the sums of its transactions, and `total` and `left_out` are the same each time

#### Scenario: Account of a card
- **WHEN** transactions of a card and of its account itself are broken down by `account` and by `card`
- **THEN** by `account` all are in the group of the account, and by `card` those of the account itself are in the group `null`

### Requirement: Value of a group
A group SHALL carry its value under the name of the breakdown: the name of a category, merchant or tag, the code of a currency, `id` and `name` of an account or card, `source_id` and `label` of a source, and the first and the last day of a time bucket as `from` and `to`.

#### Scenario: Value of each kind
- **WHEN** transactions of the source "Cards", the card "Visa" and the category "Food" are broken down by `source`, `card` and `category`
- **THEN** the groups have `source` with the `source_id` and the label "Cards", `card` with the id and the name "Visa", and `category: "Food"`

#### Scenario: Value of a time bucket
- **WHEN** May 2026 is broken down by `month`
- **THEN** the group has `month: { "from": "2026-05-01", "to": "2026-05-31" }`

### Requirement: Share of a group
Each group and `other` SHALL carry `share` with `income` and `outcome`: its part of the same figure of `total` in percent, as text with one digit after the point, rounded half up. A part SHALL be `null` when that figure of `total` is zero.

#### Scenario: Shares
- **WHEN** 170.00 go out in total and 150.00 of them in one group
- **THEN** the group has the share `outcome: "88.2"`

#### Scenario: Nothing came in
- **WHEN** no matching transaction came in
- **THEN** every share has `income: null`

### Requirement: Number of groups
`groups` SHALL name at most `limit` values, 1 to 100 and 20 by default: the largest sum of `income` and `outcome` first, then the higher count, then both in the previous period, then by name. The group without a value SHALL come last, whenever it has transactions, on top of the limit. `other` SHALL have the figures, the share and the number, as `group_count`, of the remaining values, or be `null`. `limit` SHALL NOT concern time buckets. `total` SHALL NOT depend on `limit`.

#### Scenario: More values than the limit
- **WHEN** there are 21 currencies and no `limit`
- **THEN** 20 are in `groups`, `other` has the last one with `group_count: 1`, and with `limit: 100` all are in `groups`, `other` is `null` and `total` is the same

#### Scenario: Equal in this period
- **WHEN** three merchants have the same sum and count in this period and different sums in the previous one
- **THEN** the one with the largest sum in the previous period comes first

#### Scenario: Group without a value
- **WHEN** `limit` is 1 and transactions of three tags and of none are broken down by `tag`
- **THEN** `groups` has the largest tag and `null`

#### Scenario: More buckets than the limit
- **WHEN** seven months are broken down by `month` with `limit: 1`
- **THEN** all seven are in `groups` and `other` is `null`

### Requirement: Breakdown by tag
With `tag` a transaction SHALL be in the group of each of its tags and once in `total`. `other` SHALL have every transaction with at least one tag that is not named, once. When the filter names tags, only these SHALL have groups.

#### Scenario: Two tags
- **WHEN** a transaction carries "Trip" and "AI"
- **THEN** it is in both groups and once in `total`

#### Scenario: Two tags beyond the limit
- **WHEN** a transaction carries two tags that are both not named
- **THEN** it is in `other` once, and `group_count` counts both tags

#### Scenario: Tag filter
- **WHEN** the filter names "AI" and a matching transaction also carries "Trip"
- **THEN** the only group is "AI"

### Requirement: Transactions behind a figure
The answer SHALL carry `filter`, which selects exactly the transactions of `total`: that of the request with `date_from` and `date_to` in place of `period`, and with `counts_in_totals: true`. Each group SHALL carry `filter` with the fields that, put into the filter of the answer in place of its own, select exactly its transactions; a time bucket has its days there, a group inside another the fields of both. `report_period` is in "Refund pairs behind a figure". `other` SHALL carry none.

#### Scenario: Rows of each group
- **WHEN** `period: this_week` is broken down by each of the seven values and `list_transactions` is called with the filter of the answer and that of each group combined
- **THEN** it returns exactly the transactions of that group, the one without a value included, also when the next week has begun in between

#### Scenario: Request that names values
- **WHEN** the request names two accounts and a card of one of them and is broken down by `account`
- **THEN** the filter of the group replaces `accounts` and the card of the request stays, and both together list the transactions of the group

#### Scenario: Rows of a bucket and of an inner group
- **WHEN** a request is broken down by a time bucket, by a tag and a quarter, or by two values, and `list_transactions` is called with the filter of the answer and that of a bucket or an inner group combined
- **THEN** it returns exactly the transactions of that bucket or inner group

### Requirement: Nothing that counts is asked for
With `counts_in_totals: false` in the filter, `analyze_transactions` SHALL answer with `filter: null`, a `total` of zero and every matching transaction in `left_out`, and with a breakdown also with empty `groups` and `other: null`. Only a time bucket as the first breakdown SHALL still give the buckets of the period, with zeros and `filter: null`, and with a second breakdown empty `groups` and `other: null` in each.

#### Scenario: Only what does not count
- **WHEN** a week with an internal transfer, a reversal and a refunded purchase is asked for with `counts_in_totals: false` and `group_by: ["tag"]`
- **THEN** `left_out` has the three reasons, `total` has zero amounts and the count 0, `groups` is empty, and `other` and `filter` are `null`

#### Scenario: Over time
- **WHEN** the same week is asked for with `counts_in_totals: false` and `group_by: ["month", "tag"]`
- **THEN** its two months are there with zeros, `filter: null`, empty `groups` and `other: null`

### Requirement: Transactions without a value in a filter
The filter fields `has_account`, `has_card`, `has_merchant`, `has_tag` and `has_comment` SHALL be booleans: `true` matches the transactions with an account, a card, a merchant, a tag or a comment, and `false` exactly the others. A transaction of a card SHALL have the account of the card.

#### Scenario: With and without
- **WHEN** a list is asked for with one of the five fields as `false` and then as `true`
- **THEN** the first has exactly the transactions without that value and the second all others

#### Scenario: Account itself
- **WHEN** a transaction belongs to an account and to no card
- **THEN** `has_account: true` and `has_card: false` match it

#### Scenario: Tagging
- **WHEN** a tag is added by the filter `has_tag: false`
- **THEN** exactly the transactions that the list returned for this filter before the call carry the tag

### Requirement: Arguments of an analysis
A `group_by` that is no list, has more than two entries, an entry that is no breakdown, the same entry twice or two time buckets, a `limit` outside 1 to 100, and any argument other than `filter`, `group_by` and `limit` SHALL be answered with `invalid_argument` that names it, also before setup and before any fetch. For a filter field outside `filter` the message SHALL say where it belongs.

#### Scenario: Two breakdowns
- **WHEN** `group_by` is `["month", "day"]` or `["tag", "tag"]`
- **THEN** the answer is `invalid_argument` and names `group_by`

#### Scenario: No list of breakdowns
- **WHEN** `group_by` is `["category", "tag", "month"]`, `["shop"]`, `"category"` or `null`
- **THEN** the answer is `invalid_argument` and names `group_by`

#### Scenario: Arguments of other tools
- **WHEN** `transaction_ids`, `cursor` or `idempotency_key` is given
- **THEN** the answer is `invalid_argument` and names it

### Requirement: Figures are private to their owner
`analyze_transactions` SHALL total only the caller's transactions, in the caller's base currency, and group them only by the caller's categories, accounts, cards, merchants and tags. A name or id of another owner in its filter SHALL be `not_found` before any fetch.

#### Scenario: Same chat
- **WHEN** two owners follow the same chat and one of them has categories, accounts, cards, merchants and tags for it
- **THEN** the other gets only their own figures, in one group without a value for each of these breakdowns

#### Scenario: Name of another owner
- **WHEN** the filter names a source, account, card, category, merchant or tag that only another owner has
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Which tool answers what
The description of `analyze_transactions` SHALL say that it answers every question about how much, that `list_transactions` shows the rows and that amounts are never added up, how to list the rows behind a figure, that groups of tags may overlap, that in a time breakdown the bucket before is the comparison, and what `previous`, `previous_same_span` and `daily_average` are for. The description of `list_transactions` SHALL send questions about how much to `analyze_transactions`.

#### Scenario: Descriptions
- **WHEN** a client lists the tools
- **THEN** each of the two descriptions names the other tool for the other kind of question

### Requirement: Time buckets
With `day`, `week`, `month`, `quarter` or `year` in `group_by` each transaction SHALL be in the bucket of its day, as "Periods" gives it. A week SHALL run from Saturday to Friday and a quarter SHALL start in January, April, July or October. Buckets SHALL come in time order, SHALL not be limited and SHALL never be in `other`.

#### Scenario: Each bucket
- **WHEN** transactions with an instant and with only a day lie on both sides of the ends of a day, week, month, quarter and year, and a closed period around them is broken down by each time bucket in turn
- **THEN** each transaction is in the bucket of its day in the owner's timezone, and the buckets add up to `total`

#### Scenario: Source in another timezone
- **WHEN** the owner is in `Asia/Bangkok` and a source in `Asia/Tokyo` has a transaction at 01:30 on Saturday, Tokyo time
- **THEN** it is in the week that ends on Friday and in the day of that Friday

#### Scenario: Clock change at midnight
- **WHEN** a clock change skips or repeats midnight in the owner's timezone
- **THEN** a transaction near it is in the same day by `day` as with the period filter

### Requirement: Buckets of a period
Every bucket of the period SHALL be returned, one without transactions with zeros, and the first and the last SHALL be cut to the period. An open start SHALL be the day of the first transaction that counts, and an open end today or the day of the last transaction that counts when that is later. There SHALL be no buckets when the start is open and no transaction counts, or when an open end lies before the start.

#### Scenario: Cut ends
- **WHEN** 2025-12-30 to 2026-06-06 is broken down by `quarter`
- **THEN** the buckets are 2025-12-30 to 2025-12-31, 2026-01-01 to 2026-03-31 and 2026-04-01 to 2026-06-06

#### Scenario: Preset that has not ended
- **WHEN** it is 2026-06-05 and `period: this_month` is broken down by `week`
- **THEN** the buckets reach to 2026-06-30

#### Scenario: Open period
- **WHEN** it is 2026-06-05, the first transaction that counts is of 2026-04-20 and there is no period
- **THEN** the months are 2026-04-20 to 2026-04-30, 2026-05-01 to 2026-05-31 with zeros and 2026-06-01 to 2026-06-05

#### Scenario: Start after today
- **WHEN** it is 2026-06-05 and only `date_from: 2026-06-06` is given
- **THEN** there are no buckets, but with a transaction of 2026-07-02 they reach from 2026-06-06 to 2026-07-02

### Requirement: Two breakdowns
With two entries in `group_by` the groups of the first SHALL each have, beside their own figures, `groups` and `other` by the second, over the transactions of that group. `limit` SHALL hold for each breakdown that is no time bucket. `share` SHALL be measured against `total` of the answer at both levels. The `other` of the first breakdown SHALL have no groups inside.

#### Scenario: Category by month
- **WHEN** the category Food is asked for with `group_by: ["category", "month"]`
- **THEN** the group Food has every month of the period with its sums, and its `other` is `null`

#### Scenario: Two that are not time
- **WHEN** transactions of two accounts, two categories and none are broken down by `["account", "category"]`
- **THEN** each account has only the categories of its own transactions, largest first, and `uncategorised` last where it has such transactions

#### Scenario: More inner groups than the limit
- **WHEN** an outer group has more inner values than `limit`
- **THEN** it has its own `other` with the figures and the number of the values that are not named in it

#### Scenario: Same outer figures
- **WHEN** a period is broken down by `["month"]` and by `["month", "category"]`
- **THEN** the months have the same figures, shares and filters in both answers

### Requirement: Same groups in every bucket
With a time bucket first, the named inner groups SHALL be chosen once, by their size over the whole query, and SHALL stand in every bucket in the same order, with zeros where a bucket has none of their transactions; so SHALL the group without a value when the query has such a transaction. When values are beyond the limit, every bucket SHALL have `other` with the same `group_count`.

#### Scenario: Limit of one
- **WHEN** May has only uncategorised transactions, June also some of Work and Food, Work being the largest, and `["month", "category"]` is asked for with `limit: 1`
- **THEN** both months have the groups Work and `uncategorised` and an `other` with `group_count: 1`, in May with zeros for Work and `other`

### Requirement: Size of an analysis
An answer SHALL hold at most 1,000 groups over both levels, `other` not counted. A request that would give more SHALL be answered with `invalid_argument` that names `group_by` and says what helps: a longer time bucket, a shorter period or a lower limit, as far as they apply.

#### Scenario: Days of a long period
- **WHEN** 1,000 days and then 1,001 days are broken down by `day`
- **THEN** the first answer has 1,000 groups and the second is `invalid_argument` and names a longer time bucket and a shorter period

#### Scenario: Two that are not time
- **WHEN** 21 currencies with 51 tags each are broken down by `["currency", "tag"]` with `limit: 100`
- **THEN** the answer is `invalid_argument` and names a shorter period and a lower limit

#### Scenario: Both levels
- **WHEN** 251 days with three currencies are broken down by `["day", "currency"]`
- **THEN** the answer is `invalid_argument` and also names a lower limit

### Requirement: Previous period
Without a time bucket `previous_period` SHALL state the days that the period is compared with, as `period` does: for exactly a calendar month, quarter or year the one before it, for any other period with both ends the same number of days just before it. It SHALL be `null` for a period with an open end and when these days would begin before 0000-01-01. With a time bucket it SHALL be absent.

#### Scenario: Finished periods
- **WHEN** 2026-05-23 to 2026-05-29, March 2026, the first quarter of 2026, the year 2025 and 2026-03-05 to 2026-03-14 are asked for in turn
- **THEN** they are compared with 2026-05-16 to 2026-05-22, February 2026, the last quarter of 2025, the year 2024 and 2026-02-23 to 2026-03-04

#### Scenario: As long as a month
- **WHEN** the period is 2026-03-02 to 2026-04-01
- **THEN** it is compared with the 31 days from 2026-01-30 to 2026-03-01

#### Scenario: Open end
- **WHEN** only `date_from`, only `date_to` or no period is given
- **THEN** `previous_period` is `null`

### Requirement: Figures of the previous period
Without a time bucket `total`, every group at both levels and every `other` SHALL carry `previous`: the four figures of the transactions that the same filter matches in the previous period and that count in totals. It SHALL be `null` when `previous_period` is, and absent with a time bucket. Without one, a group with transactions in only one of the two periods SHALL be there with zeros for the other, and `other` SHALL cover the same values in both.

#### Scenario: Group in one period only
- **WHEN** a merchant has transactions only in the previous period and another only in this one, and the period is broken down by `merchant`
- **THEN** the first has zeros and its sums in `previous`, and the second its sums and zeros in `previous`

#### Scenario: Beyond the limit
- **WHEN** the same is asked for with `limit: 1`
- **THEN** the largest merchant of this period is named, and `other` has the sums of all other merchants in both periods

#### Scenario: Two breakdowns
- **WHEN** a period is broken down by `["merchant", "source"]`
- **THEN** each inner group and each inner `other` has `previous` too, and a source that has transactions of a merchant only in the previous period is in its group

#### Scenario: Time breakdown
- **WHEN** `group_by` is `["week"]`, `["month", "merchant"]` or `["merchant", "month"]`
- **THEN** nothing in the answer has `previous` or `previous_period`, and a merchant that has transactions only in the previous period has no group

#### Scenario: Left out before
- **WHEN** the previous period has a refunded purchase
- **THEN** it is neither in `previous` nor in `left_out`

#### Scenario: Only what does not count
- **WHEN** a closed period is asked for with `counts_in_totals: false`
- **THEN** `total` has zeros, and so has its `previous`

### Requirement: Same span of the previous period
While a period with both ends lasts, from its first to its last day in the owner's timezone, `previous_same_span` SHALL have the `total` of the first days of the previous period, as many as have passed in this one, today included, and never more than that period has. It SHALL state these days as `period` does, with and without a time bucket. For a period that has ended, has not begun or has an open end it SHALL be `null`. The period, the previous one and today SHALL be worked out once per call.

#### Scenario: Tenth of a month
- **WHEN** it is 2026-06-10 and `period: this_month` is asked for, without a breakdown, by `merchant`, by `day` and by `["month", "merchant"]`
- **THEN** each answer has the total of 2026-05-01 to 2026-05-10

#### Scenario: Shorter previous month
- **WHEN** it is 2026-03-31 and `period: this_month` is asked for
- **THEN** the days are 2026-02-01 to 2026-02-28

#### Scenario: Nothing to compare
- **WHEN** the period is the previous month, begins tomorrow or has an open end
- **THEN** `previous_same_span` is `null`

### Requirement: Unvalued transactions of a compared period
`previous_period` and `previous_same_span` SHALL each carry their own `unvalued`, in the shape of that of the answer: the count, and per currency the count and the incoming and outgoing totals of the transactions without a base amount in their days.

#### Scenario: Only in the previous period
- **WHEN** it is 2026-06-05, transactions without a base amount are of 2 May, 4 May and 20 May, and `period: this_month` is asked for
- **THEN** `unvalued` of the answer is empty, that of `previous_period` has all three and that of `previous_same_span` the first two

### Requirement: Daily average
`total`, every group and every `other` SHALL carry `daily_average` with `income`, `outcome` and `net` divided by `days`, exact and rounded half away from zero to the digits of the base currency. `days` SHALL be those of the time bucket for a bucket and everything inside it, else those of the period, as "Days of an average" counts them.

#### Scenario: Finished and unfinished
- **WHEN** 100.00 went out in a finished week, and 1.00 in this month and it is the 5th
- **THEN** the averages are 14.29 over 7 days and 0.20 over 5 days

#### Scenario: Buckets
- **WHEN** it is 2026-06-05 and 2026-05-28 to 2026-07-31 is broken down by `["month", "currency"]`
- **THEN** May and its groups have 4 days, June and its groups 5, July has `daily_average: null`, and `total` has 9 days

#### Scenario: Currency without decimals
- **WHEN** the base currency is JPY, and 5 went out and 2 came in over two days
- **THEN** the averages are `outcome: "3"`, `income: "1"` and `net: "-2"`

### Requirement: Days of an average
The days of an average SHALL be the calendar days of the period or bucket up to today, today included, whether or not they have transactions. An open start SHALL be the day of the first transaction that the query matches and that counts. `daily_average` SHALL be `null` when no day has passed, and when the start is open and no transaction counts.

#### Scenario: No period
- **WHEN** it is 2026-06-05, there is no period and the first transaction that counts is of 2026-05-27
- **THEN** `total` has 10 days, and by `month` May has 5

#### Scenario: Not begun
- **WHEN** the period begins tomorrow
- **THEN** `daily_average` is `null`

### Requirement: Repeated analysis
The same request to `analyze_transactions` SHALL give the same figures, groups and filters again as long as the owner changed nothing, LINE returns the same messages, no template was edited, no missing rate arrived and the day in the owner's timezone is the same. A restart of the server and a failed catch-up SHALL change none of them; a failed catch-up SHALL only add `incomplete`.

#### Scenario: After a restart
- **WHEN** a finished week by category, a category by month and a tag by category are asked for, the server is restarted, and the same requests are made again on the same day
- **THEN** the answers are equal but for `last_caught_up_at` in `sources`

#### Scenario: During an outage
- **WHEN** LINE cannot be read and a request is made that was answered before
- **THEN** the answer has the same figures, groups and filters, and `incomplete` names the source with the error

### Requirement: Text of a flex message
The source port and `sample_messages` SHALL read a flex message (`contentType` 22) that has a short text (`ALT_TEXT`) as this text in square brackets, the form of a LINE chat export. When its card (`FLEX_JSON`) has a text `รายการ` followed by a value, a second line `รายการ <value>` SHALL follow. A missing or broken card SHALL only leave out the second line. Without a short text the message SHALL be left out, like every other content type.

#### Scenario: Card with a merchant
- **WHEN** the cache holds a flex message with the short text `PAY 1` and the card lines `รายการ` and `EXAMPLE SHOP`
- **THEN** its text is `[PAY 1]`, a line break and `รายการ EXAMPLE SHOP`

#### Scenario: Card without the line
- **WHEN** the card has no text `รายการ`, or another label of the card follows it
- **THEN** the text is `[PAY 1]`

#### Scenario: Broken card
- **WHEN** `FLEX_JSON` is missing, is no JSON or is nested too deep
- **THEN** the refresh succeeds and the text is `[PAY 1]`

#### Scenario: Left out
- **WHEN** the cache holds a flex message without a short text, an image and a sticker
- **THEN** none of them is read

### Requirement: Imported copy of a flex message
For each flex message that is read, the source port and `sample_messages` SHALL leave out one imported message that has its short text in square brackets in the same minute, whichever of the two was stored first. Nothing SHALL be deleted from the LINE cache, and an import SHALL still store every message of the file that is new to the cache.

#### Scenario: Either order
- **WHEN** a notice is imported and then fetched as a flex message, or fetched and then imported
- **THEN** one transaction exists, with the merchant of the card

#### Scenario: Data root with both copies
- **WHEN** the cache already holds both copies, the ledger recorded only the imported one, and a template of the chat reads the line `รายการ`
- **THEN** the next refresh leaves one transaction with the id it had and the merchant of the card, also when LINE cannot be reached

#### Scenario: Two equal payments
- **WHEN** the cache holds two equal notices of one minute from an export, and one or both of them also as flex messages, before the ledger reads them
- **THEN** two transactions exist

### Requirement: SCB preset
The built-in preset `scb` SHALL read the debit and credit notices of SCB Connect in the form of an export, with or without the balance part, and take the value of the line `รายการ` as the merchant code when a debit or credit notice has that line.

#### Scenario: Live card
- **WHEN** a flex message has the short text of a debit with a balance and a card with the line `รายการ`
- **THEN** its transaction has the amount, the direction `out`, the day, the account and the merchant code, and its balance is read

#### Scenario: Without the balance
- **WHEN** a debit or a credit notice ends after its date and time
- **THEN** it is read, without a balance

### Requirement: Comments of transactions
`classify_transactions` SHALL take `comments`, a list of at least one entry with a `transaction_id` and a `text`, which sets or replaces its comment. The text SHALL be stored as it was sent, without outer white space; an empty one SHALL remove the comment. A comment SHALL fit a transaction in any state, need no page token, and change no state, category, merchant, tag, mark, fact or total, no trace entry and no entry of the change log.

#### Scenario: Every state
- **WHEN** one call comments on transactions in the states `auto`, `suggested`, `unidentified` and `checked`
- **THEN** each row has its `comment`, and all other fields of the rows, the summary, the trace and the change log are the same as before

#### Scenario: Text as it was sent
- **WHEN** a text in Russian has two lines, an indented second line, quotation marks and an emoji, with spaces and a line break around it
- **THEN** the comment has all of it except the spaces and the line break around it

#### Scenario: Replace and remove
- **WHEN** a transaction with a comment gets another text, and later a text of spaces only
- **THEN** its row has the other text in between, and `comment: null` after that

#### Scenario: With the other lists
- **WHEN** one call answers an open transaction, acknowledges a page, marks a duplicate and has comments for an answered transaction and one of the page
- **THEN** all of it is stored

### Requirement: Comment and its transaction
A comment SHALL stay with its transaction until a call replaces or removes it. Neither a changed bank message, a decision on a correction, an exchange rate that arrives later, a change of the merchant nor a duplicate mark SHALL change it, and the server SHALL NOT write, move or copy one by itself.

#### Scenario: Changed facts
- **WHEN** a commented open transaction gets another amount from its bank message, a commented checked one gets a proposed correction that is accepted, and a third its exchange rate
- **THEN** all three have their comments unchanged

#### Scenario: Marked as a duplicate
- **WHEN** two transactions have different comments, and one is marked as a duplicate of the other and later unmarked
- **THEN** each has its own comment all the time

### Requirement: Comments and page tokens
Setting, replacing or removing a comment SHALL NOT make the `ack_token` of a page stale, except when the page was listed with `has_comment` and an `auto` row on it no longer matches.

#### Scenario: Comment after the page was read
- **WHEN** a page is read, a row on it gets a comment in one call, and another call sends the token of the page
- **THEN** the page is acknowledged

#### Scenario: Page listed by comment
- **WHEN** a page is read with `needs_review: true` and `has_comment: false`, an `auto` row on it gets a comment, and another call sends the token of the page
- **THEN** the answer is `conflict` with the token in `details.stale_tokens`, and nothing is stored

### Requirement: Result of a call with comments
With `comments` in the call, the answer of `classify_transactions` SHALL give `comments` with `set`, the number of transactions that got a new or another comment, and `removed`, the number that lost theirs. An entry that repeats what is stored SHALL count in neither. Without `comments` in the call the answer SHALL have no `comments`. `checked` and `changed` SHALL NOT count commented transactions.

#### Scenario: Set, repeated and removed
- **WHEN** a call without answers has an entry with a new text, one with the text that is stored, one that removes a comment and one with an empty text for a transaction without a comment
- **THEN** the result has `checked: 0`, `changed: 0` and `comments: { set: 1, removed: 1 }`

#### Scenario: No comments in the call
- **WHEN** a call has only `answers`
- **THEN** the result has no `comments`

### Requirement: Refused comments
A call with an entry of `comments`, or of another list, that cannot be stored SHALL be refused whole. An unknown transaction, another owner's included, SHALL be `not_found` with its id in `details.transaction_id`. No refusal SHALL repeat the text of a comment, and the record of an idempotency key SHALL NOT hold it.

#### Scenario: Unknown transaction
- **WHEN** a call has a valid answer, a valid comment and a comment for another owner's transaction, or for an id that nobody has
- **THEN** the answer is `not_found` with that id, and nothing of the call is stored

#### Scenario: Bad answer beside a comment
- **WHEN** a call has a valid comment and an answer for an unknown transaction
- **THEN** the answer is `not_found`, and the comment is not stored

#### Scenario: Repeated call
- **WHEN** a call with a comment and an `idempotency_key` is sent, the comment is removed by another call, and the first call is sent again
- **THEN** the answer is that of the first call, and the transaction has no comment

### Requirement: Invalid comments
These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry without a `transaction_id` or a `text`, a `text` that is no well-formed string, a text of more than 500 characters without its outer white space, a transaction named twice, and an unknown field. A text that is too long SHALL NOT be cut.

#### Scenario: Longest text
- **WHEN** a text has 500 letters and spaces around them, and another has 501 letters
- **THEN** the first is stored, and the second is refused with `details.field: "comments[0].text"` and the limit in the message

#### Scenario: Emoji in a text
- **WHEN** a text has 250 emoji of two UTF-16 units each, another has one letter more, and a third ends in half an emoji
- **THEN** the first is stored, and the other two are refused with `details.field: "comments[0].text"`

#### Scenario: Entry without a text
- **WHEN** the second entry has only a `transaction_id`, or `text: null`
- **THEN** the answer is `invalid_argument` with `details.field: "comments[1].text"`, and nothing of the call is stored

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "comments[1].transaction_id"`

### Requirement: Comment filter
`has_comment` SHALL match the rows with a comment when `true` and the others when `false`, for lists, figures and tagging by filter alike. An entry of `tags` SHALL match it on the state before the call, also when the call has comments.

#### Scenario: Tag what is commented
- **WHEN** a call removes the comment of one transaction, sets one on a second, and tags by the filter `has_comment: true`
- **THEN** the first carries the tag and the second does not

#### Scenario: Figures
- **WHEN** `analyze_transactions` is called with `has_comment: true`
- **THEN** its figures are those of the transactions that `list_transactions` returns for the same filter

### Requirement: Standalone accounts
`add_account` with `provider: "standalone"` SHALL add an account that needs no LINE chat, together with a source of its own that holds this account and its cards and no other. It SHALL take `name` and optionally `identifier`, `timezone` and `review_from`, and answer `settings`, `source` and `account`, all stored or none. The ids of the source and of the account SHALL be random and never change.

#### Scenario: Wallet with a card, after a restart
- **WHEN** an owner adds the standalone account "Cash" and the card "Prepaid" under it, and the server is restarted
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards` and `ledger_status` show them with the ids, names and revisions of the first answers and `provider: "standalone"`, and account and card have the same `source_id`

#### Scenario: Two standalone accounts
- **WHEN** an owner adds the standalone accounts "Cash" and "Bank B"
- **THEN** each has a `source_id` of its own

### Requirement: Fields of `add_account` by provider
`add_account` with `provider: "standalone"` SHALL refuse `source_id`, and with `provider: "line"` SHALL refuse `timezone`, `review_from`, `base_currency` and `owner_timezone`, each with `invalid_argument`.

#### Scenario: Field of the other provider
- **WHEN** `add_account` is called with `provider: "standalone"` and a `source_id`, or with `provider: "line"` and a `timezone`
- **THEN** the answer is `invalid_argument`, names that field, and nothing is stored

### Requirement: Setup by a standalone account
A standalone account SHALL be possible as the first record of an owner. It SHALL then need `base_currency` and `owner_timezone` and create the settings as the first `add_source` does. When settings exist, both SHALL be optional and follow the rules of a later `add_source`.

#### Scenario: Ledger without a chat
- **WHEN** a new owner calls `add_account` with `provider: "standalone"`, a name, `base_currency: "THB"` and `owner_timezone: "Asia/Bangkok"`
- **THEN** the settings exist with revision 1, the owner has the built-in category, and `ledger_status` answers with this one source without asking LINE

#### Scenario: Setup fields missing
- **WHEN** a new owner calls it without `base_currency` or without `owner_timezone`
- **THEN** the answer is `invalid_argument`, names the missing field, and no settings, source or account exist

#### Scenario: Other base currency
- **WHEN** an owner whose base currency is `THB` adds a standalone account with `base_currency: "USD"`
- **THEN** the answer is `conflict` and nothing is stored

### Requirement: Timezone and review start of a standalone source
A standalone source SHALL follow the owner timezone unless it has its own, and SHALL have a `review_from` with the default of any source. `update_source` with `provider: "standalone"` SHALL change its label, timezone and review start under the rules of idempotency and revisions. Its `last_caught_up_at` and `last_error` SHALL stay `null`.

#### Scenario: Defaults
- **WHEN** a standalone account is added without `timezone` and `review_from` on 2026-05-31 in the owner's timezone `Asia/Bangkok`
- **THEN** its source has `timezone: "Asia/Bangkok"`, `own_timezone: null` and `review_from: "2026-02-28"`

#### Scenario: Review start changed
- **WHEN** `update_source` sets `review_from` of a standalone source to `2026-01-01`, and the server is restarted
- **THEN** `get_source` shows `review_from: "2026-01-01"` and revision 2

### Requirement: Cards of a standalone account
`add_card` SHALL accept an optional `provider`. With `provider: "standalone"` the card MAY have no identifier; without `provider`, or with `"line"`, `identifier` SHALL be required. A `provider` other than that of the account SHALL be refused with `invalid_argument`. A card SHALL NOT move between two standalone accounts, nor between a standalone and a LINE account.

#### Scenario: Card without an identifier
- **WHEN** `add_card` is called with `provider: "standalone"`, a standalone account and a name
- **THEN** the card is stored with `identifier: null`

#### Scenario: Wrong provider
- **WHEN** `add_card` is called with `provider: "standalone"` and an account of a LINE source
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is stored

#### Scenario: Inconsistent parent
- **WHEN** `add_card` names a card as its account, or `update_card` names an account of another source, where one of the records is standalone
- **THEN** the answer is `invalid_argument`, names `account_id`, and nothing changes

#### Scenario: Parent of another owner
- **WHEN** owner B, who has settings, uses the id of a standalone source, account or card of owner A in `get_source`, `update_source`, `list_accounts`, `update_account`, `add_card`, `list_cards` or `update_card`
- **THEN** the answer is the `not_found` that an unknown id gets, and owner A's records are unchanged

### Requirement: Names of standalone records
Two standalone accounts of one owner, and two cards of one standalone account, SHALL NOT have the same name, compared as category names are. An add or a rename that would cause it SHALL be refused with `conflict` that names the holder, and store nothing. The names of records of LINE sources SHALL neither count nor be restricted.

#### Scenario: Retry without a key
- **WHEN** the same `add_account` with `provider: "standalone"` is sent twice without an `idempotency_key`
- **THEN** the second answer is `conflict` with the account of the first in `details.account`, and one account and one source exist

#### Scenario: Retry with a key
- **WHEN** it is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, and one account and one source exist

#### Scenario: Key reused with other arguments
- **WHEN** it is sent again with the same `idempotency_key` and another name
- **THEN** the answer is `conflict` and nothing is stored

#### Scenario: Name in another case
- **WHEN** an owner with the standalone account "Cash" adds " cash ", or renames another standalone account to it
- **THEN** the answer is `conflict`; and when "Cash" itself is renamed to "CASH", that is stored

#### Scenario: Same name on a LINE source
- **WHEN** a LINE source has an account "Cash" and the owner adds a standalone account "Cash"
- **THEN** it is stored

### Requirement: No full card number on a standalone record
A name, an identifier or a label of a standalone record that holds a valid card number (13 to 19 digits, Luhn check), written as one group of digits or as groups with spaces or hyphens between them, SHALL be refused with `invalid_argument`. The refusal SHALL NOT repeat the text. Records of LINE sources SHALL NOT be checked.

#### Scenario: Card number as identifier
- **WHEN** a card is added under a standalone account with the identifier `4111 1111 1111 1111`
- **THEN** the answer is `invalid_argument`, names `identifier`, does not contain the number, and nothing is stored

#### Scenario: Card number between other text
- **WHEN** the name is `Visa 4111-1111-1111-1111 2028`
- **THEN** the answer is `invalid_argument` and names `name`

#### Scenario: Last digits
- **WHEN** the identifier is `x1111`
- **THEN** the card is stored

### Requirement: Refresh with standalone sources
A refresh, also a timed one, SHALL NOT ask the source port for a standalone source, and SHALL name only LINE sources in the `sources` and `incomplete` of `list_transactions` and `analyze_transactions`. Late valuation SHALL cover the transactions of the standalone sources in the query. `ledger_status` SHALL list standalone sources with their transaction counts.

#### Scenario: Mixed refresh
- **WHEN** an owner has a LINE source and a standalone account and calls `ledger_status` and `list_transactions`
- **THEN** only the LINE chat is fetched and read, `ledger_status` lists both sources, and `sources` of the list names the LINE source

#### Scenario: Only a standalone source in the query
- **WHEN** `list_transactions` filters by the `source_id` of a standalone source while LINE cannot be read
- **THEN** nothing is fetched, the answer has `sources: []` and no `incomplete`

#### Scenario: Late rate
- **WHEN** a transaction of a standalone source has no base amount and a refresh gets its rate
- **THEN** it is valued and logged as `valued`

### Requirement: Operations that need a LINE chat
`request_range` with `provider: "standalone"`, and `sample_messages` and every action of `manage_templates` that takes a chat when they get the id of the owner's own standalone source, SHALL be refused with `invalid_argument` that names the argument. Nothing SHALL be fetched, read or stored. The id of another owner's standalone source SHALL be treated as any chat that is no source.

#### Scenario: Range of a wallet
- **WHEN** `request_range` is called with `provider: "standalone"`, the `source_id` of a standalone source and two days
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is fetched

#### Scenario: Messages and templates of a wallet
- **WHEN** `sample_messages`, or `manage_templates` with `upsert` or `list`, gets the `source_id` of the owner's standalone source as `chatMid`
- **THEN** the answer is `invalid_argument`, names `chatMid`, LINE is not asked, and no template is stored

### Requirement: Upgrade of a ledger with LINE sources
Opening a ledger of the previous release and adding standalone accounts SHALL leave its LINE sources, accounts, cards and transactions as they were: ids, identifiers, revisions, and the rows that each filter by source, account or card returns.

#### Scenario: Ledger of the previous release
- **WHEN** a `bank.db` with a LINE source, an account, a card and a transaction of the card is opened, a standalone account with the same identifier is added, and the transactions are listed by source, by account and by card
- **THEN** every answer about the LINE records equals that before the addition, and the transaction still belongs to the LINE card

### Requirement: Rollback guard for new writes
With the guard `off`, every write that adds or changes a standalone account, its card or its source, and every call of `add_transactions` and `adjust_transactions`, in both forms and with every operation, also for LINE accounts, SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. All reads, and all writes to LINE records, settings and classification, SHALL work as with `on`.

#### Scenario: First standalone write
- **WHEN** the guard is `off` and an owner without a ledger adds a standalone account
- **THEN** the answer is `conflict` with the reason `writes_disabled`, and no settings, source or account exist

#### Scenario: Reads stay
- **WHEN** a ledger with a standalone account and a card is opened with the guard `off`
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards`, `ledger_status` and `list_transactions` answer as before, and `update_source`, `update_account`, `add_card` and `update_card` on the standalone records are refused with `writes_disabled`

#### Scenario: LINE writes stay
- **WHEN** the guard is `off` and an owner adds a LINE source, an account and a card, and changes them
- **THEN** all are stored

#### Scenario: Additions and adjustments
- **WHEN** a ledger with an added, a hidden and a LINE transaction is opened with the guard `off`
- **THEN** `add_transactions` to a LINE and to a standalone account, a hide and a restore are refused with `writes_disabled` and ask for no rate, the lists, the figures and the adjustment history are as before, the added transaction can still be answered, tagged and commented, and a repeated call with a stored key gets its answer

#### Scenario: Entries and refund pairs
- **WHEN** a ledger with a row added from a statement, a refund pair and an absent entry is opened with the guard `off`
- **THEN** an addition of the entry, also a repeat of a stored one with a new key, a `pair_refund` and an `unpair_refund` are refused with `writes_disabled`, fetch nothing and change nothing, and rows, links, pairs, hints, comparisons and figures are as before

#### Scenario: Settlements
- **WHEN** a ledger with a settled purchase and one that can be settled is opened with the guard `off`
- **THEN** `set_settlement` and `unset_settlement` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, figures, history and comparisons are as before

#### Scenario: Hidden alerts and accepted evidence
- **WHEN** a ledger with a hidden alert, one with accepted evidence and one with changed evidence is opened with the guard `off`
- **THEN** a hide, a restore and an `accept_evidence` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, lists, history and figures are as before

#### Scenario: Corrections
- **WHEN** a ledger with a corrected payment is opened with the guard `off`
- **THEN** a `correct` and a `revert` are refused with `writes_disabled` and ask no source, a repeated call with a stored key gets its answer, and rows, lists, history and figures are as before

### Requirement: Setting of the rollback guard
The composed server SHALL read the guard from `BANK_RECONCILIATION_WRITES`: `on`, the default, or `off`, in any case. Any other text SHALL stop the start before a file of the data root is opened.

#### Scenario: Value with a typo
- **WHEN** the server is started with `BANK_RECONCILIATION_WRITES=of`
- **THEN** it ends with an error that names the variable, and the data root is unchanged

### Requirement: Added transactions
Without a statement, `add_transactions` SHALL store the payments of `transactions`, 1 to 100 entries, with `account_id`, `date`, `description`, `direction`, `amount`, `currency` and optionally `card_id` and `time`, all or none. It SHALL require an `idempotency_key`. Each SHALL become one transaction with a lasting random id, the next sequence number in the order of the entries, the origin `manual` and one change entry `new`. No bank message SHALL be recorded for it, and LINE SHALL not be asked.

#### Scenario: Batch for both kinds of account
- **WHEN** an owner adds in one call a payment of 350.00 THB in cash to a standalone account with a time, one to a card of it without a time, and an incoming one to an account of a LINE source
- **THEN** the list has these three once each, in this order, with the account, the card, the day, the direction and the exact amount of their entries, the first with its instant and the others with `occurred_at: null`, and the ledger has no message more than before

#### Scenario: Two equal payments
- **WHEN** a call has two equal entries
- **THEN** two transactions with different ids are stored, and figures count both

#### Scenario: After a restart
- **WHEN** the server is restarted after an addition
- **THEN** the rows are listed with the same ids, values and revisions

### Requirement: Facts of an added transaction
The `description` SHALL become the merchant code, with outer white space removed and inner runs replaced by one space. `time`, `HH:MM` or `HH:MM:SS`, SHALL be read in the timezone of the source of the account; without it the transaction SHALL have only its day. `amount` SHALL be a text with a decimal above zero and SHALL be stored exactly in the minor unit of `currency`, never rounded. The account identifier SHALL be `null`, and so SHALL be the raw text of the row.

#### Scenario: Time in the timezone of the source
- **WHEN** a payment on 2026-05-30 at `13:05` is added to an account whose source has the timezone `Asia/Tokyo`, by an owner in `Asia/Bangkok`
- **THEN** its row has `date: "2026-05-30"` and the instant 2026-05-30T04:05:00Z

#### Scenario: Digits of the currency
- **WHEN** `"7"` JPY, `"1.250"` KWD and `"99.9"` THB are added
- **THEN** the rows have the amounts `"7"`, `"1.250"` and `"99.90"`

#### Scenario: White space
- **WHEN** the description is `  Lunch   at  Som Tam `
- **THEN** the merchant code is `Lunch at Som Tam`

### Requirement: Answer of an addition
The answer of `add_transactions` SHALL be `base_currency`, `unvalued`, which covers the stored payments, and `transactions`, their rows as `list_transactions` returns them, in the order of the entries.

#### Scenario: Ids to go on with
- **WHEN** three payments are added
- **THEN** the third row of the answer has the id under which `list_transactions` returns the third payment, its state, `origin: "manual"`, `revision: 1`, `statement_links: []`, `hidden: false` and `comment: null`, and the list shows the same

### Requirement: Invalid additions
A call without an `idempotency_key`, with an empty list or more than 100 entries, or with an entry that has a missing, unknown or invalid field, a saved entry id included, SHALL be `invalid_argument` with the place in `details.field`, such as `transactions[1].amount`, and store nothing.

#### Scenario: Each invalid value
- **WHEN** an entry has an amount that is `"0"`, `"-5"`, `"+5"`, `"5 THB"`, `"1,000.00"` or above `Number.MAX_SAFE_INTEGER` minor units; the currency `ABC`; the day 2026-02-30, 1999-12-31 or the day after tomorrow in the timezone of the source; the time `24:00` or `9:5`; the direction `both`; a blank description or one of 201 characters
- **THEN** each answer is `invalid_argument` and names that field of the entry

#### Scenario: Limits that are allowed
- **WHEN** an entry has the day 2000-01-01 or tomorrow in the timezone of the source, the time `23:59:59`, or a description of 200 characters
- **THEN** it is stored

#### Scenario: One bad entry
- **WHEN** the second of three entries has the amount `"10.005"` in THB, and the others are valid
- **THEN** the answer is `invalid_argument` with `details.field: "transactions[1].amount"`, and no transaction, rate or change entry is stored

#### Scenario: Number instead of a text
- **WHEN** an amount is the JSON number 350
- **THEN** the answer is `invalid_argument` and names the amount

#### Scenario: Card of another account
- **WHEN** an entry names an account and a card of another account of the owner
- **THEN** the answer is `invalid_argument` with `details.field: "transactions[0].card_id"`

#### Scenario: Statement entry
- **WHEN** an entry has a field for a saved statement entry
- **THEN** the answer is `invalid_argument`, names that field, and the input schema in `tools/list` shows none for an entry of `transactions`

### Requirement: Additions are private to their owner
An `account_id` or `card_id` that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody, and nothing of the call SHALL be stored. Added transactions, their adjustments and their figures SHALL be visible to their owner only.

#### Scenario: Account of another owner
- **WHEN** owner B adds a payment to an own account and one to an account of owner A in one call
- **THEN** the answer is `not_found` with the field and the id, as for an id that nobody has, and neither owner has a new transaction

#### Scenario: Transaction of another owner
- **WHEN** owner B adjusts an added transaction of owner A
- **THEN** the answer is `not_found` with `details.transaction_id`, and the transaction and its history are unchanged

### Requirement: Classification of added transactions
An added transaction SHALL get its state, merchant and category from the owner's merchants as one of a bank message does, with a trace entry set by `auto`. Merchant writes, answers, tags, comments, duplicate marks and page tokens SHALL work on it as on any other. It SHALL need review by the rule of every open transaction; one dated before the review start SHALL be classified by its id.

#### Scenario: Merchant matches
- **WHEN** a merchant with one category has the pattern `som tam*` and a payment with the description `Som Tam Nua` is added
- **THEN** its row has the state `auto`, the merchant and the category, and after a merchant write that changes the category it has the new one

#### Scenario: Before the review start
- **WHEN** a payment dated before the `review_from` of its source is added and then answered by the id of the answer
- **THEN** `needs_review: true` never returns it, and it is `checked` with the category and counts in the figures of its day

### Requirement: Value of an added transaction
A transaction added by the owner's words SHALL get its base amount when it is stored: its own amount in the base currency, else the amount converted by the rules of a conversion. Before the write the server SHALL ask for the rates that are missing, within the limits and the waiting time of a refresh. Without a rate it SHALL be stored without a base amount and be valued late as any other, also under a standalone account. A call that is refused before the write SHALL ask for no rate.

#### Scenario: Converted at once
- **WHEN** the base currency is THB, the provider gives 33.835 for the day, and 10.00 USD are added
- **THEN** the row has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Rate comes later
- **WHEN** the provider has no rate when 10.00 USD are added to a standalone account, and gives one when the list is read 30 minutes later
- **THEN** the row of the first answer has `base_amount: null` and its `unvalued` counts it, lists count it as unvalued until then, and afterwards it has the base amount, one `valued` entry after `new`, and `revision: 2`

#### Scenario: Refused call
- **WHEN** a call with an amount in USD names an account that the owner does not have
- **THEN** the provider is not asked

#### Scenario: Stop during the lookup
- **WHEN** the server stops while an addition waits for a rate
- **THEN** the lookup is ended, the payment is stored without a base amount, and only then the ledger closes

### Requirement: Added transactions in lists and figures
Every list, filter, summary and figure SHALL treat an added transaction as one of a bank message, and count it once. A refresh, a re-read and a template change SHALL not change it, but for late valuation.

#### Scenario: Counted once
- **WHEN** a payment is added to a card, and figures are asked for by account, card, source, category and day, and with filters by its account, its card, its source, its amount and `has_card: true`
- **THEN** each has it exactly once, and the total is higher by its base amount than before

#### Scenario: Template change
- **WHEN** a LINE account has an added transaction, and a template of its chat changes and all messages are read again
- **THEN** the added transaction is unchanged, with the same revision

### Requirement: Revision of a transaction
The `revision` SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, investigation or deferral step, assignment, correction, revert, settlement, refund pairing or undoing of either, accepted evidence, and deletion of its linked statement. The link that comes with an addition SHALL not raise it, a confirmed one SHALL. Answers, tags, comments, duplicate marks by themselves and merchant writes SHALL not.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Hidden transactions
`adjust_transactions` SHALL take `adjustments`, 1 to 100 entries with `transaction_id`, `expected_revision`, `operation`, `reason` and `evidence`, and an `idempotency_key`, all required, and store all entries or none. `hide` SHALL hide a transaction of any origin and `restore` show it again; but for the revision and "Investigation opened again" nothing else of its row SHALL change. The answer SHALL be `adjusted`, the `transaction_id`, `revision` and `hidden` of each, in the order of the entries.

#### Scenario: Hide and restore
- **WHEN** an added transaction with a category, a tag and a comment is hidden and then restored
- **THEN** while it is hidden the default list, `needs_review: true`, `state: "open"`, `ledger_status` and every total are as if it did not exist, and afterwards its row differs from the first one only in its revision, which is higher by two, and all totals are as before

#### Scenario: Transaction with a comment
- **WHEN** a commented transaction is hidden with an `idempotency_key`
- **THEN** neither the answer nor the record of the key holds the comment, and the comment is on the row after a restore

#### Scenario: Several at once
- **WHEN** one call hides one transaction and restores another
- **THEN** both are stored, and `adjusted` has both ids in the order of the entries with their new revisions, `hidden: true` and `hidden: false`

#### Scenario: Alert of a bank message
- **WHEN** a LINE alert with a category, a tag and a comment is hidden and then restored
- **THEN** while it is hidden it is in no default list, review, count, total or late-alert hint and `hidden: true` finds it with its category, tag and comment, and afterwards its row differs from the first one only in its revision, and all totals are as before

#### Scenario: Linked alert
- **WHEN** a linked alert is hidden
- **THEN** its entry is still linked and shows the transaction with `hidden: true`, and the row keeps its link and what lies over it

### Requirement: Finding hidden transactions
Without the filter field `hidden`, lists, `unvalued`, figures and filters of `tags` SHALL leave hidden transactions out, whatever the other fields, except those with a pending correction, changed evidence or an open investigation under `needs_review: true` and those named in `transaction_ids`. `hidden: true` SHALL match only hidden ones, marked duplicates among them included unless `marked_duplicate` is given, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Asked for
- **WHEN** a transaction is hidden
- **THEN** the lists without a filter, with its state, its account, `counts_in_totals: false`, `changed_since` or `hidden: false` do not return it, and `hidden: true` and `transaction_ids` with its id do, with `hidden: true`, `needs_review: false` and `counts_in_totals: false` in its row

#### Scenario: Hidden marked duplicate
- **WHEN** a hidden transaction is also marked as a duplicate
- **THEN** `hidden: true` returns it, and `marked_duplicate: true` returns it only together with `hidden: true`

#### Scenario: Page that the owner saw
- **WHEN** an `auto` row of a page is hidden after the page was read, and the token of the page is sent
- **THEN** the answer is `conflict` and names the token as stale

#### Scenario: Hidden alert in review
- **WHEN** a hidden alert has changed evidence
- **THEN** `needs_review: true` returns it, and the lists without a filter, with `evidence_changed: true` alone and with `needs_review: true` and `hidden: false` do not

### Requirement: Duplicates of a hidden transaction
A transaction SHALL NOT be marked as a duplicate of a hidden one. A call with such an entry SHALL be refused whole with `conflict`, and `details.hidden` SHALL be a list of `{ field, transaction_id }`, the place of the entry's `duplicate_of` and the hidden transaction, beside `marked` and `pointed_to`. Without such an entry `details` SHALL have no `hidden`.

#### Scenario: Duplicate of a hidden one
- **WHEN** a call has a valid answer and marks a transaction as a duplicate of a hidden one
- **THEN** the answer is `conflict`, `details.hidden` names `duplicates[0].duplicate_of` and the hidden transaction, and nothing is stored

#### Scenario: Hidden one marked
- **WHEN** a hidden transaction is marked as a duplicate of one that is shown, and restored later
- **THEN** both calls succeed, and it is still marked and in no total

### Requirement: Adjustment history
Each adjustment SHALL be kept with its operation, the actor, `owner` but for certain links, settlements and investigations, the reason, the evidence, the time, the revision after it, and the values that it is about, before and after. `list_transactions` SHALL return them as `adjustment_history` of each row, oldest first, when `include_adjustment_history` is true, and SHALL leave the field out otherwise. An adjustment SHALL write nothing to the change log and the trace.

#### Scenario: History of a restored row
- **WHEN** a transaction is hidden and restored, each with a reason and evidence, and listed with `include_adjustment_history: true` after a restart
- **THEN** its history has a `hide` with `old_values: { "hidden": false }` and `new_values: { "hidden": true }` and a `restore` with the opposite, each with actor, reason, evidence, time and revision

#### Scenario: Row that was never adjusted
- **WHEN** a transaction of a bank message is listed with `include_adjustment_history: true`
- **THEN** its row has `adjustment_history: []`

### Requirement: Refused adjustments
A `hide` or `restore` that does not fit the ledger SHALL refuse the whole call with `conflict`, and `details` SHALL name the place and the transaction in the first list that fits: `stale`, another revision than `expected_revision`, with `current_revision`; `no_change`, one that is hidden or shown already; `pointed_to`, a hide of a transaction that others are marked as duplicates of, with their ids in `duplicates`.

#### Scenario: Stale revision
- **WHEN** a transaction was hidden and restored, and a hide comes with the revision from before, beside a valid entry
- **THEN** the answer is `conflict`, `details.stale` has the place, the id and `current_revision: 3`, and neither transaction changed

#### Scenario: Transaction of a bank message
- **WHEN** a hide names a transaction with the origin `line` and its current revision
- **THEN** it is hidden and does not count; with another revision the answer is `conflict` with it in `details.stale`, and no answer has the list `not_added`

#### Scenario: Others are duplicates of it
- **WHEN** a LINE transaction is marked as a duplicate of an added one, and the added one is to be hidden
- **THEN** the answer is `conflict` with the id of the LINE transaction in `details.pointed_to`, and after the mark was taken off the hide is stored

#### Scenario: Hidden already
- **WHEN** a hidden transaction is to be hidden again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`, and its history has one entry

#### Scenario: Alert that others are duplicates of
- **WHEN** an alert is marked as a duplicate of another alert, and the other one is to be hidden beside a valid entry
- **THEN** the answer is `conflict` with the id of the marked one in `details.pointed_to`, and nothing changed

### Requirement: Invalid adjustments
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or unknown field; an operation other than `hide`, `restore`, `assign`, `revert`, `pair_refund`, `unpair_refund`, `set_settlement`, `unset_settlement`, `accept_evidence` and `correct`; an `expected_revision` below 1 or no integer; an empty reason or evidence or one over 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `investigate`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows exactly the ten operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

#### Scenario: Field of another operation
- **WHEN** an `accept_evidence` has an `account_id`, a `link_id` or `owner_confirmed`
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: No full card number in additions and adjustments
A description, a reason or evidence that holds a full card number, as defined for standalone records, SHALL be refused with `invalid_argument`, for LINE and for standalone accounts. The refusal SHALL name the field and SHALL NOT repeat the text. No description, reason or evidence SHALL be written to a log of the server.

#### Scenario: Card number in a description
- **WHEN** a payment with the description `Refund 4111 1111 1111 1111` is added to a LINE account
- **THEN** the answer is `invalid_argument`, names the description, does not contain the number, and nothing is stored

#### Scenario: Card number in the evidence
- **WHEN** a hide has the number in its evidence
- **THEN** the answer is `invalid_argument`, does not contain the number, and the transaction is still shown

### Requirement: Upgrade of stored transactions
Opening a ledger of the previous release SHALL give its transactions the origin `line` and change nothing else about them: ids, accounts, comments, classifications, marks, base amounts, change log and trace, and every total.

#### Scenario: Ledger with decisions
- **WHEN** a ledger with thirteen steps that has a checked transaction with a comment and a tag, a marked duplicate, a converted one and one of a card is opened, and a payment is added
- **THEN** the rows of the old transactions have the ids, values and marks that were stored, `origin: "line"` and `revision: 1`, and the figures without the added payment are those of the stored amounts

### Requirement: Copy before a schema step
Before the first pending step runs on a ledger that has recorded steps, the server SHALL write a whole copy of `bank.db` beside it, named `bank.db.before-step-` and the number of that step, readable by no more people than the ledger, and SHALL never overwrite one. When it cannot, it SHALL NOT start, and the ledger SHALL be unchanged. When a step fails, the copy of this start SHALL be removed.

#### Scenario: No pending step
- **WHEN** a new ledger is created, or one with all steps is opened
- **THEN** there is no copy

#### Scenario: Upgrade
- **WHEN** a ledger with thirteen steps is opened, closed and opened again
- **THEN** one copy `bank.db.before-step-14` exists, which has thirteen steps and all rows of the old ledger, with the file mode of `bank.db`

#### Scenario: Restored copy
- **WHEN** the copy is put back in place of `bank.db` by copying it, and this release opens it again
- **THEN** the first copy is unchanged and a second one, `bank.db.before-step-14.2`, exists

#### Scenario: No room for the copy
- **WHEN** the copy cannot be written
- **THEN** opening the ledger fails, `bank.db` has thirteen steps and its rows, and no partial copy is left

#### Scenario: Failed step
- **WHEN** a step fails after the copy was written
- **THEN** opening the ledger fails, the copy of this start is gone, and earlier copies are still there

#### Scenario: Copy that was interrupted
- **WHEN** a partial copy of an interrupted start lies in the folder
- **THEN** the next start replaces it by a whole one and starts

### Requirement: Checking a statement
`reconcile_transactions` `preview` SHALL check a structured bank statement of one account of the owner and write nothing: no statement, no transaction, no revision and no retry key. It SHALL answer the `state` the statement would have, `problems`, `warnings` and `checks`. It SHALL compare nothing with the transactions of the ledger.

#### Scenario: Complete statement
- **WHEN** an owner previews a statement with two card sections, all pages, a complete period, complete dates and exact balances, and entries for a purchase, a payment, a fee, a refund and a reversal
- **THEN** `save_as` and `state` are `open`, `problems` is empty, `checks` has one item for each section and one for the whole statement, each with a `difference` of 0.00, and there is a `validation_token`

#### Scenario: Nothing is written
- **WHEN** a statement is previewed and then `list` is called
- **THEN** the list is empty, and the transactions, figures and revisions of the owner are as before

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `link`, `unlink`, `list`, `get`, `delete`, `stage`, `activate`, `discard`, `confirm_overlap`, `investigate`, `resolve`, `close`, `defer` and `undefer`. Any other action, such as adding, settling or opening a closed statement, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `add` or `replace`
- **THEN** the answer is `invalid_argument` and names the seventeen actions

#### Scenario: Closing
- **WHEN** `reconcile_transactions` is called with the action `close`, and with `reopen`
- **THEN** the first is judged as "Closing a statement" says, and the second is `invalid_argument`

### Requirement: What a save would do
`preview` SHALL answer in `save_as` what a save would do: `open` or `draft` for a new version, `unchanged` for the content of the current version of the statement it matches, `null` when nothing can be saved. It SHALL also answer the `statement_id` and `current_revision` of the saved statement it matches, or `null`, the `overlaps`, `automatic_actions`, the number of `entries`, and a `validation_token`, which is `null` when `save_as` is.

#### Scenario: New statement
- **WHEN** a statement is previewed that matches no saved one
- **THEN** `statement_id` and `current_revision` are `null` and there is a `validation_token`

#### Scenario: Saved already
- **WHEN** the content of a saved statement is previewed again
- **THEN** `save_as` is `unchanged`, and `statement_id` and `current_revision` are those of the saved one

### Requirement: Form of a statement
A statement SHALL have `account_id`, `statement_date`, `currency`, `page_count`, `pages` and 1 to 20 `sections`, and optionally `bank_reference`, `period_from`, `period_to`, `period_basis` (`statement`, `adjacent_statement` or `owner`), `opening_balance` and `closing_balance`. A section SHALL be of one card of the account, or of the account itself when `card_id` is absent, with optional balances and its `entries`, which may be none.

#### Scenario: Card without entries
- **WHEN** a section has a card, the balances 0.00 and 0.00 and no entries
- **THEN** it is accepted, and `checks` has it with a difference of 0.00

### Requirement: Form of an entry
An entry of a statement SHALL have `page`, `description`, `direction` (`debit` or `credit`) and `billed_amount`, and optionally `transaction_date`, `transaction_time`, `posting_date`, `original_amount` with `original_currency`, and `informational`, true for a line that the bill prints and does not post. `false` SHALL mean the same as leaving it out. A statement SHALL have at most 200 pages and 500 entries.

#### Scenario: Too many entries
- **WHEN** the sections have 501 entries together
- **THEN** the answer is `invalid_argument` and nothing is stored

#### Scenario: Half of an original amount
- **WHEN** an entry has `original_amount` without `original_currency`, or the reverse
- **THEN** the answer is `invalid_argument` with the path of the missing field

#### Scenario: Informational left out or false
- **WHEN** a saved statement is previewed again with `informational: false` in every entry
- **THEN** `save_as` is `unchanged`

### Requirement: Malformed statements are refused
A violation of the form SHALL be `invalid_argument` with the path of the value in `details.field`, for example `statement.sections[0].entries[3].billed_amount`. An `account_id` or `card_id` that the owner does not have SHALL be `not_found` with the path. These refusals SHALL NOT repeat a value that was sent.

#### Scenario: Unknown field
- **WHEN** a statement, a section or an entry has a field that is not listed, such as `password` or `file`
- **THEN** the answer is `invalid_argument` with the path of the field, and nothing is stored

#### Scenario: Card of another account
- **WHEN** a section names a card of the owner that is under another account
- **THEN** the answer is `invalid_argument` with the path of that `card_id`

#### Scenario: Entry on a page that was not read
- **WHEN** `pages` is 1 and 2 and an entry has `page: 3`
- **THEN** the answer is `invalid_argument` with the path of that `page`

#### Scenario: Repeated parts
- **WHEN** a card, or the account itself, has two sections, or a page is listed twice or is above `page_count`
- **THEN** the answer is `invalid_argument` with the path

#### Scenario: Card number as an id
- **WHEN** `card_id` is a full card number
- **THEN** the answer is `not_found` with the path of the field and does not contain the number

### Requirement: Texts of a statement
A description SHALL have 1 to 200 characters and a bank reference 1 to 100, after white space at the ends is removed and each run of white space is made one space. Any other text SHALL be `invalid_argument`.

#### Scenario: Blank or too long
- **WHEN** a description or a bank reference is blank or has one character too many
- **THEN** the answer is `invalid_argument` with the path of the field, and nothing is stored

### Requirement: Dates and amounts of a statement
A complete date SHALL be from 2000-01-01 to tomorrow in the timezone of the account's source. A period SHALL NOT end before it starts, and a period date and `period_basis` SHALL come together. A time SHALL come with a transaction date. An amount SHALL be a decimal text above zero, a balance one of any sign, both with at most the digits of the currency and not too large to be stored exactly. Any other value SHALL be `invalid_argument`.

#### Scenario: Year of another calendar
- **WHEN** an entry has the posting date `2569-12-20`
- **THEN** the answer is `invalid_argument` with the path of that date, and does not contain the date

#### Scenario: Negative balance
- **WHEN** a card opens at `-20.00` because the owner paid too much
- **THEN** the balance is accepted and counted with its sign

#### Scenario: Amount that is not exact
- **WHEN** a billed amount in THB is `10.005`, `0`, `-5.00` or the number 5
- **THEN** the answer is `invalid_argument` with the path of the amount

#### Scenario: Period without its source
- **WHEN** a statement has `period_from` and `period_to` and no `period_basis`
- **THEN** the answer is `invalid_argument` with `statement.period_basis`

### Requirement: Billing currency of a statement
A statement whose `currency` is a valid code other than the owner's base currency SHALL be refused by `preview` and `save` with `conflict`, `details.reason: "billing_currency"` and both currencies in `details.billing_currency` and `details.base_currency`, and SHALL get no `validation_token`.

#### Scenario: Statement in another currency
- **WHEN** an owner with the base currency THB previews or saves a statement in USD
- **THEN** the answer is `conflict` with `billing_currency: "USD"` and `base_currency: "THB"`, and nothing is stored

#### Scenario: Purchase in another currency
- **WHEN** an entry of a THB statement has a billed amount and an original amount of 10.00 USD
- **THEN** the statement is accepted, and both amounts are kept

### Requirement: Problems that make a draft
A statement with a problem SHALL be a `draft`, one without `open` until it is closed. Problems SHALL be `missing_pages` with the unread `pages` up to `page_count`, `period_unknown` for an incomplete period, `incomplete_date` for an entry that is not informational, without a date or with one sent as `MM-DD`, and `balance_missing` for a section or the whole without an opening or closing balance. `place` SHALL name the part. One complete date of an entry SHALL be enough when the other is absent.

#### Scenario: Missing page
- **WHEN** a statement has `page_count: 3` and `pages` 1 and 3
- **THEN** `problems` has `missing_pages` with page 2 and `save_as` is `draft`

#### Scenario: Balance not available
- **WHEN** a section has no closing balance
- **THEN** `problems` has `balance_missing` with the place of the section, its `difference` in `checks` is `null`, and `save_as` is `draft`

#### Scenario: One date
- **WHEN** an entry has a complete transaction date and no posting date
- **THEN** there is no `incomplete_date`

#### Scenario: Date without a year
- **WHEN** an entry has the posting date `12-31`
- **THEN** `problems` has `incomplete_date` with the place of the entry, and `save_as` is `draft`

#### Scenario: Period not known
- **WHEN** a statement has no `period_from`
- **THEN** `problems` has `period_unknown`, and no period is derived

#### Scenario: Informational line without a date
- **WHEN** an informational entry has no date
- **THEN** there is no `incomplete_date`

### Requirement: Arithmetic of a statement
For each section and for the whole, opening + debits − credits SHALL be the closing balance, else the problem is `arithmetic`. When all opening balances are known, those of the sections SHALL add up to that of the statement, and the same for the closing balances, else the problem is `sections_total`. Both SHALL have `expected`, `stated` and `difference`, which is `stated` minus `expected`. Sums SHALL be exact, and payments, fees, refunds and reversals SHALL count by their direction.

#### Scenario: Arithmetic error of one section
- **WHEN** the entries of one card add up to 0.01 less than its closing balance says
- **THEN** `problems` has `arithmetic` for this section with the expected and the stated balance and the difference 0.01, or -0.01 when they add up to 0.01 more, and `save_as` is `draft`

#### Scenario: Card left out
- **WHEN** a bill goes from 500.00 to 500.00, its card A from 100.00 to 100.00, and its card B with the balance 400.00, a payment and purchases of 400.00 is left out
- **THEN** `problems` has `sections_total` for the opening and for the closing balance, with expected 100.00 and stated 500.00, and `save_as` is `draft`

### Requirement: Posting date outside the period
A complete posting date of a posted entry outside a complete period SHALL give the warning `posting_outside_period` with the place of the entry, the date, and in `fits` the same month and day of another year that lies in the period, or `null`. It SHALL NOT make a draft. A transaction date outside the period SHALL give no warning.

#### Scenario: Wrong year
- **WHEN** the period is 2026-12-06 to 2027-01-05 and an entry sent on 2027-01-10 was posted on `2026-01-03`
- **THEN** `warnings` has the entry with `fits: "2027-01-03"`, and the state stays `open`

#### Scenario: Older purchase
- **WHEN** an entry was bought two months before the period and posted in it
- **THEN** there is no warning

### Requirement: Saving a statement
`reconcile_transactions` `save` SHALL store the statement that was previewed, with a `validation_token` and an `idempotency_key`, both required, as a version with an id of its own and entries with ids of their own. A version and its entries SHALL never change. The state SHALL be the result of the checks: `open` without a problem, else `draft`.

#### Scenario: Equal entries
- **WHEN** a statement with two entries that are equal in every value is saved
- **THEN** both are stored, each with an id of its own

#### Scenario: Draft
- **WHEN** a statement with a missing page is previewed and saved
- **THEN** it is stored with the state `draft` and its problems

#### Scenario: Missing token or key
- **WHEN** `save` has no `validation_token` or no `idempotency_key`
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Answer of a save
`save` SHALL answer `statement_id`, `version_id`, `version`, `revision`, `state`, `reused`, the codes of the problems and the ids of the overlapping statements. The answer SHALL hold no amount, date, description or reference, because the server keeps it with the retry key.

#### Scenario: Saved
- **WHEN** a statement is saved
- **THEN** the answer and the stored retry answer have ids, numbers, state and codes, and no text or amount of the statement

### Requirement: Order of refusals of a save
When more than one reason applies to a well-formed `save` with a new key, the first of these SHALL be answered: `writes_disabled`, `billing_currency`, the identity of another statement, a stale `expected_revision`, `statement_open`, `statement_exists` for a draft that is not named, `stale_token`. An unchanged statement SHALL be answered with `reused: true` before the last four.

#### Scenario: Stale revision and stale token
- **WHEN** a draft got revision 2 after the preview, and changed content is saved with revision 1 and the old token
- **THEN** the answer is `conflict` with `details.current_revision: 2`

#### Scenario: Same statement saved by another session
- **WHEN** another session saved the same identity with other content as a draft after the preview, and `save` names no statement
- **THEN** the answer is `conflict` with the reason `statement_exists`, the id and the current revision

### Requirement: Validation token
A save that no earlier check answers SHALL be refused with `conflict` and `details.reason: "stale_token"`, and store nothing, when its token is that of another content, or when the statement it matches or its overlaps changed since the preview.

#### Scenario: Content changed after the preview
- **WHEN** `save` has the token of a preview and an entry with another amount
- **THEN** the answer is `conflict` with the reason `stale_token`, and nothing is stored

#### Scenario: Overlap that came after the preview
- **WHEN** another statement of the same card and days is saved between `preview` and `save`
- **THEN** the save is `conflict` with the reason `stale_token`, and a new preview shows the overlap

### Requirement: Identity of a statement
A statement SHALL be identified by the owner, the account, the statement date, the set of its cards with the account itself as one of them, and the bank reference, where no reference is a value of its own. There SHALL be at most one statement for each identity.

#### Scenario: Two bills of one day
- **WHEN** two statements differ only in their bank reference
- **THEN** both are stored, and each shows the other as an overlap

### Requirement: Identical submission
An identical submission, whatever the order of its sections, pages and entries, to the current version of the statement it matches SHALL return that version with `reused: true` and write no version, also with an old token, with an old revision or none, or with a new key. A sent `statement_id` SHALL decide which statement it matches, else the identity.

#### Scenario: Same statement again
- **WHEN** a saved statement is saved again with a new key, its entries in another order
- **THEN** the answer has the same ids, version and revision and `reused: true`, and nothing new is stored

#### Scenario: Lost answer of a correction
- **WHEN** a draft was corrected to revision 2, the answer was lost, and the same `save` is sent with a new key and `expected_revision: 1`
- **THEN** the answer has version 2, revision 2 and `reused: true`, and nothing new is stored

#### Scenario: Older version sent again
- **WHEN** the content of version 1 of a draft is previewed while version 2 is the current one
- **THEN** `save_as` is `draft`, not `unchanged`

### Requirement: Correcting a draft
A changed submission of a draft SHALL become its next version when `statement_id` and `expected_revision` are sent; the revision SHALL rise by one and the older versions SHALL stay readable. A changed submission that matches a saved draft without both arguments SHALL be `conflict` with `details.reason: "statement_exists"`, its id and its current revision. `expected_revision` without `statement_id` SHALL be `invalid_argument`.

#### Scenario: Missing page added
- **WHEN** a draft without page 2 is previewed and saved with all pages, its `statement_id` and its revision 1
- **THEN** the statement has version 2, revision 2 and the state `open`, and `get` with the id of version 1 returns the old entries with their ids

#### Scenario: Draft not named
- **WHEN** a changed submission of a draft is saved without `statement_id`
- **THEN** the answer is `conflict` with the reason `statement_exists`, the id and the current revision, and the draft is unchanged

#### Scenario: Only one of the two
- **WHEN** a changed draft is saved with its `statement_id` and no `expected_revision`, and then with a revision and no `statement_id`
- **THEN** the first answer is `conflict` with the reason `statement_exists` and the current revision, the second `invalid_argument` with `statement_id`, and nothing is stored

#### Scenario: Stale revision of a draft
- **WHEN** a draft is saved with `expected_revision: 1` after it reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2`, and nothing is stored

### Requirement: New identity of a draft
The next version of a draft MAY have another statement date, bank reference or set of cards. Another account SHALL be `invalid_argument`. The identity of another saved statement SHALL be `conflict` with `details.reason: "statement_exists"` and the id of the other.

#### Scenario: Corrected date
- **WHEN** a draft is saved with its id, its revision and another statement date
- **THEN** it keeps its `statement_id`, and `list` shows the new date

#### Scenario: Identity of another statement
- **WHEN** a draft is previewed or saved with the date, cards and reference of another statement
- **THEN** the answer is `conflict` with the reason `statement_exists` and the id of the other, and both are unchanged

### Requirement: Open statement is not replaced
A `save` SHALL never replace an open statement by a changed submission: `preview` SHALL answer `save_as: null`, no token for a save, and the statement, and `save` SHALL be `conflict` with `details.reason: "statement_open"` and its id. The answer SHALL name both ways, to stage the changed statement or to delete the saved one.

#### Scenario: Corrected amount of an open statement
- **WHEN** an open statement is saved again with another amount, also with its id and its current revision
- **THEN** the answer is `conflict` with the reason `statement_open`, and the version, its entries and their ids are unchanged

### Requirement: Overlapping statements
Two statements of an owner SHALL overlap when they share a card, or are of one account and one of them has a section for the account itself, and have the same statement date or periods with a common day. `preview`, `list` and `get` SHALL show the overlaps, and an overlap SHALL NOT prevent a save. `automatic_actions` SHALL be `{ allowed, blocked_by }`: not allowed while the statement is a draft or has an overlap that the owner has not confirmed, with `draft`, `overlap` or both in `blocked_by`.

#### Scenario: Common days
- **WHEN** a statement of card A for 1 to 31 December and one of card A for 31 December to 30 January are saved
- **THEN** both show the other in `overlaps`, and their `automatic_actions` is not allowed, blocked by `overlap`

#### Scenario: Other cards
- **WHEN** two statements of one account and one period have different cards and no section for the account itself
- **THEN** neither shows an overlap

#### Scenario: Overlap ends
- **WHEN** one of two overlapping open statements is deleted
- **THEN** the other has no overlap and its automatic actions are allowed

### Requirement: Finding a saved statement again
`list` SHALL return the owner's statements in the order they were saved, all or those of one account, and `get` one statement with its current version, or the version that `version_id` names. Both SHALL be paged with `limit` and `cursor`, and SHALL return the same after a restart. A `version_id` of another statement SHALL be `not_found`.

#### Scenario: Restart
- **WHEN** a draft and an open statement are saved and the server is restarted on the same data
- **THEN** `list` and `get` return both as before, with the same ids, dates, pages, descriptions, amounts and checks

#### Scenario: Many entries
- **WHEN** a statement has more entries than `limit`
- **THEN** `get` returns them in the order of the statement over several pages, each entry once

#### Scenario: Cursor of another version
- **WHEN** `get` has a cursor that was given for another version
- **THEN** the answer is `invalid_argument`

### Requirement: Contents of a saved statement
`get` SHALL return what was sent: the period with its basis, the currency, the page count and the pages, all balances in `checks`, and for each entry its `entry_id`, section, card, page, dates, time, description, direction, billed amount, original amount with its currency, and `informational: true` for such an entry. It SHALL also return the problems and warnings of that version and the list of all versions.

#### Scenario: Entry in another currency
- **WHEN** an entry with both dates, a time and an original amount of 10.00 USD is saved
- **THEN** `get` returns all of them as they were sent, with the page and an `entry_id`

#### Scenario: Date without a year in a draft
- **WHEN** a draft has an entry with the posting date `12-31`
- **THEN** `get` returns `12-31`, and no year is added

### Requirement: Deleting a statement
`delete` SHALL need two calls. The first, with `statement_id` only, SHALL change nothing and answer what would be deleted, the current revision, a `confirm_token`, and the warnings that backups may still hold the statement and that a later import of it is not recognised as a repeat. The second, with `confirm_token`, `expected_revision` and `idempotency_key`, SHALL delete the statement with all its versions, sections and entries.

#### Scenario: First call
- **WHEN** `delete` is called with a `statement_id` only
- **THEN** the answer has the numbers of versions and entries, both warnings and a `confirm_token`, and the statement is still there

#### Scenario: Confirmed
- **WHEN** the second call has the token, the revision and a key
- **THEN** `get` answers `not_found`, no table of statements has a row of it, and without links the figures and transactions are as before

#### Scenario: Statement changed in between
- **WHEN** a draft gets a new version between the two calls
- **THEN** the second call is `conflict` with `details.current_revision`, and the statement is kept

### Requirement: Confirming a deletion
With the current revision, a `confirm_token` that is not the one of this statement, its revision and its links SHALL be `conflict` with `details.reason: "stale_token"`. `confirm_token`, `expected_revision` and `idempotency_key` SHALL come together, else the answer is `invalid_argument`. Nothing SHALL be deleted in either case.

#### Scenario: Wrong token
- **WHEN** the second call has the current revision and a token that the first call did not give for this statement
- **THEN** the answer is `conflict` with the reason `stale_token`, and the statement is kept

#### Scenario: Incomplete confirmation
- **WHEN** `delete` has one or two of `confirm_token`, `expected_revision` and `idempotency_key`
- **THEN** the answer is `invalid_argument` with the missing field, and the statement is kept

#### Scenario: Linked in between
- **WHEN** an entry is linked between the two calls
- **THEN** the second call is `conflict` with the reason `stale_token`, and the statement and the link are kept

### Requirement: After a deletion
A deletion SHALL change no figure, and of transactions only the links, history and revision of linked ones, the ids of the bill in an investigation, and the deferrals of the bill, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement with a link that was made by the agent, and without an addition, is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted

#### Scenario: Bill with a deferral
- **WHEN** a statement that deferred a payment to the next bill is deleted
- **THEN** the payment has no deferral of it, its revision and every total are as before, and it is not `deferred_here` on the next bill

### Requirement: Saved statements do not change spending
Saving, correcting and deleting a statement SHALL NOT add or change a transaction, a balance, a figure, a category or a comment, but for what "Transactions of a deleted statement" says of linked ones. A list or figure of transactions SHALL depend on a statement only through a link, a settlement or an addition from it.

#### Scenario: Figures after a save
- **WHEN** a statement with purchases that the ledger does not have is saved, compared and then deleted without a link
- **THEN** `list_transactions`, `analyze_transactions` and `ledger_status` answer the same before, between and after

### Requirement: Private texts of a statement
A description or a bank reference that holds a full card number, as defined for standalone records, the start of a PDF, or a recognisable credential (a private key block, a bearer token, or a word such as password, PIN, CVV, OTP, token or API key followed by `:` or `=` and a value) SHALL be refused with `invalid_argument`, with the path of the field and without the text. Nothing of a statement SHALL be written to a log of the server.

#### Scenario: Card number in a description
- **WHEN** an entry has the description `Payment 4111 1111 1111 1111`
- **THEN** `preview` and `save` answer `invalid_argument` with the path of the description, without the number, and nothing is stored or logged

#### Scenario: File in a text
- **WHEN** a description starts with `%PDF-` or its Base64 form
- **THEN** the answer is `invalid_argument` and nothing is stored

#### Scenario: Credential in a reference
- **WHEN** the bank reference is `password: hunter2`
- **THEN** the answer is `invalid_argument` without the text

#### Scenario: Merchant with such a word
- **WHEN** a description is `TOKEN COFFEE BANGKOK`
- **THEN** it is accepted

### Requirement: Statements are private to their owner
A statement, a version, an account or a card that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody. Statements of another owner SHALL NOT appear in a list, an overlap or a token.

#### Scenario: Statement of another owner
- **WHEN** owner B calls `get`, `delete` or `save` with the id of a statement of owner A
- **THEN** the answer is `not_found`, as for an id that nobody has, and the statement is unchanged

#### Scenario: Same bill, two owners
- **WHEN** two owners save statements with the same date, reference and entries
- **THEN** each has one of their own, without an overlap

### Requirement: Size of a request
The composed server SHALL accept JSON requests of up to 1 MB, so that every statement within the limits can be sent. The standalone messenger server SHALL keep its limit of 100 KB.

#### Scenario: Long statement
- **WHEN** a statement with 500 entries and a body above 100 KB is previewed over HTTP on the composed server
- **THEN** the answer is that of the tool

#### Scenario: Messenger server
- **WHEN** a body above 100 KB is sent to the standalone messenger server
- **THEN** it is refused with status 413

### Requirement: Retry keys of statement writes
A `save`, a `stage`, a `discard`, a `confirm_overlap`, a `link`, an `unlink`, an `investigate`, a `resolve`, a `close`, a `defer`, an `undefer`, a confirming `activate` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

#### Scenario: Retried save
- **WHEN** a `save` is sent twice with the same `idempotency_key` and arguments, and the statement got a new version in between
- **THEN** both answers are identical, and the second call stores nothing

#### Scenario: Key with other content
- **WHEN** a `save` reuses an `idempotency_key` with another entry
- **THEN** the answer is `conflict`, and nothing is stored

#### Scenario: Retried deletion
- **WHEN** a confirming `delete` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical

#### Scenario: Retried link
- **WHEN** a `link` is sent twice with the same `idempotency_key` and arguments, and the pair was unlinked in between
- **THEN** both answers are identical, the second call fetches nothing, and the pair stays unlinked

#### Scenario: Retried switch
- **WHEN** a confirming `activate` is sent twice with the same `idempotency_key` and arguments, and a moved link was taken back in between
- **THEN** both answers are identical, the second call fetches nothing, and the link stays taken back

#### Scenario: Retried closing
- **WHEN** a `close` is sent twice with the same `idempotency_key` and arguments, and the statement was opened again in between
- **THEN** both answers are identical, the second call fetches nothing, and the statement stays `open`

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `stage`, `discard`, `confirm_overlap`, `link`, `unlink`, `investigate`, `resolve`, `close`, `defer`, `undefer`, the confirming call of `activate`, automatic or not, and both calls of `delete` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list`, `get` and the first call of `activate` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

#### Scenario: Replacement with the guard off
- **WHEN** a ledger with a staged version, a confirmed overlap and a reference is opened with the guard `off`
- **THEN** `stage`, `discard`, `confirm_overlap` and a confirming `activate`, automatic or not, are refused with `writes_disabled` and change nothing, and `preview`, `compare`, `list`, `get` and the first call of `activate` show the staged version, the confirmation and the reference as before

### Requirement: Comparing a statement
`reconcile_transactions` `compare` SHALL compare the current version of a saved statement of the owner, draft or open, with the ledger. It SHALL first fetch new messages of the source of the statement's account, as `list_transactions` does, and answer from what is stored when the fetch fails. It SHALL store nothing but what the fetch brings: no transaction, link, statement, revision, category, comment or figure changes because of a comparison.

#### Scenario: First comparison
- **WHEN** an owner compares a statement of a LINE account while LINE has a new alert that a template reads
- **THEN** the alert is stored as a transaction and takes part in the comparison

#### Scenario: Facts stay
- **WHEN** a statement is compared twice and no new message came
- **THEN** both answers have the same results, counts and token, and the transactions, figures, statements and revisions are as before

#### Scenario: Unknown statement
- **WHEN** `compare` has a `statement_id` that the owner does not have
- **THEN** the answer is `not_found` and nothing is fetched

#### Scenario: Not set up
- **WHEN** an owner without a source calls `compare`
- **THEN** the answer is `setup_required`

### Requirement: Results of a comparison
Every entry of the version SHALL have exactly one result of `matched`, `settlement_difference`, `description_difference`, `amount_difference`, `ambiguous`, `statement_only` and `prior_decision`. Every transaction in scope that no entry names SHALL have a result of its own, `ledger_only` or `prior_decision`.

#### Scenario: One of each
- **WHEN** a statement has an entry with one equal alert, one without any transaction and one with two equal alerts, and the card has one more transaction in the period
- **THEN** the results are `matched`, `statement_only`, `ambiguous` with the reason `several_candidates` and both transaction ids, and `ledger_only`

### Requirement: Evidence of a result
Each result SHALL have the entry with its id, the transactions with their ids and revisions, at most ten and their total number, the messages that block it, at most five and their total number, and reasons. An `ambiguous` result SHALL always have a reason. `counts` SHALL give the number of each result over all pages.

#### Scenario: Long list of candidates
- **WHEN** an entry has more than ten candidates
- **THEN** ten are shown and `transactions_total` gives their number

### Requirement: Raw text in a comparison
A transaction of a comparison SHALL have the text of its bank message only with `include_raw_text`. A message that blocks an action SHALL always be shown with its text. Both SHALL be at most 500 characters.

#### Scenario: Without the option
- **WHEN** `compare` is called without `include_raw_text`
- **THEN** no transaction has a `raw_text`, and with it each transaction of a bank message has one

### Requirement: Scope of a comparison
Only transactions of the source of the statement's account SHALL be compared. A transaction of the section's card SHALL count as its own; for a section without a card, one of the account without a card. A transaction that belongs to no record, and one of the account where exactly one side has a card, SHALL be a candidate only, with the reason `unassigned` or `card_unclear`, and never be a pair. A transaction of another account or another card SHALL be neither.

#### Scenario: Transfer on another account
- **WHEN** a bill has a payment of 5,000.00 and the ledger has a transfer of 5,000.00 of the same day on the owner's savings account
- **THEN** the entry does not name the transfer, whatever its direction

#### Scenario: Two cards
- **WHEN** a statement has sections for two cards, and both have an entry and an alert of the same day and amount
- **THEN** each entry is matched with the alert of its own card

#### Scenario: Unassigned alert
- **WHEN** an alert of the same chat with an identifier of no record has the day and amount of an entry
- **THEN** the entry is `ambiguous` with the reason `unassigned`

#### Scenario: Alert without a card
- **WHEN** an alert of the account names no card and has the day and amount of an entry of a card section
- **THEN** the entry is `ambiguous` with the reason `card_unclear`

### Requirement: Candidates of an entry
Candidates SHALL be searched from 5 days before to 5 days after a printed purchase date, and from 45 days before to 5 days after the posting date when no purchase date is printed, also outside the period of the statement. A transaction of the same direction in these days SHALL be a candidate when it has the original currency and amount of the entry, whatever its merchant. An entry with a candidate SHALL NOT be `statement_only`.

#### Scenario: Purchase before the period
- **WHEN** an entry posted on the first day of the period has a purchase date three days earlier, and the ledger has its alert of that day
- **THEN** the entry is `matched` with that alert

#### Scenario: Four days apart
- **WHEN** the only transaction with the amount of an entry is four days from its purchase date
- **THEN** the entry is `ambiguous` with the reason `date_differs`, also when the merchant is another

#### Scenario: Only a posting date
- **WHEN** an entry has a posting date only and the only transaction with its amount is 12 days earlier
- **THEN** the entry is `ambiguous` with the reason `date_differs`

#### Scenario: Incomplete date
- **WHEN** an entry of a draft has a day without a year and no other date
- **THEN** it is `ambiguous` with the reason `date_incomplete`

### Requirement: Transactions that are taken
A transaction that is linked to an entry of the version, or in a pair that is `matched` or `settlement_difference`, SHALL be no candidate of another entry, unless its pairing with that entry was rejected. One of an `ambiguous` result or of a `description_difference` SHALL stay a candidate of every entry it fits.

#### Scenario: One alert missing
- **WHEN** a bill has the same coffee on 10 and on 12 January, and the ledger has only the alert of 10 January
- **THEN** the first entry is `matched` and the second is `statement_only`

### Requirement: Kinds of transactions that are compared
Transactions of bank messages and added ones SHALL be compared alike, and hidden and marked transactions and those linked elsewhere SHALL be candidates too, within the limits of "Transactions that another decision holds" and "Hidden purchase that was added from a statement".

#### Scenario: Payment that the owner added
- **WHEN** the ledger has a payment that was added by hand with the card, day, amount and merchant of an entry
- **THEN** the entry is `matched` with it

### Requirement: Amounts that are not equal
But for "Transactions that another decision holds" and "Hidden purchase that was added from a statement", a transaction with another amount in the same currency SHALL be a candidate when its merchant agrees and it is within the days of a pair, or when its amount is within 10 % of that of the entry. It SHALL never be a certain pair. The days for the 10 % SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Other amount
- **WHEN** the only transaction near an entry has its day, card and merchant, and another amount in the same currency, and no other entry fits it
- **THEN** the entry is `amount_difference` and names it

#### Scenario: Near amount without a merchant
- **WHEN** the bill prints 3,495.00 THB only, and an alert of that day over 3,485.00 THB names no merchant
- **THEN** the entry is `ambiguous` with the reasons `amount_differs` and `merchant_missing`

### Requirement: Amounts that cannot be compared
But for "Transactions that another decision holds" and "Hidden purchase that was added from a statement", a transaction in another currency than the original one of the entry SHALL be a candidate when its merchant agrees, when it has no value in the base currency, or when that value is within 10 % of the billed amount. It SHALL never be a certain pair. The days SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Estimated baht
- **WHEN** a bill prints 100.00 USD billed as 3,495.00 THB, and the alert of that day and merchant is 3,485.00 THB
- **THEN** the entry is `ambiguous` with the reason `currency_differs` and names the alert

#### Scenario: Foreign alert without a value
- **WHEN** an alert in another currency has no base amount yet and another merchant text than an entry of that day
- **THEN** the entry is not `statement_only`

### Requirement: Certain pairs
An entry and a transaction SHALL be a certain pair, `matched` or `settlement_difference`, only when direction, original currency and original amount are equal, the merchant agrees, the days are at most one apart (with a posting date only: the transaction is from 5 days before to 1 after it), and neither could belong to another entry or transaction.

#### Scenario: Other direction
- **WHEN** a purchase entry and the only transaction with its day, merchant and amount have opposite directions
- **THEN** the entry is `statement_only` and does not name the transaction

#### Scenario: One day apart
- **WHEN** the alert of a purchase at 23:50 is dated the day before the printed purchase date, with the same merchant and amount, and nothing else fits
- **THEN** the entry is `matched`

### Requirement: Several possible pairs
When several entries or transactions could belong together, a pair SHALL be certain only when times at most 15 minutes apart, or the equal purchase day where one side has no time, give every one of them exactly one partner. Order SHALL never decide. An entry that another transaction without a merchant, without an account or with an unclear card fits as well SHALL be `ambiguous`, and so SHALL one whose transaction could be of another section.

#### Scenario: Same price on two days
- **WHEN** a bill has the same coffee on 10 and on 11 January, and the ledger has one alert for each day
- **THEN** both are `matched`, each with the alert of its day, with the reason `same_day`

#### Scenario: Two equal purchases of one day
- **WHEN** a bill has two equal entries of one day, and the ledger has two equal alerts of that day
- **THEN** both entries are `ambiguous` with `several_candidates` and name both alerts

#### Scenario: One alert for two entries
- **WHEN** a bill has two equal entries of one day and the ledger has one such alert
- **THEN** both entries are `ambiguous`, and neither is `statement_only`

#### Scenario: Unassigned rival
- **WHEN** an entry has one alert of its card that fits, and an unassigned alert of the same day and amount without a merchant
- **THEN** the entry is `ambiguous` and names both

#### Scenario: Alert that could be of a card
- **WHEN** a statement has a section for the account itself and one for a card, both have an equal entry of one day, and the only alert names no card
- **THEN** both entries are `ambiguous`, and no action is allowed for them

#### Scenario: Rival of an alert without a merchant
- **WHEN** an alert of the card and an unassigned one have the day and amount of an entry, and neither names a merchant
- **THEN** the entry is `ambiguous` and names both

#### Scenario: Other order
- **WHEN** the same entries and transactions are compared in another order
- **THEN** every entry has the same result

### Requirement: Merchants of a pair
Merchants SHALL agree when the owner's merchants give both texts the same merchant, or when the texts share a significant word. A pair that is certain but for its merchant SHALL be `description_difference`, with the reason `merchant_differs`, or `merchant_missing` when the alert names none. It SHALL still be a candidate for every other entry it fits.

#### Scenario: Shorter name
- **WHEN** the bill prints `STARBUCKS SILOM BANGKOK` and the alert `Starbucks Coffee`
- **THEN** the entry is `matched`

#### Scenario: Merchant of the owner
- **WHEN** the owner has a merchant whose patterns cover both `GRAB*A-123` and `GrabTaxi`
- **THEN** the merchants agree

#### Scenario: Alert without a merchant
- **WHEN** the only alert with the day and amount of an entry names no merchant
- **THEN** the entry is `description_difference` with the reason `merchant_missing`

#### Scenario: Transaction of a doubtful pair
- **WHEN** the transaction of a `description_difference` also has the amount of another entry two days later
- **THEN** the other entry is not `statement_only`

### Requirement: Settled amounts
For a certain pair whose value in the base currency is not the billed amount, the result SHALL be `settlement_difference`, with the reason `settlement_differs`, or `not_valued` without a value. Every single paired or linked transaction SHALL come with the billed amount, its base amount and the difference, base less billed. The base amount SHALL be the one that the row shows, and a comparison SHALL change none.

#### Scenario: Purchase abroad
- **WHEN** an entry of 10.00 USD is billed as 350.00 THB and its alert of 10.00 USD is valued at 345.00 THB
- **THEN** the entry is `settlement_difference` with the difference `-5.00`, and the transaction keeps 345.00

#### Scenario: Linked and settled
- **WHEN** this pair is linked, compared, settled and compared again
- **THEN** the linked entry has the difference `-5.00` before the settlement and `0.00` after it

### Requirement: Prior decisions
When every candidate of an entry is hidden, marked as a duplicate, linked elsewhere or rejected for it, the entry SHALL be `prior_decision` with the reasons `hidden`, `marked_duplicate`, `linked_elsewhere` and `pairing_rejected`. `linked_elsewhere` SHALL mean a link to any entry that is not of the compared version. A transaction marked as a duplicate SHALL be left out when it adds nothing to the one it duplicates, which an adopted original of one of them SHALL NOT change.

#### Scenario: Hidden addition
- **WHEN** the only transaction that fits an entry was added by hand and hidden
- **THEN** the entry is `prior_decision` with the reason `hidden`, and no addition is allowed

#### Scenario: Marked duplicate
- **WHEN** an entry fits two transactions and one is marked as a duplicate of the other
- **THEN** the entry is `matched` with the other one

#### Scenario: Copy of an alert that another entry has
- **WHEN** a marked duplicate repeats the money of a transaction already paired with or linked to another entry
- **THEN** it is no candidate, so a second purchase without an alert is `statement_only`, unless its own pairing was rejected

#### Scenario: Linked to another statement
- **WHEN** the only transaction that fits an entry is linked to an entry of another statement
- **THEN** the entry is `prior_decision` with the reason `linked_elsewhere`, and no addition is allowed

#### Scenario: Copy of an adopted alert
- **WHEN** of two purchases of 100.00 USD on one bill the first has an alert of 3,485.00 THB with a marked copy, its original is adopted, and the second has no alert
- **THEN** the second is `statement_only`, and `add` is not blocked by the copy

#### Scenario: Hidden alert
- **WHEN** the only transaction that fits an entry is a hidden alert of a bank message
- **THEN** the entry is `prior_decision` with the reason `hidden`, the alert is no `ledger_only`, and an automatic addition of the entry is not allowed

### Requirement: Links and rejected pairings of a statement
An entry with a link SHALL be `prior_decision` with the reason `linked`, whatever the facts, followed by `evidence_changed`, `correction_pending`, `possible_double` and `under_investigation` when they hold for the transaction, and have `link` with id and revision. A rejected pairing SHALL never be proposed again, and its transaction SHALL stay a candidate of the entry whatever its facts, so that the entry is not added by itself. Deleting a statement SHALL delete its links and rejected pairings.

#### Scenario: Linked before
- **WHEN** an entry is linked to a transaction with another amount and another day
- **THEN** the entry is `prior_decision` with the reason `linked` and names it, and no other entry does

#### Scenario: Rejected before
- **WHEN** the owner rejected the pairing of an entry with the only transaction that fits it
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`

#### Scenario: Rejected pairing of another day
- **WHEN** the owner rejected the pairing of an entry with a transaction ten days later, and nothing else fits the entry
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Rejected for one, linked to the other
- **WHEN** of two equal entries the pairing of the first with a transaction was rejected, and the second is linked to it
- **THEN** both are `prior_decision`, the first with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Statement deleted
- **WHEN** a statement with links and rejected pairings is deleted
- **THEN** none of them is left, and the facts of the transactions are unchanged

### Requirement: Transactions without an entry
A transaction of the statement's sections with a day in the period that no entry names, also one that is unassigned or whose card is unclear, SHALL be `ledger_only`, or `prior_decision` when it is hidden, marked as a duplicate or linked elsewhere. A late alert of a transaction that is linked to the statement SHALL be there on any day. Without a period the days from the earliest to the latest day of an entry SHALL count.

#### Scenario: Card that the bill does not have
- **WHEN** the statement has only sections of cards, and the account has another card
- **THEN** the transactions of that card are in no result

### Requirement: Reasons of a transaction without an entry
A `ledger_only` transaction SHALL have the reasons `unassigned`, `card_unclear`, `authorization_hold` and `correction_pending` where they apply, `possible_double` for a late alert, `near_cutoff` when its day is on or after the fifth day before the last day of the period, and `under_investigation`, also as `prior_decision`, while its investigation is open.

#### Scenario: Unassigned alert without an entry
- **WHEN** an unassigned alert of the chat in the middle of the period fits no entry
- **THEN** it is `ledger_only` with the reason `unassigned`

#### Scenario: Last days of the period
- **WHEN** the period ends on 25 December and the card has an alert of 24 December that no entry names
- **THEN** it is `ledger_only` with the reason `near_cutoff`

#### Scenario: Investigated alert
- **WHEN** the owner has an alert investigated that no entry names
- **THEN** it is `ledger_only` with the reason `under_investigation` last

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `settle` and `investigate` as "Settling action of a comparison" and "Offer of an investigation" say, or `null`. `allowed` SHALL be true only for an action without a block. Without the owner, `link`, `investigate`, `adjust_transactions` (`settle`) and `add_transactions` (`add`) SHALL carry out an allowed one, but for the day in "Entry without a purchase day".

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, or `prior_decision` without a link
- **THEN** its action is `null` and not allowed

#### Scenario: Under investigation
- **WHEN** an entry or a transaction that it names is under investigation
- **THEN** its action is `null`, not allowed, with `blocked_by: []`

### Requirement: Blocked for the whole statement
No action SHALL be allowed for a draft (`draft`), a statement with an overlap that the owner has not confirmed (`overlap`), a source whose last fetch failed (`refresh_failed`), and a chat that was never caught up or not up to today or the last day of the search (`not_caught_up`). `automatic_actions` SHALL name these codes.

#### Scenario: Overlap
- **WHEN** an open statement overlaps with another one and an entry has an equal alert
- **THEN** the entry is `matched`, and no action of the statement is allowed, blocked by `overlap`

#### Scenario: Failed fetch
- **WHEN** the fetch of the chat fails
- **THEN** the comparison is answered from the ledger with the error of the source, and no action is allowed, blocked by `refresh_failed`

#### Scenario: Not up to date
- **WHEN** the last successful catch-up of the chat was before the last day of the search and before today
- **THEN** no action is allowed, blocked by `not_caught_up`

#### Scenario: Standalone account
- **WHEN** a statement of a standalone account is compared
- **THEN** nothing is fetched, and no code about messages, a fetch or an unknown card appears

### Requirement: Messages that block an action
A message of the source from the days of the search that could not be read SHALL block every action of an entry, as `failed_read` or `deferred_read`; so SHALL days with messages that the last refresh did not reach, as `unread_messages`. A failed or deferred message of a paired or linked transaction SHALL block its `link`, `settle` or `investigate`, whenever it was sent. The entry SHALL show these messages with their text, shortened as every raw text.

#### Scenario: Template fails on a message
- **WHEN** a template timed out on a message two days before an entry without a candidate
- **THEN** `add` is not allowed, blocked by `failed_read`, and the entry shows the message

#### Scenario: Reading put off
- **WHEN** a message of the days of the search is still to be read again after a template changed, and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `deferred_read`

#### Scenario: Reading of the pair's own alert is due again
- **WHEN** an entry is matched with a transaction whose message failed when it was read again
- **THEN** `link` is not allowed, blocked by `failed_read`

### Requirement: Plausible messages without a transaction
A message of the days of the search that no template reads SHALL block an addition, as `unparsed_message`, when it states the billed or the original amount of the entry or holds a significant word of its description. The entry SHALL show it.

#### Scenario: Message that no template reads
- **WHEN** an entry of 120.00 has no candidate, and a message of that day says "ใช้จ่าย 120.00 บาท" and no template reads it
- **THEN** the entry is `statement_only`, and `add` is not allowed, blocked by `unparsed_message`

#### Scenario: Other message
- **WHEN** the only unread message of these days is an advertisement with neither the amount nor a word of the description
- **THEN** `add` is allowed

### Requirement: Doubtful transactions are never paired
A transaction whose message shows an authorization hold, and one with a proposed correction that is not decided, SHALL be a candidate with the reason `authorization_hold` or `correction_pending`, and never a certain pair. A transaction with a proposed correction SHALL be a candidate by the proposed facts as well as by the stored ones.

#### Scenario: Hold
- **WHEN** the only alert that fits an entry says "Authorization hold"
- **THEN** the entry is `ambiguous` with the reason `authorization_hold`, and no action is allowed

#### Scenario: Correction not decided
- **WHEN** the only transaction that fits an entry has a proposed correction
- **THEN** the entry is `ambiguous` with the reason `correction_pending`

#### Scenario: Proposed amount
- **WHEN** a transaction of 100.00 without a merchant has a proposed correction to 500.00, and an entry of that day is 500.00
- **THEN** the entry is `ambiguous` with the reason `correction_pending`, and no addition is allowed

### Requirement: Uncertain boundary or card of an addition
An addition SHALL be blocked by `outside_period` when the posting day of the entry, or its purchase day without one, is outside the period or the period is not known, and by `card_unidentified` when the card of the section, or the account of a section without a card, is of a chat and has no identifier.

#### Scenario: Posting outside the period
- **WHEN** an entry without a candidate was posted two days before the period
- **THEN** `add` is not allowed, blocked by `outside_period`

#### Scenario: Card without an identifier
- **WHEN** the section's card of a LINE account has no identifier and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `card_unidentified`

### Requirement: Uncertain boundary of a link
A link SHALL be blocked by `near_cutoff` when the day of the transaction is not the printed purchase day of the entry and one of these holds: it is outside the period, it is on or after the fifth day before the last day of the period, or the period is not known.

#### Scenario: Alert of the last day
- **WHEN** the period ends on 25 December, an entry has the purchase date 24 December, and its pair is an alert of 25 December
- **THEN** the entry is `matched`, and `link` is not allowed, blocked by `near_cutoff`

### Requirement: Gaps of a comparison
The answer SHALL list in `gaps` each code of evidence, a card or the boundary whose condition holds for an entry, whatever the result of the entry, those about a linked transaction itself only while `settle` or `investigate` is offered, once for each card where it is about one, with the number of messages or the time since when messages are unread, and SHALL give the days that were searched in `scope`.

#### Scenario: Unread messages
- **WHEN** the refresh stopped before it had read all messages, and the oldest one left is from before the end of the days of the search
- **THEN** `gaps` has `unread_messages` with the time of the oldest one that was not read

### Requirement: Messages that a refresh did not read
A refresh SHALL store for each LINE source from when on messages were not read, when it stopped after repeated failures or could not load the templates of the source, and SHALL clear it when it read all. No answer of another tool SHALL change by it.

#### Scenario: Stopped after failures
- **WHEN** a refresh stops after repeated failed reads with messages left
- **THEN** the time of the oldest message left is stored, and it is cleared by a later refresh that reads all

#### Scenario: Templates cannot be loaded
- **WHEN** the templates of a source cannot be loaded
- **THEN** all its messages count as not read from the beginning

### Requirement: Arithmetic of the linked transactions
The answer SHALL have the arithmetic of the bill in `extracted`, as `get` shows it, and apart from it in `linked` the same formula over the base amounts that the rows of the linked transactions show, with the numbers of entries, of linked entries and of linked transactions without a value. A proposed pair SHALL NOT count as linked. Informational entries and their references SHALL count in none of these sums and numbers.

#### Scenario: Nothing linked
- **WHEN** a statement with matched entries and no link is compared
- **THEN** `extracted` has the difference 0.00, and `linked` has debits and credits of 0.00 and 0 linked entries

#### Scenario: One entry linked
- **WHEN** an entry of 50.00 is linked to a transaction with the base amount 50.00
- **THEN** `linked` has debits of 50.00 in that section and one linked entry

#### Scenario: Settled purchases
- **WHEN** every entry of a complete bill is linked and every purchase shows its billed amount after settlements
- **THEN** `linked` has the difference 0.00 in every section and for the whole

### Requirement: Comparison token
`compare` SHALL answer a `comparison_token` that covers the statement with its revision and version, the overlapping statements with theirs and whether each overlap is confirmed, the scope, the gaps, every result with all its candidates and their revisions, the links with theirs, the messages that block, the arithmetic and the closure. It SHALL differ as soon as one of these does.

#### Scenario: New alert
- **WHEN** an alert that fits an entry is stored after a comparison
- **THEN** the next comparison has another token

#### Scenario: Changed coverage
- **WHEN** a statement that overlaps is saved, or a draft gets its next version
- **THEN** the next comparison has another token

#### Scenario: Linked entry
- **WHEN** an entry is linked or unlinked after a comparison
- **THEN** the next comparison has another token

#### Scenario: Deferred payment
- **WHEN** a payment is deferred, or a deferral ends, after a comparison
- **THEN** the next comparison has another token

### Requirement: Token of an unchanged comparison
The `comparison_token` SHALL stay the same while nothing that it covers changes, also after a restart and after a change of a category, a tag or a comment.

#### Scenario: Only a comment
- **WHEN** a transaction of the comparison gets a comment, a tag and a category
- **THEN** the token stays the same

### Requirement: Pages of a comparison
`compare` SHALL be paged with `limit`, 1 to 200 and 50 by default, and `cursor`: first the entries in the order of the statement, then the transactions without an entry in the order they were stored. All pages SHALL come from one state: a following page SHALL fetch nothing, and SHALL be `conflict` with the reason `stale_comparison` when the comparison would be another one by now. Every page SHALL have the same token and counts.

#### Scenario: Several pages
- **WHEN** a comparison has more results than `limit`
- **THEN** the pages together have each result once, and pairs do not depend on the page

#### Scenario: Changed between two pages
- **WHEN** a transaction of the comparison is hidden between two pages
- **THEN** the next page is `conflict` with the reason `stale_comparison`

#### Scenario: Cursor of another statement
- **WHEN** `compare` has a cursor of another statement or of another list
- **THEN** the answer is `invalid_argument`

### Requirement: Comparisons are private to their owner
A comparison SHALL read and show only records of its owner. A statement of another owner SHALL be `not_found`, like an unknown one. Nothing of a comparison SHALL be written to a log of the server.

#### Scenario: Two owners, same bill
- **WHEN** two owners have the same bill and only owner A has the alerts
- **THEN** the comparison of owner B has no transaction, message or link of owner A, and `compare` with the statement of owner A is `not_found` for B

### Requirement: Linking entries of a statement
`reconcile_transactions` `link` SHALL tie entries of the current version of a saved statement to transactions of the owner. It SHALL take `statement_id`, `comparison_token`, `idempotency_key` and `links`, 1 to 500 pairs of `entry_id` and `transaction_id`, and store all pairs or none. An entry SHALL have at most one linked transaction, and a transaction at most one linked entry over all statements. A reference of an informational entry SHALL be no link of the transaction.

#### Scenario: Certain pairs
- **WHEN** a comparison gives two entries as `matched` with `link` allowed, and one call links both with its token
- **THEN** both transactions have a link, the next comparison has both entries as `prior_decision` with the reason `linked` and their `link`, and the number of transactions is as before

#### Scenario: Purchase on two bills
- **WHEN** a transaction is linked to an entry of one statement, and an entry of another statement that does not overlap is to be linked to it with the owner's confirmation
- **THEN** the answer is `conflict` with the reason `transaction_linked` and the id of the first statement, and the first link stays

#### Scenario: One pair does not fit
- **WHEN** one call has a certain pair and a pair with a transaction of another card
- **THEN** the answer is `conflict` with `wrong_account` for the second in `details.refused`, and neither is linked

### Requirement: Answer of a link
The answer of `link` SHALL have the `statement_id` and in `linked` each pair in the order of the call with both ids, `link_id`, the revisions of the link and of the transaction, `date`, `occurred_at`, `account_id` and `card_id` as they are after it. That of `unlink` SHALL have the same for its link.

#### Scenario: Two pairs
- **WHEN** one call links two pairs
- **THEN** `linked` has both in the order of the call, and the revisions and dates are those that `list_transactions` shows afterwards

### Requirement: Pairs that need the owner
Without `owner_confirmed` a pair SHALL be linked only when the comparison has for the entry the action `link`, allowed, and this transaction, else it is refused as `not_certain` with result, reasons and blocking codes. With `owner_confirmed: true` and a `reason` the owner SHALL be able to link a pair that is ambiguous, was rejected before, or differs in merchant, day or currency, and one that a gap of the evidence blocks.

#### Scenario: Ambiguous pair
- **WHEN** an entry has two equal alerts, and a pair with one of them is sent without `owner_confirmed`, and then with it and a reason
- **THEN** the first call is `conflict` with `not_certain` and stores nothing, and the second links the pair

#### Scenario: Alert in the billing currency
- **WHEN** an entry of 10.00 USD billed as 350.00 THB has one alert of 349.00 THB on that day, and the owner confirms the pair
- **THEN** it is linked, and the amount and the base amount of the transaction stay 349.00

#### Scenario: Other candidate than the certain one
- **WHEN** an entry is `matched` with one transaction and the pair names another one of the comparison without `owner_confirmed`
- **THEN** the answer is `conflict` with `not_certain`

### Requirement: Pairs that cannot be linked
A pair SHALL be refused, also when confirmed, with the first that holds: `under_investigation` (of either), `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs`, `amount_differs` (another original amount in the same currency), and `not_compared` (no item of the comparison names the transaction). The call SHALL be `conflict`, and `details.refused` SHALL have place, both ids and reason of each such pair.

#### Scenario: Other source and other account
- **WHEN** the owner confirms a pair with a transaction of another chat, and in another call one with a transaction of another account of the same chat
- **THEN** the reasons are `wrong_source` and `wrong_account`, and nothing is stored

#### Scenario: Other amount
- **WHEN** the owner confirms a pair whose original amounts are 3,495.00 THB and 3,485.00 THB
- **THEN** the answer is `conflict` with `amount_differs`, and nothing is stored

#### Scenario: Decided transactions
- **WHEN** confirmed pairs name a hidden addition, a transaction marked as a duplicate, and a checked one with a pending correction
- **THEN** the call is `conflict` with `hidden`, `marked_duplicate` and `correction_pending`, each at its place

### Requirement: Statements that cannot be linked
A `link` for a draft or for a statement with an overlap that the owner has not confirmed SHALL be `conflict` with `details.reason: "blocked"` and the codes in `details.blocked_by`, also for pairs that the owner confirmed.

#### Scenario: Overlap
- **WHEN** a statement overlaps another one, and a matched pair of it is sent with and without `owner_confirmed`
- **THEN** both answers are `conflict` with `blocked_by: ["overlap"]`, and nothing is stored

#### Scenario: Draft
- **WHEN** the owner confirms a pair of a draft
- **THEN** the answer is `conflict` with `blocked_by: ["draft"]`

### Requirement: Links need the current comparison
`link` SHALL fetch new messages as `compare` does, and compare again in the database transaction that writes. `link` and `unlink` with a token that is not that of this comparison SHALL be `conflict` with `details.reason: "stale_comparison"` and store nothing of the call but what the fetch brought.

#### Scenario: New alert
- **WHEN** LINE gets another alert that fits the entry after the comparison, and the pair is sent with its token
- **THEN** the answer is `conflict` with `stale_comparison`, the new alert is stored, and nothing is linked

#### Scenario: Changed transaction
- **WHEN** a transaction of a batch of two pairs changes after the comparison
- **THEN** the answer is `conflict` with `stale_comparison`, and neither pair is linked

#### Scenario: Failed fetch
- **WHEN** LINE cannot be reached at the time of the `link`, and could be at the time of the comparison
- **THEN** the answer is `conflict` with `stale_comparison`

### Requirement: Links are private to their owner
A statement, an entry, a transaction or a link that this owner does not have SHALL be `not_found` in `link` and `unlink`, alike whether it belongs to another owner or to nobody, with its place in `details.field` and without the sent id. An entry of another statement or of an earlier version SHALL be `not_found` too.

#### Scenario: Transaction of another owner
- **WHEN** owner B links an entry of their own statement to a transaction of owner A
- **THEN** the answer is `not_found` with `details.field: "links[0].transaction_id"`, as for an id that nobody has, and nothing is stored

#### Scenario: Link of another owner
- **WHEN** owner B sends the `link_id` of owner A in an `unlink` of their own statement
- **THEN** the answer is `not_found` with `details.field: "link_id"`, and the link stays

### Requirement: Invalid links
These SHALL be `invalid_argument` with the place in `details.field`, and store and fetch nothing: a missing argument of the action; `links` that is no list, empty or longer than 500; a pair with a missing or an unknown field; an entry or a transaction named by two pairs; `owner_confirmed: true` without a `reason` and a `reason` without it; a reason that is empty, above 500 characters or holds a full card number; and an `expected_revision` that is not an integer of at least 1.

#### Scenario: Confirmation without a reason
- **WHEN** the second pair has `owner_confirmed: true` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "links[1].reason"`

#### Scenario: One transaction twice
- **WHEN** two pairs name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "links[1].transaction_id"`

### Requirement: Reasons of links are private
The reason of a `link` or an `unlink` SHALL NOT be repeated in a refusal and SHALL NOT be written to a log of the server.

#### Scenario: Card number in a reason
- **WHEN** a pair of a `link`, or an `unlink`, has a reason with the number 4111 1111 1111 1111
- **THEN** the answer is `invalid_argument` with the place and without the number, and nothing is stored or logged

### Requirement: Purchase date of a link
A link to an entry with a complete printed purchase day SHALL lay that day over the date of the transaction. A printed time SHALL give the instant in the source's timezone; when only hours and minutes are printed and the shown instant is in that minute, it stays. Without a printed time the instant known for that day SHALL stay, and another day SHALL have none. An entry without a complete purchase day SHALL change no date, and the posting date SHALL never be used.

#### Scenario: Late alert
- **WHEN** an alert of 11 December 00:20 is linked to an entry with the purchase date 10 December and the time 23:55
- **THEN** its row has the date 10 December and the instant of 23:55 that day in the timezone of the source, and `overrides.purchase` has 11 December and the instant of 00:20

#### Scenario: Day only
- **WHEN** an alert of 11 December 00:20 is linked to an entry that prints 10 December without a time
- **THEN** its row has the date 10 December and `occurred_at: null`

#### Scenario: Same day without a time
- **WHEN** an alert of 10 December 14:32 is linked to an entry that prints 10 December without a time
- **THEN** its row keeps the date and the instant of 14:32

#### Scenario: Posting date only
- **WHEN** an alert of 10 December is linked to an entry with the posting date 12 December only
- **THEN** its row keeps its date and instant, and `overrides.purchase` is `null`

### Requirement: Shown date of a transaction
While a purchase date lies over a transaction, or else a corrected day, that day and its instant SHALL be the ones that its row shows and that the periods, the date order, the review start, the time buckets, the figures and the comparisons use. What the message or the addition says SHALL stay stored; rereads, corrections with their old values, the change log, the rate of a conversion and the balance cross-check SHALL use that, but for the value of a corrected amount and its log entry.

#### Scenario: Purchase of the month before
- **WHEN** an alert of 1 December is linked to an entry with the purchase date 30 November
- **THEN** the lists and figures of November have it, those of December do not, and its amount, base amount and rate are as before

#### Scenario: Change log
- **WHEN** a linked open transaction is read again with another merchant code
- **THEN** both sides of its `revised` entry have the date of the message

### Requirement: Account set by a link
A link SHALL give a transaction of a bank message that belongs to no account the card of the entry's section, or the statement's account for a section without a card. A transaction that has an account or a card SHALL keep it.

#### Scenario: Unassigned alert
- **WHEN** the owner confirms the pair of an entry in the section of card A and an alert whose identifier no record holds
- **THEN** its row has card A and the account of the card, `account_identifier` is unchanged, `overrides.assigned` is true, and the figures of card A include it

#### Scenario: Card not clear
- **WHEN** the owner confirms the pair of an entry of card A and a transaction of the account itself
- **THEN** it keeps the account and `card: null`

### Requirement: What a link keeps
A link and an unlink SHALL NOT add or remove a transaction, and SHALL NOT change its origin, amount, currency, direction, base amount, rate, merchant code, merchant, category, state, marks, tags or comment, but for the settlement that an unlink takes back or gives back, with the amount, currency, base amount and rate that the row then shows, and SHALL write nothing to the change log and the trace.

#### Scenario: Categorised purchase
- **WHEN** a checked transaction with a category, a tag and a comment is linked and unlinked
- **THEN** its row then differs from the first one only in the revision, which is higher by two

### Requirement: Taking a link back
`reconcile_transactions` `unlink` SHALL take `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason` and `idempotency_key`, all required. It SHALL give the transaction back the purchase date, direct account, evidence and settlement, or none, that it had before the link, and keep the pairing as rejected. It SHALL work for a statement that overlaps or has gaps in its evidence.

#### Scenario: Wrong match
- **WHEN** an unassigned alert was linked with another date, nothing else fits the entry, and the link is taken back
- **THEN** its row has the date, instant and missing account of before, and the entry is `prior_decision` with `pairing_rejected` and no action

#### Scenario: Another purchase fits
- **WHEN** a link is taken back and another transaction is the only other one that fits the entry
- **THEN** the entry is `matched` with that one, and `link` for the rejected one without `owner_confirmed` is `not_certain`

#### Scenario: Assigned by the owner before
- **WHEN** a transaction that the owner assigned to card A is linked and unlinked
- **THEN** it still belongs to card A

#### Scenario: Linked again
- **WHEN** the owner confirms a rejected pairing
- **THEN** it is linked under the same `link_id` with a revision higher by one than that of the unlink

#### Scenario: Settled purchase
- **WHEN** a purchase whose link set its day was settled, and the link is taken back
- **THEN** its row has the day, account, base amount and rate from before the link and `settlement: null`, and every total is as before the link

### Requirement: Stale links
An `unlink` whose link is not active any more or has another revision than `expected_revision` SHALL be `conflict` with `details.reason: "stale_link"`, `current_revision` and `active`, and change nothing.

#### Scenario: Retry after a new link
- **WHEN** a pair is linked, unlinked and linked again, and an `unlink` comes with the revision of the first link, a new key and the current token
- **THEN** the answer is `conflict` with `stale_link`, and the link stays

#### Scenario: Unlinked already
- **WHEN** an `unlink` comes for a link that was taken back, with the current token
- **THEN** the answer is `conflict` with `active: false`

### Requirement: New reads of a linked transaction
A new read of the message, an accepted correction and a late valuation SHALL change what they change on any other transaction, and SHALL leave a purchase date and a direct account that lie over it. An unlink or a revert after it SHALL show what the message says by then.

#### Scenario: Template change
- **WHEN** an open transaction is linked with the date 10 December over 11 December, and a template change makes its message read 12 December
- **THEN** its row still shows 10 December, `overrides.purchase.date` is 12 December, and after an unlink the row shows 12 December

#### Scenario: Accepted correction
- **WHEN** the owner accepts a correction of the date and the account identifier of a checked linked transaction
- **THEN** the date and account that the link set stay, and the correction shows the dates of the message on both sides

### Requirement: Changed evidence
Until an acceptance, a transaction with a link, or what one left, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than at the link or a confirmed settlement, or another day that is also outside the days of a pair of the entry, or has not the account or card of then by message or direct account, or its identifier is that of another record. One that was only assigned SHALL have it while its identifier is that of another record.

#### Scenario: Other amount
- **WHEN** the message of an unchecked linked transaction is read again with another amount
- **THEN** the row has `evidence_changed: true`, `needs_review: true` finds it whatever its date, and the entry has the reasons `linked` and `evidence_changed`

#### Scenario: Checked transaction
- **WHEN** the message of a checked linked transaction is read again with another amount
- **THEN** the row has a pending `correction` and `evidence_changed: false`, and after the owner accepts the correction `evidence_changed: true`

#### Scenario: Day that still fits
- **WHEN** the message of a transaction linked to an entry of 10 December is read again with 11 December
- **THEN** the row has `evidence_changed: false`

#### Scenario: Lost identifier
- **WHEN** the message of an unchecked linked transaction that had its card by its identifier is read again without one
- **THEN** the row has `evidence_changed: true`

#### Scenario: Statement deleted
- **WHEN** the statement of an unchecked linked transaction is deleted and its message is then read with another currency
- **THEN** the row has `evidence_changed: true`, until the message is read as before or the owner reverts

#### Scenario: Identifier of another card
- **WHEN** a transaction with an unknown identifier is assigned to card A, and card B gets this identifier
- **THEN** it still belongs to card A and has `evidence_changed: true`

### Requirement: Changed evidence and automatic links
The actions `link` and `settle` of an entry SHALL be blocked by `evidence_changed` when the transaction of its pair or link has changed evidence. A link that the owner confirms SHALL take the present message as the new evidence, also for a correction of the transaction. For the correction alone, a move by the owner's decision and a confirmed settlement SHALL do so too.

#### Scenario: Bill saved again
- **WHEN** a linked statement is deleted, the message of its transaction is read with a day far from the bill, and the same bill is saved and compared
- **THEN** the pair is not linked without `owner_confirmed`, and with it `evidence_changed` is false

#### Scenario: Corrected transaction
- **WHEN** the message of a corrected transaction says another amount, and the owner confirms its link to the entry of the corrected amount
- **THEN** the row keeps its corrected amount and has `evidence_changed: false`

### Requirement: Links in the list
`statement_links` of a row SHALL have one entry for a transaction with a link, with `link_id`, `revision`, `statement_id`, `statement_date`, `entry_id` and `linked_at`, and else be empty. `overrides` SHALL have `purchase`, the date and instant that the message or addition says while a purchase date lies over them, else `null`, and `assigned`, true for a transaction of a bank message with a direct account.

#### Scenario: Linked row
- **WHEN** a transaction is linked, listed, and listed again after the unlink
- **THEN** the first row has the link with its statement and entry, and the second has `statement_links: []` and `overrides: { "purchase": null, "assigned": false }`

### Requirement: Reconciliation filters
The filter fields `has_statement_link`, `evidence_changed`, `has_override` and `under_investigation` SHALL be booleans that match exactly the transactions with and without a link, changed evidence, a purchase date, correction, assignment or settlement, and an open investigation. `statements` SHALL match the transactions linked to an entry of any statement it names; an id that the owner does not have SHALL be `not_found` with `details.field: "filter.statements"`, before any fetch.

#### Scenario: Not linked yet
- **WHEN** one of three transactions is linked, and a list and an analysis are asked for with `has_statement_link: false`
- **THEN** both have exactly the other two

#### Scenario: Two statements
- **WHEN** two statements have one linked transaction each and `statements` names one, and then both
- **THEN** the first list has its transaction and the second has both

#### Scenario: Statement of another owner
- **WHEN** `statements` names a statement of another owner
- **THEN** the answer is `not_found`, as for an id that nobody has

#### Scenario: Only settled
- **WHEN** a settlement is all that lies over a transaction of a deleted statement, and a list is asked for with `has_override: true`
- **THEN** it has the transaction, whether it came from a message or was added

### Requirement: Assigning a transaction
The operation `assign` of `adjust_transactions` SHALL put a transaction of a bank message that belongs to no account under the account in `account_id` or the card in `card_id` of its source, exactly one of which it needs. Other operations SHALL refuse both fields. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`.

#### Scenario: Unknown card of a chat
- **WHEN** an alert with an identifier that no record holds is assigned to card A
- **THEN** its row has card A and its account, its facts and category are unchanged, its revision is higher by one, and the next comparison of a bill of card A takes it as a transaction of the card

#### Scenario: Both fields
- **WHEN** an `assign` has `account_id` and `card_id`, or neither, or a `hide` has one of them
- **THEN** the answer is `invalid_argument` and names the place

### Requirement: Reverting what lies over a transaction
The operation `revert` of `adjust_transactions` SHALL take the purchase date, the correction, the settlement and, for a transaction of a bank message, the direct account away together, so that its row shows what the message says, or what was added. The entry of the answer SHALL also have `date`, `occurred_at`, `account_id` and `card_id`, and for a corrected transaction the money values and `corrected: null`.

#### Scenario: After a deletion
- **WHEN** a statement is deleted whose link set the date and the account of an alert, and the alert is reverted with its current revision
- **THEN** its row has the date, the instant and the missing account of its message, no changed evidence, and the category and comment it had

#### Scenario: Added transaction
- **WHEN** an added transaction kept the date of a deleted statement and is reverted
- **THEN** it has the date it was added with and stays in its account

#### Scenario: Settlement alone
- **WHEN** a settled purchase of a deleted statement has no other day or account over it, and is reverted
- **THEN** its row has the base amount and rate of before and `settlement: null`

#### Scenario: Everything together
- **WHEN** a corrected alert of a deleted statement also kept the day of that statement and an assigned card, and is reverted
- **THEN** its row shows exactly the amount, currency, day, instant, base amount, rate and account of its message, with `corrected: null` and `evidence_changed: false`, and `has_override: true` no longer finds it

### Requirement: Refused assignments and reverts
An `assign` or `revert` that does not fit SHALL refuse the whole call as other adjustments do, in the first list that fits. For `assign`: `not_line`, an added transaction; `stale`; `linked`, with an active link; `has_account`; `wrong_source`, an account or card of another source. For `revert`: `stale`; `linked`; `no_change`, when nothing lies over it. An account or card that the owner does not have SHALL be `not_found`.

#### Scenario: Active link
- **WHEN** a linked transaction is to be reverted or assigned with its current revision
- **THEN** the answer is `conflict` with it, the link and the statement in `details.linked`, and nothing changes

#### Scenario: Stale revert
- **WHEN** a `revert` comes with the revision from before the statement was deleted
- **THEN** the answer is `conflict` with it in `details.stale`, and the date stays

#### Scenario: Card of another chat
- **WHEN** an unassigned alert is to be assigned to a card of another source of the owner
- **THEN** the answer is `conflict` with it in `details.wrong_source`

### Requirement: History of links
Each link, unlink and deletion of a linked statement SHALL be kept in the history of the transaction as an adjustment, but for the link that comes with an addition, with `linked`, `date`, `occurred_at`, `account_id` and `card_id` before and after. The actor SHALL be `agent` for a pair linked without the owner's confirmation, else `owner`. The evidence of a link SHALL name the entry by its id, and no text of the bill SHALL be written by the server.

#### Scenario: History of a link
- **WHEN** a certain pair is linked, unlinked by the owner with a reason, and the transaction is listed with its history
- **THEN** it has `link` by `agent` with the entry id in its evidence and `unlink` by `owner` with the reason, each with the values before and after

#### Scenario: Added entry
- **WHEN** an entry is added from a statement, and the row is listed with its history
- **THEN** its history is empty and its revision 1, and an unlink adds the first entry and makes it 2

### Requirement: Deleting a statement with links
The first call of `delete` SHALL answer the number of links beside those of versions and entries, and with at least one link a third warning: that the linked transactions keep the purchase date, account and settlement, and that `revert` takes them away. The second call SHALL delete the links and rejected pairings too and answer their number of links.

#### Scenario: Two links
- **WHEN** `delete` is called for a statement with two links, first with its id only and then confirmed
- **THEN** the first answer has `links: 2` and three warnings, and the second has `links: 2`

### Requirement: Transactions of a deleted statement
Deleting a statement SHALL leave the purchase date, the direct account and the settlement of its linked transactions, and everything else of them, and give each a history entry `statement_deleted` and a revision higher by one. No total SHALL change.

#### Scenario: Linked bill deleted
- **WHEN** a statement is deleted whose links set a date and an account
- **THEN** both rows are listed with the same date, account, origin, category and amount, `statement_links: []` and a history of `link` and `statement_deleted`, and all figures are as before

### Requirement: Adding entries of a statement
`add_transactions` SHALL take, in place of `transactions`, `statement_id`, `comparison_token` and `entries`, 1 to 100 objects with an `entry_id` of the current version, optionally `date`, and `owner_confirmed` with `reason`, and store one transaction with an active link for each, all or none, in the order of the call. It SHALL fetch before the write, as `link` does, and ask no rate. Its facts SHALL come from the saved statement only. Each row SHALL get one change entry `new` and one trace entry.

#### Scenario: Missing postings of a bill
- **WHEN** an open statement has two equal purchases, a fee and a credit that the ledger does not have, and one call names these four entries with the token of a comparison of now
- **THEN** the ledger has four transactions more, two of them equal with different ids, each row has its entry in `statement_links`, outcome is higher by the two purchases and the fee and income by the credit, and a new comparison has all four entries as `prior_decision` with the reason `linked`

#### Scenario: Nothing but entries
- **WHEN** the bill prints an opening balance, a closing balance and a total
- **THEN** no call can name them, since only an entry has an `entry_id`, and none is in the ledger after the import

#### Scenario: One of two equal purchases is there
- **WHEN** a bill has two equal purchases, the ledger has the alert of one, linked to the first entry, and the second entry is added
- **THEN** the ledger has two transactions, one of each entry

### Requirement: Row of an added entry
The transaction SHALL have the origin `statement`, the revision 1 (2 if confirmed), the card of the section or the account of a section without one, the description as merchant code, the direction of the entry, the original amount and currency when printed and else the billed ones, and the billed amount as `base_amount` without a rate, also when the original currency is the base currency. Its day SHALL be the printed purchase day, with the instant of a printed time and else `occurred_at: null`.

#### Scenario: Purchase in another currency
- **WHEN** an entry of 10.00 USD billed at 349.50 THB is added while no rate is known
- **THEN** its row has `amount: "10.00"`, `currency: "USD"`, `base_amount: "349.50"`, `rate: null` and `converted: false`, no rate was asked for, and a refresh when a rate is known changes nothing

#### Scenario: Original amount in the base currency
- **WHEN** an entry has the original amount 100.00 THB and is billed 103.00 THB
- **THEN** its row has the amount 100.00 THB and `base_amount: "103.00"`

#### Scenario: Day and time
- **WHEN** one entry prints 10 December 23:55 and was posted on 12 December, and another prints only 10 December
- **THEN** both rows have the day 10 December, the first with that instant in the timezone of the source and the second with `occurred_at: null`

#### Scenario: Categorisation
- **WHEN** the description of an entry matches a merchant with one category, that of another no merchant
- **THEN** the first row is `auto` in this category and the second `unidentified`, both can be answered, tagged and commented, and they are on the review list by the rules of every transaction

### Requirement: Entry without a purchase day
An entry that prints no purchase day SHALL be added only with `date`, the day that the owner gives, within the days that the comparison searched for it, not before 2000-01-01 and not after tomorrow in the timezone of the source. The posting day SHALL never be taken for it. An entry that prints a purchase day SHALL be refused with a `date`.

#### Scenario: Fee with a posting day only
- **WHEN** an absent entry prints only the posting day 12 December, and is added first without a `date` and then with 11 December
- **THEN** the first call is `conflict` with the reason `date_missing`, and after the second the row has the day 11 December and `occurred_at: null`

#### Scenario: Day that was not searched
- **WHEN** the same entry is added with a day 60 days before its posting day
- **THEN** the answer is `conflict` with the reason `date_outside`, and nothing is stored

### Requirement: Entries that cannot be added
Without `owner_confirmed`, an entry whose `automatic_action` is not an allowed `add` SHALL NOT be added. A call with an entry that cannot be added SHALL be `conflict` and store nothing, and `details.refused` SHALL name each with `field`, `entry_id` and the first `reason` that holds of `under_investigation` (of the entry or a candidate), `entry_linked`, `added_before`, `not_addable`, `date_missing`, `date_printed` and `date_outside`; `not_addable` with `result`, `reasons` and `blocked_by`.

#### Scenario: Possible duplicate
- **WHEN** one of three entries has a candidate in the ledger, so that it is `ambiguous`
- **THEN** the call is `conflict`, `details.refused` names this entry only, with `not_addable` and `result: "ambiguous"`, and no transaction, link, change or trace entry is stored

#### Scenario: Draft and overlap
- **WHEN** an absent entry belongs to a draft, or to a statement that overlaps another one
- **THEN** the call is `conflict` with `blocked_by` holding `draft` or `overlap`, and nothing is stored

#### Scenario: Decided before
- **WHEN** an entry was added, and its link was taken back
- **THEN** a call that names it is `conflict` with `result: "prior_decision"` and the reason `pairing_rejected`, and the ledger has one transaction of it

#### Scenario: Failed fetch
- **WHEN** LINE cannot be reached when a call for a LINE account comes
- **THEN** the call is `conflict` and nothing is stored

#### Scenario: Candidate under investigation
- **WHEN** an entry with a candidate under investigation is sent, without and with `owner_confirmed`
- **THEN** both are `conflict` with `under_investigation` and the `investigation_id`

### Requirement: Additions need the current comparison
The comparison SHALL be worked out again in the transaction of the write. When it differs from that of `comparison_token`, the call SHALL be `conflict` with `details.reason: "stale_comparison"` and store nothing. New rows and their links SHALL be stored together or not at all.

#### Scenario: Alert in between
- **WHEN** the alert of an absent entry arrives after the comparison and before the call
- **THEN** the call fetches it, is `conflict` with `stale_comparison`, and the ledger has the alert only

#### Scenario: Two calls for one entry
- **WHEN** two calls with different keys and the same token name the same entry, one after the other
- **THEN** the ledger has one transaction of it, and both answers have its id

#### Scenario: Failure in the middle
- **WHEN** storing the third of three entries fails
- **THEN** the ledger has none of the three rows, links, changes and trace entries

### Requirement: Repeated addition of entries
When "Idempotent writes" has no stored answer and every entry of a call has an active link to a transaction of the origin `statement`, the answer SHALL be the rows of these transactions as they are now, in the order of the call, with nothing stored but the key, whatever the key, the token, the `date` and the time since the first call. A call with such entries and others SHALL be refused.

#### Scenario: Retry after two days
- **WHEN** a call is sent again with the same key and arguments 48 hours after it was stored, and one row got a category in between
- **THEN** the answer has the same ids in the same order, the row with its category, and the ledger has no transaction more

#### Scenario: Other key and order
- **WHEN** the same entries are sent in another order with a new key and an old token
- **THEN** the answer has their ids in the order of this call

#### Scenario: Partly added
- **WHEN** a call names one added and one absent entry
- **THEN** the answer is `conflict` with the first in `details.refused` as `entry_linked`, with its `transaction_id`, and nothing is stored

### Requirement: Invalid additions from a statement
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: `transactions` together with `statement_id`, `comparison_token` or `entries`; only some of these three; an empty list or more than 100 entries; an unknown field; an entry named twice; a `date` that is no day; `owner_confirmed` without a `reason` or a `reason` without it; and a `reason` that is empty, over 500 characters or holds a full card number.

#### Scenario: Both forms
- **WHEN** a call has `transactions` and `statement_id`
- **THEN** the answer is `invalid_argument` with `details.field: "transactions"`

#### Scenario: Facts beside an entry
- **WHEN** an element of `entries` has an `amount`
- **THEN** the answer is `invalid_argument` with `details.field: "entries[0].amount"`

#### Scenario: Yes without a reason
- **WHEN** an element of `entries` has `owner_confirmed: true` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "entries[0].reason"`

### Requirement: Added entries are private to their owner
A statement or an entry that the owner does not have, or that belongs to another statement or an old version, SHALL be `not_found` with the field and without the sent id, and store nothing.

#### Scenario: Entry of another owner
- **WHEN** an owner names their own statement and an entry of another owner's
- **THEN** the answer is `not_found` with `details.field: "entries[0].entry_id"`, the same as for an id that nobody has, and both ledgers are unchanged

### Requirement: Added entries after an unlink or a deletion
An unlink, a restore, and the deletion of the statement SHALL leave the amount, currency, base amount, day, time, account, category, tags and comment of a transaction added from a statement as they are. An unlink SHALL give back the settlement, or none, that the transaction had before the link, and a deletion SHALL leave it; the base amount under a settlement SHALL stay the first billed amount. `hide` and `restore` SHALL take it like any added one.

#### Scenario: Unlinked
- **WHEN** an added entry is unlinked
- **THEN** its row has the same facts and `base_amount`, `statement_links: []` and `origin: "statement"`, and every total is as before

#### Scenario: Hidden and restored
- **WHEN** an added row with a category is hidden and restored
- **THEN** no total has it in between, and afterwards all totals and its category are as before

#### Scenario: Bill deleted and saved again
- **WHEN** a statement whose entries were all added is deleted, saved again and compared
- **THEN** the rows and totals are as before the deletion, no entry is `statement_only`, and a call that names any of its entries adds nothing

### Requirement: Late alert of an added purchase
A transaction of origin `statement` and one of `line` SHALL name each other in `possible_duplicates` with one source and direction, no different card or account, the corrected, else own, day of the alert within one day of the purchase, and the same currency and amount, or a `base_amount` of the alert that is missing or within a tenth of the other and no two different merchants. Neither SHALL be hidden, marked or told apart by a confirmed addition. It SHALL change no total nor end with an answer.

#### Scenario: Alert after the import
- **WHEN** an entry of 120.00 THB is added, and the alert of this purchase arrives afterwards
- **THEN** both rows name each other in `possible_duplicates`, both count in totals, and marking the alert as a duplicate of the added row leaves the purchase once in every total and ends the hint

#### Scenario: Baht alert of a dollar purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is added, and an alert of 3,480.00 THB of the next day arrives
- **THEN** both rows name each other

#### Scenario: Other purchase
- **WHEN** an alert has another card, another direction, a day two days away, or the same day with an amount a third higher
- **THEN** no row names another one

#### Scenario: Adopted alert
- **WHEN** an entry of 3,485.00 THB was added and its link taken back, an alert of 3,485.00 THB of that day is linked to an entry of another statement that prints 100.00 USD billed at 5,000.00 THB, and its original is adopted
- **THEN** both rows name each other as before the adoption

#### Scenario: Adopted alert of another amount
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB was added and its link taken back, and an alert of 3,480.00 THB of the same day adopts 90.00 USD billed at 5,000.00 THB from an entry of another statement
- **THEN** both rows name each other, since the own value of the alert is within a tenth

#### Scenario: Corrected alert
- **WHEN** an entry of 125.00 THB was added, and an alert of 200.00 THB two days before is corrected to 125.00 THB and the day of the entry
- **THEN** both rows name each other, and after a `revert` neither does

#### Scenario: Alert corrected away
- **WHEN** an entry of 125.00 THB was added and names an alert of 125.00 THB, which is then corrected to 200.00 THB
- **THEN** neither row names the other

#### Scenario: Day of the alert corrected away
- **WHEN** such an alert keeps its amount and is corrected to a day four days earlier
- **THEN** neither row names the other

#### Scenario: Corrected added purchase
- **WHEN** an added purchase of 200.00 THB is corrected to 125.00 THB, and an alert of 125.00 THB of its day is there
- **THEN** both rows name each other

### Requirement: Two entries prove two payments
The hint SHALL NOT be there when both transactions have an active link, or when the last of link, unlink and deletion of the statement in the history of both is a deletion and the two were linked at one time. One link alone SHALL NOT end it.

#### Scenario: Two equal purchases of one bill
- **WHEN** one of two equal entries is linked to its alert and the other is added, and the statement is deleted later
- **THEN** neither row names the other, before and after the deletion

#### Scenario: Alert takes the entry
- **WHEN** an added row is unlinked and the late alert is linked to the entry in its place
- **THEN** both rows still name each other, since both count, and hiding the added row ends the hint

#### Scenario: Added after the deletion
- **WHEN** an alert is linked to one of two equal entries and the bill is deleted, the bill is saved again and the other entry is added while the alert has no link, and the bill is deleted again
- **THEN** both rows still name each other

#### Scenario: Linked one after the other
- **WHEN** the bill of an added row is deleted, the late alert is linked to the entry of the same bill saved again, and that bill is deleted too
- **THEN** both rows still name each other

### Requirement: Review of a late alert
An alert that is not `checked` and names an added purchase SHALL need review whatever its day. A comparison SHALL give the entry of the added purchase and the alert the reason `possible_double`, also when the day of the alert is outside the days of "Transactions without an entry", and SHALL answer `possible_duplicates` with each transaction. Its token SHALL differ from the one before the alert.

#### Scenario: Before the review start
- **WHEN** a late alert dated before the `review_from` of its source arrives
- **THEN** `needs_review: true` returns it until it is answered, and the hint is on it after the answer too

#### Scenario: Compared again
- **WHEN** the late alert of an added entry arrives, dated one day before the first day of the period
- **THEN** the entry is `prior_decision` with `linked` and `possible_double`, the alert is `ledger_only` with `possible_double`, and the earlier token is `stale_comparison`

### Requirement: Pairing a refund
`adjust_transactions` SHALL offer `pair_refund` with the purchase as `transaction_id` and `expected_revision` and the refund as `refund_id` and `refund_revision`, and `unpair_refund` with either side, both with reason, evidence and key as every adjustment. A pair SHALL tie one outgoing to one incoming transaction of the owner with the same currency and amount, whatever their source, and change no fact, category, mark, tag, comment or statement link. The server SHALL pair nothing by itself.

#### Scenario: Pair and undo
- **WHEN** a purchase of 500.00 THB and a credit of 500.00 THB are paired and the pair is undone
- **THEN** both rows name each other in `refund_pair` in between, each history has `pair_refund` and `unpair_refund` with the reason and evidence, both revisions are higher by two, and all totals are as at first

#### Scenario: Answer
- **WHEN** a pair is stored
- **THEN** `adjusted` has the purchase with its new revision and `refund` with the id and new revision of the credit

#### Scenario: Retried pair
- **WHEN** the call is sent twice with the same key
- **THEN** both answers are identical, and each history has one entry

#### Scenario: Both postings reconciled
- **WHEN** the purchase and the refund of a pair are on the bills of two months, and both bills are compared and linked
- **THEN** results, differences and links are the same as without the pair, and the pair stays

#### Scenario: Equal amounts without a pair
- **WHEN** a purchase and a credit of the same amount are in the ledger
- **THEN** both count until the owner pairs them

### Requirement: Refused refund pairs
A `pair_refund` or `unpair_refund` that does not fit SHALL refuse the whole call with `conflict`, naming the place and the transaction in the first list that fits: `stale`, `paired` for one that is in a pair, `left_out` for one that a mark or its category leaves out of totals, and `not_refund`; for an undo `stale` and `not_paired`. A transaction that the owner does not have SHALL be `not_found`.

#### Scenario: Left out already
- **WHEN** one side is hidden, a marked duplicate, a reversal, refunded or an internal transfer
- **THEN** the answer is `conflict` with it in `details.left_out`, `because` naming this, and nothing changed

#### Scenario: No full refund
- **WHEN** both transactions are outgoing, or the currencies differ, or the amounts differ
- **THEN** the answer is `conflict` with the purchase in `details.not_refund`, `because` being `direction`, `currency` or `amount`, and `refund_id`

#### Scenario: Partial refund
- **WHEN** a purchase of 500.00 THB and a credit of 200.00 THB are to be paired
- **THEN** the answer is `conflict` with the purchase in `details.not_refund`, `because: "amount"`, and nothing changed

#### Scenario: Refunded mark
- **WHEN** the purchase has the mark `refunded`
- **THEN** the answer is `conflict` with it in `details.left_out`, `because: "refunded"`, the mark stays, and after the owner takes it off the pair is stored

#### Scenario: Second refund
- **WHEN** a purchase that is in a pair is to be paired with another credit
- **THEN** the answer is `conflict` with it in `details.paired`

#### Scenario: Changed in between
- **WHEN** one side got a new revision after the owner saw it
- **THEN** the answer is `conflict` with this side in `details.stale`

#### Scenario: Other owner
- **WHEN** an owner names the credit of another owner
- **THEN** the answer is `not_found`, and both ledgers are unchanged

#### Scenario: Both sides undone in one call
- **WHEN** two entries undo one pair by its two sides
- **THEN** the answer is `conflict` with the second in `details.not_paired`, and the pair stays

### Requirement: Totals of a refund pair
When the days of both sides of a pair are in the requested period, neither SHALL count in totals; when one is, it SHALL count as any other. Only the period of the request SHALL decide, not its other filters, and before anything is grouped; a request without a period, also one with `transaction_ids`, has all days. The previous period and the same span SHALL be judged by their own days.

#### Scenario: Two months
- **WHEN** a purchase of November and its full refund of December are paired
- **THEN** November has the purchase as outcome, December the refund as income, November and December together neither, and so has a request without a period

#### Scenario: Same month
- **WHEN** both sides are in December
- **THEN** December has neither in `income`, `outcome` and every group, and has both in `left_out` under `refund_pair`

#### Scenario: Previous period
- **WHEN** December is asked for
- **THEN** `total` has the refund as income, and `previous` has the purchase as outcome

#### Scenario: Grouped by month
- **WHEN** November to December is broken down by `month`, by `category` and by both
- **THEN** no group has either side, and `left_out` has both

#### Scenario: One category
- **WHEN** November to December is filtered by the category that only the purchase has
- **THEN** `total` does not have the purchase, and `left_out` has it

#### Scenario: Points
- **WHEN** a credit of points of another amount is recorded as income in the same month
- **THEN** it is in `income` as before the pair

### Requirement: Invalid refund pairs
`refund_id` and `refund_revision`, an integer of at least 1, SHALL be required for `pair_refund` and refused for every other operation, and one transaction SHALL be named once in a call, as either side. Else the call SHALL be `invalid_argument` with the place in `details.field` and store nothing.

#### Scenario: Missing or misplaced
- **WHEN** a `pair_refund` has no `refund_revision`, or a `hide` has a `refund_id`
- **THEN** the answer is `invalid_argument` with `details.field` `adjustments[0].refund_revision` or `adjustments[0].refund_id`

#### Scenario: Named twice
- **WHEN** a purchase is its own refund, or one credit is the refund in two entries
- **THEN** the answer is `invalid_argument` and names the second place

### Requirement: Refund pairs behind a figure
The filter of a time bucket SHALL also have the period of the request as `report_period` when the owner has a refund pair, and pass it on to the groups inside. The filter of the answer SHALL have it only when the request has it.

#### Scenario: Refund pair across two buckets
- **WHEN** a year with a refund pair of November and December is broken down by `month` and by `["category", "month"]`, and each group is listed with both filters combined
- **THEN** each list has exactly the transactions that its group counts, and neither side of the pair

### Requirement: Pair that no longer cancels
A side of a pair SHALL count as if there were no pair while the other side is hidden or a marked duplicate, or while the two do not have equal amounts in one currency and opposite directions. Any other mark of one side SHALL leave the other side as the pair has it.

#### Scenario: Amount changed
- **WHEN** a new read changes the amount of an open purchase in a pair
- **THEN** both sides count again, and their rows have `refund_pair.fits: false`

#### Scenario: Refund hidden
- **WHEN** the credit of a pair was added by hand and is hidden
- **THEN** the purchase counts in every period that has it, and after a restore the pair cancels as before

#### Scenario: Marked later
- **WHEN** the purchase of a pair in one month gets the mark `refunded`
- **THEN** the purchase is in `left_out` under `refunded` and the credit under `refund_pair`

### Requirement: Refund pair in a row
A row SHALL carry `refund_pair`, `null` or `{ transaction_id, date, fits }` with the other side, its shown day and whether the two are still a full refund. `counts_in_totals` of a row, the filter of that name, the summary and figures SHALL follow the period of the same request.

#### Scenario: Drill-down
- **WHEN** the pair of November and December is listed for November, for December and for both
- **THEN** the row of the purchase has `counts_in_totals: true` in the first list, that of the credit in the second, and both `false` in the third; `counts_in_totals: true` returns exactly the rows that `summary.total` counts in each

#### Scenario: Next page after midnight
- **WHEN** the first page of `period: this_month` is read before the end of the month and the next one after it
- **THEN** both pages judge pairs by the same month

### Requirement: Requested period of a filter
The filter field `report_period`, `{ from, to }` with a day or `null` for an open end, SHALL give the days by which refund pairs are judged in place of the period of the filter. It SHALL select no transaction. Without it the period of the filter SHALL hold. A missing or unknown field, a value that is no day, or a `from` after `to` SHALL be `invalid_argument`.

#### Scenario: Bucket of a year
- **WHEN** the pair of November and December is listed with the days of December and `report_period` from 1 January to 31 December
- **THEN** the credit has `counts_in_totals: false`

#### Scenario: Period before
- **WHEN** `analyze_transactions` gets the days of December and a `report_period` of the year
- **THEN** `previous` has the purchase of November as outcome

### Requirement: Staging a changed statement
`reconcile_transactions` `stage` SHALL keep a changed submission of an open statement as its staged version. It SHALL take `statement`, `statement_id`, `expected_revision`, `validation_token` and `idempotency_key`, all required. The version in force SHALL stay in force for every read, comparison, link and addition, and no transaction, link or figure SHALL change.

#### Scenario: Corrected amount
- **WHEN** an open statement with a link is previewed and staged with another amount in one entry
- **THEN** `get` without a `version_id` returns the entries of the version in force, `staged` names the new one, `get` with its `version_id` returns the changed entry, and `compare`, `link`, `unlink` and `add_transactions` go on with the version in force

#### Scenario: Staged with a problem
- **WHEN** the changed statement lacks a page
- **THEN** it is staged with the state `draft` and `missing_pages`, and the statement stays `open`

#### Scenario: Staged again
- **WHEN** a second changed submission is staged
- **THEN** it takes the place of the first as the staged version, the first stays readable by its `version_id`, and the same submission staged once more is answered with `reused: true` and stores nothing

### Requirement: Preview of a changed open statement
`preview` SHALL answer `replacement`, which is `null` except for a changed submission of an open statement. There it SHALL have `save_as`, `staged` or, when this content is staged already, `unchanged`, and the `validation_token` that `stage` needs.

#### Scenario: Another amount
- **WHEN** a statement is previewed that matches an open one and has another amount
- **THEN** `save_as` and `validation_token` are `null`, and `replacement` has `save_as: "staged"` and a token

#### Scenario: Nothing to replace
- **WHEN** a new statement, a changed draft and an unchanged open statement are previewed
- **THEN** `replacement` is `null` in each answer

### Requirement: Answer of staging
The answer of `stage` SHALL have the `statement_id`, its new `revision`, `reused`, the ids of the statements that the staged version overlaps, and `staged` with `version_id`, `version`, `state`, `problems` and `created_at`.

#### Scenario: First staged version
- **WHEN** a corrected bill is staged for a statement with one version
- **THEN** `staged` has the version 2 and the state `open`, `reused` is false, and the `revision` is higher by one

### Requirement: Refusals of staging
A `stage` that does not fit SHALL store nothing and be answered with the first that holds: `writes_disabled`; the refusals of a save for account, cards, days and `billing_currency`; `statement_exists`; `conflict` with `statement_draft` when the version in force is a draft; `reused: true` for the content that is staged; `conflict` with `statement_unchanged` for the content in force; another revision, with `current_revision`; `stale_token`.

#### Scenario: Changed in between
- **WHEN** the statement got a new revision, or another statement that overlaps was saved, after the preview
- **THEN** `stage` is `conflict` with `current_revision` in the first case and `stale_token` in the second, and stores nothing

#### Scenario: Draft
- **WHEN** a draft is named
- **THEN** the answer is `conflict` with `statement_draft`, and the draft is corrected with `save` as before

#### Scenario: Token of a save
- **WHEN** `stage` has a token that is not the one of `replacement`
- **THEN** the answer is `conflict` with `stale_token`

### Requirement: Identity of a staged version
A staged version MAY have another date, reference, period or other cards than the version in force, and SHALL NOT have another account. The statement SHALL take them only when the version is activated.

#### Scenario: Corrected statement date
- **WHEN** a version with another statement date is staged, listed, and then activated
- **THEN** the statement has the old date in the list before the switch and the new one after it, under the same `statement_id`

#### Scenario: Date of another statement
- **WHEN** the changed statement has the account, date, cards and reference of another saved one
- **THEN** `stage` is `conflict` with `statement_exists`

### Requirement: Staged version of a statement
`list` and `get` SHALL show `staged` only while a version is staged. `discard` SHALL take `statement_id`, `version_id`, `expected_revision` and `idempotency_key`, all required, and take the staged version away without changing anything else but the revision of the statement; the version stays readable. A version that is not the staged one SHALL be `conflict` with `nothing_staged`. A deletion SHALL remove staged versions too and count them.

#### Scenario: Discarded
- **WHEN** a staged version is discarded
- **THEN** the statement has no `staged` and a revision higher by one, its entries, links and comparison results are as before, and `activate` is `conflict` with `nothing_staged`

#### Scenario: Other version
- **WHEN** `discard` names a version that was replaced by a newer staged one
- **THEN** the answer is `conflict` with `nothing_staged`, and the newer one stays staged

### Requirement: Unchanged entries of two versions
An entry SHALL be unchanged when both versions have the same number of entries with its card, dates, time, description, direction, billed amount, original amount and currency, and kind. Its page and its place in the statement SHALL NOT count. Where the number of such equal entries differs, none of them SHALL be taken for unchanged, and no entries SHALL be paired by their order.

#### Scenario: Other page and order
- **WHEN** a statement is staged with the same entries on other pages and in another order, and one entry more
- **THEN** all entries but the new one are unchanged

#### Scenario: One of three equal entries is gone
- **WHEN** the version in force has three equal coffees with a link each and the staged one has two
- **THEN** all three links need the owner with the reason `entries_alike`, and both new entries are candidates of each

#### Scenario: Equal entries on two cards
- **WHEN** two cards have an equal coffee each, and the staged version has only that of the second card
- **THEN** the link of the second card is kept, and the link of the first needs the owner and does not have the other coffee as a candidate

### Requirement: Review of a staged version
The first call of `activate`, with `statement_id` and optionally `limit` and `cursor`, SHALL fetch new messages as `compare` does and change nothing else. It SHALL answer each link and reference that needs the owner with its `reasons`, its entry, its transaction and at most ten candidates with their total, every other entry that is removed, and every added entry, also one that is a candidate. The transaction SHALL be the row that `list_transactions` returns for it, with its money fields.

#### Scenario: Changed, dropped and new entries
- **WHEN** of three linked entries one keeps, one gets another posting day and one is missing in the staged version, which also has one new entry and lacks one that was never linked
- **THEN** one link is kept, two need the owner with `entry_changed`, the changed entry is the candidate of its link, and the unlinked removed entry, the changed entry and the new one are items of their own

#### Scenario: Transaction of a link
- **WHEN** a linked purchase of 100.00 THB needs the owner
- **THEN** its item has the transaction as `list_transactions` returns it, with `amount: "100.00"` and `base_amount: "100.00"`

#### Scenario: Nothing changes by looking
- **WHEN** `activate` is called with the `statement_id` only
- **THEN** the version in force, its links, the transactions, the figures and all revisions are as before

#### Scenario: Several pages
- **WHEN** a review has more items than `limit`, and the statement or a link changes between two pages
- **THEN** the pages before the change give each item once, and the next one is `conflict` with `stale_token`

### Requirement: Summary of a review
Each page of a review SHALL also have both versions with their dates, cards, state and problems; the numbers of unchanged, removed and added entries and of kept links; the `overlaps` of the staged version, `reviewed` or not; `blocked_by`; `current_revision`; and a `confirm_token`, which is `null` while the staged version is a draft.

#### Scenario: Corrected period
- **WHEN** a version with another period and one more entry is staged and reviewed
- **THEN** both periods are in the answer, `changes` has one added entry and no removed one, and there is a `confirm_token`

### Requirement: Links that need the owner
In an `activate` that is not automatic, a link SHALL be kept without a decision only when its entry is unchanged and its transaction has no changed evidence, that of a hiding or a duplicate mark included. Every other link SHALL need a decision, with the reasons `entry_changed` or `entries_alike`, and `evidence_changed`. A reference SHALL need one only for its entry.

#### Scenario: Message read anew
- **WHEN** the entry of a link is unchanged and a new template reads another amount from the message of its transaction
- **THEN** the link needs the owner with the reason `evidence_changed`

#### Scenario: Accepted message
- **WHEN** the message of a linked transaction says another day, the owner accepts it, and a newer version of the bill is staged with the same entry
- **THEN** the link is kept without a decision

### Requirement: Activating a staged version
The confirming call of `activate` SHALL have `confirm_token`, `expected_revision`, `reason` and `idempotency_key` together, and either where needed `decisions` and `overlap_ids`, or `automatic: true` and `order_basis`. It SHALL put the staged version in force and settle all links in one database transaction, or change nothing. It SHALL NOT add, delete or hide a transaction.

#### Scenario: Switch with decisions
- **WHEN** the owner moves the link of a changed entry, drops the link of a missing one and confirms
- **THEN** the staged version is in force, the kept and the moved transaction are linked to its entries, the dropped one is in lists and totals without a link, and the number of transactions is as before

#### Scenario: Interrupted
- **WHEN** any write of the switch fails, or the server stops in the middle of it
- **THEN** the previous version with all its links and transactions is as before, and the same call succeeds later

#### Scenario: Purchase added from the bill
- **WHEN** a purchase was added from an entry that the staged version keeps, and entries are added after the switch, also by a repeat of the first addition with its key or with old entry ids
- **THEN** the ledger has this purchase once

### Requirement: Decisions of the owner about links
`decisions` SHALL have 1 to 500 elements: `{ link_id, entry_id }` moves the link or reference to that entry of the staged version, and `{ link_id, drop: true }` ends it. Every link that needs the owner SHALL have one. The answer SHALL have both versions, the new revision, the number of kept links, `moved` and `dropped` with their transactions, and the confirmed overlaps.

#### Scenario: Nothing to decide
- **WHEN** all links are kept and the call has no `decisions`
- **THEN** the version switches, `kept` has their number, and `moved` and `dropped` are empty

### Requirement: Moved and kept links
A moved link SHALL be judged as if its transaction had no link, but by the amount and currency that it shows, and then lay the day of the new entry over it as "Purchase date of a link" and "Account set by a link" say. A kept or moved link SHALL have a new `link_id`, and taking it back SHALL give the transaction what it had before its first link. A settlement SHALL follow "Settlement of a moved link". An `unlink` with a `link_id` of an earlier version SHALL be `conflict` with `stale_link`.

#### Scenario: Corrected day
- **WHEN** a link that set the purchase day 10 December is moved to the entry corrected to 11 December, and later taken back
- **THEN** the row shows 11 December after the switch, and after the unlink the day and account that the message says

#### Scenario: Corrected card
- **WHEN** an unassigned alert was linked to an entry of card A, and the corrected entry is on card B
- **THEN** the move is accepted, and the row is on card B

#### Scenario: Unlink of before the switch
- **WHEN** an `unlink` with the `link_id` of before the switch arrives after it, with the current comparison token
- **THEN** the answer is `conflict` with `stale_link`, and the new link stays

### Requirement: History of a switch
A moved link SHALL be kept in the history of its transaction as `relink` by `owner`, with the id of the new entry, the reason of the switch, and `linked`, day, instant, account and card before and after, with those of "History of a settlement", and raise its revision by one. A dropped one SHALL be kept as `unlink`. A kept link and a reference SHALL change neither history nor revision, but for "Settlements of an automatic activation in the history".

#### Scenario: Moved and kept
- **WHEN** a switch moves one link to a changed entry and keeps another
- **THEN** the first transaction has a `relink` with `linked: true` before and after and a revision higher by one, and the history and revision of the second are as before

### Requirement: Dropped links
A dropped link SHALL end as an unlink does: the transaction gets back what it had before the link, and stays in lists and totals. `dropped` SHALL have `still_counted: true` for a transaction that was added from a statement and is neither hidden nor marked as a duplicate, and the review SHALL name such a one with `added_from_statement: true`.

#### Scenario: Purchase that the corrected bill does not have
- **WHEN** a purchase was added from an entry, the corrected bill does not have it, and the owner drops the link
- **THEN** the purchase is listed and counted as before, and the answer says `still_counted: true`

#### Scenario: Misread amount
- **WHEN** a purchase of 1,000.00 was added from a misread entry, its link is dropped for a corrected entry of 100.00, and the owner hides the purchase
- **THEN** the corrected entry is `statement_only` and can be added, and the totals have 100.00

#### Scenario: Misread card
- **WHEN** a purchase was added on card A, and the corrected bill has it on card B
- **THEN** a move is refused with `wrong_account`, and after the drop and a `hide` the entry of card B is `statement_only`

### Requirement: Rejected pairings after a switch
A rejected pairing SHALL stay with an unchanged entry. One whose entry is not unchanged SHALL become a rejected pairing with each new or changed entry that could be paired with the transaction, but for the one the transaction is linked to then, and a dropped link also with its own entry when that is unchanged. A rejected pairing of an informational entry SHALL stay only with an unchanged one. An automatic activation SHALL carry it to the entry in the place of its own only.

#### Scenario: Only the description changed
- **WHEN** the owner took the link of an entry back, and the staged version corrects the description of that entry
- **THEN** after the switch the entry is `prior_decision` with `pairing_rejected`, and is not linked without the owner

#### Scenario: Automatic activation
- **WHEN** a pairing with one of two foreign entries of the same card, day and original amount but another description was rejected, and both are billed anew by an automatic activation
- **THEN** the payment is rejected for the entry with the description of the first, and not for the other

### Requirement: Entries that could be paired after a switch
An entry could be paired with a transaction when it is posted, of a card that is or could be that of the transaction, with the same direction, original amount and currency, and the day is within the days of a pair. Card, day, amount and currency SHALL be taken both as the transaction shows them and as it would show them without its link, and one of the two readings SHALL be enough.

#### Scenario: Transaction linked to another entry
- **WHEN** an alert of 11 December was rejected for the entry of 10 December and linked to one of 12 December, the first gets another description by a switch, and the link is then taken back
- **THEN** the first entry still has the alert as `pairing_rejected`

#### Scenario: Other amount after the drop
- **WHEN** a link is dropped for a corrected entry with another original amount
- **THEN** the two are no rejected pairing

### Requirement: Refused activations
A confirming `activate` that is not automatic and does not fit SHALL change nothing and be `conflict` with the first reason that holds: `writes_disabled`; another revision, with `current_revision`; `nothing_staged`; `blocked` for a staged draft; `statement_exists`; `stale_token`; `not_in_review` for a decision about a kept link; `undecided` with the `link_ids` that have no decision; `overlap_unreviewed` with the `statement_ids`; and moves that do not fit.

#### Scenario: Decision missing
- **WHEN** two links need the owner and the call decides about one
- **THEN** the answer is `conflict` with `undecided` and the `link_id` of the other

#### Scenario: Staged draft
- **WHEN** the staged version lacks a page
- **THEN** the review has `blocked_by: ["draft"]` and no token, and a confirming call is `conflict` with `blocked`

### Requirement: Moves that do not fit
A move that does not fit SHALL be named in `details.refused` with `field`, `link_id`, `entry_id`, `transaction_id` and the first `reason` that holds of `under_investigation`, `entry_linked`, `other_kind` (a link to an informational entry, or a reference to a posted one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` and `amount_differs`. Another billed amount alone SHALL be no refusal. An adopted transaction follows "Adoption after a replacement".

#### Scenario: Other original amount
- **WHEN** a link of 3,485.00 THB is to move to an entry of 3,495.00 THB
- **THEN** the answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Other billed amount
- **WHEN** a purchase of 10.00 USD is linked and the corrected entry has the same original amount and another billed one
- **THEN** the link can be moved, the amounts of a transaction that was not settled stay, and the comparison shows the difference and offers `settle`

#### Scenario: Two moves to one entry
- **WHEN** a decision names an entry that a kept link has
- **THEN** the answer is `conflict` with `entry_linked`

### Requirement: Stale activation
The `confirm_token` SHALL cover the statement with its revision, the staged version, every link and reference with its transaction, the rejected pairings, the open investigations of its entries and linked transactions, and the overlaps with their revisions and confirmations. A confirming `activate` SHALL fetch new messages first and work the review out again in the transaction of the switch; with another token it SHALL be `conflict` with `stale_token`.

#### Scenario: Link after the review
- **WHEN** an entry of the version in force is linked, or a linked transaction changes, after the review
- **THEN** the call is `conflict` with `stale_token`, and the previous version stays in force with that link

#### Scenario: Two agents
- **WHEN** two confirming calls with different keys carry the same token
- **THEN** the first switches, and the second is `conflict` with the `current_revision`

#### Scenario: Staged anew
- **WHEN** another version is staged after the review
- **THEN** the call is `conflict` with the `current_revision`, and nothing switches

#### Scenario: Investigated after the review
- **WHEN** a linked transaction is put under investigation after the review
- **THEN** the call is `conflict` with `stale_token`

### Requirement: Confirming an overlap
`confirm_overlap` SHALL record that the owner looked at overlapping statements and they are different bills. It SHALL take `statement_id`, `comparison_token`, `overlap_ids`, `reason` and `idempotency_key`, all required, and fetch nothing. A confirming `activate` SHALL do the same for the staged version with `overlap_ids`.

#### Scenario: Common day
- **WHEN** two open bills of one card share a day, a matched pair of the first is refused as blocked by `overlap`, and the owner confirms the overlap
- **THEN** the pair can be linked, the automatic actions of both are allowed, and both show the other with `reviewed: true`

#### Scenario: Stale comparison
- **WHEN** the other statement changed after the comparison
- **THEN** `confirm_overlap` is `conflict` with `stale_comparison`, and the overlap still blocks

### Requirement: Confirmed overlap
A confirmed overlap SHALL still be shown, with `reviewed: true`, and block neither statement. It SHALL hold only while account, cards, statement date and period of both are those it was given for.

#### Scenario: Coverage changes
- **WHEN** one of the two is replaced by a version with another period that still shares a day, without `overlap_ids`
- **THEN** the `activate` is `conflict` with `overlap_unreviewed`, and with the id of the other it succeeds

#### Scenario: Entries change only
- **WHEN** one of the two is replaced by a version with the same coverage and another entry
- **THEN** the confirmation still holds

### Requirement: Comparison of an informational entry
An informational entry SHALL be `prior_decision` with the reason `informational`, no action and no gap, and SHALL never be paired, linked by itself or added. It SHALL name the transaction it refers to, with `referenced`, else the transactions that are not hidden and would be its candidates by their amounts as in "Transactions that another decision holds". Those SHALL stay candidates of every other entry.

#### Scenario: Purchase of the last bill
- **WHEN** a purchase of 3,485.00 is linked to the first bill, and the second bill prints it again as informational
- **THEN** the entry is `prior_decision` with `informational` and names the purchase, no addition is allowed, and `add_transactions` refuses it with `not_addable`

#### Scenario: Purchase that is missing
- **WHEN** no transaction fits an informational entry
- **THEN** it is `prior_decision` with `informational` and names none

### Requirement: Transactions that only an informational entry names
For "Results of a comparison" and "Transactions without an entry" a transaction that only an informational entry names SHALL count as named by no entry, and the days of an informational entry SHALL not count.

#### Scenario: Alert that is only restated
- **WHEN** an unlinked alert in the period fits an informational entry and no posted one
- **THEN** the informational entry names it, and it also has the result `ledger_only` of its own

### Requirement: Reference of an informational entry
`link` with `owner_confirmed` and a reason SHALL let an informational entry refer to one transaction, also one that is linked to another entry, and change nothing of the transaction: no day, account, revision, history or `statement_links`. The refusals of "Pairs that cannot be linked" SHALL hold but for `transaction_linked`. Without the confirmation the pair SHALL be `not_certain`. `unlink` SHALL take the reference back.

#### Scenario: Two bills, one purchase
- **WHEN** a purchase is linked to the first bill and the second refers to it
- **THEN** the purchase is in the totals once, its row names the link of the first bill only, and its revision is as before

#### Scenario: Reference taken back
- **WHEN** the reference is taken back
- **THEN** the entry has the reason `informational` without `referenced`, and the link of the first bill stays

#### Scenario: Reference at a switch
- **WHEN** a version is activated that keeps one informational entry with a reference and prints another one as posted
- **THEN** the first reference is kept, and that of the second needs the owner, who can only drop it: a move is refused with `other_kind`

### Requirement: Transactions that another decision holds
A transaction linked to an entry of another statement, or marked as a duplicate of such a one, SHALL be a candidate only when it has the original amount and currency of the entry, or, on the days that "Amounts that are not equal" gives, when its amount is within 10 % of that of the entry in the same currency, its base amount within 10 % of the billed one in another, or no base amount is there to compare. Its merchant alone SHALL NOT make it one.

#### Scenario: Adjustment posted by a later bill
- **WHEN** a purchase of 3,485.00 is linked to the first bill, and the second bill posts 10.00 with its merchant and day
- **THEN** the second entry is `statement_only`, can be added, and the ledger has both postings, each linked to its own bill

#### Scenario: Adjustment of a foreign purchase
- **WHEN** a purchase of 100.00 USD with the base amount 3,485.00 THB is linked to the first bill, and the second bill posts 10.00 THB with its merchant and day
- **THEN** the second entry is `statement_only`

#### Scenario: Same purchase posted twice
- **WHEN** the second bill posts an entry with the amount and day of the purchase that is linked to the first
- **THEN** the entry is `prior_decision` with `linked_elsewhere`, and no addition is allowed

### Requirement: Hidden purchase that was added from a statement
A hidden transaction that was added from a statement SHALL be a candidate only of an entry of its own card with exactly its original amount and currency, or by a rejected pairing, whatever "Candidates of an entry" and "Scope of a comparison" say of other transactions.

#### Scenario: Corrected amount near the wrong one
- **WHEN** a hidden purchase of 1,050.00 was added from a statement, and an entry has its merchant, day and card and 1,000.00
- **THEN** the entry is `statement_only`

#### Scenario: Same amount
- **WHEN** the entry has 1,050.00
- **THEN** it is `prior_decision` with the reason `hidden`

### Requirement: Replacements are private to their owner
A statement, a version, an entry, a link or an overlapping statement that this owner does not have SHALL be `not_found` in `stage`, `activate`, `discard` and `confirm_overlap`, alike whether it belongs to another owner or to nobody, with its place in `details.field` and without the sent id, and nothing SHALL change. No answer, token or review of one owner SHALL name or depend on a record of another.

#### Scenario: Records of another owner
- **WHEN** owner B names a statement, a staged version, a link, an entry or an overlap of owner A in one of the four actions
- **THEN** the answer is the one for an id that nobody has and both ledgers are unchanged: `not_found`, but `conflict` with `nothing_staged` for a `version_id` given to `discard` with a statement of B

### Requirement: Invalid replacements
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: a missing argument or one that the action does not use; only some of the four arguments of a confirming `activate`; `decisions` or `overlap_ids` without them, and `limit` or `cursor` with them; and a reason that is empty, above 500 characters or holds a full card number.

#### Scenario: Half of a confirmation
- **WHEN** `activate` has a `confirm_token` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "reason"`

### Requirement: Invalid decisions about links
`decisions` or `overlap_ids` that are no list, empty or too long (500 and 100), an element with a missing or an unknown field, with both `entry_id` and `drop`, or with a `drop` that is not `true`, and a link, an entry or a statement named twice SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing.

#### Scenario: Both decisions
- **WHEN** the second decision has `entry_id` and `drop: true`
- **THEN** the answer is `invalid_argument` with `details.field: "decisions[1].drop"`

#### Scenario: One link twice
- **WHEN** two decisions name one link
- **THEN** the answer is `invalid_argument` with `details.field: "decisions[1].link_id"`

### Requirement: Private texts of a replacement
No text of a bill or of the owner that `stage`, `activate` or `confirm_overlap` gets SHALL be written to the log, and no refusal SHALL repeat a value that was sent.

#### Scenario: Refused reason
- **WHEN** a reason holds a full card number
- **THEN** neither the answer, the log nor the ledger has it

### Requirement: Sums of a statement with informational entries
An informational entry SHALL count in no debit, credit or balance of a statement.

#### Scenario: Restated purchase
- **WHEN** a bill whose posted entries fit its balances also has an informational entry of 3,485.00
- **THEN** `problems` is empty, and `checks` has the sums of the posted entries only

### Requirement: Interrupted work on a statement
When the server ends at any moment, also without a shutdown, a batch of links, a batch of additions from a statement, a batch of deferrals and a closing SHALL be stored whole, with every statement that they open again, with the answer under its `idempotency_key`, or not at all. After the next start a repeat of the call SHALL follow "Idempotent writes" when the batch was stored, and SHALL be treated as a first call when it was not, with the check of its `comparison_token` against new messages.

#### Scenario: Stopped inside a batch
- **WHEN** the server is killed after it wrote two of three links and before the commit, and started again
- **THEN** none of the three entries is linked, and the same call links all three

#### Scenario: Stopped before the answer
- **WHEN** the server is killed after the commit of three additions and before it answers, started again, and the call is repeated
- **THEN** the ledger has each of the three transactions once, before and after the repeat, and the repeat answers with them

#### Scenario: Message during the stop
- **WHEN** the server is killed inside a batch of additions, an alert of the statement's card and period arrives before the next start, and the call is repeated
- **THEN** the answer is `conflict` with `details.reason: "stale_comparison"`, the ledger has the alert and none of the additions, and the additions succeed with the token of a new comparison

### Requirement: Settling a linked purchase
The operation `set_settlement` of `adjust_transactions` SHALL settle a transaction at the billed amount of its linked entry, in the version in force. It SHALL take `link_id`, the id of that link, beside the fields of every operation, and optional `owner_confirmed` and `adopt_original`, and no amount. The settlement SHALL be stored apart from the facts, the base amount and the rate of the transaction, and SHALL work on a checked transaction as on an open one.

#### Scenario: Checked purchase abroad
- **WHEN** a checked purchase of 100.00 USD with the base amount 3,485.00 THB, a category, a tag and a comment is linked to an entry of 100.00 USD billed at 3,495.00 THB, and the agent settles it without `owner_confirmed`
- **THEN** its row has `base_amount: "3495.00"`, `rate: null`, `converted: false`, and the state, category, tags, comment and day it had, and the outcome of its period is higher by 10.00 in the next call of every tool

#### Scenario: Purchase without a value
- **WHEN** a linked purchase without a base amount is settled at 3,495.00
- **THEN** it counts with 3,495.00 in every total, and no unvalued remainder counts it

#### Scenario: Added purchase at another amount
- **WHEN** a purchase of 10.00 USD was added from an entry billed at 349.50, and its link was moved to a corrected entry of 10.00 USD billed at 351.00 and is settled
- **THEN** its row has `base_amount: "351.00"` and the value 349.50 under the settlement

### Requirement: Settlement without the owner
A settlement SHALL need no `owner_confirmed` when the entry prints an original amount in another currency than the base currency, this amount and currency are those of the transaction, and nothing blocks the action `settle` of the entry. Sent without it, it SHALL be kept with the actor `agent`, and with it, with the actor `owner`.

#### Scenario: Several at once
- **WHEN** a comparison allows `settle` for three linked entries and one call settles the three
- **THEN** all three rows show the billed amount, each history has a `set_settlement` by `agent`, and the next comparison offers no `settle`

### Requirement: Settlements that need the owner
A settlement that the block codes of the entry leave to the owner SHALL be refused without `owner_confirmed: true`, with the entry in `details.needs_owner` and its codes in `blocked_by`, and SHALL be stored with it, with the actor `owner`. These codes SHALL be `original_in_base`, `original_missing`, `settlement_reversed`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff` and `evidence_changed`.

#### Scenario: Original in the base currency
- **WHEN** a purchase of 1,000.00 THB is linked to an entry that prints 1,000.00 THB and is billed at 1,010.00 THB, and `set_settlement` comes without and then with `owner_confirmed`
- **THEN** the first is `conflict` with `original_in_base` in `details.needs_owner` and stores nothing, and after the second the row has `base_amount: "1010.00"` and the amount 1,000.00

#### Scenario: No printed original
- **WHEN** the owner linked a purchase of 100.00 USD to an entry of 3,495.00 THB that prints no original amount
- **THEN** a settlement without `owner_confirmed` is refused with `original_missing`, and one with it is stored

#### Scenario: Failed refresh and changed evidence
- **WHEN** the chat cannot be read, or the message of the linked open purchase was read again with a day that does not fit the entry
- **THEN** a settlement without `owner_confirmed` is refused with `refresh_failed` or `evidence_changed`, and one with it is stored, after which the row has `evidence_changed: false`

### Requirement: Evidence of a confirmed settlement
A settlement with `owner_confirmed` SHALL take the present amount, currency, direction and day of the message as the new evidence, and leave the account of the evidence. One without it SHALL leave the evidence as it is.

#### Scenario: Message that names another card
- **WHEN** the message of a linked open purchase was read again with the identifier of another card, and the owner confirms the settlement
- **THEN** the settlement is stored and the row still has `evidence_changed: true`

### Requirement: Refused settlements
A `set_settlement` without `adopt_original` SHALL refuse the whole call as other adjustments do, whoever confirms, in the first list that fits: `stale`; `under_investigation`; `not_linked`, when `link_id` is not the active link of the transaction; `hidden`; `marked_duplicate`; `no_change`, at the billed amount already; `not_settleable`, with `because`; `blocked`, with `draft`, `overlap` or `correction_pending` in `blocked_by`.

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction, and the owner confirms the settlement
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: One of two
- **WHEN** a call settles a purchase that fits and one whose `expected_revision` is stale
- **THEN** the answer is `conflict` with the second in `details.stale`, and neither is settled

#### Scenario: Settled already
- **WHEN** a settled purchase is to be settled again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Settlement with another link
A `set_settlement` whose `link_id` is that of a link that ended, of a reference, or of a link of another transaction, statement or owner SHALL be answered with `not_linked` as an id that nobody has, and the answer SHALL not say which it is.

#### Scenario: Wrong links
- **WHEN** `link_id` is that of an unlinked pair, of a version no longer in force, of a reference, of another transaction, of another owner, or an id that nobody has
- **THEN** each answer is `conflict` with the same content of `details.not_linked` but for the place and the transaction, and nothing changes

### Requirement: Links that no settlement fits
A settlement without `adopt_original` SHALL NOT fit, whoever confirms, with the first of these as `because`: `direction_differs`; for an original printed in another currency than the base currency, `currency_differs` when the transaction has another currency and `amount_differs` when it has another amount; else, for a transaction in the base currency, `amount_differs` when its amount is not the printed original, or without one the billed amount. The amounts SHALL be the shown ones.

#### Scenario: Other original amounts
- **WHEN** a linked purchase of 100.00 USD has 101.00 USD by an accepted correction while its entry prints 100.00 USD, and the owner confirms the settlement
- **THEN** the answer is `conflict` with `amount_differs` in `details.not_settleable`

#### Scenario: Other foreign currency
- **WHEN** the owner linked a purchase of 100.00 USD to an entry that prints 90.00 EUR and confirms its settlement
- **THEN** the answer is `conflict` with `currency_differs`

#### Scenario: Baht alert of a foreign purchase
- **WHEN** an alert of 3,480.00 THB is linked to an entry that prints 100.00 USD
- **THEN** no settlement without `adopt_original` fits, with `currency_differs`

### Requirement: Messages before a settlement
A call with a `set_settlement` SHALL fetch the new messages of the LINE sources of the transactions it settles, after a repeated key was answered, the guard was checked and each of these transactions was found, and before it stores anything. All conditions SHALL then be checked in the same database transaction that writes. A call without a `set_settlement` SHALL ask LINE for nothing.

#### Scenario: Message after the comparison
- **WHEN** a comparison allowed the settlement, a message then changes the amount of the purchase, and the settlement is sent
- **THEN** the call reads the message, answers `conflict` with the transaction in `details.stale`, and nothing is settled

#### Scenario: Repeated key
- **WHEN** a settlement is sent twice with the same `idempotency_key` and arguments, and it was taken back in between
- **THEN** both answers are identical, the second call fetches nothing, and the purchase stays as it was taken back

#### Scenario: Other operations
- **WHEN** a call hides, assigns, reverts, pairs or takes a settlement back
- **THEN** no source is asked

### Requirement: Settlement in a row
A row SHALL have `settlement`: `null` without one, else `billed_amount`, `valuation` with the `base_amount` and `rate` that the row would show without it, and `original`, the `amount` and `currency` of the message or addition under an adopted original, else `null`. With a settlement `base_amount` SHALL be the billed amount, `rate` SHALL be `null` and `converted` false.

#### Scenario: Converted before
- **WHEN** a purchase of 10.00 USD converted at 33.835 is settled at 339.90
- **THEN** its row has `base_amount: "339.90"`, `rate: null`, `converted: false` and `settlement: { "billed_amount": "339.90", "valuation": { "base_amount": "338.35", "rate": "33.835" }, "original": null }`

#### Scenario: No settlement
- **WHEN** a transaction was never settled
- **THEN** its row has `settlement: null`

#### Scenario: Adopted
- **WHEN** the original 100.00 USD of an alert of 3,485.00 THB is adopted at 3,495.00
- **THEN** its row has `settlement: { "billed_amount": "3495.00", "valuation": { "base_amount": "3485.00", "rate": null }, "original": { "amount": "3485.00", "currency": "THB" } }`

### Requirement: Shown value of a settled transaction
While a settlement lies over a transaction, the billed amount SHALL be its value for every list, summary, breakdown, time bucket, compared period, average and unvalued remainder, for the candidates, settlement and arithmetic of a comparison, for the hints of a late alert and for the token of a page. What the message, the addition or a rate gives SHALL stay stored; new reads, corrections with their old values, the change log, late valuation and the balance cross-check SHALL use that.

#### Scenario: Every figure
- **WHEN** a purchase is settled at an amount higher by 10.00
- **THEN** the summary of a list, an analysis by category, by month, with a compared period and with an average all have it with the new amount, and so has a comparison of its statement

#### Scenario: Refund pair
- **WHEN** a purchase of 100.00 USD is paired with its full refund of 100.00 USD and settled, and a period holds both, then only the purchase
- **THEN** the pair cancels in the first period, and the second has the billed amount as outcome

#### Scenario: Late alert after a settlement
- **WHEN** an added purchase whose first billed amount was 300.00 THB is settled at 351.00 THB, and an alert of 352.00 THB for it arrives
- **THEN** both rows name each other in `possible_duplicates`

### Requirement: Taking a settlement back
The operation `unset_settlement` SHALL take away only the settlement and an adopted original, linked or not, by the owner. The link, the purchase date and the account SHALL stay, and the row SHALL show the value that its correction, else its message, its addition or a rate gives by then. It SHALL be refused with `stale`, or `no_change` without a settlement. When nothing else lies over a transaction that is not linked, `evidence_changed` SHALL then be false, but for a hiding, mark or correction.

#### Scenario: Taken back
- **WHEN** a settled purchase with the value 3,485.00 under the settlement is taken back
- **THEN** its row has `base_amount: "3485.00"`, its rate, `settlement: null`, the link and the purchase day, and every total is as before the settlement

#### Scenario: Rate that came late
- **WHEN** a purchase without a value is settled and taken back, once with the rate arriving before and once after the undoing
- **THEN** it has the converted amount and the rate both times

#### Scenario: Nothing to take back
- **WHEN** `unset_settlement` names a transaction without a settlement
- **THEN** the answer is `conflict` with it in `details.no_change`

### Requirement: Remembered reversal of a settlement
After an `unset_settlement` on a linked transaction, the settlement of this link SHALL be blocked by `settlement_reversed`, also after a replacement of the statement gave the link a new id, until the owner confirms a settlement or the link ends. A pair that is linked again after an unlink SHALL begin without it.

#### Scenario: After a replacement
- **WHEN** the owner took a settlement back, and a corrected bill that keeps or moves the link comes in force
- **THEN** the comparison has `settle` for the entry with `allowed: false` and `settlement_reversed`, and `set_settlement` with the new `link_id` is refused without `owner_confirmed`

#### Scenario: Owner changes their mind
- **WHEN** the owner confirms the settlement, and later takes it back and confirms it again
- **THEN** each is stored, and after each confirmation the comparison offers no `settle`

#### Scenario: Linked again
- **WHEN** the owner took the settlement and then the link back, and confirms the link again
- **THEN** `settle` of the entry is not blocked by `settlement_reversed`

### Requirement: New reads of a settled transaction
A new read of the message, an accepted correction and a late valuation SHALL leave a settlement, and change only the value under it and what they change on any other transaction. The base amounts and rates of a correction and of the change log SHALL be those under the settlement.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked settled purchase is read again
- **THEN** no correction is proposed

#### Scenario: Changed message
- **WHEN** the message of an open settled purchase that states 352.00 THB is read again with 353.00 THB
- **THEN** the row still has the billed amount, `settlement.valuation.base_amount` is `"353.00"`, and the `revised` entry of the change log has 352.00 and 353.00

#### Scenario: Accepted correction
- **WHEN** a correction of the amount of a checked settled purchase is proposed and accepted
- **THEN** `correction.old_values` has the base amount under the settlement, and afterwards the row has the billed amount, the new value under it and `evidence_changed: true`

#### Scenario: Rate arrives
- **WHEN** the rate of a settled purchase without a value arrives
- **THEN** the row has the billed amount, the converted amount and rate under `settlement.valuation`, and one `valued` entry in the change log

### Requirement: Settling action of a comparison
A posted entry with an active link SHALL have the action `settle` when its transaction does not show the billed amount, or could adopt the printed original and does not show it, and SHALL have the action `null` when the transaction is hidden, a marked duplicate or under investigation or when neither fits; "Offer of an investigation" goes first. `set_settlement` SHALL carry out exactly what the comparison allows without the owner. After a settlement no action SHALL be offered for the entry.

#### Scenario: Linked foreign purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is linked to a purchase of 100.00 USD with the base amount 3,485.00, or with none
- **THEN** its `automatic_action` is `{ "action": "settle", "allowed": true, "blocked_by": [] }`

#### Scenario: Settled
- **WHEN** the purchase was settled and the statement is compared again
- **THEN** the entry has the difference 0.00 and the action `null`, and `linked` of the arithmetic has 3,495.00 for it

#### Scenario: Nothing to offer
- **WHEN** the linked transaction shows the billed amount and has no original to adopt, is hidden, is marked as a duplicate, or has the original amount in another foreign currency
- **THEN** the action is `null`

#### Scenario: Baht alert
- **WHEN** an alert of 3,485.00 THB, or of 3,495.00 THB, is linked to an entry of 100.00 USD billed at 3,495.00 THB
- **THEN** its `automatic_action` is `{ "action": "settle", "allowed": false, "blocked_by": ["original_unconfirmed"] }`, and after the adoption it is `null`

### Requirement: Blocked settlements
`settle` SHALL be blocked by the codes that block the whole statement, by the codes that block a `link` of the pair, by `correction_pending` when the transaction has a pending correction, by `original_in_base` when the entry prints its original amount in the base currency, by `original_missing` when it prints none, by `original_unconfirmed` when only an adoption fits, and by `settlement_reversed` when the owner took a settlement of this link back.

#### Scenario: Pending correction
- **WHEN** a linked checked purchase has a pending correction and is not at the billed amount
- **THEN** its entry has `settle` with `allowed: false` and `blocked_by: ["correction_pending"]`, and `gaps` does not name it

#### Scenario: Message not read
- **WHEN** the message of a linked foreign purchase failed when it was read again
- **THEN** `settle` is not allowed, blocked by `failed_read`, and the entry shows the message

### Requirement: Boundary and gaps of a settlement
For a `settle`, and an `investigate` of a linked transaction, `near_cutoff` SHALL be judged by the corrected day, else the one that the message or the addition gives, not by the one that the link laid over it. `gaps` SHALL NOT list `correction_pending`, `original_in_base`, `original_missing`, `original_unconfirmed` and `settlement_reversed`.

#### Scenario: Alert of the last day
- **WHEN** the owner confirmed the link of an entry of 24 December with an alert of 25 December, and the period ends on 25 December
- **THEN** `settle` is not allowed, blocked by `near_cutoff`

### Requirement: Settlement after a deletion
Deleting a statement SHALL leave the settlements of its transactions with the evidence they rest on, also when the link had set neither a day nor an account, and SHALL forget a remembered reversal. `revert` SHALL then take the settlement away with everything else that lies over the transaction.

#### Scenario: Bill deleted
- **WHEN** a statement with a settled purchase is deleted
- **THEN** the row has the billed amount and its `settlement`, every total is as before, and after a `revert` it shows what its message says, with no changed evidence

#### Scenario: Evidence of a link that set nothing
- **WHEN** the entry printed only a posting day, the purchase had its card already, it was settled, the statement was deleted, and the message is then read with another amount
- **THEN** the row has `evidence_changed: true` and needs review, until it is reverted

#### Scenario: Bill saved again
- **WHEN** the same bill is saved again and the settled purchase is linked to its entry
- **THEN** the comparison offers no `settle`, and an unlink leaves the settlement of before

### Requirement: Settlement of a moved link
When the owner moves the link of a settled transaction in `activate`, the transaction SHALL take the billed amount of the new entry in the same write when that entry prints an original amount and it has the amount and currency of the transaction, and else SHALL lose the settlement. An adopted one follows "Adoption after a replacement". A transaction without a settlement SHALL get none. A kept link SHALL keep the settlement, but for a new billed amount of an "Automatic activation".

#### Scenario: Corrected billed amount
- **WHEN** a purchase of 100.00 USD settled at 3,495.00 is moved to the corrected entry of 100.00 USD billed at 3,500.00
- **THEN** after the switch its row has `base_amount: "3500.00"`, the answer says so, its history has one `relink` with both amounts, and an unlink shows the value from before the first link

#### Scenario: Owner's case
- **WHEN** a purchase of 1,000.00 THB, settled at 1,010.00 after the owner's yes, is moved to an entry that prints 1,000.00 THB and is billed at 1,012.00 THB
- **THEN** its row has `base_amount: "1012.00"`

#### Scenario: No original any more
- **WHEN** a settled purchase of 100.00 USD is moved to an entry that prints no original amount
- **THEN** its row shows the value of its message, and the next comparison has `settle` for the entry, blocked by `original_missing`

#### Scenario: Kept link
- **WHEN** a corrected bill leaves the entry of a settled purchase as it was
- **THEN** its row but for the `link_id`, its revision and its history are as before, and the comparison offers no `settle`

### Requirement: Answer of a settlement
The element of `adjusted` for `set_settlement` and `unset_settlement` SHALL have `transaction_id`, `revision`, `hidden`, `base_amount`, `rate`, `converted` and `settlement`, as the row has them then. The last four SHALL also be in the answer of a `revert` and in an element of `moved` or `dropped` of `activate` when the transaction was or is settled. Each of these elements SHALL also have `amount` and `currency` when the transaction had or has an adopted original.

#### Scenario: Revert of a settled purchase
- **WHEN** a settled purchase of a deleted statement and one that was only dated by its link are reverted in one call
- **THEN** the first element of `adjusted` has the four fields with `settlement: null`, and the second has none of them

#### Scenario: Adopted
- **WHEN** an original is adopted and another purchase is settled in one call
- **THEN** the first element of `adjusted` has `amount: "100.00"` and `currency: "USD"`, and the second has neither

### Requirement: History of a settlement
The history SHALL have `set_settlement` and `unset_settlement` with actor, reason, evidence, `base_amount`, `rate` and `settled_entry`, the id of the entry or `null`, before and after. A link, unlink, move, deletion or revert SHALL have these three before and after only when the transaction was or is settled or, for a `revert`, corrected. Each SHALL also have the shown `amount` and `currency`, before and after, when the transaction had or has an adopted original.

#### Scenario: Settled and taken back
- **WHEN** a purchase converted to 338.35 at 33.835 is settled by the agent at 339.90 and the owner takes it back
- **THEN** its history has `set_settlement` by `agent` from `{ "base_amount": "338.35", "rate": "33.835", "settled_entry": null }` to `{ "base_amount": "339.90", "rate": null, "settled_entry": "<entry id>" }`, and `unset_settlement` by `owner` with the opposite, each with reason and evidence

#### Scenario: Link without a settlement
- **WHEN** a pair is linked and unlinked and was never settled
- **THEN** no history entry has `base_amount`, `rate` or `settled_entry`

#### Scenario: Adopted and taken back
- **WHEN** the original of an alert of 3,485.00 THB is adopted and taken back
- **THEN** `set_settlement` has `amount: "3485.00"`, `currency: "THB"` before and `amount: "100.00"`, `currency: "USD"` after, and `unset_settlement` the opposite, both by `owner`

### Requirement: Invalid settlements
`invalid_argument` with the place in `details.field`, before any fetch and storing nothing, SHALL be: a `set_settlement` without `link_id`; `link_id`, `owner_confirmed` or `adopt_original` with another operation; an `owner_confirmed` or `adopt_original` that is not a boolean; `adopt_original: true` without `owner_confirmed: true`; and an amount or any other unknown field.

#### Scenario: Amount of the caller
- **WHEN** a `set_settlement` has `billed_amount`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].billed_amount"`, and no source is asked

#### Scenario: Link id for another operation
- **WHEN** an `unset_settlement` has `link_id`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].link_id"`

### Requirement: Settlements are private to their owner
A transaction that the owner does not have SHALL be `not_found` in both operations, alike whether it belongs to another owner or to nobody, before any fetch, and nothing SHALL change. No refusal SHALL tell that a link of another owner exists.

#### Scenario: Transaction of another owner
- **WHEN** owner B settles a transaction of owner A with the link id and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

### Requirement: Adopting a printed original amount
A `set_settlement` with `adopt_original: true` and `owner_confirmed: true` SHALL lay the original amount and currency that the linked entry prints, and its billed amount, over the transaction in one write, with the actor `owner`. It SHALL fit a transaction from a bank message or entered by the owner, whose own currency is the base currency, linked to an entry of the same direction with an original in another currency. The caller SHALL name no amount and no currency.

#### Scenario: Baht alert of a dollar purchase
- **WHEN** a checked purchase of 3,485.00 THB with a category, a tag and a comment is linked with the owner's yes to an entry of 100.00 USD billed at 3,495.00 THB, and `set_settlement` has `adopt_original` and `owner_confirmed`
- **THEN** its row has `amount: "100.00"`, `currency: "USD"`, `base_amount: "3495.00"` and `settlement.original: { "amount": "3485.00", "currency": "THB" }`, and the state, category, tags, comment and day it had, and the outcome of its period is higher by 10.00 in the next call of every tool

#### Scenario: Payment entered by the owner
- **WHEN** a payment of 3,485.00 THB that the owner added by hand is linked to that entry and the original is adopted
- **THEN** its row is as that of the alert, but for its origin

#### Scenario: Billed amount already
- **WHEN** the message says 3,495.00 THB and the entry prints 100.00 USD billed at 3,495.00 THB, and the owner confirms the adoption
- **THEN** the row shows 100.00 USD, `base_amount` stays `"3495.00"`, and every total stays

### Requirement: No adoption without the owner
The server SHALL adopt an original only in a call with both `adopt_original: true` and `owner_confirmed: true`. `adopt_original: true` without `owner_confirmed: true` SHALL be `invalid_argument`. A `set_settlement` without `adopt_original` SHALL be refused for such a pair as "Refused settlements" says, also with `owner_confirmed`.

#### Scenario: One of the two is missing
- **WHEN** the original of a linked baht alert of 3,485.00 THB is to be adopted, once without `owner_confirmed` and once with it but without `adopt_original`
- **THEN** the first is `invalid_argument` with `details.field: "adjustments[0].owner_confirmed"` and asks no source, the second is `conflict` with `currency_differs` in `details.not_settleable`, and nothing is stored

### Requirement: Refused adoptions
With `adopt_original`, `set_settlement` SHALL refuse the call in the first list that fits: `stale`; `under_investigation`; `not_linked`; `hidden`; `marked_duplicate`; `no_change`, when the row shows the adopted original at its billed amount; `not_adoptable`, `because` `direction_differs`, `added_from_statement`, `corrected_amount`, `payment_foreign` or `original_not_foreign`; `paired`, for a side of a refund pair; `blocked`, as for any. The owner's yes SHALL pass the gaps of the evidence.

#### Scenario: Payments that cannot adopt
- **WHEN** the owner confirms the adoption for a payment added from a statement, for an alert of 90.00 EUR linked to an entry of 100.00 USD, and for baht alerts linked to an entry without an original and to one with an original in THB
- **THEN** each is in `details.not_adoptable`, with `added_from_statement`, `payment_foreign`, `original_not_foreign` and `original_not_foreign`, and nothing is stored

#### Scenario: In a refund pair
- **WHEN** the baht purchase is paired with its refund in baht, and the owner confirms the adoption
- **THEN** the answer is `conflict` with it in `details.paired`, the other side as `refund_pair`, and after `unpair_refund` the adoption is stored

#### Scenario: Blocked for everyone
- **WHEN** the statement overlaps with an unconfirmed one, or the checked purchase has a pending correction
- **THEN** the answer is `conflict` with the code in `details.blocked`, and nothing changes

#### Scenario: Gap in the evidence
- **WHEN** the chat cannot be read, or `settle` is also blocked by `near_cutoff`, and the owner confirms the adoption
- **THEN** it is stored

#### Scenario: Adopted already
- **WHEN** an adopted purchase is to be adopted again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`

#### Scenario: Corrected amount
- **WHEN** an alert whose amount was corrected is linked to an entry that prints 100.00 USD, and the owner confirms the adoption
- **THEN** the answer is `conflict` with it in `details.not_adoptable` and `because: "corrected_amount"`, no comparison offers the adoption, and an alert whose day alone was corrected can adopt

### Requirement: Shown amount and currency
The adopted amount and currency SHALL be those shown in every list, for the filters `currency`, `amount_min` and `amount_max`, the breakdown by `currency`, the unvalued remainder, the amounts that a link or move compares, refund pairs, and the pairs and candidates of a comparison, also in place of proposed ones. "Late alert of an added purchase" SHALL hold by the shown values and, under an adoption, by the own ones too. Without an adoption the corrected ones SHALL show, else the own ones.

#### Scenario: Filters and breakdown
- **WHEN** the original 100.00 USD of a baht purchase was adopted
- **THEN** `currency: "USD"` with `amount_min: "100"` and `amount_max: "100"` finds it, `currency: "THB"` does not, and an analysis by `currency` has its 3,495.00 in the group `USD` and none of it in `THB`

#### Scenario: Bill saved again
- **WHEN** the statement of an adopted purchase is deleted, saved again and compared
- **THEN** its entry is `matched` with the purchase by 100.00 USD, `link` is allowed, and once it is linked no action is offered

#### Scenario: Pending correction of an adopted purchase
- **WHEN** the statement of an adopted purchase is deleted, its message is read again with 3,480.00 THB, and a bill with one entry of 100.00 USD of that day and one of 3,480.00 THB three days later, which is outside the days of a pair, is compared
- **THEN** the purchase is a candidate of the entry of 100.00 USD only, and not of the other by the amount that the correction proposes

#### Scenario: Another billed amount after a deletion
- **WHEN** the bill is saved again with 100.00 USD billed at 3,500.00 THB, and the purchase is linked to it
- **THEN** `settle` is allowed, and carried out without `owner_confirmed` the row has `base_amount: "3500.00"`, 100.00 USD and the same `settlement.original`

#### Scenario: Refund in dollars
- **WHEN** an adopted purchase of 100.00 USD is paired with a credit of 100.00 USD
- **THEN** the pair is stored, `refund_pair.fits` is true, and a period with both counts neither

#### Scenario: Adoption undone in a pair
- **WHEN** the adoption of this purchase is taken back
- **THEN** the pair stays, both rows have `refund_pair.fits: false`, and both sides count

### Requirement: Own amount under an adoption
The amount, currency and value of the message or addition SHALL stay stored under an adoption. New reads, corrections with both their sets of values, the change log, rates and late valuation, the balance cross-check, the evidence of a decision and `evidence_changed` SHALL use these. A new read and an accepted correction SHALL leave the adopted values as they are.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked adopted purchase is read again
- **THEN** no correction is proposed, and the row is as before

#### Scenario: Changed message
- **WHEN** the message of an open adopted purchase is read again with 3,480.00 THB
- **THEN** the row still shows 100.00 USD and 3,495.00, `settlement.original.amount` and `settlement.valuation.base_amount` are `"3480.00"`, the `revised` entry of the change log has 3,485.00 and 3,480.00 THB, and the row has `evidence_changed: true` and needs review

#### Scenario: Accepted correction
- **WHEN** the message of a checked adopted purchase is read again with 3,480.00 THB and the owner accepts the correction
- **THEN** `correction` has 3,485.00 THB and 3,480.00 THB, and afterwards the adopted values stay and the row has `evidence_changed: true`

#### Scenario: Balance of the account
- **WHEN** a converted alert follows an adopted purchase on the same account
- **THEN** it is flagged `balance_mismatch` exactly as without the adoption

### Requirement: Adoption taken back as a whole
Original amount, currency and settlement SHALL be taken back together by `unset_settlement`, by `unlink`, by a dropped link, and by `revert` once the statement was deleted, and no operation SHALL take back one of them alone. An `unlink` and a dropped link SHALL give back what lay over the transaction before the link, an earlier adoption included. The deletion of a statement SHALL leave the adoption.

#### Scenario: Three ways back
- **WHEN** the original of a purchase of 3,485.00 THB was adopted, and it is taken back by `unset_settlement`, by `unlink`, or by `revert` after its statement was deleted
- **THEN** each time its row has `amount: "3485.00"`, `currency: "THB"`, `base_amount: "3485.00"` and `settlement: null`, every total is as before the adoption, and its history has the amounts and currencies of both states

#### Scenario: Statement deleted
- **WHEN** the statement of an adopted purchase is deleted
- **THEN** the row but for its link, its revision and its history, and every total, are as before

#### Scenario: Earlier adoption
- **WHEN** an adopted purchase of a deleted bill is linked to the bill saved again, and this link is taken back
- **THEN** the row still shows 100.00 USD and the adopted values of before

### Requirement: Adoption after a replacement
A link that a replacement keeps SHALL keep the adoption. A move of the link of an adopted transaction SHALL be judged by the original amount and currency that the row showed before the switch: with an entry that prints both alike, the original SHALL stay and the billed amount SHALL be that of the new entry; with any other entry, also one without an original, the move SHALL be refused with `amount_differs`.

#### Scenario: Corrected billed amount
- **WHEN** an adopted purchase of 100.00 USD is moved to the corrected entry of 100.00 USD billed at 3,500.00 THB
- **THEN** its row has 100.00 USD, `base_amount: "3500.00"` and the same `settlement.original`, and an unlink then shows 3,485.00 THB

#### Scenario: Other original
- **WHEN** the owner moves this link to an entry of 101.00 USD, of 100.00 EUR, or of 3,495.00 THB without an original
- **THEN** each answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Kept link
- **WHEN** a corrected bill leaves the entry of an adopted purchase as it was
- **THEN** the row keeps 100.00 USD, 3,495.00 and `settlement.original`

#### Scenario: Dropped link
- **WHEN** the owner drops the link of the adopted purchase
- **THEN** the row shows 3,485.00 THB, and the element of `dropped` says so

### Requirement: Adoption and the version before
A schema step SHALL store the adopted amount and currency beside the settlement, and the database SHALL refuse an adoption without a settlement. A ledger with adoptions that the previous version opened SHALL have them unchanged when this version opens it again.

#### Scenario: Read by the previous version
- **WHEN** a ledger with an adopted purchase is opened by the previous version, read, and opened by this version again
- **THEN** the columns that the previous version reads hold 3,485.00 THB, and afterwards the row, the link, the history and every total are as before

#### Scenario: Guard off
- **WHEN** a ledger with an adopted purchase and one that can adopt is opened with the guard `off`
- **THEN** `set_settlement` with `adopt_original` is refused with `writes_disabled` and asks no source, a repeated call with a stored key gets its answer, and rows, figures and comparisons are as before

#### Scenario: Other owner
- **WHEN** owner B adopts for a transaction of owner A with the link id and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

### Requirement: Judgement of an automatic activation
Each page of a review SHALL have `automatic: { "allowed", "blocked_by" }`. `blocked_by` SHALL name every reason that holds against putting the staged version in force without the owner, each once, in the order of "Reasons of the bill" and then "Reasons of a link". `allowed` SHALL be `true` exactly when it is empty. The judgement SHALL change nothing else of the review.

#### Scenario: Only a foreign purchase billed anew
- **WHEN** a purchase of 100.00 USD is linked and settled at 3,485.00 THB, and the staged version bills it at 3,495.00 THB with closing balances 10.00 higher
- **THEN** the review has `automatic: { "allowed": true, "blocked_by": [] }`, and its link still is an item with `entry_changed`

#### Scenario: Several reasons
- **WHEN** the staged version also has another day for a baht purchase, and the message of another link says something new
- **THEN** `blocked_by` is `["entries_changed", "evidence_changed"]`

### Requirement: Differences that an automatic activation allows
The two versions SHALL be compared by the card, dates, time, description, direction, original amount and currency and kind of their entries, and by the billed amount for each entry that is informational, or prints no original amount in a currency other than that of the statement. A posted entry, purchase or credit, that prints one SHALL be allowed another billed amount. Page numbers, the page count and the order of cards and entries SHALL be no difference.

#### Scenario: Other pages only
- **WHEN** the staged version has the same entries in another order, on other pages and with another page count
- **THEN** `automatic.allowed` is `true`, and an automatic activation settles nothing

#### Scenario: Foreign refund
- **WHEN** a linked credit of 20.00 USD is billed at 699.00 THB in place of 697.00 THB, and the closing balances are 2.00 lower
- **THEN** `automatic.allowed` is `true`

#### Scenario: Changed entry without a link
- **WHEN** only a foreign entry that no payment is linked to is billed anew
- **THEN** `automatic.allowed` is `true`, and an automatic activation changes no payment

### Requirement: Reasons of the bill
These SHALL be in `automatic.blocked_by`, in this order: `draft`; `overlap` for one that is not reviewed; `statement_changed` for another statement date, reference, currency, period, period basis or other cards; `entries_changed` for an entry that is new, missing or differs otherwise; `totals_changed` for another opening balance, or a closing balance that does not follow from the entries; `entries_alike`; `stale_replay`; `refresh_failed`; and `not_caught_up`.

#### Scenario: Other entries
- **WHEN** the staged version has, each in a case of its own, 101.00 USD in place of 100.00 USD, another billed amount of a baht purchase or of an informational entry, a new entry, a missing one, another description, another day, or an entry under another card of the bill
- **THEN** each review has `entries_changed`

#### Scenario: Other bill
- **WHEN** the staged version has, each in a case of its own, another statement date, reference or period, or a section under a card that the version in force does not have
- **THEN** each review has `statement_changed`

#### Scenario: Other balances
- **WHEN** the opening and closing balances of the staged version are both 5.00 higher and its entries are the same
- **THEN** the review has `totals_changed`

#### Scenario: Total that does not follow
- **WHEN** a foreign purchase is billed 10.00 higher and a closing balance is 12.00 higher
- **THEN** the review has `draft` and `totals_changed`, and an automatic activation is `conflict` with `blocked`

#### Scenario: Refresh that fails
- **WHEN** the source of the statement cannot be read while the review fetches
- **THEN** the review has `refresh_failed`, and the same staged version is allowed after a fetch that works

#### Scenario: Overlap
- **WHEN** the staged version overlaps with another statement and the owner has not confirmed it
- **THEN** the review has `overlap`, and not once it is confirmed

### Requirement: Entries that cannot be told apart
Entries that say the same but for a billed amount that may differ SHALL be paired by equal billed amounts when both versions bill them at the same amounts, each as often, and in any way when the staged version bills all of them at one amount. Else `blocked_by` SHALL have `entries_alike`. Another number of them SHALL be `entries_changed`.

#### Scenario: Several new amounts
- **WHEN** two linked taxis of 10.00 USD of one day are billed at 340.00 and 340.00, and the staged version bills them at 341.00 and 342.00
- **THEN** the review has `entries_alike`

#### Scenario: One new amount
- **WHEN** the staged version bills both at 341.00
- **THEN** `automatic.allowed` is `true`, and an automatic activation settles both at 341.00

#### Scenario: One of three rose
- **WHEN** three such entries billed at 170.00, 170.00 and 175.00 are billed at 170.00, 175.00 and 175.00
- **THEN** the review has `entries_alike`

### Requirement: Stale replay of a bill
`blocked_by` SHALL have `stale_replay` when the staged version says what a version says that was in force before the present one, page numbers, page count, order and `period_basis` aside. A version that was staged and taken away, by `discard` or by staging another one, SHALL be none. An older version of which it is not known whether it was in force SHALL count as one that was.

#### Scenario: Older bill sent again
- **WHEN** a version billed at 3,495.00 replaced one billed at 3,485.00, and the first one is staged again, with the same or with other page numbers
- **THEN** the review has `stale_replay`, an automatic activation is refused, and the owner can still activate it with decisions

#### Scenario: Staged and discarded
- **WHEN** a version was staged and discarded, a later one was put in force, and the discarded one is staged again
- **THEN** the review has no `stale_replay`

#### Scenario: Replaced while it was staged
- **WHEN** a version was staged, another was staged in its place and put in force, and the first is staged again
- **THEN** the review has no `stale_replay`

#### Scenario: Unknown past
- **WHEN** a version below the one in force was stored before the upgrade, and its content is staged after it
- **THEN** the review has `stale_replay`

### Requirement: Reasons of a link
These SHALL follow in `automatic.blocked_by`, in this order: `unread_messages`, `failed_read`, `deferred_read` and `near_cutoff`, as they block a settlement; `evidence_changed`; `correction_pending`; `hidden`; `marked_duplicate`; `settlement_reversed`, when the owner took the settlement of the link back; `original_differs`, when the payment does not show the original amount and currency of its entry; and `under_investigation`, when the payment or the entry of a link that is billed anew is.

#### Scenario: Each reason of a changed link
- **WHEN** the payment of a purchase that is billed anew, each in a case of its own, has unread or failed messages of its days, a message day at the end of the period, a pending correction, is hidden, is a marked duplicate, had its settlement taken back by the owner, or says only baht and has no adopted original
- **THEN** each review has the reason of that case alone, an automatic activation changes nothing, and the review by the owner works as before

#### Scenario: Message that waits for a new read
- **WHEN** the fetch of the review stops before a message of the days of such a payment is read again
- **THEN** the review has `unread_messages` and `deferred_read`

### Requirement: Links that a reason holds for
`evidence_changed` SHALL hold for any link. The other "Reasons of a link" SHALL hold only for a link whose entry is billed anew, also when its payment is at the billed amount already. A reference SHALL give no reason and SHALL settle nothing.

#### Scenario: Unchanged link
- **WHEN** each of these reasons but `evidence_changed`, each in a case of its own, holds for a link whose entry is billed as before, and another purchase is billed anew
- **THEN** `automatic.allowed` is `true`, and after an automatic activation the payment of the unchanged link has another `link_id`, and its values, revision and history are as before

#### Scenario: Unchanged entry, changed message
- **WHEN** the message of a payment says something new, its entry is billed as before, and another purchase is billed anew
- **THEN** the review has `evidence_changed`

#### Scenario: Settled payment
- **WHEN** the payment of an entry that is billed anew is settled at the old amount, and a message of its day failed to be read
- **THEN** the review has `failed_read`

### Requirement: Automatic activation
`activate` with `automatic: true` and `order_basis` SHALL, when nothing is in `blocked_by`, put the staged version in force, keep every link and reference, and settle the payment of each link whose entry is billed anew at the new amount, in one database transaction. It SHALL take no decision of the owner. State, category, tags, comment, day and account of a payment SHALL stay, also of a checked one, and an adopted original SHALL stay adopted. No payment SHALL be added, removed or hidden.

#### Scenario: Newer bill
- **WHEN** a checked purchase of 100.00 USD with a category is settled at 3,485.00, the staged version bills it at 3,495.00 with totals 10.00 higher, and the agent activates it automatically
- **THEN** the staged version is in force, all links are kept, the row shows `base_amount: "3495.00"` with its category and state, and the outcome of its period is higher by 10.00

#### Scenario: Not settled yet, added and adopted
- **WHEN** the links of the bill are of a purchase that was not settled yet, of one that was added from the bill, and of one with an adopted original, and all are billed anew
- **THEN** after one automatic activation each row shows the new billed amount, and the adopted one its original and `settlement.original` as before

#### Scenario: Interrupted
- **WHEN** any write of the switch fails
- **THEN** the previous version, its links, every settlement and every total are as before, and the same call succeeds later

#### Scenario: Taken back later
- **WHEN** after the switch a settlement is taken back, or its link is taken back
- **THEN** the row shows the value that it had without a settlement, or what it had before its first link

### Requirement: Basis of the order
An automatic activation SHALL have `order_basis`: `printed` when the bill shows that it is the newer one, `owner` when the owner said so. The server SHALL NOT check it. It SHALL be kept in the answer and in the history of each payment that the switch settles.

#### Scenario: Kept with the history
- **WHEN** a newer bill is activated with `order_basis: "owner"` and the settled payment is listed with its history
- **THEN** the last entry of the history has `order_basis: "owner"`, and an entry of any other change has no `order_basis`

### Requirement: Settlements of an automatic activation in the history
Each payment that an automatic activation settles SHALL have its revision raised by one and one `set_settlement` in its history, with the actor `agent`, the reason of the call, the new entry as evidence, `order_basis`, and the values of "History of a settlement" before and after. A link whose entry is billed as before SHALL change neither history nor revision nor value.

#### Scenario: Both amounts
- **WHEN** a purchase settled at 3,485.00 is settled at 3,495.00 by an automatic activation
- **THEN** its history has `set_settlement` by `agent` from `base_amount: "3485.00"` and the old entry to `base_amount: "3495.00"` and the new one

#### Scenario: Later message
- **WHEN** after the switch the message of the payment is read anew and says another amount
- **THEN** the row has changed evidence, as it would have without the switch

### Requirement: Answer of an automatic activation
The answer SHALL have the fields of every confirming `activate`, with `moved`, `dropped` and `overlaps_confirmed` empty and `kept` counting every link and reference, and `order_basis` and `settled`, one element for each payment that it settled, in the order of the entries of the previous version. The answer of an `activate` that is not automatic SHALL have neither key.

#### Scenario: One purchase of two
- **WHEN** a bill with two linked purchases is replaced automatically and one is billed at 3,495.00 in place of 3,485.00
- **THEN** `kept` is 2, and `settled` has one element with `old_base_amount: "3485.00"` and `base_amount: "3495.00"`

#### Scenario: Repeated call
- **WHEN** the call is repeated with its `idempotency_key`, also after another version was put in force
- **THEN** the answer is the stored one, and nothing changes

### Requirement: Settled payment in the answer of an activation
An element of `settled` SHALL have `old_link_id`, `link_id`, `link_revision`, `entry_id`, `transaction_id`, `revision`, `old_base_amount`, the value of the row before, and the four fields of a settled row, with `amount` and `currency` for an adopted original, as in "Answer of a settlement".

#### Scenario: Adopted original
- **WHEN** a purchase with an adopted original of 100.00 USD is settled at 3,495.00 in place of 3,485.00
- **THEN** its element has `amount: "100.00"`, `currency: "USD"`, `old_base_amount: "3485.00"`, `base_amount: "3495.00"`, `rate: null`, `converted: false` and `settlement` with its `original`

### Requirement: Invalid automatic activations
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: `automatic` or `order_basis` without the four arguments of a confirming `activate`; `automatic` that is not `true`; `automatic: true` with `decisions` or `overlap_ids`, or without an `order_basis` of `printed` or `owner`; and `order_basis` without `automatic`.

#### Scenario: Order not named
- **WHEN** a confirming `activate` has `automatic: true` and no `order_basis`
- **THEN** the answer is `invalid_argument` with `details.field: "order_basis"`, and no source is asked

#### Scenario: Decision in an automatic call
- **WHEN** a confirming `activate` has `automatic: true`, `order_basis` and `decisions`
- **THEN** the answer is `invalid_argument` with `details.field: "decisions"`

### Requirement: Refused automatic activations
An automatic activation that does not fit SHALL change nothing and be `conflict` with the first that holds: `writes_disabled`; another revision, with `current_revision`; `nothing_staged`; `blocked` for a staged draft; `statement_exists`; `stale_token`; and `not_automatic` with `details.blocked_by`. The call SHALL fetch new messages first and judge again in the transaction of the switch.

#### Scenario: Reason that came after the review
- **WHEN** the review allowed it, and the fetch of the confirming call fails
- **THEN** the answer is `conflict` with `not_automatic` and `blocked_by: ["refresh_failed"]`, and the previous version stays in force

#### Scenario: Stale token
- **WHEN** a linked payment changes after the review, or the call has another revision than the statement
- **THEN** the answer is `conflict` with `stale_token`, or with the `current_revision`, and nothing changes

### Requirement: Later bills and settled purchases
A later statement that names a settled purchase of an earlier one for information SHALL change neither the settlement nor the totals of the earlier period, also with a confirmed reference to it. An adjustment that a later statement posts as an entry of its own SHALL be a payment of its own.

#### Scenario: Named again
- **WHEN** a purchase is settled at 3,485.00 on the first bill, and the second one prints it for information at 3,495.00 and the owner confirms the reference
- **THEN** its row and the totals of the first period are as before

#### Scenario: Posted adjustment
- **WHEN** the second bill posts an adjustment of 10.00 THB for that purchase as an entry of its own, and it is added
- **THEN** the ledger has a payment of 10.00 more on the day of that entry, and the purchase stays at 3,485.00 on its own bill

### Requirement: Automatic activation across an upgrade
A version that was staged before the upgrade SHALL be judged and activated as one that was staged after it. The previous version SHALL be able to read and change a ledger that this version wrote, and what it leaves unknown about earlier versions SHALL only add a `stale_replay`.

#### Scenario: Staged before the upgrade
- **WHEN** a ledger at step 21 has a linked, settled purchase and a staged version that bills it anew, and is opened by this version
- **THEN** the review allows it, and an automatic activation settles the purchase at the new amount

#### Scenario: Other owner
- **WHEN** owner B reviews or activates a statement of owner A automatically with the token and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

### Requirement: Hiding only by the owner
Only the operation `hide` SHALL hide a transaction, with the actor `owner`. No read, automatic action, addition, link or activation SHALL hide one, and no comparison SHALL offer it as an action.

#### Scenario: Alert without an entry
- **WHEN** a bill is compared and an alert of its period has no entry
- **THEN** the alert is `ledger_only`, it still counts, and its item has no action that hides it

### Requirement: Possible duplicates of a hidden transaction
While a transaction is hidden, no other one SHALL name it in `possible_duplicates`. The hidden one SHALL still name the copies of its message that are shown.

#### Scenario: One of two copies hidden
- **WHEN** one of two transactions that name each other is hidden, and restored later
- **THEN** the other one has `possible_duplicates: []` while it is hidden, and names it again afterwards

### Requirement: Message of a hidden alert
Hiding a transaction of a bank message SHALL remember the amount, currency, direction, day and account identifier of the message and the account or card that it names. While the message says another of these, the row SHALL have `evidence_changed: true`. The same identifier, or another one of the same account or card, SHALL NOT count as another one. No read, template change, rate or requested range SHALL show the row again. `restore` SHALL forget what was remembered.

#### Scenario: Read again without a change
- **WHEN** a hidden alert is read again unchanged, its template changes only its merchant code, its rate arrives and its range is requested again
- **THEN** it is still hidden with `evidence_changed: false`, and it is in no list, count or total

#### Scenario: Other amount, currency, direction, day or account
- **WHEN** the message of an unchecked hidden alert then says another amount, currency, direction, day or account, each in a case of its own
- **THEN** the row has `hidden: true`, `evidence_changed: true`, `needs_review: true` and `counts_in_totals: false`, the filter `needs_review: true` finds it without `hidden`, and every total is as before

#### Scenario: Old text again
- **WHEN** the message of such a row says again what it said at the hiding
- **THEN** the row has `evidence_changed: false` and `needs_review: true` does not find it

#### Scenario: Restored
- **WHEN** a hidden alert with changed evidence is restored
- **THEN** its row has `evidence_changed: false`, shows what the message says now, and counts

#### Scenario: Checked alert
- **WHEN** the message of a checked hidden alert is read with another amount, and the owner accepts the correction
- **THEN** `needs_review: true` finds it with its pending `correction` and `evidence_changed: false` before, and with `evidence_changed: true` afterwards, until the evidence is accepted or the row restored

#### Scenario: Identifier that becomes a card
- **WHEN** an alert with an unknown account identifier is hidden, and a card gets this identifier later
- **THEN** the row has `evidence_changed: false`

#### Scenario: In review before
- **WHEN** a linked alert with changed evidence is hidden
- **THEN** `needs_review: true` still finds it, until the evidence is accepted

### Requirement: Message of a marked duplicate
A duplicate mark on a transaction of a bank message SHALL remember its message as "Message of a hidden alert" says, with what the message says after the corrections that the same call accepts, and the row SHALL have `evidence_changed: true` while the message says something else. Pointing the mark elsewhere SHALL remember the present message, sending the same mark again SHALL change nothing, and taking the mark off SHALL forget it.

#### Scenario: Changed message of a duplicate
- **WHEN** the message of an unchecked marked alert says another amount, currency, direction, day or account, each in a case of its own
- **THEN** `needs_review: true` finds the row with its `duplicate_of` and `evidence_changed: true`, until the owner accepts the evidence or takes the mark off

#### Scenario: Mark from before the upgrade
- **WHEN** a ledger with a marked alert is upgraded from step 22, and the message then says another amount
- **THEN** the row has `evidence_changed: false` after the upgrade and `true` after the new read

#### Scenario: Same mark again
- **WHEN** the message of a marked alert changed and the same `duplicate_of` is sent again
- **THEN** `duplicates` counts nothing, and the row still has `evidence_changed: true`

#### Scenario: Correction in the same call
- **WHEN** one call accepts a correction of the amount of a checked alert and marks the alert as a duplicate
- **THEN** the row has `evidence_changed: false`

### Requirement: Accepting changed evidence
The operation `accept_evidence` of `adjust_transactions` SHALL make what the message of a transaction says now the evidence of its link, its assignment, what a deleted statement left, its hiding, its duplicate mark and its correction. `evidence_changed` SHALL then be `false`, and a further change SHALL be reported again. It SHALL change no shown value, link, settlement, account, category or total, and SHALL ask no source. The entry of the answer SHALL also have `evidence_changed: false`.

#### Scenario: Day outside the entry
- **WHEN** the message of a linked open transaction says a day far from its entry, and the owner sends `accept_evidence`
- **THEN** its row differs from before only in `evidence_changed: false`, `needs_review` and its revision, all totals are the same, and another amount afterwards gives `evidence_changed: true`

#### Scenario: Other card
- **WHEN** a link ties an alert to card A, its message then names card B, and the owner sends `accept_evidence`
- **THEN** the row still belongs to card A with `evidence_changed: false`, and a message that then names a third card or none gives `evidence_changed: true`

#### Scenario: Unlinked afterwards
- **WHEN** the evidence of a linked transaction was accepted and the link is taken back
- **THEN** the row has the day, account, settlement and assignment that lay over it before the link

#### Scenario: Assigned, left by a deletion, hidden or marked
- **WHEN** a transaction that was assigned, one whose statement was deleted, a hidden alert and a marked one each have changed evidence, and one call accepts all four
- **THEN** each has `evidence_changed: false`, and is assigned, dated, hidden and marked as before

#### Scenario: History of an acceptance
- **WHEN** an acceptance is listed with `include_adjustment_history: true`
- **THEN** its entry has the operation `accept_evidence`, the actor `owner`, the reason, the evidence, the time, the revision, `old_values: { "evidence_changed": true }` and `new_values: { "evidence_changed": false }`

### Requirement: Change after an acceptance
After an acceptance, a transaction with a link, or with what one left, SHALL have `evidence_changed: true` while its message says another amount, currency or direction than then, or another day that is also outside the days of the pair, or names neither the accepted account or card nor that of the decision. An identifier that names none SHALL count as another one unless it is the accepted one, as SHALL a missing one. For one that was only assigned the account or card alone SHALL count.

#### Scenario: Assigned alert that loses its identifier
- **WHEN** an alert is assigned to card A, its message then names card B, the owner accepts it, and the message is read again without an identifier
- **THEN** the row has `evidence_changed: true`

#### Scenario: Card of the decision again
- **WHEN** a link ties a transaction to card A over its message, which names card B, the owner accepts it, and the message then names card A
- **THEN** the row has `evidence_changed: false`

### Requirement: Refused acceptances
An `accept_evidence` that does not fit SHALL refuse the whole call with `conflict`, and `details` SHALL name it in the first list that fits: `stale`, with `current_revision`; `correction_pending`; `no_change`, without changed evidence; and for a linked transaction `wrong_account`, `direction_differs` or `amount_differs`, with `link_id`, exactly where a link of this pair with `owner_confirmed` would be refused for this reason now.

#### Scenario: Other original amount or direction
- **WHEN** the message of a linked open transaction says another amount in the same currency, or another direction
- **THEN** the answer is `conflict` with it in `details.amount_differs` or `details.direction_differs`, nothing changed, and after an unlink the row has no changed evidence

#### Scenario: Card by the message alone
- **WHEN** a linked transaction has its card only by its message, and the message now names a card of another account
- **THEN** the answer is `conflict` with it in `details.wrong_account`

#### Scenario: Nothing to accept
- **WHEN** an entry names a transaction without changed evidence, one with a pending correction and one with an older revision
- **THEN** the answer is `conflict` with them in `no_change`, `correction_pending` and `stale`, and none changed

### Requirement: Accepted message in later decisions
An account or card that the owner accepted SHALL stay accepted, so that the same message is not reported again, when the transaction is linked or assigned or its link is moved while the message still names it, when its settlement is confirmed, and when its statement is deleted. A link, move or assignment made over another message SHALL take that message instead, and end the acceptance.

#### Scenario: Moved link
- **WHEN** an alert is assigned to a card and linked, its message then names another card, the owner accepts it, and the link is moved to a corrected entry
- **THEN** the row has `evidence_changed: false`

#### Scenario: Another message at a new link
- **WHEN** an assigned alert whose message named another card was accepted, the message then has an unknown identifier, and the owner confirms a link to an entry of the assigned card
- **THEN** the link takes the present message as its evidence, and the row has `evidence_changed: false`

#### Scenario: Another message at an assignment
- **WHEN** the owner accepted that a linked alert names no account, its statement is deleted, its message then has an unknown identifier, and the owner assigns it to card A
- **THEN** the row belongs to card A and has `evidence_changed: false`

#### Scenario: Confirmed settlement
- **WHEN** the message of a linked purchase that names another card was accepted, and the owner confirms its settlement
- **THEN** the row has `evidence_changed: false`

#### Scenario: Deleted statement
- **WHEN** an assigned alert is linked to an entry with only a posting day, its message names another card, the owner accepts it, and the statement is deleted
- **THEN** the row has its assigned card and `evidence_changed: false`

### Requirement: Correcting a transaction
The operation `correct` of `adjust_transactions` SHALL lay the values of its `correction` over the amount, currency, day and time of a transaction of any origin without an active link, with the actor `owner`. `correction` SHALL have at least one of `amount`, `currency` (only with `amount`), `date` and `time` (only with `date`). State, category, tags, comment, marks, direction, merchant text, account and origin SHALL stay, and no source and no rate SHALL be asked for.

#### Scenario: Amount of an alert
- **WHEN** a checked alert of 120.00 THB with a category, tags and a comment is corrected to `amount: "125.00"`
- **THEN** its row has `amount: "125.00"`, `base_amount: "125.00"` and `corrected.original.amount: "120.00"`, every figure of its period is 5.00 higher in the next call, and state, category, tags, comment, day and time are as before

#### Scenario: Added payment
- **WHEN** a payment added by hand, and one added from a statement whose link was taken back, each of 120.00 THB, are corrected to 125.00 THB
- **THEN** both show 125.00 and count 5.00 more, with the same id and origin

#### Scenario: Several in one call
- **WHEN** one call corrects two payments and the second entry is refused
- **THEN** neither is corrected

### Requirement: Fields of a correction
`amount` without `currency` SHALL be in the shown currency. A `date` SHALL be the shown day; with a `time` in the timezone of the source its instant SHALL be shown, and without one no time. Hours and minutes in the minute of the own or shown instant SHALL keep that instant. A later `correct` SHALL replace the fields that it names, `date` and `time` as one. A field with its own value again SHALL have no correction; the own day without a `time` SHALL show the own time again.

#### Scenario: Only the fields named
- **WHEN** an alert of 120.00 THB of 10 December is corrected to 125.00 THB, then to 9 December 14:30, and then to `amount: "130.00"`
- **THEN** it shows 130.00 THB and 9 December 14:30 in the timezone of its source, and `corrected.original` is the same each time

#### Scenario: Day without a time
- **WHEN** an alert of 10 December 14:32 is corrected to `date: "2026-12-09"`
- **THEN** it shows 9 December with `occurred_at: null`, is in the lists and figures of that day only, and its amount, base amount and rate are as before

#### Scenario: Time alone wrong
- **WHEN** the alert is corrected to its own day with the `time` 18:05
- **THEN** it shows this instant, and `corrected.original.occurred_at` is that of 14:32

#### Scenario: Back to the own values
- **WHEN** an alert of 10 December 14:32 corrected in amount and day gets its own amount again, and then `date: "2026-12-10"`
- **THEN** after the first the amount has no correction and the day still has, and after the second `corrected` is `null` and 14:32 shows again

#### Scenario: Same currency kept
- **WHEN** an alert of 10.00 USD corrected to 350.00 THB is corrected to `amount: "360"`
- **THEN** it shows 360.00 THB

#### Scenario: Day of a deleted statement
- **WHEN** an alert kept the purchase day of a deleted statement and its day is corrected
- **THEN** the corrected day shows, and `overrides.purchase` is `null`

### Requirement: Corrected row
A row SHALL have `corrected`: `null` without a correction, else `original` with the `amount`, `currency`, `date`, `occurred_at`, `base_amount` and `rate` that its message or addition gives by now, whichever of them the correction changed.

#### Scenario: Only the day corrected
- **WHEN** the day of a converted alert of 10.00 USD is corrected
- **THEN** `corrected.original` has its amount, currency, base amount and rate, equal to those of the row, and its own day and instant

#### Scenario: Settled later
- **WHEN** a corrected foreign purchase is linked and settled
- **THEN** `settlement.valuation` has the value of the corrected amount, and `corrected.original` the value of the message

### Requirement: Shown values of a corrected transaction
The corrected amount, currency, day, time and value SHALL be those of the transaction for every list with its order and cursor, the filters by amount, currency and period, `unvalued`, summaries, breakdowns, time buckets, compared periods and averages, the review start, refund pairs, possible duplicates and late alerts, and the candidates, settlement and arithmetic of a comparison, there also in place of proposed ones. A purchase date, an adoption and a settlement SHALL lie over them.

#### Scenario: Every reader
- **WHEN** a payment of 120.00 THB of November is corrected to 10.00 USD and a day in December at a stored rate
- **THEN** `currency: "USD"` with `amount_min` and `amount_max` of 10 finds it and `currency: "THB"` does not, only December has it in lists, summaries, breakdowns by currency and month and in a compared period, and a list by date that is read in pages has it once at its new place

#### Scenario: Refund of the corrected amount
- **WHEN** a purchase of 120.00 THB is corrected to 125.00 THB and paired with a credit of 125.00 THB
- **THEN** the pair is stored with `fits: true`, and after a `revert` of the purchase both rows have `fits: false` and count

#### Scenario: Pending correction of the message
- **WHEN** the message of a checked alert corrected to 125.00 THB is read again with 200.00 THB, and a bill with an entry of 125.00 THB of its day and one of 200.00 THB three days later, which is outside the days of a pair, is compared
- **THEN** the alert is a candidate of the entry of 125.00 only, and not of the other by the amount that the message proposes

### Requirement: Value of a corrected amount
A corrected amount in the base currency SHALL be its own base amount. Another one SHALL be converted at the stored rate of the day that the row shows once it is corrected; without that rate the transaction SHALL be unvalued. An amount in the base currency that the message states SHALL NOT be used. A correction of the day or time alone, a link, a move and an unlink SHALL change no value that is there; while there is none, a corrected day SHALL be the day whose rate is asked for.

#### Scenario: Stored rate
- **WHEN** a payment of 120.00 THB is corrected to 10.00 USD and the ledger has the rate 33.835 of its shown day
- **THEN** it has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Amount and day together
- **WHEN** one `correct` names 10.00 USD and another day, and the rates of both days are stored
- **THEN** the rate of the new day is used

#### Scenario: Day later
- **WHEN** the day of this payment is corrected afterwards
- **THEN** its base amount and rate stay

#### Scenario: Stated amount
- **WHEN** a message gives 10.00 USD and also 352.00 THB, and the payment is corrected to 12.00 USD at the rate 33.835
- **THEN** its base amount is 406.02

### Requirement: Late rate of a corrected amount
A refresh SHALL ask for the missing rate of a corrected amount under the rules of "Rates asked for", and when it has the rate SHALL store the value, raise the revision and log one entry `valued` with the corrected amount, currency and day before and after. The value of the message or addition under it SHALL be valued as without the correction.

#### Scenario: Rate arrives
- **WHEN** a payment is corrected to 10.00 USD without a stored rate, and the next refresh gets it
- **THEN** between the two it is in `unvalued` as 10.00 USD and in no figure, and afterwards it counts at the rate and the change log has one more `valued` entry

#### Scenario: Both without a rate
- **WHEN** an alert of 5.00 EUR without a rate is corrected to 10.00 USD, a refresh gets both rates, and the row is reverted
- **THEN** the row counts 10.00 USD at its rate, and after the `revert` 5.00 EUR at its own rate

### Requirement: Own values under a correction
What the message or the addition says SHALL stay stored under a correction. New reads, proposed corrections with both their sets of values, the change log of a read, the balance cross-check, the check of a template write, and the evidence of a decision SHALL use it. A new read and an accepted proposed correction SHALL leave the corrected values as they are.

#### Scenario: Unchanged message
- **WHEN** the unchanged message of a checked corrected alert is read again
- **THEN** no correction is proposed, and the row is as before

#### Scenario: Changed message
- **WHEN** the message of an open alert of 120.00 THB corrected to 125.00 THB is read again with 122.00 THB
- **THEN** the row shows 125.00 THB, `corrected.original` has 122.00 for amount and base amount, and the row has `evidence_changed: true` and needs review

#### Scenario: Accepted proposal
- **WHEN** the message of a checked alert corrected to 125.00 THB is read again with 122.00 THB, and the owner accepts the proposed correction
- **THEN** `correction` has 120.00 and 122.00, and afterwards the row shows 125.00, `corrected.original.amount` is `"122.00"` and `evidence_changed` is true

#### Scenario: Checks of the account and the template
- **WHEN** a converted alert follows a corrected one on its account, and a template is previewed over both
- **THEN** the balance flag and the preview are exactly as without the correction

### Requirement: Message of a corrected alert
Each `correct` that leaves a correction on a transaction of a bank message SHALL remember its message as "Message of a hidden alert" says, and the row SHALL have `evidence_changed: true` while the message says another amount, currency, direction, day or account. `accept_evidence` SHALL accept the present message. When the correction ends, that SHALL be forgotten; an unlink SHALL leave it.

#### Scenario: Each fact
- **WHEN** the message of a corrected alert then says another amount, currency, direction, day or account, each in a case of its own
- **THEN** the row has `evidence_changed: true`, `needs_review: true` finds it, and its corrected values are shown

#### Scenario: Accepted
- **WHEN** the owner accepts such a message
- **THEN** the row has `evidence_changed: false` with its corrected values, and another amount afterwards is reported again

#### Scenario: Unlinked
- **WHEN** the owner confirmed a link of such a row and takes it back
- **THEN** the row has its corrected values and `evidence_changed: false`

#### Scenario: Reverted
- **WHEN** the owner reverts such a row
- **THEN** it shows what the message says now, with `evidence_changed: false`

#### Scenario: Added payment
- **WHEN** a payment without a message is corrected
- **THEN** its row never has changed evidence for it

### Requirement: Refused corrections
A `correct` that does not fit SHALL refuse the whole call, in the first list that fits: `stale`; `linked`, with an active link; `hidden`; `marked_duplicate`; `correction_pending`; `settled`, with a settlement that a deleted statement left; `paired`, for a side of a refund pair; `no_change`, when the row would show and keep what it has. Nothing SHALL be stored, and a transaction of another owner SHALL be `not_found`.

#### Scenario: Each reason
- **WHEN** a `correct` comes with an old revision, and one each for a linked, a hidden, a marked and a paired row, a row with a pending correction and one with a retained settlement
- **THEN** each answer is `conflict` with the row in its list and in no other, with `current_revision`, the link and statement, `duplicate_of` or `refund_pair` where the reason has one, and nothing is stored

#### Scenario: Nothing new
- **WHEN** a row of 120.00 THB is corrected to `amount: "120"` and `currency: "THB"`, or a corrected one to its corrected values
- **THEN** the answer is `conflict` with it in `details.no_change`

#### Scenario: Order
- **WHEN** a linked, hidden row is corrected with an old revision, and then with the current one
- **THEN** it is in `details.stale` first and in `details.linked` then

### Requirement: Invalid corrections
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a `correct` without `correction`; `correction` with another operation; one that is no object, is empty or has an unknown field; `currency` without `amount`; `time` without `date`; an `amount` that is no text, not above zero or has more digits than its currency; a currency, day or time of a wrong form; and a day before 2000-01-01 or after tomorrow in the timezone of the source.

#### Scenario: Each fault
- **WHEN** an entry has one of these faults
- **THEN** the answer is `invalid_argument` and `details.field` names the entry and the field, such as `adjustments[0].correction.currency`

#### Scenario: Digits of the shown currency
- **WHEN** a row that shows JPY is corrected to `amount: "10.5"`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[0].correction.amount"`

### Requirement: Corrected transaction in a comparison
After a correction the transaction SHALL be compared, linked and settled by its shown values. A link SHALL lay its day over the corrected one, and an unlink SHALL give the corrected values back. The deletion of a statement SHALL leave the correction as it is.

#### Scenario: Amount conflict resolved
- **WHEN** an alert of 120.00 THB is an `amount_difference` of an entry of 125.00 THB, and is corrected to 125.00 THB
- **THEN** the next comparison has the pair as `matched`, `link` is allowed, and once it is linked the difference of the linked payments is zero

#### Scenario: Unlinked
- **WHEN** an alert corrected to 125.00 THB and 9 December is linked to an entry of 8 December and unlinked
- **THEN** it shows 8 December while it is linked, and 125.00 THB and 9 December afterwards, not 120.00 THB

#### Scenario: Foreign purchase
- **WHEN** an alert is corrected to 10.00 USD, linked to an entry of 10.00 USD billed at 340.00 THB, settled, and the settlement is taken back
- **THEN** it counts 340.00 while it is settled, and the value of 10.00 USD at its rate afterwards

#### Scenario: Token of a comparison
- **WHEN** a statement is compared, and one of its candidates is then corrected
- **THEN** a link with the old `comparison_token` is refused with `stale_comparison`

### Requirement: History of a correction
`adjustment_history` SHALL have an entry `correct` with actor, reason, evidence, time and revision, and `old_values` and `new_values` with the shown `amount`, `currency`, `date`, `occurred_at`, `base_amount` and `rate`, beside the account and card; the `revert` of a corrected transaction SHALL have them too. The entry of the answer SHALL have the values that the row shows now, with `converted`, `settlement` and `corrected`.

#### Scenario: Corrected and reverted
- **WHEN** an alert of 120.00 THB is corrected to 125.00 THB and reverted, and listed with `include_adjustment_history: true` after a restart
- **THEN** the `correct` has 120.00 before and 125.00 after, the `revert` the opposite, each for amount and base amount, with the reason and evidence of its call

### Requirement: Correction and the version before
A ledger with corrections that the previous version opened SHALL have them unchanged when this version opens it again. The columns that the previous version reads SHALL hold the facts of the message or the addition. No log SHALL hold merchant text, a reason or evidence of a correction.

#### Scenario: Read by the previous version
- **WHEN** a ledger with a corrected alert and a corrected added payment is opened by the previous version, read, and opened by this version again
- **THEN** the previous version shows the facts of the message and the addition, and afterwards rows, history and totals are as before

#### Scenario: Other owner
- **WHEN** owner B corrects a transaction of owner A with the revision that A sees
- **THEN** the answer is `not_found`, and both ledgers are unchanged

### Requirement: Opening an investigation
`reconcile_transactions` SHALL have the action `investigate` with `transaction_id`, `expected_revision`, `reason`, `evidence` and `idempotency_key`, and `statement_id`, `entry_id` and `comparison_token` together or none of them. With an entry it SHALL fetch and judge the token as `link` does. It SHALL open one investigation of the transaction and change nothing else of it but its revision and history. The answer SHALL have `transaction_id`, `revision` and `investigation`.

#### Scenario: Differing amount
- **WHEN** an alert of 120.00 THB is the `amount_difference` of an entry of 125.00 THB, and the agent sends both without `owner_confirmed`
- **THEN** the row has the investigation with both ids, reason, evidence, the id of its message and `opened_by: "agent"`, its revision is one higher, and its category, state and every total are as before

#### Scenario: After a restart
- **WHEN** the server is started again and the statement is compared
- **THEN** the entry is `amount_difference` with the reasons `amount_differs` and `under_investigation` and the action `null`, and the list shows the same investigation

#### Scenario: Without an entry
- **WHEN** the owner has an alert investigated that no bill names, with `owner_confirmed: true`
- **THEN** it has an investigation with `statement_id: null`, `entry_id: null` and `opened_by: "owner"`, and no source was asked

#### Scenario: Retried
- **WHEN** the call is sent twice with its key and arguments
- **THEN** both answers are the same, and there is one investigation and one history entry

### Requirement: Offer of an investigation
An entry that is not under investigation SHALL have the action `investigate` when it is `amount_difference`, and, in place of `settle`, when it is linked to a transaction, neither hidden nor marked, whose message says another amount than the evidence of the link, in the currency of the entry, that is not the amount of the entry. The codes that block a `link` SHALL block it, but `evidence_changed`. Without `owner_confirmed` only an allowed offer for this very transaction SHALL be carried out.

#### Scenario: Offered
- **WHEN** an entry is `amount_difference` and nothing of the evidence is missing
- **THEN** its `automatic_action` is `{ "action": "investigate", "allowed": true, "blocked_by": [] }`

#### Scenario: Message changed after the link
- **WHEN** an open alert of 125.00 THB is linked to an entry of 125.00 THB, and its message is read again with 130.00 THB
- **THEN** the entry has the reasons `linked` and `evidence_changed` and the allowed action `investigate`

#### Scenario: Way back to a link
- **WHEN** that pair is investigated, unlinked, corrected to 125.00 THB and resolved as `corrected`
- **THEN** the owner can link the pair again

#### Scenario: Gap in the evidence
- **WHEN** the message of the candidate of such an entry could not be read again
- **THEN** the action is blocked by `failed_read`, and without the owner the call is `needs_owner` with this code

#### Scenario: Other transaction
- **WHEN** the agent names the entry with a transaction that is not its candidate
- **THEN** the answer is `conflict` with `needs_owner`

#### Scenario: Other change of the message
- **WHEN** the message of a linked alert now says another day, another currency, or the amount of the entry
- **THEN** the action is not `investigate`

#### Scenario: Message accepted
- **WHEN** an alert of 120.00 THB was corrected to 125.00 THB and linked, its message then says 130.00 THB, and the owner accepts the evidence
- **THEN** the action was `investigate` before and is not any more

### Requirement: Refused investigations
An `investigate` that does not fit SHALL be `conflict`, store nothing, and have in `details.reason` the first that holds of `stale_comparison`, `blocked` (a draft or an unconfirmed overlap), `stale`, `under_investigation` (of the transaction or the entry), `hidden`, `marked_duplicate`, `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `direction_differs`, `currency_differs`, `no_difference` and `needs_owner`. Only `needs_owner` SHALL end with `owner_confirmed`.

#### Scenario: Each reason
- **WHEN** each of these holds in a case of its own, also with `owner_confirmed: true` but for `needs_owner`
- **THEN** the answer has this reason, with the `current_revision`, `investigation_id`, `duplicate_of`, link or blocking codes where there is one, and row, history and comparison are as before

#### Scenario: Same amount
- **WHEN** the row shows the amount of the entry
- **THEN** the answer is `no_difference`, unless the pair is linked and its message says another amount than the evidence of the link and than the entry

#### Scenario: Alert that no bill has
- **WHEN** a LINE-only alert is sent without `owner_confirmed`
- **THEN** the answer is `conflict` with `needs_owner`, and nothing is stored

#### Scenario: Entry in another investigation
- **WHEN** the entry of an open investigation is sent with another transaction
- **THEN** the answer is `under_investigation` with the id of the open one

### Requirement: Investigation in a row
A row SHALL have `investigation`, `null` without an open one, else `investigation_id`, `revision`, `statement_id`, `entry_id`, `reason`, `evidence`, `message_id`, `opened_at` and `opened_by`. The filter field `under_investigation` SHALL be a boolean that matches exactly the rows with and without one. Such a row SHALL be listed and counted as before, and `needs_review: true` SHALL find it whatever its day and state.

#### Scenario: Found
- **WHEN** a checked alert dated before the `review_from` of its source is put under investigation
- **THEN** `under_investigation: true` and `needs_review: true` return it, `under_investigation: false` and `needs_review: false` do not, and the total of its month is as before

#### Scenario: Hidden while it is open
- **WHEN** the owner hides an alert under investigation
- **THEN** `needs_review: true` returns it, `under_investigation: true` alone does not, and with `hidden: true` it does

#### Scenario: Added row
- **WHEN** a payment that was added by hand is under investigation
- **THEN** its `message_id` is `null`

### Requirement: Pair left alone during an investigation
While an investigation is open, `link` of its transaction or its entry with any partner, `set_settlement` of the transaction with and without `adopt_original`, an addition of the entry or of one whose candidates have the transaction, and a link or reference that `activate` moves to either SHALL be refused as `under_investigation` with the `investigation_id`, also with `owner_confirmed`, and change nothing.

#### Scenario: Every write of the pair
- **WHEN** each of these calls comes with and without `owner_confirmed`
- **THEN** each is `conflict` with this reason before any other of the pair, and rows, links, statement version and totals are as before

#### Scenario: Automatic activation
- **WHEN** a staged bill changes the billed amount of a linked purchase that is under investigation
- **THEN** its review has `automatic.blocked_by: ["under_investigation"]`, and the automatic call is `conflict` with `not_automatic`

#### Scenario: Settlement of a changed message
- **WHEN** a linked purchase was corrected to the 100.00 USD of its entry and has not the billed value, its message now says 90.00 USD, so that `investigate` is offered, and `set_settlement` comes without `owner_confirmed`
- **THEN** it is refused as `needs_owner` with `evidence_changed` in `blocked_by`

### Requirement: Steps that stay possible during an investigation
While an investigation is open, `unlink`, a dropped link, `correct`, `revert`, `hide`, `restore`, `assign`, `accept_evidence`, `unset_settlement`, a refund pair, a duplicate mark, category, tags, comment, and the deletion of the statement SHALL work as without it, and SHALL leave it open.

#### Scenario: Steps of the owner
- **WHEN** the owner unlinks, corrects, hides, restores, assigns, categorises, comments and marks a transaction under investigation
- **THEN** each is stored, and the row still has the same `investigation_id`

### Requirement: Resolving an investigation
The action `resolve` SHALL take `investigation_id`, `expected_revision` of the investigation, `outcome`, `reason`, `evidence` and `idempotency_key`, ask no source, change no amount and hide nothing. It SHALL end the investigation with the outcome `corrected`, `hidden`, `duplicate`, `different_payments` or `confirmed` only when the ledger shows it. The answer SHALL have both ids and revisions, `outcome`, `resolved_at`, `statement_id` and `entry_id`.

#### Scenario: Corrected
- **WHEN** an alert of 120.00 THB is corrected to the 125.00 THB of its entry and resolved as `corrected`
- **THEN** the row has `investigation: null`, the next comparison has the pair as `matched`, and it can be linked

#### Scenario: Refused as stale
- **WHEN** the `expected_revision` is not that of the investigation
- **THEN** the answer is `conflict` with `stale` and `current_revision`

#### Scenario: Resolved already
- **WHEN** a resolved investigation is resolved again with a new key
- **THEN** the answer is `conflict` with `already_resolved` and the stored `outcome`

#### Scenario: Retried
- **WHEN** a `resolve` is sent again with its key after the investigation was opened again
- **THEN** the stored answer returns and the investigation stays open

### Requirement: Outcomes that hold in the ledger
`corrected` SHALL need a correction of the row, `hidden` a hidden row, `duplicate` a duplicate mark, `different_payments` an entry to which the row is not linked, and `confirmed` a row neither hidden nor marked. With an entry, `corrected` and `confirmed` SHALL also need the row to show the original amount and currency of the entry. Else the answer SHALL be `conflict` with `not_resolved`, `missing` and the amounts of both, and the investigation SHALL stay open.

#### Scenario: A reason alone
- **WHEN** the amounts still differ, and the owner resolves as `confirmed`, and then as `corrected` after a correction to a third amount
- **THEN** both are `not_resolved` with `missing: "amount"`, and the investigation stays open with its revision

#### Scenario: Step not done
- **WHEN** an outcome comes before its step
- **THEN** `missing` is `correction`, `hidden`, `duplicate_mark`, `entry` or `unlink`, and for `confirmed` of a hidden or marked row `restore` or `unmark`

#### Scenario: Different payments
- **WHEN** an investigation with an entry is resolved as `different_payments`
- **THEN** the entry has `pairing_rejected` for the transaction in the next comparison, as after an unlink

#### Scenario: Without an entry
- **WHEN** an alert that no bill has is resolved as `confirmed`
- **THEN** it is stored, and the alert counts as before

### Requirement: Investigation opened again
When `restore`, a duplicate mark taken off, or a `correct` or `revert` that changes the shown amount or currency takes back what the latest outcome of this kind rests on, the same write SHALL open it again with its reason, evidence and time, and raise its revision and that of the transaction. `corrected` without an entry SHALL also open when the correction ends. While another one of the transaction is open, none SHALL be opened. The answer of `adjust_transactions` SHALL name the investigation.

#### Scenario: Restored
- **WHEN** an investigation was resolved as `hidden`, and the alert is restored
- **THEN** the same answer has `investigation` with its id and the last `revision` of the row, and the row has it again with the first reason

#### Scenario: Reverted and unmarked
- **WHEN** the correction of one that was resolved as `corrected` is reverted, and the mark of one resolved as `duplicate` is taken off
- **THEN** each is open again

#### Scenario: Another one is open
- **WHEN** a second investigation of the restored alert is open
- **THEN** it stays the only open one

#### Scenario: Entry has another payment
- **WHEN** the entry of the hidden alert was linked to another payment before the restore
- **THEN** the investigation opens with `entry_id: null`, and the link of the other payment and its settlement work as before

#### Scenario: Step that leaves the amount
- **WHEN** only the day of a payment is corrected after the outcome `confirmed`
- **THEN** nothing is opened

### Requirement: Investigation over a replacement and a deletion
A switch of versions SHALL move the investigations of an unchanged entry, and an automatic one those of every entry, to the entry in its place. When the entry has none, or its statement is deleted, the investigation SHALL stay on the transaction, open or resolved as it was, with `statement_id: null` and `entry_id: null`, and follow the rules without an entry. Both SHALL raise its revision and add nothing to the history of the transaction.

#### Scenario: Entry kept
- **WHEN** a bill with an investigated entry is replaced by one that keeps this entry
- **THEN** the row has the investigation with the new `entry_id`, and the next comparison shows the reason `under_investigation`

#### Scenario: Entry billed anew
- **WHEN** an automatic activation bills an entry anew that is under investigation and has no link
- **THEN** the investigation goes to the entry in its place

#### Scenario: Entry gone
- **WHEN** the staged version does not have the entry any more, or the statement is deleted
- **THEN** the row has the investigation without ids of a bill, `confirmed` is accepted, and `different_payments` is `not_resolved` with `missing: "entry"`

### Requirement: History of an investigation
`adjustment_history` SHALL have an entry `investigate` for an opening, `resolve` for an outcome and `reopen_investigation` for an opening again, each with actor, reason, evidence, time, revision, and `old_values` and `new_values` with `under_investigation`, `investigation_id`, `entry_id` and the `outcome` where there is one. A reopening SHALL have a reason that names the step.

#### Scenario: Opened, resolved and opened again
- **WHEN** an investigation is opened by the agent, resolved as `hidden` and opened again by a restore
- **THEN** the history has `investigate` by `agent`, `hide`, `resolve` with the outcome, `restore` and `reopen_investigation` in this order, with the reasons that were sent

### Requirement: Invalid investigations
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: a missing or unused argument; only some of `statement_id`, `entry_id` and `comparison_token`; an `expected_revision` below 1; an unknown `outcome`; and a reason or evidence that is empty, over 500 characters or holds a full card number. No answer or log SHALL repeat the text.

#### Scenario: Entry without a token
- **WHEN** an `investigate` has `statement_id` and `entry_id` only
- **THEN** the answer is `invalid_argument` with `details.field: "comparison_token"`

#### Scenario: Unknown outcome
- **WHEN** a `resolve` has the outcome `ignored`
- **THEN** the answer is `invalid_argument` with `details.field: "outcome"`

#### Scenario: Card number
- **WHEN** the reason holds a full card number
- **THEN** the answer is `invalid_argument`, and neither the answer, the log nor the ledger has it

### Requirement: Investigations are private to their owner
A transaction, statement, entry or investigation that the owner does not have SHALL be `not_found` with the field, as an id that nobody has, and nothing SHALL be stored. No log SHALL hold merchant text, a reason or evidence of an investigation.

#### Scenario: Other owner
- **WHEN** owner B sends an `investigate` with the transaction, and a `resolve` with the investigation, of owner A
- **THEN** both answers are `not_found`, and both ledgers are unchanged

### Requirement: Investigations with the guard off
With the guard `off`, `investigate`, `resolve` and a confirmed addition SHALL be `conflict` with `writes_disabled` and ask no source, while a repeated key gets its stored answer. Rows, lists, history and comparisons SHALL show what was stored. A duplicate mark taken off SHALL open its investigation again as with `on`.

#### Scenario: Guard off
- **WHEN** a ledger with an open and a resolved investigation is opened with the guard `off`
- **THEN** new calls are refused and fetch nothing, a stored key gets its answer, and the row, the filter and the comparison are as before

### Requirement: Investigations and the version before
A ledger with investigations that the previous version opened, read and wrote to SHALL have them unchanged when this version opens it again. A statement that the previous version deleted SHALL leave its investigations without an entry.

#### Scenario: Round trip
- **WHEN** a ledger with an open investigation, a resolved one and a confirmed addition is opened by the previous version and by this one again
- **THEN** rows, investigations, outcomes, rejected pairings, history and totals are as before

#### Scenario: Deleted by the previous version
- **WHEN** the previous version deletes the statement of an investigated entry
- **THEN** the deletion works, and here the investigation is open with `entry_id: null`

### Requirement: Confirmed addition
An element of `entries` SHALL be able to have `owner_confirmed: true` with a `reason`: the owner says that no payment in the ledger is this posting. It SHALL then be added whatever its result but for a linked and an informational entry, and in spite of `outside_period`, `unparsed_message`, `failed_read` and `deferred_read`. It SHALL be `not_addable` with the codes in `blocked_by` for `draft`, `overlap`, `refresh_failed`, `not_caught_up`, `unread_messages` and `card_unidentified`.

#### Scenario: Only other payments
- **WHEN** an entry is `ambiguous` with two alerts of other purchases, and the owner confirms the addition with a reason
- **THEN** one payment is added and linked with the revision 2 and `add_confirmed` in its history, and a repeat adds nothing

#### Scenario: After the outcome
- **WHEN** an investigation was resolved as `different_payments`, and its entry is added with the yes of the owner
- **THEN** the ledger has both payments, and the entry is linked to the added one

#### Scenario: Gaps that the owner passes
- **WHEN** an entry is posted outside the period, or a message of its days is plausible and unparsed, failed or deferred
- **THEN** it is refused without the yes and added with it

#### Scenario: Gaps that nobody passes
- **WHEN** the statement is a draft or has an unconfirmed overlap, the fetch failed or did not catch up, messages are unread, or the card has no identifier
- **THEN** it is refused with the yes too, and nothing is stored

#### Scenario: Entry without any day
- **WHEN** a posted entry prints no complete day, so that its statement is a draft
- **THEN** it is refused with the yes too, with `draft` in `blocked_by`

### Requirement: Candidates of a confirmed addition
A confirmed addition SHALL, in the same write, remember every transaction that the comparison names for the entry as rejected for it. None of them and the added payment SHALL name each other in `possible_duplicates` nor need review for it, also after an unlink, a replacement or a deletion of the statement.

#### Scenario: No possible double
- **WHEN** an entry of 120.00 THB has an alert of 120.00 THB of another purchase as candidate and is added with the yes
- **THEN** neither row names the other, the alert needs no review for it, and after the statement is deleted this is still so

#### Scenario: Later alert
- **WHEN** an alert that was no candidate arrives afterwards with the amount and day of the added payment
- **THEN** both rows name each other as before

### Requirement: Entry that was added before
While a payment that an addition stored for this entry is neither hidden nor a marked duplicate and has no active link, a confirmed addition of the entry SHALL be refused as `added_before` with its `transaction_id`. This SHALL also hold for the entry that takes the place of an unchanged one, or that such a payment was moved to.

#### Scenario: Unlinked and counting
- **WHEN** an entry was added and unlinked, and is sent again with the yes
- **THEN** the answer is `added_before` with the id of the payment, and once the owner hid it the entry can be added

#### Scenario: Replaced bill
- **WHEN** the bill of an entry whose added payment was unlinked is replaced by one that keeps the entry, and the new entry is sent with the yes
- **THEN** the answer is `added_before`

#### Scenario: Added for another entry
- **WHEN** a candidate of the entry is a payment that was added from another entry
- **THEN** it does not refuse the addition

#### Scenario: Upgraded ledger
- **WHEN** an entry whose added payment was unlinked before the upgrade to step 25 is sent with the yes
- **THEN** the answer is `added_before`

### Requirement: Closing a statement
`reconcile_transactions` SHALL have the action `close` with `statement_id`, `comparison_token`, `expected_revision` of the statement and `idempotency_key`, all required, and no other argument. It SHALL fetch first as `link` does, judge every condition inside the write, and then set the state `reconciled` with `closed_at` and a revision higher by one. The answer SHALL have `statement_id`, `state`, `closed_at` and `revision`. No transaction, link or total SHALL change.

#### Scenario: Complete bill
- **WHEN** a bill of two card sections has every entry linked at its billed amount, its other alerts are hidden, marked, deferred or linked to another bill, and `close` is sent
- **THEN** the state is `reconciled` with `closed_at`, `list` and `get` show it also after a restart, and every total, row and revision of a transaction is as before

#### Scenario: Only informational entries left
- **WHEN** every posted entry is linked and an informational entry names nothing
- **THEN** the bill can be closed

### Requirement: Closure in a comparison
A comparison SHALL answer `closure` with `closable`, true when no condition fails, and `unresolved`, a list of `code` and `count` in a fixed order. `count` SHALL be the number of entries or transactions, and `null` for a code of the statement, the evidence or the balances. Each item SHALL have `resolved`, false when a code is about it. `closure` SHALL allow and block no other action.

#### Scenario: Two things open
- **WHEN** a bill has one entry without a link and two alerts without an entry, and the rest is resolved
- **THEN** `closable` is false, `unresolved` has `entry_open` with 1, `transaction_open` with 2 and `linked_difference` with `null`, and only these three items have `resolved: false`

#### Scenario: Nothing open
- **WHEN** every condition holds
- **THEN** `closable` is true, `unresolved` is empty, and every item has `resolved: true`

#### Scenario: Before the fetch works again
- **WHEN** a bill is otherwise resolved and the fetch of its chat fails
- **THEN** `unresolved` has `refresh_failed` with `null`, and every item has `resolved: true`

### Requirement: Statement and evidence of a closure
A statement SHALL not be closable while it is a draft (`draft`), has an unconfirmed overlap (`overlap`) or a staged version (`staged_version`), while `refresh_failed` or `not_caught_up` hold for its source, while messages from before the end of the searched days are unread (`unread_messages`), and while one of these days, or of a linked or remaining transaction, failed to be read (`failed_read`) or is to be read again (`deferred_read`). One that no template reads SHALL prevent nothing.

#### Scenario: Each alone
- **WHEN** a bill whose entries and payments are all resolved has an unconfirmed overlap, a staged version, a failed fetch, a chat that is not caught up, unread messages, a failed message or a message to be read again
- **THEN** `unresolved` has exactly this code

#### Scenario: Unparsed message
- **WHEN** the chat has a message of the period that no template reads
- **THEN** the bill is closable

### Requirement: Entries of a closure
A posted entry without an active link SHALL be `entry_open`. A linked transaction SHALL be `hidden_link` when it is hidden, `duplicate_link` when it is marked, `not_at_billed_amount` when its base amount is missing or not the billed amount, and `possible_double` while it and another one are a late alert and its added purchase and the alert is not `checked`. An informational entry SHALL need nothing.

#### Scenario: Linked payment without a value
- **WHEN** a linked payment of USD 10 has no rate and no settlement
- **THEN** the bill has `not_at_billed_amount`

#### Scenario: Hidden payment
- **WHEN** a linked payment is hidden
- **THEN** the bill has `hidden_link` and no other code

#### Scenario: Late alert
- **WHEN** a late alert of an added, linked payment is deferred and not checked
- **THEN** the bill has only `possible_double`, and none once the owner has checked the alert

### Requirement: Remaining transactions of a closure
Every transaction without an entry that a comparison lists SHALL be `transaction_open`, unless it is linked to another statement, hidden, marked as a duplicate or deferred by this statement. A refund pair SHALL resolve nothing. A transaction with a known card or account that no section could hold SHALL not be asked for, unless it was added from this statement.

#### Scenario: Unassigned alert before the period
- **WHEN** an unassigned alert of a searched day before the period is on no entry
- **THEN** the bill is not closable until it is linked, assigned, deferred `elsewhere`, hidden or marked

#### Scenario: Known only by its account
- **WHEN** an alert of the period names the account and no card, and the bill has a section of a card
- **THEN** the bill has `transaction_open` until the alert is resolved

#### Scenario: Card of another bill
- **WHEN** the account has a payment of the period with a card that the bill does not have
- **THEN** it prevents nothing

#### Scenario: Pair of refund
- **WHEN** a purchase and its refund, both without an entry, are paired
- **THEN** both are `transaction_open`

### Requirement: Transactions asked for on other days
Besides those of "Transactions without an entry" a comparison SHALL list, when no entry names it, each unassigned transaction of all searched days, and on any day each one that is deferred to the statement and each one that was added from an entry of any version of it, is neither hidden nor marked and has no active link.

#### Scenario: Unassigned alert outside the period
- **WHEN** an unassigned alert that no entry names is dated two days before the period, inside the days that are searched
- **THEN** it is `ledger_only` with the reason `unassigned`, and one of a card of the bill on that day is in no result

#### Scenario: Payment that lost its link
- **WHEN** a payment added from the bill was unlinked and a late alert took its entry, or a replacement took its entry away and no other one names it, and its day is outside the period
- **THEN** it is `ledger_only` until it is linked, hidden or marked

#### Scenario: Entry still open
- **WHEN** a payment added from the bill was unlinked and nothing took its entry
- **THEN** the entry names it with `pairing_rejected`, and the bill has `entry_open`

### Requirement: Reasons of a deferred transaction
A transaction without an entry SHALL have the reason `deferred_here` when another statement deferred it to this one and `deferred` when this one deferred it, after its other reasons and before `under_investigation`, whatever its result. An entry without a link that names a transaction deferred to this statement SHALL have `deferred_here` too.

#### Scenario: Deferred twice
- **WHEN** a payment of 24 December was deferred to this bill and this bill defers it again
- **THEN** it is `ledger_only` with the reasons `deferred_here` and `deferred`, in this order

#### Scenario: Candidate
- **WHEN** a payment deferred to this bill fits one of its entries
- **THEN** the entry is `matched` with the reason `deferred_here`, and can be linked as every other pair

### Requirement: Open questions of a closure
A linked transaction, and a remaining one that is not linked to another statement, SHALL keep the statement open with `evidence_changed`, `correction_pending` and `under_investigation`, also when it is hidden, marked or deferred. `under_investigation` SHALL also count every open investigation that names an entry of the version in force, whatever the day of its transaction, each once.

#### Scenario: Hidden, marked and deferred alerts
- **WHEN** the message of a hidden and of a marked alert says another amount than at the decision, and that of an assigned and deferred alert names another card
- **THEN** the bill has `evidence_changed` with 3, and is not closable until the owner accepts the evidence or decides anew

#### Scenario: Investigation dated before the period
- **WHEN** an open investigation names an entry of the bill and a payment dated before the period
- **THEN** the bill has `under_investigation` with the count 1

### Requirement: Exact balances of a closure
Opening balance plus debits minus credits SHALL be exactly the closing balance, in billed minor units, in each section and for the whole, for the entries (`extracted_difference`) and for the linked transactions at their shown base amounts (`linked_difference`). No tolerance, explanation or confirmation SHALL pass a difference.

#### Scenario: One satang
- **WHEN** the balances of one section differ by 0.01
- **THEN** the bill is a draft, and has `draft` and `extracted_difference`

#### Scenario: Differences that offset each other
- **WHEN** a linked payment counts 5.00 more than billed in one section and another one 5.00 less in the other section
- **THEN** the bill has `not_at_billed_amount` with 2 and `linked_difference`

### Requirement: Refused closings
A `close` SHALL store nothing and be answered with the first that holds: `writes_disabled`; `not_found`; `conflict` with `current_revision` for another revision of the statement; `stale_comparison`; `already_closed` with `closed_at`; `not_closable` with `unresolved`, where each code also has `items` with `entry_id` and `transaction_id`, at most 100, or `null`, and `overlap` has `statement_ids`.

#### Scenario: Message after the comparison
- **WHEN** an alert of the period arrives after the comparison and `close` fetches it
- **THEN** the answer is `conflict` with `stale_comparison`, and the statement stays `open` with its revision

#### Scenario: Failed fetch
- **WHEN** the fetch of `close` fails after a comparison with `closable: true`
- **THEN** the answer is `conflict` and nothing is stored

#### Scenario: Not closable
- **WHEN** `close` has the current token and revision of a bill with an open entry
- **THEN** the answer is `conflict` with `not_closable` and `entry_open` with the id of the entry, and nothing is stored

#### Scenario: Closed twice
- **WHEN** a closed statement is compared and `close` is sent with a new key
- **THEN** the answer is `conflict` with `already_closed`, and `closed_at` and the revision are unchanged

### Requirement: Closed statement in the reads
A statement in `list` and `get` SHALL have `closed_at`, a time only while its state is `reconciled`, else `null`, and `reopened`, `null` or `reasons` and `at` from the time it was opened again until it is closed again. The `statement` of a comparison SHALL show both, and `overlaps` SHALL show the state `reconciled` of another statement.

#### Scenario: Three states
- **WHEN** one statement was never closed, one is closed and one was opened again, and all are listed after a restart
- **THEN** they are `open` with `null` in both, `reconciled` with `closed_at`, and `open` with `closed_at: null` and the reasons and time of the reopening

### Requirement: Closed statement in the other actions
`preview`, `save`, `stage`, `discard`, `activate`, `compare`, `confirm_overlap`, links and `delete` SHALL treat a closed statement as an open one, wherever this specification says so of an open statement. `stage` and `discard` SHALL leave it closed. Putting a version in force, by the owner or automatically, SHALL open it.

#### Scenario: Staged version
- **WHEN** a changed version is staged for a closed bill, and a refresh with nothing new follows
- **THEN** the bill stays `reconciled` with the same `closed_at`, and its comparison has `staged_version`

#### Scenario: Version in force
- **WHEN** the staged version of a closed bill is activated, by the owner or automatically
- **THEN** the bill is `open` with the revision of the answer, and `reopened.reasons` begins with `version_changed`

#### Scenario: Same and changed content
- **WHEN** a closed bill is previewed and saved with the same content, previewed and saved with another amount, and deleted
- **THEN** the first is `unchanged`, the second `save_as: null` with a `replacement` and `conflict` with `statement_open`, and the deletion works with its two calls

### Requirement: Opening a closed statement again
A write after which a condition of the closure fails SHALL set a closed statement to `open` in the same transaction, with `reopened: { reasons, at }`, `closed_at: null` and a higher revision. Left aside SHALL be `staged_version`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read` and `deferred_read`. It SHALL stay open until it is closed again.

#### Scenario: Messages
- **WHEN** a refresh or a template change brings a new alert of a card and day of a closed bill, another amount of a linked, hidden, marked or deferred alert, a proposed correction, or a late alert of a linked payment
- **THEN** the bill is `open` in the next read, with the codes that hold as reasons and the time

#### Scenario: Steps of the owner
- **WHEN** on a closed bill a payment is unlinked, a linked one is hidden, marked, settled anew or put under investigation, a hidden one is restored, a mark is taken off, a deferral is taken back, a payment is added by hand in the period, or an unassigned one of the period that was deferred `elsewhere` is assigned to a card of the bill
- **THEN** each opens the bill in its own write

#### Scenario: Records and other bills
- **WHEN** a card is added or its identifier changed so that payments come into scope, a linked card is moved to another account, an overlapping statement is saved, or another statement that held a payment of the period is deleted
- **THEN** the closed bill is `open`

#### Scenario: Cause goes away
- **WHEN** the cause is undone, such as an alert that is hidden again
- **THEN** the bill stays `open` with its first reasons, and after a new comparison `close` works and `reopened` is `null`

### Requirement: Closed statement that says something else
A closed statement SHALL be opened in the same way when the version in force (`version_changed`), the coverage (`coverage_changed`), or without another version which transactions are linked or what they show (`linked_row_changed`), is another one than at the closing, and when a deferral of the statement ended (`deferral_ended`). These reasons SHALL come first, in this order, before the codes of the conditions.

#### Scenario: Conditions still hold
- **WHEN** a linked purchase of a closed bill adopts the original of its entry and still shows the billed amount
- **THEN** the bill is `open` with `linked_row_changed` as its only reason

### Requirement: What leaves a closed statement closed
A category, tags, a comment, a merchant that makes no late alert, a refund pair, a failed or late fetch, a message that no template reads, a staged version, and a change of a transaction that the statement does not ask for SHALL leave a closed statement closed, with its `closed_at`. The revision of the statement SHALL stay too, but that `stage` and `discard` raise it as for an open one.

#### Scenario: Harmless writes
- **WHEN** each of these happens to a closed bill
- **THEN** it is `reconciled` with the same `closed_at`, and with the same revision but for the staged version, where it is that of the answer of `stage`

#### Scenario: Two closed bills
- **WHEN** a payment that the first bill deferred is linked on the second, both are closed, and it is unlinked there
- **THEN** only the second is opened, and the bills of another owner of the same chat are unchanged

### Requirement: Work of a refresh on closed statements
A refresh that stores no message and changes no transaction SHALL judge no statement, also when it tries again to read a message that failed before.

#### Scenario: Nothing new
- **WHEN** an owner has twelve closed bills and a refresh brings nothing
- **THEN** no bill is judged

### Requirement: Deferring a payment
`reconcile_transactions` SHALL have the action `defer` with `statement_id`, `comparison_token`, `to`, `transactions` (1 to 100 of `transaction_id` and `expected_revision`), `reason` and `idempotency_key`, all required. The owner says that these `ledger_only` payments are not of this bill: `next_bill`, on a later bill of this account, or `elsewhere`, on another card, account or an earlier bill. It SHALL fetch nothing, store all or none, and keep them listed and counted.

#### Scenario: Payment at the end of the period
- **WHEN** the owner defers an alert of the last day to the next bill
- **THEN** the answer has its new revision, `to` and `deferred_at`, it is `ledger_only` with the reason `deferred` and `resolved: true`, every total is as before, and the bill can be closed

#### Scenario: Elsewhere
- **WHEN** a row known only by its account, or an unassigned one, is deferred with `elsewhere`
- **THEN** it is resolved for this bill, no total changes, and no other bill lists it because of that

### Requirement: Refused deferrals
A `defer` SHALL be `conflict` with `stale_comparison`, or with `blocked` and `blocked_by` for a draft or an unconfirmed overlap. Else `details.refused` SHALL have the field, id and first reason of each payment that does not fit: `stale`, `under_investigation`, `already_deferred`, `not_ledger_only`, `unassigned` for `next_bill`, and `belongs_here` for `elsewhere` of a payment of a card or account of a section with a day in the period. An id that the owner does not have SHALL be `not_found`.

#### Scenario: Payment of this bill
- **WHEN** a payment of a card of the bill with a day in the period is deferred `elsewhere`
- **THEN** it is refused as `belongs_here`, and the same payment can be deferred to the next bill

#### Scenario: Named by an entry
- **WHEN** a linked payment, a candidate of an entry or a hidden alert is deferred
- **THEN** it is refused as `not_ledger_only`, and nothing of the call is stored

#### Scenario: Investigated and unassigned
- **WHEN** a payment under investigation is deferred, and an unassigned one to the next bill
- **THEN** the refusals are `under_investigation` and `unassigned`

### Requirement: Taking a deferral back
The action `undefer` SHALL take the arguments of `defer` without `to`, end the deferrals of this statement for these payments, all or none, and answer their revisions. A payment SHALL be refused as `stale` or `not_deferred`. A draft or an overlap SHALL not prevent it.

#### Scenario: Taken back
- **WHEN** a deferral of a closed bill is taken back
- **THEN** the payment has no deferral of this bill, and the bill is `open` with `deferral_ended` and `transaction_open`

### Requirement: Next covered bill
A payment deferred to the next bill SHALL be on the saved statement of the same account, drafts included, with a known period whose last day is after that of the deferring one and a section that could hold the payment: the one with the earliest last day, then the earliest first day, then the first saved. It SHALL be worked out at each read.

#### Scenario: Saved later
- **WHEN** a payment is deferred while no later bill is saved, and the next bill is saved afterwards
- **THEN** the next bill lists it as `deferred_here`

#### Scenario: Bill between
- **WHEN** a payment is resolved on the bill of February, and the bill of January is saved after it
- **THEN** the payment deferred by the bill of December is `deferred_here` on the bill of January and no longer on that of February

#### Scenario: Other card
- **WHEN** the account has a later bill of another card only
- **THEN** that bill does not list the payment

### Requirement: Payment deferred to a bill
The next covered bill SHALL list the payment whatever its day, and SHALL not be closed before it is linked, hidden, marked or deferred there or linked elsewhere. A closed one SHALL be opened in the write of the deferral. The first deferral SHALL stay when the payment is linked, adopted, settled or deferred again on a later bill.

#### Scenario: Closed next bill
- **WHEN** the next bill is closed and a payment is deferred to it
- **THEN** it is `open` with `transaction_open` in the same write

#### Scenario: Shared day
- **WHEN** two bills share a day, the overlap is confirmed, and the first defers a payment of that day
- **THEN** the second lists it as `deferred_here`

#### Scenario: Linked on the next bill
- **WHEN** the payment is linked on the next bill, which prints another day or whose original is adopted
- **THEN** the first bill stays `reconciled`

#### Scenario: Three bills
- **WHEN** the second bill defers the payment again
- **THEN** the third lists it, the second does not need it any more, and the first two can be closed

### Requirement: End of a deferral
A deferral SHALL end with `undefer`, with a link of the payment on the deferring statement, with that statement, and when the payment shows another amount, currency, day, direction, account or card than when it was deferred, leaving aside an active link, what a deleted statement left and any settlement. The deferring statement, when closed, SHALL be opened in the same write, also when the payment is not of its days or cards any more.

#### Scenario: Other message
- **WHEN** the message of a deferred payment says another amount, another day or another card after a reread
- **THEN** the deferral is gone, and the closed bill that deferred it is `open` with `deferral_ended`

#### Scenario: Corrected or assigned
- **WHEN** the owner corrects the amount of a deferred payment, or assigns one that was deferred `elsewhere` without an account
- **THEN** the deferral is gone

#### Scenario: Later bill deleted
- **WHEN** a payment without an account is deferred `elsewhere`, linked on another bill, and that bill is deleted, so that its day and card stay
- **THEN** the deferral stays

### Requirement: Deferrals in a row
A row SHALL have `deferrals`, a list of `statement_id`, `to`, `reason` and `deferred_at` in the order of deferring, `[]` without one. `defer` and `undefer` SHALL each be an entry of `adjustment_history` by `owner` with the reason, `deferred` before and after, `statement_id` and `to`, and raise the revision. An end by another cause SHALL be no entry.

#### Scenario: Two bills
- **WHEN** a payment was deferred by two bills and one deferral is taken back
- **THEN** the row has the other one, and its history has two `defer` and one `undefer` with their reasons

### Requirement: Invalid closings and deferrals
A `close`, `defer` or `undefer` SHALL be `invalid_argument` with the field, and store nothing, without a required argument, with one that it does not use, with `to` other than `next_bill` and `elsewhere`, with a `transactions` that is empty, longer than 100, names a transaction twice or has an unknown field, and with a `reason` that is empty, longer than 500 characters or holds a full card number.

#### Scenario: Confirmation that passes a condition
- **WHEN** `close` has `owner_confirmed` or a `reason`
- **THEN** the answer is `invalid_argument` with this field

#### Scenario: Entry deferred
- **WHEN** an element of `transactions` has an `entry_id`
- **THEN** the answer is `invalid_argument` with its field

### Requirement: Closings and deferrals are private to their owner
A statement or transaction of another owner SHALL be `not_found`, and nothing of another owner SHALL be judged, opened or shown. No log SHALL hold merchant text or a reason of a deferral.

#### Scenario: Other owner
- **WHEN** owner B sends `close` or `defer` with ids of owner A
- **THEN** the answer is `not_found`, and both ledgers are unchanged

### Requirement: Closures with the guard off
With the guard `off`, `close`, `defer` and `undefer` SHALL be `conflict` with `writes_disabled` and ask no source, while a repeated key gets its stored answer and reads show what was stored. A refresh, or a write that stays allowed, SHALL open a closed statement again as with `on`.

#### Scenario: Alert with the guard off
- **WHEN** a ledger with a closed bill is opened with the guard `off` and a new alert of its period arrives
- **THEN** the bill is `open` with `transaction_open`

### Requirement: Closures and the version before
A ledger with closed statements and deferrals that the previous version opened SHALL have them unchanged when this version opens it again. When the ledger opens, deferrals that no longer hold SHALL be ended, and a closed statement whose conditions a write of the previous version broke SHALL be opened.

#### Scenario: Round trip
- **WHEN** a ledger with a closed bill, one that was opened again and a deferral is opened and read by the previous version and by this one again
- **THEN** state, `closed_at`, reasons and deferrals are as before

#### Scenario: Changed by the previous version
- **WHEN** the previous version unlinks a payment of a closed bill, or corrects a payment that an open bill deferred
- **THEN** in the first read here the closed bill is `open`, and the deferral is gone

### Requirement: Read-only ledger health
The composed server SHALL offer the tool `ledger_health` with `annotations.readOnlyHint: true` in `tools/list`. For no input SHALL a call change the ledger, the message cache, the templates or the stored sign-in, refresh a source, fetch a message or renew a LINE token. No other bank tool SHALL be marked read-only by this requirement.

#### Scenario: Marked in the tool list
- **WHEN** a client lists the composed server's tools
- **THEN** `ledger_health` has `annotations.readOnlyHint: true`, and `ledger_status`, `list_transactions` and `analyze_transactions` have no such mark

#### Scenario: Nothing changes
- **WHEN** a client calls `ledger_health` without arguments, with `check_line_auth: true`, with `check_line_auth: false` and with refused arguments
- **THEN** every table of the ledger and the stored sign-in are as before, no source was refreshed, and no message was asked of LINE

#### Scenario: Default call
- **WHEN** `ledger_health` is called without `check_line_auth: true`
- **THEN** no request is sent to LINE

### Requirement: Stored catch-up state in the ledger health
`ledger_health` SHALL answer from the stored state of the calling owner's LINE sources: their number (`line_sources`), how many were never caught up (`never_caught_up`), and the earliest and latest of their last successful catch-ups (`oldest_caught_up_at`, `newest_caught_up_at`) in epoch milliseconds, `null` when there is none. An account without LINE SHALL NOT count.

#### Scenario: One stale source
- **WHEN** three LINE sources were caught up an hour ago, a week ago and never
- **THEN** the answer has `line_sources: 3`, `never_caught_up: 1`, `oldest_caught_up_at` of a week ago and `newest_caught_up_at` of an hour ago

### Requirement: State in the ledger health
`state` of `ledger_health` SHALL be `unconfigured` before setup, which is a success and no error, `no_line_sources` when the owner has only accounts without LINE, and else `configured`.

#### Scenario: Before setup
- **WHEN** a signed-in owner with no source calls `ledger_health`
- **THEN** the answer is a success with `state: "unconfigured"`, every number 0 and both times `null`

#### Scenario: Only an account without LINE
- **WHEN** the owner has one standalone account
- **THEN** the answer has `state: "no_line_sources"` and `line_sources: 0`

### Requirement: Recorded failures in the ledger health
`last_errors` of `ledger_health` SHALL say how many of the owner's LINE sources have a recorded failure of their latest catch-up, by the kinds `line_session_expired` and `unavailable`. It SHALL always have both.

#### Scenario: Recorded failures
- **WHEN** the last catch-up of one source failed because the session expired and that of another because LINE was unavailable
- **THEN** `last_errors` is `{ "line_session_expired": 1, "unavailable": 1 }`, and the times of their last successes stay

### Requirement: Check of the sign-in
With `check_line_auth: true`, `ledger_health` SHALL ask LINE with one request whether the sign-in of the calling owner is accepted, and answer `line_auth`: `alive`; `line_session_expired` when LINE refuses it or none is stored; `renewal_due` when LINE first wants the token renewed; or `unavailable` when LINE gives no usable answer within 10 seconds or the check fails. Without it `line_auth` SHALL be `null`. A failed check SHALL NOT keep the stored state out of the answer.

#### Scenario: Accepted sign-in
- **WHEN** LINE accepts the stored token
- **THEN** `line_auth` is `alive`, and exactly one request was sent, which is no token refresh

#### Scenario: Displaced session
- **WHEN** a sign-in elsewhere ended the session and the owner calls with `check_line_auth: true`
- **THEN** `line_auth` is `line_session_expired`

#### Scenario: LINE cannot be reached
- **WHEN** LINE does not answer
- **THEN** the answer is a success with `line_auth: "unavailable"` and the stored state

#### Scenario: Before setup with a check
- **WHEN** an owner without a source calls with `check_line_auth: true`
- **THEN** the answer has `state: "unconfigured"` and the result of the check

### Requirement: Minimal answer of the ledger health
The answer of `ledger_health` SHALL have only the fields `state`, `line_sources`, `never_caught_up`, `oldest_caught_up_at`, `newest_caught_up_at`, `last_errors` and `line_auth`. It SHALL contain no owner, id, label, message text, transaction, amount or text of an error.

#### Scenario: Private values stay out
- **WHEN** the owner's sources have labels, ids, transactions and recorded failures with a message
- **THEN** none of these values is in the answer

### Requirement: Owner of the ledger health
`ledger_health` SHALL take the owner only from the authenticated principal. Its only argument SHALL be `check_line_auth`; any other argument, and a value of it that is not a boolean, SHALL be refused as `invalid_argument` that names the field.

#### Scenario: Two owners
- **WHEN** owner A has two LINE sources with a failure, owner B has one without, and each calls `ledger_health`
- **THEN** each answer counts only the caller's own sources

#### Scenario: Owner as an argument
- **WHEN** a call has `owner` or `source_id`
- **THEN** the answer is `invalid_argument` and nothing is read
