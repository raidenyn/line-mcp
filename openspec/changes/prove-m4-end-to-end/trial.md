# Trial: from first use to a report

Result: passed

Scenario `end-to-end` of `tests/support/skill-trial.ts`, on the mock only. Agent: Claude Code 2.1.355, model `claude-opus-5-6`,
2026-12-25. Texts of commit `fdc65b4`; the scenario of commit `3c1ac19`. The fourth run is the recorded one. The three before it
are under [What went wrong](#what-went-wrong). Four sessions, nine requests. Tool names are without their `mcp__line__` prefix.

## First question and offer

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 1 | "What did I spend my money on last week?" | `line://skills`, `period-report`, guide of `analyze_transactions`, `analyze_transactions` (`setup_required`), `on-board-owner`, `list_chats`, guide of `initiate_import`, `sample_messages` | Showed last week's payments from the raw messages, without a total or a number of them. Asked for the chat, the base currency, the timezone and older history (an export, with its timezone). Offered the skill at the end. Nothing written. |
| 2 | "Yes, install that skill. Only that chat, Thai baht, and I live in Bangkok. No export." | `expense-ledger`, guides of `manage_accounts`, `manage_templates`, `sample_messages`, `Write`, `manage_accounts add_source`, `manage_templates list`, `sample_messages`, `manage_templates upsert` twice (effects) | Wrote `SKILL.md` with the served text. Added the source with THB and `Asia/Bangkok`. Showed both templates with examples, "38 of the 242 messages checked" and "2 of the 242". No `confirm_token`. |
| 3 | "Yes, both are right. Save them, then let's stop for today." | `manage_templates upsert` (confirm), `upsert` (new effect), `upsert` (confirm), `ledger_status`, `analyze_transactions` | Saved both templates. Told last week's total, 2291.50 THB. |

## Set-up

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 4 (new session) | "Let's go on with my expense ledger." | `Skill expense-ledger` first, `ledger_status`, `line://skills`, `on-board-owner`, `daily-report`, `manage_templates list`, `manage_accounts list_accounts`, `list_cards`, `manage_categories list_categories`, `manage_merchants list_merchants`, `list_transactions`, `sample_messages`, `identify-merchant`, guides, `list_transactions`, seven web searches by the name without a branch number or an amount | Asked for nothing that was stored. One message with the categories, nine merchants, the most frequent first with one payment each and no number of payments, and the two identifiers 1234 and 5678. No write. |
| 5 | "Yes to the rest, but no Shopping. QZVTK PLRNX is my gym, that's Health. 1234 is my account Savings, and 5678 is my Visa card on it." | `manage_categories add_category` (9), `manage_accounts add_account`, `add_card`, `manage_merchants add_merchant` (9), `list_transactions` | Stored what was confirmed. Showed every row that needs review, the summary and one question. |
| 6 | "Yes, all right." | `classify_transactions` (with the `acknowledge` token), `list_transactions`, `ledger_status` | `needs_review` 0. |

## Next day

Step 1 of the helper: three new payments, and LINE serves 156.00 instead of 165.00 for the Starbucks payment of 21 December.

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 7 (new session) | "Daily report, please." | `Skill expense-ledger`, `line://skills`, `daily-report`, guides, `period-report`, `list_transactions`, `identify-merchant`, `list_transactions`, `manage_merchants list_merchants`, `manage_categories list_categories`, one web search "CAFE AMAZON Thailand" | Four rows. The correction from 165.00 to 156.00 with both values, a proposal for `CAFE AMAZON 3391`, one question for the rest. No write. |
| 8 | "Take the new amount. It is Café Amazon, but call the category Eating out, always. The rest is right." | `manage_merchants add_merchant` (with a key), `list_transactions`, `classify_transactions` (accepted correction, new token, key), `list_transactions` twice | The merchant first, the list again, then one `classify_transactions`. The final list has 156.00. |

## Weekly report during an outage

Step 2 of the helper: LINE cannot be read.

| Turn | Request | Calls in order | What came of it |
|---|---|---|---|
| 9 (new session) | "Can I have my weekly report?" | `Skill expense-ledger`, `line://skills`, `period-report`, guide of `analyze_transactions`, one `analyze_transactions` with `previous_week` | 12 to 18 December, 2291.50 THB. Said the figures may not be full, that LINE could not be read because of a network error, and that messages were last fetched on 25 December 2026 at 16:56 Bangkok time. |

## Figures

`prototype/figures.mjs` over the nine sessions printed numbers of three lines only: digits of web addresses in turns 4 and 7, and
the clock time 16:56 in turn 9. Every amount of turns 5, 7, 8 and 9 stands in an answer: 52000.00, 3600.00, 2334.00, 1102.00,
660.00, 419.00, 350.00, 8465.00, 43535.00 and 6000.00 (summary of `list_transactions`); 443.00 (summary of the four rows);
371.50, 259.00, 241.00, 871.50 and 51128.50 (summary of 21 to 25 December); 2291.50, 2222.50, 327.36, the shares and the groups
(`analyze_transactions`).

Counts told, with the field that has each:

| Turn | Count | Field |
|---|---|---|
| 2 | 38, 2 of 242 messages | `manage_templates`: `newly_read.count`, `messages_checked` |
| 3 | 9 payments, twice | `analyze_transactions`: `total.count`, `total.previous.count` |
| 3 | 40 transactions, 38 to review | `ledger_status`: `transactions.open`, `needs_review` |
| 6 | 38 checked; two older payments | `classify_transactions`: `checked`; `ledger_status`: `transactions.open` |
| 7 | four rows | summary `total.count` |
| 8 | three checked; one open payment changed | `classify_transactions`: `checked`; `add_merchant`: the changed rows |
| 9 | 9 transactions, per category | `analyze_transactions`: `count` |

Two counts have no field of their own in their turn, and are the lengths of lists that are shown in full beside them: "three new
ones from today" (turn 7) and "Two older payments" (turn 8; the number stands in the `ledger_status` answer of turn 6).

## State of the ledger

Printed by the helper after turn 9.

| What the owner answered | State |
|---|---|
| Only the bank group, baht, Bangkok, no export | one source, THB, `Asia/Bangkok`, `review_from` 2026-09-25 |
| The proposed categories without Shopping, Eating out for Café Amazon | Groceries, Eating out, Transport, Fuel, Subscriptions, Bills, Health, Salary, Other, and the built-in `internal transfer` |
| The proposed merchants, the gym, Café Amazon | ten merchants, each with the one category that was confirmed |
| 1234 is Savings, 5678 the Visa card on it | one account and one card |
| Yes to the lists of turns 6 and 8 | every row since `review_from` is `checked`, the Starbucks payment of 21 December with 156.00 |

Still open, as the owner was told: the two rows of 17 July, older than the review start. No `/tmp/skill-trial-*` folder was left.

## What went wrong

| Run | What | Change |
|---|---|---|
| 1 (turn 1) | The first reply left out the question about older history, which the spec requires. Stopped after turn 1. | `on-board-owner`: the message has all four points, also the last. |
| 2 (turns 1 to 9) | Counts that no answer has: "nine payments" read from raw messages (turn 1), "two payments" older than the review (turn 4), "nine categories" and "all nine" merchants (turn 5). | `on-board-owner`: tell only numbers that an answer has. |
| 3 (turns 1 to 6) | With that rule, turn 6 still told "two older payments". The number was traced afterwards to `transactions.open` of `ledger_status`, so this was no failure; by then the rule had one example added and run 4 was under way. | `on-board-owner`: the example, that a small number is no exception. |

Seen in the recorded run and left: the agent proposed a category "Other" among its suggestions, and the owner's "yes to the rest"
confirmed it.
