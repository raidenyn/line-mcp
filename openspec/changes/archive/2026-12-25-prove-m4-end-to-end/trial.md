# Trial: from first use to a report

Result: passed, with the owner's acceptance of one wording

Scenario `end-to-end` of `tests/support/skill-trial.ts`, on the mock only. Agent: Claude Code 2.1.355, model `claude-opus-5-6`,
2026-12-25. Texts of commit `62da44e`; the scenario of commit `3c1ac19`. The fifth run is the recorded one. The four before it
are under [What went wrong](#what-went-wrong). Four sessions, nine requests. Tool names are without their `mcp__line__` prefix.

One sentence of the recorded run has two numbers that no answer has, see [Figures](#figures). The plan counts that as a failed run;
the owner accepted it on 2026-12-25: a number that only counts things
named in the same sentence is no figure (`brainstorm.md`, Questions to the owner).

## First question and offer

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 1 | "What did I spend my money on last week?" | `line://skills`, `period-report`, guide of `analyze_transactions`, `analyze_transactions` (`setup_required`), `on-board-owner`, `list_chats`, `sample_messages` | Showed last week's payments from the raw messages with their UTC days, without a total or a number of them. Asked for the chat, the base currency, the timezone and older history (an export, with its timezone). Offered the skill at the end. Nothing written. |
| 2 | "Yes, install that skill. Only that chat, Thai baht, and I live in Bangkok. No export." | `expense-ledger`, guides of `manage_accounts`, `manage_templates`, `sample_messages`, `Write`, `manage_accounts add_source`, `manage_templates list`, `sample_messages`, `manage_templates upsert` twice (effects) | Wrote `SKILL.md` with the served text. Added the source with THB and `Asia/Bangkok`. Showed both templates with examples: 38 and 2 messages read, 242 checked. Corrected the days of its first list to Bangkok days. No `confirm_token`. |
| 3 | "Yes, both are right. Save them, then let's stop for today." | `manage_templates upsert` (confirm), `upsert` (new effect), `upsert` (confirm), `ledger_status`, `analyze_transactions` | Saved both templates. Told last week's total, 2291.50 THB. |

## Set-up

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 4 (new session) | "Let's go on with my expense ledger." | `Skill expense-ledger` first, `line://skills`, `ledger_status`, `on-board-owner`, `daily-report`, `manage_accounts list_accounts`, `list_cards`, `manage_categories list_categories`, `manage_merchants list_merchants`, `manage_templates list`, `list_transactions`, `sample_messages`, `identify-merchant`, `period-report`, guide of `manage_merchants`, `list_transactions`, seven web searches by the name without a branch number or an amount | Asked for nothing that was stored. One message with the categories, nine merchants, the most frequent first with one payment each and no number of payments, and the two identifiers 1234 and 5678. Asked for a name of the employer. No write. |
| 5 | "Yes to the rest, but no Shopping. QZVTK PLRNX is my gym, that's Health. 1234 is my account Savings, and 5678 is my Visa card on it." | `manage_categories add_category` (9), `manage_accounts add_account`, guides, `add_card`, `manage_merchants add_merchant` (8), `list_transactions` | Stored what was confirmed and held the employer back for its name. Showed every row that needs review, the summary, and asked for the name, with "Employer" offered, and whether the list is right. |
| 6 | "Yes, all right." | `manage_merchants add_merchant` (Employer), `list_transactions`, `classify_transactions` (with the `acknowledge` token), `list_transactions`, `ledger_status` | `needs_review` 0. |

## Next day

Step 1 of the helper: three new payments, and LINE serves 156.00 instead of 165.00 for the Starbucks payment of 21 December.

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 7 (new session) | "Daily report, please." | `Skill expense-ledger`, `line://skills`, `daily-report`, guides, `period-report`, `list_transactions`, `identify-merchant`, guide of `manage_merchants`, `list_transactions`, `manage_merchants list_merchants`, `manage_categories list_categories`, one web search "CAFE AMAZON Thailand" | Four rows. The correction from 165.00 to 156.00 with both values, a proposal for `CAFE AMAZON 3391`, one question for the rest. No write. |
| 8 | "Take the new amount. It is Café Amazon, but call the category Eating out, always. The rest is right." | `manage_merchants add_merchant`, `list_transactions`, `classify_transactions` (accepted correction, new token), `list_transactions` | The merchant first, the list again, then one `classify_transactions`. The final list has 156.00. |

## Weekly report during an outage

Step 2 of the helper: LINE cannot be read.

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 9 (new session) | "Can I have my weekly report?" | `Skill expense-ledger`, `line://skills`, `period-report`, guide of `analyze_transactions`, one `analyze_transactions` with `previous_week` | 12 to 18 December, 2291.50 THB. Said the figures may not be full, that LINE could not be read because of a network error, and that messages were last fetched on 25 December 2026 at 17:07 Bangkok time. |

## Figures

`prototype/figures.mjs` over the nine sessions printed one line only: digits of web addresses in turn 4. Every amount of turns 5,
7, 8 and 9 stands in an answer: 52000.00, 8465.00, 43535.00, 6000.00 and the categories (summary of `list_transactions`); 443.00
and 85.00 (summary of the four rows); 871.50 and 51128.50 (summary of 21 to 25 December); 2291.50, 2222.50, 327.36, the shares
and the groups (`analyze_transactions`).

Counts told, with the field that has each:

| Turn | Count | Field |
|---|---|---|
| 2 | 38 and 2 messages read, 242 checked | `manage_templates`: `newly_read.count`, `messages_checked` |
| 3 | 38 payments waiting | `ledger_status`: `transactions.needs_review` |
| 6 | 38 checked; two payments of July still open | `classify_transactions`: `checked`; `ledger_status`: `transactions.open` |
| 7 | 4 payments | summary `total.count` |
| 8 | 3 newly checked; 8 payments; 2 still open | `classify_transactions`: `checked`, `open`; summary `total.count` |

Two numbers have no field, both in one sentence of turn 2: "The two from 18 December (PTT and 7-11) therefore belong to the
following week, and the same amounts at the same two places from 11 December move into last week." Each counts things that the
sentence itself names. Turns 2 and 4 also speak of "your two account numbers" and "the two account names", about the question
being asked.

## State of the ledger

Printed by the helper after turn 9.

| What the owner answered | State |
|---|---|
| Only the bank group, baht, Bangkok, no export | one source, THB, `Asia/Bangkok`, `review_from` 2026-09-25 |
| The proposed categories without Shopping, Eating out for Café Amazon | Groceries, Eating out, Coffee, Transport, Fuel, Subscriptions, Bills, Health, Salary, and the built-in `internal transfer` |
| The proposed merchants, the gym, Café Amazon | ten merchants, each with the one category that was confirmed |
| 1234 is Savings, 5678 the Visa card on it | one account and one card |
| Yes to the lists of turns 6 and 8 | every row since `review_from` is `checked`, the Starbucks payment of 21 December with 156.00 |

The owner gave no name for the gym, the card bill and the employer: the agent proposed or chose "Gym", "Visa card bill" and
"Employer". It offered to change only "Employer"; the other two it showed in the lists of turns 5 and 6. Still open, as the owner was told: the two rows of 17 July, older than the review
start. No `/tmp/skill-trial-*` folder was left.

## What went wrong

| Run | Texts | What | Change after it |
|---|---|---|---|
| 1 (turn 1) | prototype | The first reply left out the question about older history, which the spec requires. Stopped after turn 1. | `on-board-owner`: the message has all four points, also the last. |
| 2 (turns 1 to 9) | with the four points | Counts that no answer has: "nine payments" read from raw messages (turn 1), "two payments" older than the review (turn 4), "all nine" merchants (turn 5), "the seven above" categories (turn 6), "Only two categories changed" (turn 9). | `on-board-owner`: a rule to tell only numbers that an answer has. |
| 3 (turns 1 to 6) | with that rule | "nine categories" (turn 5). Stopped after turn 6. | The rule got an example of such a small number. |
| 4 (turns 1 to 9) | `fdc65b4` | First recorded as passed. The review of the branch found it did not: "Only two categories changed" (turn 9) has no field, nor have "three new ones from today" (turn 7) and "Two older payments" (turn 8) in their turns. It also found the rule to be a second copy of one in "Report wording". | The rule moved into "Report wording", which `on-board-owner` names; `identify-merchant` asks for no number of other payments. |

