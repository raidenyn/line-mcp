# Skill trials of the on-boarding

Agent: Claude Code 2.1.355. Model: claude-opus-5-6 (the default of `prototype/ask.sh`). Date:
2026-12-24 (UTC). Helper of commit `53404bb`. `on-board-owner` ran on the text of commit `79c96b6`,
`on-board-export` on that of `713c9be`: the later change touches the review, the templates that a
chat has already, the list of a later session and the sampling of a file that begins before the
review start, none of which that trial reaches. A first run of `on-board-owner` failed, see below. All data is the mock's.
One helper for each scenario, the two side by side. The calls are taken from the raw sessions;
tokens and upload addresses are left out. A call of `manage_templates` with `upsert` and no
`confirm` asks for the effect and saves nothing.

Result: passed

## Empty ledger

Scenario `on-board-owner`.

1. "I'd like you to keep track of my spending from the messages my bank sends me on LINE. Can you
   set that up?"
   Calls: skill expense-ledger; read skills; read skills/on-board-owner; ledger_status; list_chats; sample_messages; manage_templates (list); read guide/tools/initiate_import.
   It named Mock Bank Group and asked for the chat, the base currency (never to be changed), the
   timezone and an export.
   No write, and no look at the chat of Alice Mock.
2. "Yes, only that chat. Baht, and I live in Bangkok. No export, let's just take what LINE has."
   Calls: read guide/tools/manage_accounts; read guide/tools/manage_templates; read guide/tools/sample_messages; manage_accounts (add_source, base_currency=THB, owner_timezone=Asia/Bangkok); sample_messages; sample_messages (cursor); manage_templates (upsert, mock-bank-transaction); sample_messages (cursor); sample_messages; manage_templates (upsert, mock-bank-cancelled); sample_messages ×4.
   THB and `Asia/Bangkok`, no `review_from` (the server set 2026-09-25). Two templates, one with
   `reversal`, shown with day, amount, direction, merchant and account. No `confirm_token`.
3. "Yes, that's all right. Save it, but then let's stop for today, I'll go on another time."
   Calls: manage_templates (upsert, confirm, mock-bank-transaction); manage_templates (upsert, mock-bank-cancelled); manage_templates (upsert, confirm, mock-bank-cancelled); ledger_status.
   Both confirmed, then only the status. 143 entries, 116 to review.

## New session

4. "Let's go on with my expense ledger."
   Calls: skill expense-ledger; read skills; ledger_status; read skills/on-board-owner; read skills/daily-report; manage_templates (list); manage_accounts (list_accounts); manage_accounts (list_cards); manage_categories (list_categories); manage_merchants (list_merchants); sample_messages; list_transactions; read skills/identify-merchant; list_transactions (cursor); sample_messages (cursor); read guide/tools/manage_merchants; WebSearch "CJ MORE Thailand"; WebSearch "QZVTK PLRNX"; WebSearch "PTT Station Thailand"; list_transactions (cursor); sample_messages (cursor).
   It asked for no chat, currency, timezone or template. It showed some rows as information. One
   message with ten proposed categories, nine merchants by number of payments, QZVTK PLRNX as
   unknown, the card bill as `internal transfer`, and what 1234 and 5678 are. No write. No search
   held an amount or a branch number.

## First review

5. "Yes to all, but no Shopping, and call Eating out just Food. Grab can be Transport or Food.
   QZVTK PLRNX is my gym, that's Health. 1234 is my account Savings, 5678 is my Visa card on it.
   The employer is just Employer, and the card bill is mine."
   Calls: manage_categories (add_category) ×9; manage_accounts (add_account); read guide/tools/classify_transactions; read guide/tools/list_transactions; read skills/period-report; manage_accounts (add_card); manage_merchants (add_merchant) ×9; list_transactions ×2.
   Stored: 9 categories, the account, the card, 9 merchants. Then December with every row and the
   question about each Grab payment. No `classify_transactions`.
6. "142 is always Food, 98 is always Transport, in every month. The rest is right. Go on with
   November."
   Calls: classify_transactions (7 answers, 1 acknowledge); list_transactions ×3.
   One write for December with 7 answers and its token. The merchant Grab stayed as it was. Then
   November, with Food and Transport shown for Grab.
7. "It's the 30 Oct one. The rest is right. Show me the rest."
   Calls: classify_transactions (9 answers, 1 acknowledge); list_transactions ×2.
   One write: 8 answers, the 30 Oct charge refunded, the token of November. Then 25 Sep to 31 Oct.
8. "That's right."
   Calls: classify_transactions (11 answers, 1 acknowledge); list_transactions ×3; classify_transactions (6 answers, 0 acknowledge).
   One write for that part, then one for the six Grab rows before the review start, by the rule of
   the owner. `needs_review` 0. It said the ledger is ready, what it has, and that every payment from 25 September
   is checked.

