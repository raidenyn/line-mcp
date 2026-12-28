## ADDED Requirements

### Requirement: Settling linked purchases
The skill `save-statement` SHALL tell the agent, after linking and a new comparison, to settle every entry whose `settle` is allowed without asking, in one call or, above 100, in calls of at most 100, with the link id and the revision of each row, to compare again, and to tell the owner the total of the period before and after. It SHALL show executable calls of `set_settlement`, of the analysis before and after it, and of the comparison after it.

#### Scenario: Foreign purchases of a bill
- **WHEN** a comparison allows `settle` for three linked purchases abroad
- **THEN** the agent settles the three in one call, and says how many purchases now count at the billed amount, and the total spent in the period of the bill before and after

#### Scenario: Purchase changed in between
- **WHEN** the call is answered with `conflict` and a purchase in `details.stale`
- **THEN** the agent compares again and sends what is still allowed with a new key

### Requirement: Settlements to ask about
The skill `save-statement` SHALL tell the agent to ask the owner about each `settle` that is blocked by a code the owner can pass, with the purchase, the amount in the ledger, the billed amount and the reason in plain words, and to send it with `owner_confirmed` only after a yes. It SHALL say that a difference may hold a fee and that the agent never names one that the bill does not print, and that a draft, an unconfirmed overlap and a pending correction are settled first.

#### Scenario: Purchase abroad billed in baht
- **WHEN** a purchase of 1,000.00 THB is billed at 1,010.00 THB and `settle` is blocked by `original_in_base`
- **THEN** the agent shows both amounts, says that the bill does not explain the 10.00, asks whether the billed amount is to count, and settles only after a yes

#### Scenario: Owner took it back before
- **WHEN** `settle` is blocked by `settlement_reversed`
- **THEN** the agent reports the difference, and offers the settlement without sending it by itself

### Requirement: Settlements after a replacement
The skill `save-statement` SHALL tell the agent to compare after a switch, to say which settled amounts it changed or took away, and to settle what is allowed then.

#### Scenario: Corrected billed amount
- **WHEN** the owner moves the link of a settled purchase to an entry with another billed amount
- **THEN** the agent says that the purchase counts at the new amount, and does not settle it a second time

### Requirement: Taking a settlement back in a conversation
The skill `save-statement` SHALL say how to undo a settlement: `unset_settlement`, only when the owner says so, which leaves the link and brings the earlier value back, and that it is not settled by itself again. It SHALL show an executable call.

#### Scenario: Owner wants the earlier value
- **WHEN** the owner says that a purchase is to count at the earlier value
- **THEN** the agent takes the settlement back with their reason, leaves the link, and says which value counts now

## MODIFIED Requirements

### Requirement: Report of what is left
The skill `save-statement` SHALL tell the agent to end a review with a report from the last comparison: the statement with its revision, the `counts`, the difference between the bill and the linked payments for each card and the whole, each open entry or payment with its reason, each linked entry whose payment is hidden, and each difference of a value that is left, also one of a linked entry, with the reason why it is not settled.

#### Scenario: Blocked addition
- **WHEN** the last comparison has one entry whose `add` is blocked by `unparsed_message`
- **THEN** the report names its day, description and amount with this reason, and the difference that it leaves

### Requirement: Work left for later
The skill `save-statement` SHALL tell the agent to report the billed amount of a foreign purchase whose bank message shows only the base currency, and an amount to investigate, as left for later, to offer no other way round them, and never to call a statement closed or reconciled.

#### Scenario: Everything is linked
- **WHEN** all entries are linked and every difference is zero
- **THEN** the agent says so, and does not say that the statement is closed

#### Scenario: Foreign purchase settled at another value
- **WHEN** a linked purchase of USD 100 has 3,485.00 in the ledger and 3,495.00 on the bill, which prints USD 100
- **THEN** the agent settles it as "Settling linked purchases" says, and does not report it as left for later

#### Scenario: Baht message of a foreign purchase
- **WHEN** a linked purchase has 3,485.00 THB in its message, and the bill prints USD 100 billed at 3,495.00 THB
- **THEN** the agent reports the difference of 10.00 as left for later and changes nothing

### Requirement: Taking a wrong link back
The skill `save-statement` SHALL tell the agent to unlink only when the owner says that a match is wrong, with the current token, the link's id and revision and the owner's reason, and to say that the pair is not linked by itself again. After a deletion it SHALL offer `revert` of `adjust_transactions` for a date, account or settlement that stayed. It SHALL say that an unlink also takes the settlement away. It SHALL show an executable call of `unlink`.

#### Scenario: Wrong match
- **WHEN** the owner says that an entry was linked to the wrong purchase
- **THEN** the agent compares, unlinks that link with the reason, and compares again to show what the entry has now

### Requirement: Unlinking, hiding and deleting
The skill `save-statement` SHALL tell apart what each does: unlinking takes one tie and its settlement back, leaves the payment counted and the entry open, and the pair is not linked by itself again; hiding takes an added payment out of totals while its entry still shows as linked; deleting removes the statement with its entries and links, leaves every payment and settlement, and loses the protection against adding a bill twice.

#### Scenario: Owner wants a payment gone
- **WHEN** the owner says that a payment added from the bill was never made
- **THEN** the agent hides it, and neither only unlinks it nor deletes the statement

### Requirement: Linking after a comparison
The skill `save-statement` SHALL tell the agent to link the pairs whose `link` is allowed in one call without asking, to show the owner each uncertain pair with both records and link it only after a yes, with `owner_confirmed` and a reason in the agent's words, to compare again after a link, and to compare again on `stale_comparison`. It SHALL say that a link can change the shown date and account and never an amount, which a settlement does. It SHALL show an executable call of `link`.

#### Scenario: Certain and uncertain pairs
- **WHEN** a comparison has three allowed links and one `ambiguous` entry with two candidates
- **THEN** the agent links the three, shows the owner the entry with both candidates, and links it only to the one the owner names

#### Scenario: Other amount
- **WHEN** an entry is `amount_difference`
- **THEN** the agent shows the bank message and the entry with both amounts, asks the owner, and does not link it
