## ADDED Requirements

### Requirement: Owner's explanation of a payment
The skill `daily-report` SHALL tell the agent to store what the owner explains about a payment beyond its category as the comment of the row, in the owner's own words and language, without asking whether to store it. The agent SHALL also store what it knows for certain about this payment from what the owner told it, and SHALL NOT store a guess, a result of a search or what the row says already.

#### Scenario: Explained payment
- **WHEN** the owner answers the question about a payment with "оплата школы Ники, разбили на два перевода: банк не пропускает больше 50 000 за раз"
- **THEN** the one call for the report has the category and this text as the comment of the row, in Russian

#### Scenario: Only a category
- **WHEN** the owner answers "Groceries"
- **THEN** the call has the category and no comment for the row

#### Scenario: One payment in two transfers
- **WHEN** the owner explains two rows of the list as one payment in two parts
- **THEN** both rows get the comment

### Requirement: Comment that exists already
The skills `daily-report` and `identify-merchant` SHALL tell the agent to leave a comment that a row has, to send the old text with the addition when the owner adds something, and to replace or remove it only when the owner corrects it. In `daily-report`, when a stored comment answers a question of the review, the agent SHALL offer that answer instead of asking what the payment was.

#### Scenario: Addition
- **WHEN** a row has a comment and the owner adds a fact about the payment
- **THEN** the text that is sent has the old comment and the addition

#### Scenario: Comment of a copy
- **WHEN** the owner calls a row a copy of another one, and only the copy has a comment
- **THEN** the same call marks the copy and puts its comment on the row that stays

#### Scenario: Two different comments
- **WHEN** the owner calls a row a copy of another one, and both have comments that differ
- **THEN** the agent asks which text the row that stays gets, and replaces none without an answer

## MODIFIED Requirements

### Requirement: Content of a merchant search
The skill `identify-merchant` SHALL say that a web search holds the merchant code without parts that look like a reference number, and at most the country or the city. It SHALL forbid an amount, a date, an account, a card, the text of the bank message, the comment of a row and the name of the owner in a search.

#### Scenario: Code with a number
- **WHEN** an agent follows the skill for the code `CJ MORE 1187 BANGKOK` of a payment of 389.00 THB
- **THEN** its searches hold at most the name and the city or country, and neither `1187` nor the amount

### Requirement: Answer for the asked row
The skill `identify-merchant` SHALL tell the agent to store the category of the row when it works alone and the merchant has several categories, and to hand the answer back without storing it when another skill sent the agent there. What the owner explained about the payment SHALL be handed back or stored in the same way as the comment of the row, also when the row needs no answer. It SHALL NOT let the agent choose the category of a row that the owner did not answer.

#### Scenario: Skill used alone
- **WHEN** the owner asked about one row and the stored merchant has two categories
- **THEN** that row is `checked` with the category that the owner chose, and other rows of the merchant stay open

#### Scenario: Sent by another skill
- **WHEN** another skill sent the agent to `identify-merchant`
- **THEN** the merchant and its categories are stored, and the answer for the row is handed back with the id of the row

#### Scenario: Explanation without an answer
- **WHEN** the owner explains a payment, and its merchant has only one category
- **THEN** no answer is sent for the row, and the explanation is handed back with the id of the row, or stored as its comment when the skill is used alone

### Requirement: One write for the report
The skill `daily-report` SHALL tell the agent to store the answers, the decisions on corrections, the duplicates, the comments and the token of each page that the owner accepted in one call of `classify_transactions`, with an idempotency key, and only after the owner answered. A refund, a cancelled charge and a tag that the owner mentions SHALL go into the same call.

#### Scenario: Owner answers all questions
- **WHEN** the owner answers the questions and says yes to the rest
- **THEN** one call has all answers, decisions and page tokens and a key, and there was no write to a transaction before it

#### Scenario: Day without questions
- **WHEN** the owner says yes to a list on which every row has a category
- **THEN** one call with the page tokens and a key checks all rows

#### Scenario: Refund mentioned
- **WHEN** the owner says with the answers that a payment on the list was refunded in full
- **THEN** the same call marks this payment as refunded

### Requirement: Merchants before the review
The skill `daily-report` SHALL send the agent to `identify-merchant` for the `unidentified` rows before the write, and SHALL tell it to read the whole list again after a merchant was stored. When other rows changed than those the owner had just answered, or a row is new, the agent SHALL show them and ask again. The category and the explanation that `identify-merchant` hands back SHALL be stored in the one write.

#### Scenario: Unknown merchant on the list
- **WHEN** a row has a code that no merchant matches, and the owner confirms the proposed merchant with two categories and the one of this payment
- **THEN** the merchant is stored first, the list is read again, and the category of the row is stored in the one call with the new page tokens

#### Scenario: Explanation from the merchant question
- **WHEN** the owner names the merchant of a code and says what the payment was for
- **THEN** the one call has this explanation as the comment of the row, with or without an answer for it

### Requirement: Rows in a report
"Report wording" SHALL say how a row is shown: its day, its merchant or merchant code, its amount in its own currency, and its amount in the base currency when that differs, named as an estimate when it was converted, or that it has no value yet. A `comment` SHALL be shown with its row, unchanged and in its own language. The skills that show rows SHALL name this instead of repeating it.

#### Scenario: Converted row
- **WHEN** an agent follows `daily-report` or `period-report` and shows a row whose amount was converted
- **THEN** the row has its day, its merchant, its own amount and the amount in the base currency as an estimate

#### Scenario: Row that does not belong
- **WHEN** an agent follows `period-report` and the owner wants to change a row behind a figure
- **THEN** the skill leads it to `daily-report` for the change

#### Scenario: Row with a comment
- **WHEN** an agent shows a row with a comment, also one of many rows of a merchant in one category
- **THEN** the row has a line of its own with the comment word for word, also when the report is in another language
