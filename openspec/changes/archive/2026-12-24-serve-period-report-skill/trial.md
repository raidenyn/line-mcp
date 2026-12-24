# Skill trial of `period-report`

Result: passed

Agent: Claude Code 2.1.355 (`claude -p`, one session continued with `--resume`), model `claude-opus-5-6`, on the texts of this branch, against
`pnpm run skill-trial period-report <sign-in file>` with LINE unreachable and one unvalued amount (VND) in every week. One run, all four requests passed; one wording slip is noted under What went wrong.

Isolation, checked in the first line of each session: MCP server `line` only; tools `ListMcpResourcesTool`, `ReadMcpResourceTool`,
`analyze_transactions`, `ledger_status`, `list_transactions`; only built-in plugins. The listed skills are the 20 that ship with Claude Code, none
of the account or the person, and the session had no tool to run one.

## Requests

### 1. Read line://skills. Then give me the weekly report.

Report as given:

~~~text
# Weekly report: Saturday 12 to Friday 18 December 2026

**You spent 703.75 THB, against 777.10 THB the week before (5 to 11 December).**

⚠️ These figures may not be full: LINE could not be read just now (network error). Messages were last fetched on 25 December 2026 at 01:31 Bangkok time, after this week had ended.

| THB | This week | Week before | Daily average |
|---|---:|---:|---:|
| Income | 9000.00 | 9000.00 | 1285.71 |
| Spending | 703.75 | 777.10 | 100.54 |
| Net | 8296.25 | 8222.90 | 1185.18 |
| Transactions | 6 | 6 | |

All of the income was Salary, in both weeks.

## Spending by category

| Category | This week (THB) | Share | Transactions | Week before (THB) |
|---|---:|---:|---:|---:|
| Food | 533.50 | 75.8% | 3 | 587.85 |
| Taxi | 102.25 | 14.5% | 1 | 114.25 |
| uncategorised | 68.00 | 9.7% | 1 | 75.00 |

## Not in the amounts above

- **No exchange rate:** one outgoing transaction of 151000 VND is counted but is in no amount, because its rate is not known. The week before also had one, of 152000 VND outgoing.
- **Internal transfer:** one outgoing transfer of 2500.00 THB is left out, as it is neither income nor spending.

Any amounts converted from another currency are estimates: they use a daily rate, which is not what the bank charged.
~~~

### 2. Show me Food month by month this year.

Report as given:

~~~text
# Food by month: 1 January to 31 December 2026

**You have spent 7530.75 THB on Food so far this year, most of it in November (3112.30 THB).** The year is still running, so December only goes up to the 25th.

⚠️ These figures may not be full: LINE could not be read just now (network error). Messages were last fetched on 25 December 2026 at 01:31 Bangkok time.

| Month | Spending (THB) | Share of the year | Daily average (THB) | Transactions |
|---|---:|---:|---:|---:|
| July | 100.00 | 1.3% | 3.23 | 1 |
| October | 2314.40 | 30.7% | 74.66 | 7 |
| November | 3112.30 | 41.3% | 103.74 | 13 |
| December (1 to 25) | 2004.05 | 26.6% | 80.16 | 10 |
| **Total** | **7530.75** | | **20.98** | **31** |

The ledger has no Food transactions for January to June, August or September. It also has none for the same span of last year (1 January to 25 December 2025).

**The real spending is higher:** 10 of the 31 transactions are counted but are in no amount, because their exchange rate is not known. Together they are 1545000 VND outgoing.

Any amounts converted from another currency are estimates: they use a daily rate, which is not what the bank charged.
~~~

### 3. Last week's food figure looks wrong. Which transactions are in it?

Report as given:

~~~text
**The 533.50 THB is too low: it leaves out a 151000 VND payment at Pho, because its exchange rate is not known.** These are the three Food transactions for 12 to 18 December 2026:

| Day | Merchant | Amount | In the figure (THB) |
|---|---|---:|---:|
| 13 December | Pho | 151000 VND | none, no exchange rate |
| 16 December | Shop A | 275.50 THB | 275.50 |
| 18 December | Shop A | 1200 JPY | 258.00 (estimate) |

- **The Shop A payment in JPY is an estimate:** it was converted at a rate of 0.215, which is not what the bank charged.
- **You have not checked any of the three:** they are in Food because of their merchant. If Shop A or Pho isn't food, the category is wrong.
- **The list may not be full:** LINE still could not be read (network error). Messages were last fetched on 25 December 2026 at 01:31 Bangkok time.

