## ADDED Requirements

### Requirement: Comparing a saved statement
The skill `save-statement` SHALL tell the agent how to show the owner what the ledger has of a saved statement: to call `compare`, to read all pages, to begin again without a cursor when the answer is `stale_comparison`, and to say in plain words what fits, what is missing, what the ledger has besides, what is not clear and why, and which gaps the evidence has. It SHALL show an executable call of `compare`.

#### Scenario: Several pages
- **WHEN** a following page answers `stale_comparison`
- **THEN** the agent begins again without a cursor and reports only the new comparison

#### Scenario: Failed fetch
- **WHEN** the comparison is blocked by `refresh_failed`
- **THEN** the agent says that new messages could not be fetched and that alerts may be missing for this reason

### Requirement: Limits of a comparison
The skill `save-statement` SHALL say that a comparison changes nothing, that no tool links or adds from a statement yet, and that an entry that is not clear is never settled by guessing.

#### Scenario: Missing purchase
- **WHEN** the comparison has one entry `statement_only` and the owner asks what is missing
- **THEN** the agent names its day, description and amount, says that spending does not have it, and adds nothing by itself

#### Scenario: Two equal purchases
- **WHEN** two equal entries are `ambiguous`
- **THEN** the agent shows both and their candidates, and does not say which belongs to which
