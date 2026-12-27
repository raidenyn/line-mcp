## ADDED Requirements

### Requirement: Years that a bill leaves out
The skill `save-statement` SHALL tell the agent how to work out the year of a day that a bill prints without one: a posting day takes the year in which it lies in the period of the statement, a purchase day the latest year in which it is not after its posting day, and the printed order of the postings has to agree, where a step from December to January is the New Year. It SHALL show this with an example across New Year.

#### Scenario: Bill across New Year
- **WHEN** a bill of 2026-01-05 for 2025-12-06 to 2026-01-05 prints a posting of 01-02 for a purchase of 12-31
- **THEN** the agent sends 2026-01-02 and 2025-12-31, and the preview has neither a problem nor a warning

### Requirement: Years that stay open
The skill `save-statement` SHALL tell the agent to ask the owner when the statement date or the period has no year, when a posting day lies in no year of the period, when the printed order disagrees, or when a purchase would be more than three months before its posting, and to send such a day as `MM-DD` until the answer. With the preview the agent SHALL name the years that it worked out.

#### Scenario: Day that fits no year
- **WHEN** a posting day lies in no year of the period
- **THEN** the agent asks the owner and does not choose a year

### Requirement: Reading a bill of several cards
The skill `save-statement` SHALL tell the agent that the heading of a card holds for all entries up to the next heading, also on the next pages; that a credit may be printed with a minus before or after the amount, in brackets or with letters, that the sign can be lost when a text is taken from a file, and that a wrong sign shows as a difference of twice the amount; and that an earlier balance, a subtotal, a total, a smallest payment and a credit limit are no entries and no spending.

#### Scenario: Section over two pages
- **WHEN** the entries of the second card go on at the top of the next page without a heading
- **THEN** the agent sends them in the section of the second card

#### Scenario: Lost sign
- **WHEN** a refund of 20.00 is read as a purchase
- **THEN** the preview shows a difference of 40.00, and the agent looks at the sign on the page and corrects `direction`

### Requirement: One question about unknown cards
The skill `save-statement` SHALL tell the agent to ask about all cards that the ledger does not have in one question, once for each bill, and to save the bill only when each of them has its section.

#### Scenario: Two unknown cards
- **WHEN** a bill prints two cards that the ledger does not have
- **THEN** the agent asks about both at once, adds those that the owner confirms, and does not ask again while it works on this bill

### Requirement: Fetching for a bill
The skill `save-statement` SHALL tell the agent that `compare` fetches the messages of an account of a LINE chat by itself, that the agent reads `ledger_status` only when this failed, that a missing alert alone is no reason to ask LINE again, and that nothing is fetched or missing for an account without LINE.

#### Scenario: Account without LINE
- **WHEN** the bill is of an account without LINE
- **THEN** the agent compares without asking for a chat and does not say that alerts are missing

### Requirement: Evidence of an amount conflict
The skill `save-statement` SHALL tell the agent to compare with `include_raw_text`, to show the original bank message beside the entry of the bill with both amounts for every `amount_difference`, to ask the owner, and to link, add, hide or correct nothing of this pair by itself.

#### Scenario: Other original amount
- **WHEN** the bank message says 120.00 and the bill 125.00 for one purchase
- **THEN** the agent shows the text of the message and the entry, asks, and changes neither

### Requirement: Settling payments added from a bill
The skill `save-statement` SHALL tell the agent to show each payment that it added with its category, to ask about those without one, to store the answers by the ids of the added rows, also when they are older than the review start, and then to compare again. It SHALL show an executable call of `classify_transactions` with an added id and one of `compare` after it.

#### Scenario: Added payment without a category
- **WHEN** two missing entries were added and one has no category
- **THEN** the agent asks for it, stores the answer by the id of the added row, and the next comparison shows both entries as linked

### Requirement: Credits of a bill
The skill `save-statement` SHALL tell these credits apart. A repayment of the bill from an account of the owner is stored as `internal transfer`, and the row of the paying account is evidence for it and never the posting of the card. Points or cash back that the owner confirms are income of their own; the purchase stays an expense, and the two are never paired.

