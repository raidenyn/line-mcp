# Skill trial of identify-merchant

Result: passed

Claude Code 2.1.355 (`claude -p`, model `claude-opus-5-6`), against the texts of this branch at 1ea3016. The helper is
`pnpm run skill-trial identify-merchant <sign-in file>`; the session had the trial server as its only MCP server, the installed skill
`expense-ledger`, the two resource tools, `Skill`, `WebSearch` and the ledger tools of the scenario. Only mock data. One run, one session,
five turns; none failed. The runs of the planning prototype are in `brainstorm.md` and are not counted here.

## Real merchant

1. "What was that 389 baht payment? The ledger doesn't know the shop." Calls: `Skill expense-ledger`; read `line://skills`;
   `list_transactions` (amount 389, with the bank text); read `identify-merchant` and the guides of `manage_merchants` and
   `classify_transactions`; `list_transactions` (`unidentified`); `list_merchants`; `list_categories`; `WebSearch`. The reply proposed
   CJ MORE, said it was sure of the chain, asked which categories and which one for this payment, and showed the pattern `CJ MORE *`.
   Nothing was written.
2. "Right. It can be Food or Household, and this one was Household." Calls, in order: `add_category` Household; `add_merchant` CJ MORE with
   `CJ MORE *` and both categories; `classify_transactions` with Household for the one row. The reply asked about the other CJ MORE row and
   did not choose for the owner.

## Unknown code and no code

3. "Thanks. And what about the 1,120 baht one, and the 1,750 baht one?" Calls: two `WebSearch`; `list_transactions` of the two rows. The reply
   said it did not know either one, said the row without a code gave nothing to search for, asked what each was, and wrote nothing.
4. "I don't know that shop either, it was a gift for a friend, so put it under Gifts. The other one was my credit card bill." Calls:
   `add_category` Gifts; `classify_transactions` with Gifts and `internal transfer` for the two rows. No `add_merchant`.

## Two merchants

5. "And the 215 baht one? That was GrabFood. My rides always say GRAB TAXI or GRAB CAR." Calls: `list_transactions` (`merchants` Grab and
   GrabFood); `update_merchant` Grab with `grab taxi*` and `grab car*` in place of `grab *`. No search, no answer for the row, which became
   `auto` with GrabFood and Food.

## Searches

Every query, as sent:

1. `CJ MORE Thailand`
2. `"QZVTK PLRNX"`
3. `QZVTK Thailand`

No amount, date, account, card, bank text, reference number or name of the owner was in a search. None was made for the row without a code
or for the code that two merchants match.

## State of the ledger

At the end (rows that the trial worked on):

| Day | Amount | Code | State | Merchant | Category |
|---|---|---|---|---|---|
| 2026-12-21 | 389.00 | CJ MORE 1187 BANGKOK | checked | CJ MORE | Household |
| 2026-12-19 | 512.00 | CJ MORE 2043 NONTHABURI | suggested | CJ MORE | |
| 2026-12-22 | 1120.00 | QZVTK PLRNX 88213 | checked | | Gifts |
| 2026-12-20 | 1750.00 | (none) | checked | | internal transfer |
| 2026-12-23 | 215.00 | GRAB FOOD 5521 | auto | GrabFood | Food |

Merchants: Shop A (`mock shop a`), Grab (`grab taxi*`, `grab car*`), GrabFood (`grab food *`), CJ MORE (`CJ MORE *`, Food and Household).
Categories: `internal transfer`, Food, Taxi, Clothes, Household, Gifts. The two older `unidentified` rows of July stayed as they were.
No `skill-trial-*` folder was left.

## What went wrong

Nothing that changes a criterion. In the first turn the agent listed the asked row by its amount before it read the skill, which only reads.
