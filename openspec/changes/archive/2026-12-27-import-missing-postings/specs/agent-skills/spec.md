## ADDED Requirements

### Requirement: Adding missing postings
The skill `save-statement` SHALL tell the agent to link first, compare again, and then add every entry whose `add` is allowed without asking, at most 100 in a call and with a new comparison before each call; to add no other entry from the bill; and to say what was added, with day, description and amount, and which rows still need a category. It SHALL show an executable call of `add_transactions` with entries.

#### Scenario: Certain and uncertain entries
- **WHEN** a comparison has two entries with an allowed `add`, one blocked by `overlap` and one `ambiguous`
- **THEN** the agent adds the two in one call, and tells the owner about the other two with the reason and adds neither

#### Scenario: Entry without a purchase day
- **WHEN** an entry with an allowed `add` prints only a posting day
- **THEN** the agent asks the owner for the day of the purchase and does not take the posting day

#### Scenario: Answer was lost
- **WHEN** the agent does not know whether an addition arrived
- **THEN** it sends the same call again, and the ledger has each posting once

### Requirement: Late alert in a review
The skills `daily-report` and `save-statement` SHALL say that a row added from a statement and a later alert that name each other may be one payment, and tell the agent to ask. For one payment the alert SHALL be marked as the duplicate, since the added row has the value of the bill. For two nothing SHALL be marked. An added row that is unlinked so that its alert takes the entry SHALL be hidden, with the owner's yes, since both count otherwise.

#### Scenario: One payment
- **WHEN** the owner says that a late alert is the purchase that was added from the bill
- **THEN** the agent marks the alert as a duplicate of the added row, and the purchase counts once

### Requirement: Pairing a refund in a conversation
The skill `daily-report` SHALL tell the agent, when the owner says that a purchase was refunded in full and the ledger has the credit, to pair the two with `pair_refund` after the one write of the report and before the final list, and not to mark the purchase as `refunded`. When several credits fit or the amounts differ it SHALL ask or say that a part cannot be paired, and never pair by itself. It SHALL show executable calls of `pair_refund` and `unpair_refund`.

#### Scenario: Refund in a later month
- **WHEN** the owner says that a credit of December is the refund of a purchase of November
- **THEN** the agent pairs the two, and says that November keeps the purchase, December the refund, and a report over both has neither

#### Scenario: Wrong pair
- **WHEN** the owner says that a pair is wrong
- **THEN** the agent undoes it with the current revision of one side

### Requirement: Refund pairs in a report
"Report wording" SHALL say that a refund pair in `left_out` is named as a purchase and its refund that cancel each other in this period, and that a row whose `refund_pair` is in another period counts here and is named with the day of the other side.

#### Scenario: Refund of an earlier purchase
- **WHEN** a report on December has the refund of a purchase of November among its rows
- **THEN** the agent says that this income is the refund of a purchase of that day in November

## MODIFIED Requirements

### Requirement: Bank message of a recorded payment
When the owner says that a payment recorded by hand and one of a bank message are the same, the skills `record-payment` and `daily-report` SHALL tell the agent to hide the added one, not to mark a duplicate. Before that the agent SHALL give the other row the category and the comment that only the added one has, and ask the owner when both have comments that differ. For a payment added from a statement "Late alert in a review" SHALL hold.

#### Scenario: Bank message that came later
- **WHEN** a bank message for an added payment with a category and a comment is stored later
- **THEN** the agent shows both rows, and only after the owner said that they are one payment it stores the category and the comment on the row of the bank message and hides the added one

#### Scenario: Found during the daily report
- **WHEN** the owner says in a daily report that a listed row is a payment they had recorded by hand
- **THEN** `daily-report` leads the agent to `record-payment` for this pair, and `duplicates` has no entry for it

### Requirement: Limits of a comparison
The skill `save-statement` SHALL say that a comparison changes nothing, that only entries whose `add` is allowed are added from the bill, and that an entry that is not clear is never settled by guessing.

#### Scenario: Missing purchase
- **WHEN** the comparison has one entry `statement_only` and the owner asks what is missing
- **THEN** the agent names its day, description and amount, says that spending does not have it, and why when its `add` is not allowed

#### Scenario: Two equal purchases
- **WHEN** two equal entries are `ambiguous`
- **THEN** the agent shows both and their candidates, and does not say which belongs to which

### Requirement: One write for the report
The skill `daily-report` SHALL tell the agent to store the answers, the decisions on corrections, the duplicates, the comments and the token of each page that the owner accepted in one call of `classify_transactions`, with an idempotency key, and only after the owner answered. A cancelled charge, a tag and a refund without a credit in the ledger that the owner mentions SHALL go into the same call.

#### Scenario: Owner answers all questions
- **WHEN** the owner answers the questions and says yes to the rest
- **THEN** one call has all answers, decisions and page tokens and a key, and there was no write to a transaction before it

#### Scenario: Day without questions
- **WHEN** the owner says yes to a list on which every row has a category
- **THEN** one call with the page tokens and a key checks all rows

#### Scenario: Refund mentioned
- **WHEN** the owner says with the answers that a payment on the list was refunded in full, and the ledger has no credit of it
- **THEN** the same call marks this payment as refunded
