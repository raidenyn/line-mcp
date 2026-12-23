## ADDED Requirements

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions`, `summarize_transactions` or a `manage_categories` tool, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions`, `summarize_transactions` or `manage_categories`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are eleven: the overview and one guide for each of the ten tools

#### Scenario: Text that agents read
- **WHEN** a client reads every guide and every tool description of either server
- **THEN** none names a removed tool

### Requirement: Legacy categories table
The composed server SHALL leave the legacy `categories` table of `bank/bank.db` and its rows unchanged. On a data root that is already migrated, neither the start of the server nor a bank tool SHALL read or write the table. The one-time persistence migration SHALL still copy legacy categories into it, so that the previous release finds them after a rollback.

#### Scenario: Data root with legacy categories
- **WHEN** the server runs on a migrated data root whose `bank/bank.db` holds legacy categories, and every bank tool is called
- **THEN** no statement on that database names the `categories` table, and its definition and rows are the same afterwards

#### Scenario: First start on a legacy data root
- **WHEN** the server starts for the first time on a data root whose combined database holds categories
- **THEN** `bank/bank.db` holds them in the `categories` table with their ids, names and patterns

## MODIFIED Requirements

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are ten: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates` and `sample_messages`

### Requirement: Stop during a refresh
When the composed server stops, it SHALL start no further fetch, end the running ones, and close its databases only after every running refresh and re-request has settled. A fetch ended by the stop SHALL NOT be stored as `last_error`.

#### Scenario: Stop during a timed refresh
- **WHEN** the server stops while a timed refresh waits for LINE
- **THEN** the fetch is ended, the refresh writes, and only then the ledger and the message cache close; the source's `last_error` is unchanged

#### Scenario: Stop during a re-request
- **WHEN** the server stops while a re-request waits for LINE
- **THEN** its fetch is ended and not started again, a waiting call is answered as failed with `unavailable`, and only then the databases close
