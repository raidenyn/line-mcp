## ADDED Requirements

### Requirement: Asking before an original is adopted
For a `settle` blocked by `original_unconfirmed` the skill `save-statement` SHALL tell the agent to show the owner the text of the message, or the payment as entered, beside the entry with its original and billed amount, and how the total of the period and the spending by currency change, to ask, and to send `adopt_original` with `owner_confirmed` only after a yes. It SHALL say that `unset_settlement` takes all three values back together, and SHALL show an executable call.

#### Scenario: Baht message of a foreign purchase
- **WHEN** a linked purchase has 3,485.00 THB in its message, and the bill prints USD 100 billed at 3,495.00 THB
- **THEN** the agent shows both, says that the purchase would count as USD 100 at 3,495.00 THB, which raises the total of the period by 10.00 and moves it from the spending in THB to that in USD, and sends the call only after a yes

#### Scenario: No answer or a no
- **WHEN** the owner does not say yes
- **THEN** the agent changes nothing and names the difference in its report

#### Scenario: Purchase in a refund pair
- **WHEN** the purchase is in a refund pair
- **THEN** the agent says that the pair has to be undone first, and undoes it only when the owner says so

## MODIFIED Requirements

### Requirement: Work left for later
The skill `save-statement` SHALL tell the agent to report an amount to investigate as left for later, to offer no other way round it, and never to call a statement closed or reconciled.

#### Scenario: Everything is linked
- **WHEN** all entries are linked and every difference is zero
- **THEN** the agent says so, and does not say that the statement is closed

#### Scenario: Foreign purchase settled at another value
- **WHEN** a linked purchase of USD 100 has 3,485.00 in the ledger and 3,495.00 on the bill, which prints USD 100
- **THEN** the agent settles it as "Settling linked purchases" says, and does not report it as left for later

#### Scenario: Baht message of a foreign purchase
- **WHEN** a linked purchase has 3,485.00 THB in its message, and the bill prints USD 100 billed at 3,495.00 THB
- **THEN** the agent asks as "Asking before an original is adopted" says, and does not report it as left for later

### Requirement: Unlinking, hiding and deleting
The skill `save-statement` SHALL tell apart what each does: unlinking takes one tie and its settlement back, with an adopted original, leaves the payment counted and the entry open, and the pair is not linked by itself again; hiding takes an added payment out of totals while its entry still shows as linked; deleting removes the statement with its entries and links, leaves every payment and settlement, and loses the protection against adding a bill twice.

#### Scenario: Owner wants a payment gone
- **WHEN** the owner says that a payment added from the bill was never made
- **THEN** the agent hides it, and neither only unlinks it nor deletes the statement

### Requirement: Settlements after a replacement
The skill `save-statement` SHALL tell the agent to compare after a switch, to say which settled amounts it changed or took away, and to settle what is allowed then. It SHALL say that the link of a purchase with an adopted original moves only to an entry of the same original amount, and else is dropped after the owner's yes.

#### Scenario: Corrected billed amount
- **WHEN** the owner moves the link of a settled purchase to an entry with another billed amount
- **THEN** the agent says that the purchase counts at the new amount, and does not settle it a second time
