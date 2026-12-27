## ADDED Requirements

### Requirement: Interrupted work on a statement
When the server ends at any moment, also without a shutdown, a batch of links and a batch of additions from a statement SHALL be stored whole, with the answer under its `idempotency_key`, or not at all. After the next start a repeat of the call SHALL follow "Idempotent writes" when the batch was stored, and SHALL be treated as a first call when it was not, with the check of its `comparison_token` against new messages.

#### Scenario: Stopped inside a batch
- **WHEN** the server is killed after it wrote two of three links and before the commit, and started again
- **THEN** none of the three entries is linked, and the same call links all three

#### Scenario: Stopped before the answer
- **WHEN** the server is killed after the commit of three additions and before it answers, started again, and the call is repeated
- **THEN** the ledger has each of the three transactions once, before and after the repeat, and the repeat answers with them

#### Scenario: Message during the stop
- **WHEN** the server is killed inside a batch of additions, an alert of the statement's card and period arrives before the next start, and the call is repeated
- **THEN** the answer is `conflict` with `details.reason: "stale_comparison"`, the ledger has the alert and none of the additions, and the additions succeed with the token of a new comparison

## MODIFIED Requirements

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
