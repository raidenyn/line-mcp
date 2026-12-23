## ADDED Requirements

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
- **THEN** its facts stay and no `revised` entry is written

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
The previous release, v0.2.0, SHALL be able to read every template file that this release writes: it SHALL find the active templates and the aliases, and SHALL use no deactivated template. A file that v0.2.0 wrote SHALL load, with the timezone, deactivation and own end of the templates it did not save itself.

#### Scenario: Old loader on a new file
- **WHEN** the loader of v0.2.0 reads a file with an active template that has a timezone, a deactivated template and an alias
- **THEN** the active template and the alias come back and parse a representative message, and the deactivated template is not valid at any message's time

#### Scenario: Old release writes
- **WHEN** v0.2.0 adds a template to that file and this release loads it
- **THEN** the other templates are as they were, and the revision has changed

### Requirement: Guidance for a new message format
The description of `manage_templates` SHALL tell the agent to add a new template, valid from the time of the change, when the bank changes its message format, and to edit a template only to repair a mistake in it.

#### Scenario: Tool description
- **WHEN** a client lists the tools
- **THEN** the description of `manage_templates` names `valid_from` for a new format and says that an edit is for a mistake

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 extends `ledger_sources` and `ledger_messages`, `ledger_schema_steps` records all six steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 6 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 6 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 6 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 and 6 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a transaction whose latest read found no template
- **THEN** only step 6 runs, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Ingest record
The refresh SHALL record each text message of a source once per owner, with its id, creation time, text, whether it was imported, and the transaction it produced, if any. A message no template reads SHALL be recorded without a transaction. A recorded message SHALL NOT be read again, except after a failed read, a change or a first or other template revision. Besides the ledger's own tables, a refresh SHALL write no database but the LINE cache, and that only through the fetch.

#### Scenario: Repeated refresh
- **WHEN** a source holds three messages that a template reads and one that none reads, and the owner's sources are refreshed twice
- **THEN** four messages are recorded and three transactions exist after the first refresh, and the same three with the same ids after the second

#### Scenario: Imported message
- **WHEN** a chat export was imported into the cache and LINE cannot be reached
- **THEN** the refresh records the imported messages with `imported` set and ingests those a template reads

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

### Requirement: Changed message that no template reads
When no template reads the message of a transaction any more, after a change of the message or of the templates, the transaction SHALL keep its id and its facts, and the change log SHALL get one entry `unreadable`. No further entry SHALL be written until a template has read the message again.

#### Scenario: Unreadable text
- **WHEN** the text of a message with a transaction changes so that no template reads it, the templates are unchanged, and the source is refreshed twice
- **THEN** the transaction has its id and facts, and the log has exactly one `unreadable` entry

#### Scenario: Still unreadable
- **WHEN** the message of an unreadable transaction changes to another text that no template reads, or another template change leaves it unreadable
- **THEN** the log gets no further `unreadable` entry
