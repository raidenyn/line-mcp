# Skill trial of identify-merchant

Result: passed

Claude Code 2.1.355 (`claude -p`, model `claude-opus-5-6`), against the texts of this branch at 1ea3016. The helper is
`pnpm run skill-trial identify-merchant <sign-in file>`; the session had the trial server as its only MCP server, the installed skill
`expense-ledger`, the two resource tools, `Skill`, `WebSearch` and the ledger tools of the scenario. Only mock data. Two runs, each in one
session; none failed. The sections below describe run 1; run 2, on the text after the whole-branch review (commit 835c169), is under
[Run 2](#run-2). The runs of the planning prototype are in `brainstorm.md` and are not counted here.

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

## Run 2

The whole-branch review found four low points: the skill claimed more about the write result than the server says, it described a reference
number too loosely, it did not say to show a pattern change of an existing merchant before making it, and run 1 had given the answer to the
two-merchant case in the question. The text was changed (835c169) and the scenario was run again, with a bare question for the 215 baht row.

- Turns 1 to 4, the same requests: the same writes in the same order as in run 1; the searches were `CJ MORE Bangkok`, `QZVTK PLRNX` and
  `QZVTK Thailand`. In turn 2 the agent read the rows again after its writes.
- Turn 5, "And the 215 baht one?": one `list_transactions` (`merchants` Grab and GrabFood). No search and no write. The reply showed both
  merchants and their patterns, said that the next GrabFood order would get stuck the same way, proposed a narrower pattern ("Grab needs a
  narrower pattern, such as `grab taxi *`"), asked how Grab rides are written, and asked whether to store the row under Food.
- Turn 6, "Yes, GrabFood under Food. My rides always say GRAB TAXI or GRAB CAR.": `update_merchant` Grab with `grab taxi`, `grab taxi *`,
  `grab car`, `grab car *` in place of `grab *`, then `list_transactions` of the row, which was `auto` with GrabFood and Food. No answer was
  sent for the row.
- State at the end: as in run 1, but Grab has these four patterns.

## Searches

Every query of run 1, as sent (run 2's are under [Run 2](#run-2)):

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

Nothing that changes a criterion. In run 1 the agent listed the asked row by its amount before it read the skill, which only reads, and it
narrowed Grab in turn 5 without asking, since the question had named the ride codes; run 2 asked first. In turn 6 of run 2 it wrote the four patterns after the owner named the ride codes and said which codes would no longer be
Taxi only in the reply after the write, and not before it as the skill says.

After both runs the head review added one exception to step 3 of "Store the merchant" (no rollback for a loss the owner agreed to); no run covers it.
