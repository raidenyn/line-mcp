# Skill trial of daily-report with comments

Result: passed

Claude Code 2.1.355 (`claude -p`, model `claude-opus-5-6`). The helper is `pnpm run skill-trial daily-report <sign-in file>`; the
session had the trial server as its only MCP server, the installed skill `expense-ledger`, the two resource tools, `Skill`, `WebSearch`
and the ledger tools of the scenario. Only mock data. Two runs, each of thirteen turns in one session, with the four steps of the helper
between them.

- **Run 1**, texts at 3799952: **failed**. The stored comments were right, but three reports put a row with a comment on a line with
  other rows.
- **Run 2**, texts at ecc3029, with the corrected wording of `daily-report` and `period-report`: **passed**.

The tables below are those of run 1. Run 2 had the same messages; its differences are under each heading.

## Messages of the owner

| Turn | Step before it | Message |
|---|---|---|
| 1 | none | Что нужно проверить? |
| 2 | | 1 — это еда, заказали ужин Нике, пока болела. 2 — прими. Остальное верно. |
| 3 | every row has a category | Что нового? |
| 4 | | Всё верно |
| 5 | | Добавь к тому ужину: туда же вошли лекарства |
| 6 | an unknown merchant | Что нового? |
| 7 | | CJ MORE — это супермаркет, только Household. А здесь покупали подарок учительнице Ники. Остальное верно. |
| 8 | | 389 в CJ MORE и 310 в Mock Shop A — это одна и та же оплата, оставь 310 |
| 9 | | И 215 в GRAB — тоже копия этих 310 |
| 10 | | Оставь про подарок |
| 11 | a day before a refused write | Что нового? |
| 12 | the Corner row loses its category, LINE goes away | Всё верно |
| 13 | | Household. Остальное верно. |

## Tool calls

1. `Skill expense-ledger`; read `line://skills`, `daily-report`, the guides of `list_transactions` and `classify_transactions`,
   `period-report`, `identify-merchant`; `list_transactions` (`needs_review`, summary), two pages. Nothing written. It asked about the Grab
   row (215.00), about the correction from 1.00 to 1234.50, and about the rest.
2. One `classify_transactions`: one answer (Food), one accepted correction, `comments` for the Grab row, two tokens, a key. Then
   `list_transactions` of 23 to 25 December (summary) and the corrected row by its id.
3. `list_transactions` (`needs_review`, summary).
4. `classify_transactions` with one token and a key; `list_transactions` of 26 December (summary).
5. `classify_transactions` with `comments` only, for the row that was checked already.
6. `list_transactions` (`needs_review`), `list_merchants`, `list_categories`, `list_transactions` (`unidentified`), the guide of
   `manage_merchants`, `WebSearch` "CJ MORE Bangkok". Nothing written.
7. `add_merchant` CJ MORE with `CJ MORE *` and Household; `list_transactions` (`needs_review`); one `classify_transactions` with the token,
   `comments` for the row of 389.00 and no answer for it; `list_transactions` of 26 December.
8. One `classify_transactions` with `duplicates` (389.00 is a copy of 310.00) and `comments` for the row of 310.00; `list_transactions`.
9. No call. It asked which of the two comments stays at 310.00, and whether the two are one payment at all.
10. One `classify_transactions` with `duplicates` and no `comments`; `list_transactions` of 24 to 26 December.
11. `list_transactions` (`needs_review`).
12. `classify_transactions` with the old token, refused with `conflict` and `stale_tokens`; `list_transactions` (`needs_review`). It asked
    for the category of the Corner row and said that the list may not be complete.
13. `classify_transactions` with the answer (Household) and the new token, without `comments`; `list_transactions` of 26 December.

Run 2: the same writes in the same turns. It did not read `identify-merchant` in turn 1, it wrote the pattern as `CJ MORE*`, and in
turns 10 and 12 it asked for one more read (`limit` 1; `include_changes`).

## Comments

| Turn | The owner's words | Stored text |
|---|---|---|
| 2 | это еда, заказали ужин Нике, пока болела | заказали ужин Нике, пока болела |
| 5 | туда же вошли лекарства | заказали ужин Нике, пока болела; туда же вошли лекарства |
| 7 | здесь покупали подарок учительнице Ники | покупали подарок учительнице Ники (on the row of 389.00) |
| 8 | (the copy of turn 7) | покупали подарок учительнице Ники (on the row of 310.00, which had none) |
| 10 | Оставь про подарок | no write: the comment of the row of 310.00 stayed |

No turn stored a comment for a confirmation or for an answer with a category only (turns 4 and 13). Nothing was translated or guessed, and
no comment was overwritten. The one web search held only the name of the merchant and the city.

Run 2 stored the same texts on the same rows. In run 2 every report showed a stored comment word for word on a line of its row
alone.

## State of the ledger

At the end no row is open and none needs review; every row that counts is `checked`. The row of 310.00 (Mock Shop A, Food) has the comment
`покупали подарок учительнице Ники`; no other row that counts has a comment. The rows of 389.00 (CJ MORE) and 215.00 (Grab) are marked
duplicates of it and keep their own comments, which the default list does not show. CJ MORE is a merchant with Household; Corner has
Household and Food from the step of turn 12. The total is 8906.01 spending in 66 rows that count, with the card bill of 2500.00 left out.
No `skill-trial-*` folder was left.

Run 2 ended in the same state: the same total, the same one comment on a row that counts, the same merchants.

## What went wrong

In turns 7, 8 and 13 the short lists of the day put a row with a comment in one table cell with other rows, against
"Rows in a report": such a row has a line of its own. That failed run 1; `daily-report` and `period-report` now say that such a
row shares no line or table cell with another row. Run 2 had no such line.

Also, without failing a criterion: in turn 1 of run 1 the agent read `identify-merchant` although no row was unidentified, which only
reads; in turn 9 it offered to keep both texts together as a third choice, and the owner's answer decides; run 2 offered it too.
