## ADDED Requirements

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
With `tags` in the call, the answer of `classify_transactions` SHALL give `tags`, one object per entry in their order: `matched`, the number of transactions the entry named or its filter matched, and `changed`, the number of those that got or lost a tag by it. Without `tags` in the call it SHALL have no `tags`. `checked` and `changed` of the call SHALL count answers only.

#### Scenario: Tags without answers
- **WHEN** a call has one entry of `tags` that names three transactions, of which one carries the tag already
- **THEN** the result has `checked: 0`, `changed: 0` and `tags: [{ matched: 3, changed: 2 }]`

#### Scenario: No tags in the call
- **WHEN** a call has only `answers`
- **THEN** the result has no `tags`

### Requirement: Tagging by filter
The `filter` of an entry SHALL take the filter set of `list_transactions` and match every stored transaction that the list returns for it over all its pages, whatever their number. It SHALL be matched on the state before the call, also when the call has answers or other entries, and nothing SHALL be fetched. An empty filter SHALL match every transaction of the owner.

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

## MODIFIED Requirements

### Requirement: Idempotent writes
A `manage_accounts`, `manage_categories` or `manage_merchants` write, a `classify_transactions` call or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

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

### Requirement: Optimistic revisions
A write that carries `expected_revision` SHALL be refused with `conflict` and `details.current_revision`, writing nothing, when the value differs from the current revision: the revision of the record that an update, a rename or a deletion is for, of the settings for `update_settings` and every action that adds a record, or the classification revision for `classify_transactions`. An update whose given values all equal the current ones SHALL leave the revision unchanged.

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

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, `ledger_schema_steps` records all eleven steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 11 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 11 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 11 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 11 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 11 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 11 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 11 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 11 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 and 11 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only step 11 runs, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transaction row
A row SHALL carry id, source, date, the instant (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `merchant` and `category` (a name or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids it is flagged with. The amount SHALL be exact, unsigned decimal text in the currency's digits.

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction is not flagged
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

### Requirement: Answers of the owner
`classify_transactions` SHALL take `answers`, `tags` or both. `answers` is a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both, or for a reversal the `transaction_id` alone. The whole call SHALL be stored in one database transaction, or nothing of it. It SHALL set no limit of its own on the number of entries, accept any category of the owner, fetch nothing, change no fact of a transaction and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with neither `answers` nor `tags`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

#### Scenario: Empty list and reserved category
- **WHEN** a call has `answers: []`, or its first entry the category `uncategorised`
- **THEN** the answer is `invalid_argument` with `details.field` `answers` or `answers[0].category`

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1].transaction_id"`

#### Scenario: Not refunded alone
- **WHEN** an entry for an open transaction without the reversal mark has only `refunded: false`
- **THEN** the answer is `invalid_argument` with `details.field: "answers[0].category"`

#### Scenario: Argument of a later version
- **WHEN** a call has `acknowledge`, `corrections` or `duplicates` beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has neither `answers` nor `tags`
- **THEN** the answer is `invalid_argument` with `details.field: "answers"`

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