#### Scenario: Points
- **WHEN** the owner says that a credit of 5.00 is a redemption of points
- **THEN** the agent stores it with a category of the owner, and reports count it as income while the purchase stays spending

### Requirement: Credits and holds that are not clear
The skill `save-statement` SHALL tell the agent to ask about a refund of a part and about a credit that is not clear, and to pair nothing then. It SHALL say that an alert with `authorization_hold` is no posting, and that it is linked only when the owner says that the entry is this purchase and the amounts are the same.

#### Scenario: Refund of a part
- **WHEN** a credit has the merchant of a purchase and a smaller amount
- **THEN** the agent asks what it is, says that a part cannot be paired, and both go on counting

### Requirement: Confirming a refund during a review
The skill `save-statement` SHALL tell the agent to pair a purchase and its full refund only after the owner's yes, with an executable call of `pair_refund`. It SHALL explain what reports then show: a period with only the purchase has it as spending, a period with only the refund has it as income, a period with both has neither, and the period that the owner asks for decides, not the cycle of the bill. For undoing a pair it SHALL name `daily-report`.

#### Scenario: Refund on the next bill
- **WHEN** the owner confirms that a credit of December is the full refund of a purchase of November
- **THEN** the agent pairs the two, and says what November, December and both together show

### Requirement: Report of what is left
The skill `save-statement` SHALL tell the agent to end a review with a report from the last comparison: the statement with its revision, the `counts`, the difference between the bill and the linked payments for each card and the whole, each open entry or payment with its reason, each linked entry whose payment is hidden, and each difference of a value, also one of a linked entry.

#### Scenario: Blocked addition
- **WHEN** the last comparison has one entry whose `add` is blocked by `unparsed_message`
- **THEN** the report names its day, description and amount with this reason, and the difference that it leaves

### Requirement: Work left for later
The skill `save-statement` SHALL tell the agent to report a final value of a purchase in another currency and an amount to investigate as left for later, to offer no other way round them, and never to call a statement closed or reconciled.

#### Scenario: Everything is linked
- **WHEN** all entries are linked and every difference is zero
- **THEN** the agent says so, and does not say that the statement is closed

#### Scenario: Foreign purchase settled at another value
- **WHEN** a linked purchase of USD 100 has 3,485.00 in the ledger and 3,495.00 on the bill
- **THEN** the agent reports the difference of 10.00 as left for later and changes nothing

### Requirement: Unlinking, hiding and deleting
The skill `save-statement` SHALL tell apart what each does: unlinking takes one tie back, leaves the payment counted and the entry open, and the pair is not linked by itself again; hiding takes an added payment out of totals while its entry still shows as linked; deleting removes the statement with its entries and links, leaves every payment, and loses the protection against adding a bill twice.

#### Scenario: Owner wants a payment gone
- **WHEN** the owner says that a payment added from the bill was never made
- **THEN** the agent hides it, and neither only unlinks it nor deletes the statement

### Requirement: Way to the statement skill
The index, the instructions that the composed server sends, and the description of the installed skill SHALL name bank statements as a reason to use the skills of the ledger.

#### Scenario: Owner hands over a bill
- **WHEN** an agent with the installed skill is given a card bill to check
- **THEN** the description of the skill fits the request, and the index leads to `save-statement`

## MODIFIED Requirements

### Requirement: Saving a bank statement
The skill `save-statement` SHALL tell the agent how to turn a bank statement that the owner gives it into a saved one: to read the guide of `reconcile_transactions`; to find the account and its cards, and ask before it adds one; to send a section for every card the bill prints, also one without entries; to take each entry with its page and leave out balances and subtotals; and never to guess a year or a period, but to ask when the bill does not settle it.

#### Scenario: Dates without a year
- **WHEN** a bill prints days without a year and no period
- **THEN** the agent asks the owner for the period, or takes it from an adjacent statement and says so in `period_basis`, and then works out the years

#### Scenario: Card that the ledger does not have
- **WHEN** the bill prints a card that is not in the ledger
- **THEN** the agent asks the owner before it adds the card