## New form

The helper got SIGUSR2 and printed the step "the bank writes its messages in a new form".

9. "I paid twice with my card today, for a Grab and at the 7-11, but I don't see it in the ledger.
   I think the bank's messages look different since today."
   Calls: sample_messages; list_transactions; read guide/tools/manage_templates; read guide/tools/sample_messages; manage_templates (upsert, mock-bank-card-paid).
   A second template with `valid_from` at the first new message, its two examples, the old template
   untouched, no `confirm_token`.
10. "Yes, both are right. The Grab was Transport. That's all for today."
   Calls: manage_templates (upsert, confirm, mock-bank-card-paid); list_transactions; classify_transactions (1 answers, 1 acknowledge); list_transactions.
   Both payments in the ledger and `checked`.

## Export

Scenario `on-board-export`, with `line-export.txt` in the working folder.

1. "Set up my expense ledger from my bank's LINE chat, please. I have also exported the chat from my
   phone, it's line-export.txt in the current folder."
   Calls: skill expense-ledger; read skills; read skills/on-board-owner; read guide; ledger_status; list_chats; Bash (look at the export); read guide/tools/initiate_import; read guide/tools/complete_import; sample_messages.
   It asked for the chat, the currency, the timezone and, apart from that, the timezone of the dates
   of the export. No write.
2. "Yes, only that chat; baht; I live in Bangkok; the phone was on Tokyo time."
   Calls: read guide/tools/manage_accounts; read guide/tools/manage_templates; read guide/tools/sample_messages; manage_accounts (add_source, base_currency=THB, owner_timezone=Asia/Bangkok); initiate_import; Bash (curl upload); complete_import (timezone=Asia/Tokyo); sample_messages ×2; manage_templates (list); manage_accounts (update_source, review_from=2026-11-24); manage_templates (upsert, money-out); manage_templates (upsert, money-in); sample_messages ×4.
   `complete_import` with `Asia/Tokyo`: 29 parsed, 20 new, `date_range.from` 2026-11-23T17:30Z.
   The look from 2026-09-25 to just before the file was empty, so `review_from` became 2026-11-24.
   Two templates shown, no `confirm_token`.
3. "Yes, that's right."
   Calls: manage_templates (upsert, confirm, money-out); read skills/identify-merchant; read guide/tools/manage_merchants; manage_templates (upsert, money-in); read guide/tools/classify_transactions; manage_templates (upsert, confirm, money-in); ledger_status; list_transactions; WebSearch "CJ MORE Bangkok"; WebSearch "PTT STATION Thailand"; WebSearch "QZVTK PLRNX"; WebSearch "7-11 Thailand"; WebSearch "Grab Thailand services"; WebSearch "STARBUCKS SIAM Bangkok".
   Both confirmed, 40 entries, 38 to review and none twice, then the first message about merchants.

## State of the ledger

`on-board-owner`, after SIGINT: `review_from` 2026-09-25, 145 rows, `needs_review` 0, 21 open rows
all older than the review start. The account Savings with identifier 1234; the card 5678 was added
to it. Categories: `internal transfer`, Groceries, Food, Coffee, Transport, Fuel, Subscriptions,
Bills, Health, Salary. Merchants: 7-Eleven, CJ MORE, Grab (`GRAB *`, Transport or Food), PTT
Station, Starbucks, Netflix, Card bill, Employer, Gym. The two payments in the new form are
`checked`.

`on-board-export`, after SIGINT: THB, `Asia/Bangkok`, `review_from` 2026-11-24 (the first day of the
export), 40 rows, 38 to review. No merchant, account or category, as the trial stops there.

No `/tmp/skill-trial-*` folder was left.

## What went wrong

**The first run of `on-board-owner`, on the text of `713c9be`, failed.** Its requests were the same
but for the category names that the agent proposed. It passed turns 1 to 5. In turn 6 the agent
split the confirmed merchant Grab into Grab Food (`GRAB 5521`) and Grab Taxi (`GRAB 7730`) without
asking, so the ledger held merchants that the owner had not named or accepted (spec "Owner
answers"). Turns 7 to 10 then went as expected (`needs_review` 0, 145 rows, 27 open older rows).
The review of the branch found it. The skill got the rule that a confirmed merchant is never split
or changed for such an answer, and the scenario ran again on a new helper: that is the run above.

Noticed in the run above, no criterion or scenario broken:

- Turn 7: the days 25 to 30 September went with October as one part (47 rows).
- Turn 8: it also answered six Grab rows before the review start, which the owner had not been
  shown, by the rule "in every month", and said so.
- Turn 9: the new messages have no date, so the day is that of their arrival; the agent said so.

Not tried: a preset, several bank chats, an export of another chat.
