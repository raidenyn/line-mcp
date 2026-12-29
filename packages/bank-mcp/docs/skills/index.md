# Skills

A skill says how to do one job for the owner with these tools: in which order to work, what to ask the owner and what never to do. When a request fits a row, read the skill at its address before the first tool call.

| Skill | When to use it | Address |
|---|---|---|
| `on-board-owner` | Setting the ledger up: the first time, going on with an unfinished set-up, another chat of a bank, older history from a chat export, or messages of the bank in a new form. | `line://skills/on-board-owner` |
| `period-report` | The weekly report, and every question about a period: what was spent and on what, a category over time, a trip, a comparison with the time before, or a figure that looks wrong. | `line://skills/period-report` |
| `daily-report` | The daily report and the review: what is new, what has no category yet, a proposed correction, a possible duplicate, a refund, a payment that is missing, or a total that changed since the last report. | `line://skills/daily-report` |
| `identify-merchant` | A payment or a merchant code that the ledger does not know: what it is, which merchant it belongs to, and which categories it has. | `line://skills/identify-merchant` |
| `record-payment` | Recording a payment that no bank message reports, such as cash, and undoing one that was recorded wrong or twice. | `line://skills/record-payment` |
| `save-statement` | Checking a bank statement or card bill that the owner gives you against the ledger, from reading and saving it to a report of what is left: linking its entries to payments, counting purchases abroad at the billed amount and, at the owner's word, in the original of the bill, adding the ones the ledger lacks, its repayments, points and refunds, hiding an alert that is no payment, investigating a differing amount and correcting an amount or day that the bill shows to be wrong, adding an entry at the owner's word, accepting a changed message, taking a wrong link back, deferring a payment to another bill, closing the bill, going on with a saved or reopened one, replacing a wrong one, accepting a newer one that only bills purchases abroad differently, and deleting one. | `line://skills/save-statement` |

The arguments and the fields of the tools are in their guides, which `line://guide` lists.
