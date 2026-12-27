## ADDED Requirements

### Requirement: Linking after a comparison
The skill `save-statement` SHALL tell the agent to link the pairs whose `link` is allowed in one call without asking, to show the owner each uncertain pair with both records and link it only after a yes, with `owner_confirmed` and a reason in the agent's words, to compare again after a link, and to compare again on `stale_comparison`. It SHALL say that a link can change the shown date and account and never an amount. It SHALL show an executable call of `link`.

#### Scenario: Certain and uncertain pairs
- **WHEN** a comparison has three allowed links and one `ambiguous` entry with two candidates
- **THEN** the agent links the three, shows the owner the entry with both candidates, and links it only to the one the owner names

#### Scenario: Other amount
- **WHEN** an entry is `amount_difference`
- **THEN** the agent shows the bank message and the entry with both amounts, asks the owner, and does not link it

### Requirement: Taking a wrong link back
The skill `save-statement` SHALL tell the agent to unlink only when the owner says that a match is wrong, with the current token, the link's id and revision and the owner's reason, and to say that the pair is not linked by itself again. After a deletion it SHALL offer `revert` of `adjust_transactions` for a date or account that stayed. It SHALL show an executable call of `unlink`.

#### Scenario: Wrong match
- **WHEN** the owner says that an entry was linked to the wrong purchase
- **THEN** the agent compares, unlinks that link with the reason, and compares again to show what the entry has now

## MODIFIED Requirements

### Requirement: Limits of a comparison
The skill `save-statement` SHALL say that a comparison changes nothing, that no tool adds from a statement yet, and that an entry that is not clear is never settled by guessing.

#### Scenario: Missing purchase
- **WHEN** the comparison has one entry `statement_only` and the owner asks what is missing
- **THEN** the agent names its day, description and amount, says that spending does not have it, and adds nothing by itself

#### Scenario: Two equal purchases
- **WHEN** two equal entries are `ambiguous`
- **THEN** the agent shows both and their candidates, and does not say which belongs to which

### Requirement: Resuming and deleting a saved statement
The skill `save-statement` SHALL tell the agent to go on with an interrupted statement by `list` and `get`, to complete a draft with its `statement_id` and revision, and to delete a statement only when the owner says so after hearing the warnings of the first call, and what links left behind when there were any. It SHALL show executable calls of `list`, `get` and `delete`.

#### Scenario: Next session
- **WHEN** the owner sends the missing page of a draft in a new session
- **THEN** the agent finds the draft, previews the whole statement with its id, and saves it as the next version

#### Scenario: Wrong open statement
- **WHEN** an open statement turns out to have a wrong entry
- **THEN** the agent says that it cannot be replaced, and offers to delete it and save it again, with both warnings

### Requirement: Questions of the review
The skill `daily-report` SHALL tell the agent to ask only about the rows without a category, the proposed corrections with their old and new values, the possible duplicates, and the rows with changed evidence, and to ask for one yes to all other rows.

#### Scenario: List with open rows
- **WHEN** the list has rows with a category, one without and a proposed correction
- **THEN** the agent asks about the row without a category, about the correction, and with one question about all other rows

#### Scenario: Every row has a category
- **WHEN** every row that needs review has a category and none has a correction, a possible duplicate or changed evidence
- **THEN** the agent shows the list and the summary and asks for one yes, and nothing else

#### Scenario: Possible duplicate
- **WHEN** a row has `possible_duplicates`
- **THEN** the agent shows all of these rows, asks whether they are one payment and which one stays, and marks none without an answer

#### Scenario: Changed evidence
- **WHEN** a row has `evidence_changed: true`
- **THEN** the agent says that its bank message no longer fits the bill or account it was tied to, shows what the row and its message say, asks whether the tie is still right, and after a no, after the one write of the report and before the final list, takes the link back as `save-statement` says, or without a link reverts it

#### Scenario: Changed evidence that the owner accepts
- **WHEN** the owner says that the tie of such a row is still right
- **THEN** the agent takes back and reverts nothing, and says that the row stays on the review list while its message does not fit
