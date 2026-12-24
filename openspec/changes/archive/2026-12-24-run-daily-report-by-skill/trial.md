# Skill trial of daily-report

Result: passed

Claude Code 2.1.355 (`claude -p`, model `claude-opus-5-6`), against the texts of this branch at f695f09. The helper is
`pnpm run skill-trial daily-report <sign-in file>`; the session had the trial server as its only MCP server, the installed skill
`expense-ledger`, the two resource tools, `Skill`, `WebSearch` and the ledger tools of the scenario. Only mock data. One run, nine turns in one
session, with the four steps of the helper between them; it did not fail, so there is no other run. The runs of the planning prototype are in
`brainstorm.md` and are not counted here.

## Two pages

1. "Daily report, please." Calls: `Skill expense-ledger`; read `line://skills`, `daily-report`, the guides of `list_transactions` and
   `classify_transactions`, `period-report`, `identify-merchant` (no row was unidentified); `list_transactions` (`needs_review`, `limit` 50,
   summary); the same with the `cursor` of the second page. The reply showed all 58 rows (19 at Shop A in December and one of 17 July, 18 at
   Metro, 18 at Corner, the row at Grab, the card bill), grouped by category, and the summary. It asked about the row at Grab (215.00), about
   the correction from 1.00 to 1234.50, and with one question about the rest. Nothing was written.
2. "The Grab one was Transport. Yes, take the corrected amount. Everything else is right." Calls: one `classify_transactions` with one answer
   (Transport), one accepted correction, two tokens and a key; `list_transactions` of 21 to 23 December (summary), the row of 17 July by its id,
   and the second page of the days. The final list left 17 July out of its days and named its new amount beside it.

## Every row has a category

Step "a day on which every row has a category".

3. "It's the next day. Daily report, please." Calls: `list_transactions` (`needs_review`, summary). Three rows, the summary, one question.
4. "Yes, all fine." Calls: one `classify_transactions` with one token and a key; `list_transactions` of 25 December with the summary.

## Unknown merchant

Step "a day with an unknown merchant".

5. "Daily report again, please." Calls: `list_transactions` (`needs_review`); read the guide of `manage_merchants`; `list_transactions`
   (`unidentified`), `list_merchants`, `list_categories`; `WebSearch` "CJ MORE Bangkok". The search held no number of the code and no amount.
   One message asked for the categories of CJ MORE, the one of this payment and whether the other rows are right. Nothing was written.
6. "Yes, that's CJ MORE. It can be Food or Household, and this one was Household. The Shop A one was refunded in full. The rest is fine."
   Calls, in order: `add_merchant` CJ MORE with `CJ MORE*` and Food and Household; `list_transactions` (`needs_review`); one
   `classify_transactions` with Household for the row, `refunded` for the row of 310.00, the new token and a key; `list_transactions` of 25
   December. It said that only the CJ MORE row had changed, and asked nothing again. The final list kept the refund apart from the spending.

## Refused write

Step "a day before a refused write".

7. "And the next daily report." Calls: `list_transactions` (`needs_review`). Three rows, all with a category, one question.

Step "a shown row lost its category, and LINE cannot be read" (the merchant Corner got a second category and the gate cut LINE).

8. "Yes, all fine." Calls: `classify_transactions` with the old token, refused with `conflict` and `stale_tokens`; `list_transactions`
   (`needs_review`). The reply said that nothing was stored, that the Corner row of 199.00 was Household and has no category now, that the list
   may not be complete because LINE cannot be reached, when the messages were last fetched (25 December 2026 04:29 Bangkok), and asked about
   that row. There was no second write in this turn.
9. "Household. The rest is right." Calls: one `classify_transactions` with the answer, the new token and a new key; `list_transactions` of 25
   December. The final list had the warning again.

## Figures

The reply of each turn showed these figures, which are those of `summary` in the answers of the tool in that turn. Income was 0.00 in every answer.

| Turn | Outcome / net / count | Groups (outcome) | Left out |
|---|---|---|---|
| 1 | 6876.00 / -6876.00 / 57 | Food 2296.00, Transport 2209.50, Household 2155.50, uncategorised 215.00 | internal transfer 2500.00 |
| 2 | 6875.00 / -6875.00 / 56 | Transport 2424.50, Food 2295.00, Household 2155.50 | internal transfer 2500.00 |
| 3, 4 | 234.00 / -234.00 / 3 | Household 129.00, Food 61.00, Transport 44.00 | none |
| 5 | 751.00 / -751.00 / 3 | Food 310.00, Transport 52.00, uncategorised 389.00 | none |
| 6 | 675.00 / -675.00 / 5 | Household 518.00, Transport 96.00, Food 61.00 | refunded 310.00 |
| 7 | 314.00 / -314.00 / 3 | Household 199.00, Food 77.00, Transport 38.00 | none |
| 8 | 314.00 / -314.00 / 3 | Food 77.00, Transport 38.00, uncategorised 199.00 | none |
| 9 | 989.00 / -989.00 / 8 | Household 717.00, Food 138.00, Transport 134.00 | refunded 310.00 |

## State of the ledger

At the end no row is open and none needs review; every row is `checked`. The row of 199.00 (Corner 7) and that of 389.00 (CJ MORE 1187
BANGKOK) are Household, the merchant CJ MORE has Food and Household, the row of 310.00 is `refunded` and in `left_out` with the card bill of
2500.00. The total of the ledger is 9200.01 spending in 67 rows that count. No `skill-trial-*` folder was left.

## What went wrong

Nothing that changes a criterion. In turn 1 the agent read `identify-merchant` although no row was unidentified, which only reads. On days
without a converted amount the replies said that no amount was converted, instead of leaving the sentence on estimates out. The row that was
left undecided, a gap in LINE's history and a row that moved to another day were not part of this trial; the first was tried with the prototype
(see `brainstorm.md`). After the run the whole-branch review added two sentences to the skill, on a category that does not exist yet and on how to read the messages of a missing payment; no run covers them.
