## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: Transaction row
A row SHALL carry id, source, date, the instant (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `merchant` and `category` (a name or `null`), `suggested_categories`, `reversal`, `refunded`, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids it is flagged with. The amount SHALL be exact, unsigned decimal text in the currency's digits.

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

### Requirement: Revised transaction
When a changed message gives other facts, another base amount, rate or reversal mark, its open transaction SHALL take them and the classification of its merchant code now, and keep its id, its place in ingest order, the time first seen and its other marks, and the log SHALL get one entry `revised` with the facts, state, reversal mark, base amount and rate before and after. When it gives the same of these, nothing SHALL be logged. The facts of a checked transaction SHALL NOT be replaced.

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
- **THEN** the facts stay and no `revised` entry is written

#### Scenario: Another merchant code
- **WHEN** the message or the template of an `auto` transaction changes so that it gives a code of a merchant with several categories
- **THEN** after the same refresh the transaction is `suggested` with that merchant and without a category, the `revised` entry has both states, and the trace has one more `auto` entry

#### Scenario: Other facts, same merchant
- **WHEN** the message of an `auto` transaction changes to another amount and another code of the same merchant
- **THEN** the amount is the new one, state, merchant and category are the same, and the trace has no new entry

#### Scenario: Another template reads the message
- **WHEN** the message of an open transaction changes so that a template with the reversal hint reads it, with the code of another merchant
- **THEN** the transaction has the mark and the new classification, with one `revised` entry and one new trace entry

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

### Requirement: Changed transactions in the effect
The effect SHALL give the full count of the open transactions whose facts, reversal mark, base amount or rate would change, and list them in ingest order with old and new values, in pages of 50 by default and 200 at most. Repeating the first call with `cursor` SHALL continue after the last one returned, and SHALL return no `confirm_token`. The effect SHALL also count the transactions whose message no template would read any more, which keep their facts.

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

### Requirement: Answers of the owner
`classify_transactions` SHALL take `answers`, a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both, or for a reversal the `transaction_id` alone, and SHALL store them in one database transaction: all of them or none. It SHALL set no limit of its own on the number of entries, accept any category of the owner, fetch nothing, change no fact of a transaction and write nothing to the change log.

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

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a missing or empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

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
- **WHEN** a call has `tags`, `acknowledge`, `corrections` or `duplicates` beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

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

### Requirement: Classification trace
Each time the classification of a transaction is set or changed, one entry SHALL be stored in the same database transaction: the transaction, what set it (`auto` for the merchants and the reversal hint, also when a transaction is stored, or `owner` for an answer), the time, and the resulting state, merchant, category and marks, with the names as they are at that moment. What changes no state, merchant, category or mark SHALL store none. No tool SHALL decide anything by the trace.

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
