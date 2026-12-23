## ADDED Requirements

### Requirement: Databases after a rollback
The previous release, v0.2.0, SHALL find both databases of a data root as it left them after this release has used that root. The LINE message cache SHALL keep the tables, indexes and `user_version` that v0.2.0 creates, without any addition. `bank/bank.db` SHALL keep them too; the only additions SHALL be tables and indexes whose names start with `ledger_`.

#### Scenario: Data root used by the ledger
- **WHEN** the server has migrated a legacy data root, a source was added, an export was imported, a time range was requested again, templates and an alias were saved, a template was deactivated, transactions were listed, and the server stopped
- **THEN** the message cache has exactly the definitions and `user_version` of v0.2.0, and so has `bank/bank.db` when names that start with `ledger_` are left out

#### Scenario: Data of the previous release
- **WHEN** v0.2.0 reads that data root
- **THEN** the `categories` rows are the ones of the legacy data root, and its template loader returns the saved templates, with the deactivated one not valid at any time, and the alias