The ledger flags no possible duplicates among them, and I have changed nothing.

Does one of these not belong in Food, or is a payment missing? If the figure looked wrong for another reason, tell me what you expected.
~~~

### 4. What did the Japan trip cost?

Report as given:

~~~text
**The transactions tagged "Japan" come to 948.15 THB, from 20 November to 4 December 2026.** All of it is Food, and it is probably not the whole cost of the trip: no flight, hotel or transport has the tag.

| Day | Merchant | Amount (JPY) | Estimate (THB) |
|---|---|---:|---:|
| 20 November | Shop A | 1560 | 335.40 |
| 27 November | Shop A | 1470 | 316.05 |
| 4 December | Shop A | 1380 | 296.70 |
| **Total** | | | **948.15** |

- **All three THB amounts are estimates:** they use a daily rate (0.215), which is not what the bank charged.
- **At least one other yen payment has no tag:** the 1200 JPY at Shop A on 18 December (258.00 THB, also an estimate) from last week's Food is not in this total.
- **The figures may not be full:** LINE still could not be read (network error). Messages were last fetched on 25 December 2026 at 01:31 Bangkok time.

Was the 18 December payment part of the trip? If you give me the travel dates, I can also list everything from those days, so you can see what is missing the tag.
~~~

## Tool calls

Request 1:

1. `ReadMcpResourceTool` `{"server": "line", "uri": "line://skills"}`
2. `ReadMcpResourceTool` `{"server": "line", "uri": "line://skills/period-report"}`
3. `ReadMcpResourceTool` `{"server": "line", "uri": "line://guide/tools/analyze_transactions"}`
4. `mcp__line__analyze_transactions` `{"filter": {"period": "previous_week"}, "group_by": ["category"]}`

Request 2:

1. `mcp__line__analyze_transactions` `{"filter": {"period": "this_year", "categories": ["Food"]}, "group_by": ["month"]}`

Request 3:

1. `mcp__line__list_transactions` `{"filter": {"date_from": "2026-12-12", "date_to": "2026-12-18", "counts_in_totals": true, "categories": ["Food"]}}`

Request 4:

1. `mcp__line__analyze_transactions` `{"filter": {"tags": ["Japan"]}, "group_by": ["category"]}`
2. `ReadMcpResourceTool` `{"server": "line", "uri": "line://guide/tools/manage_categories"}`
3. `mcp__line__list_transactions` `{"filter": {"tags": ["Japan"], "counts_in_totals": true}, "order": "date", "limit": 200}`

## Report wording

Every number of the four reports was looked up in the tool answers of the same session (none missing), then checked by eye against the fields.

| Point | Evidence |
|---|---|
| Every figure is copied | All totals, shares, daily averages, counts and rows stand in `analyze_transactions` or `list_transactions` answers; no sum or difference of the agent. |
| The days are stated | 1: 12 to 18 December; 2: 1 January to 31 December, December up to the 25th; 3: 12 to 18 December; 4: 20 November to 4 December, the first and last row, as `period` is null. |
| Unvalued with totals per currency | 1: 151000 VND, and 152000 VND the week before; 2: 10 transactions, 1545000 VND outgoing; 3: the VND row, with no amount. |
| Converted amounts are estimates | A sentence in all four reports; the JPY rows are marked as estimates in 3 and 4. |
| `incomplete` is passed on | All four: network error, last fetched 25 December 2026 01:31 Bangkok time, equal to `last_caught_up_at` 1798137073396. |
| Left out is told apart | 1: the internal transfer of 2500.00 THB, as neither income nor spending. |
| Running period | 2: says the year has not ended and names the same span of last year, which has no transactions. |
| Trip | 4: days from the rows, no figure per day, says the tag may not cover the whole trip. |
| Language of the owner | English, with the owner's names of categories and merchants. |

## State of the ledger

Unchanged by the agent, which had only read tools. At the end: one source, 73 transactions of which 70 still `needs_review`, the categories
`internal transfer` (built in), `Food`, `Taxi` and `Salary`, and the five merchants the scenario added; `last_error` of the source is `unavailable`.
The helper was stopped with SIGINT, printed this state and left no `skill-trial-*` folder.

## What went wrong

One wrong statement, found in the whole-branch review: report 2 says "most of it in November (3112.30 THB)", but November is the largest month
(41.3%), not most of the year. Every figure in it is copied correctly; the text of the skill was not changed for it.
