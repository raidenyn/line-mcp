## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Answers of the owner
`classify_transactions` SHALL take at least one of `answers`, `acknowledge`, `corrections` and `tags`. `answers` is a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both, or for a reversal the `transaction_id` alone. The call SHALL be stored in one database transaction, or nothing of it, set no limit of its own on the number of entries, and fetch nothing. An answer SHALL accept any category of the owner, change no fact and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with none of `answers`, `acknowledge`, `corrections` and `tags`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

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
- **WHEN** a call has `duplicates` beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has none of `answers`, `acknowledge`, `corrections` and `tags`
- **THEN** the answer is `invalid_argument` with `details.field: "answers"`

### Requirement: Base amount follows the facts
When the changed message of an open transaction gives other facts or another stated amount in the base currency, its base amount and rate SHALL be worked out again and written with them. The base amount of a checked transaction SHALL change only by late valuation or when the owner accepts a correction.

#### Scenario: Amount changed
- **WHEN** the message of an open transaction of 10 USD, valued at 33.835, changes to 20 USD on the same date
- **THEN** its base amount is 676.70, and the `revised` entry holds both base amounts

#### Scenario: Only the stated amount changed
- **WHEN** a message keeps its 10 USD and its stated amount changes from 352.00 to 353.00 THB
- **THEN** the base amount is 353.00 and the log gets a `revised` entry

#### Scenario: New currency without a rate
- **WHEN** the message of a valued open transaction changes to a currency without a rate
- **THEN** the transaction has no base amount and no rate, and counts as unvalued
