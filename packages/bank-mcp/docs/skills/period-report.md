# period-report

**When to use:** For the weekly report, and when the owner asks about a period: what was spent and on what, how a category developed, what a trip cost, how a month compares with the one before, or why a figure looks wrong.

The server calculates every figure. You choose the call, copy the figures and word the answer.

## Order of work

1. Read `line://guide/tools/analyze_transactions`. It explains the arguments and every field that this skill names.
2. Choose the call that fits the question under [Calls](#calls). One call answers most questions.
3. Word the answer by [Report wording](#report-wording).
4. When the owner doubts a figure, list the rows behind it, see [Rows behind a figure](#rows-behind-a-figure).

Ask the owner only when the words fit more than one period, category or tag, and offer the choices. Do not ask when there is a usual meaning: "the weekly report" is the last finished week, and "this month" is the running month.

## Calls

Replace what stands in `<` and `>`. A period has a name in `period`, or its first and last day in `date_from` and `date_to`.

**The weekly report.** A week runs from Saturday to Friday. When the owner asks for the week that is still running, take `this_week`.

```json analyze_transactions
{ "filter": { "period": "previous_week" }, "group_by": ["category"] }
```

**A period by category.** Any other breakdown of `group_by` works the same way.

```json analyze_transactions
{ "filter": { "date_from": "<first day>", "date_to": "<last day>" }, "group_by": ["category"] }
```

**A category over time.**

```json analyze_transactions
{ "filter": { "period": "this_year", "categories": ["<category>"] }, "group_by": ["month"] }
```

**A trip, or anything else with a tag.** It needs no period.

```json analyze_transactions
{ "filter": { "tags": ["<tag>"] }, "group_by": ["category"] }
```

`period` of this answer is `null`. For the days of the report, list the rows to the last page, and take the `date` of the first and of the last one. Leave `daily_average` out: without a period it runs until today and not over the trip.

```json list_transactions
{ "filter": { "tags": ["<tag>"], "counts_in_totals": true }, "order": "date", "limit": 200 }
```

**A comparison with the period before.** It needs no second call: the answer of a call without a time bucket has the figures of the period before in `previous`, and with a time bucket the bucket before is the comparison. The bucket that holds today is still running: say that it goes only up to today. The buckets after it are still empty. For a period that is still running, `previous_same_span` compares the total. To compare its categories too, repeat the call with `from` and `to` of `previous_same_span` as `date_from` and `date_to`.

When the answer is `not_found`, the owner has no category or tag of that name. Look the names up as `line://guide/tools/manage_categories` says, and ask which one is meant. When it is `setup_required`, there is no ledger yet: tell the owner, and set it up by `line://skills/on-board-owner`.

## Rows behind a figure

Take `filter` of the answer that has the figure. For a figure of a group, put the fields of the group's own `filter` over it. For a category of a week that is:

```json list_transactions
{ "filter": { "date_from": "<first day>", "date_to": "<last day>", "counts_in_totals": true, "categories": ["<category>"] } }
```

- For a figure of `left_out`, set `counts_in_totals` to `false`.
- For a figure of the period before, put the days of `previous_period` or `previous_same_span` into the filter.
- Follow `next_cursor` to the last page before you say that these are all rows.
- Show each row as [Report wording](#report-wording) says.
- Do not add the rows up to check the figure. When the owner finds a row that does not belong there, say what is wrong with it. This skill changes nothing in the ledger: what the owner wants to change is stored as `line://skills/daily-report` says under "Store everything at once".

## Report wording

Every report follows these points, whichever skill it is part of.

- **Copy every figure.** Each figure stands in an answer of a tool. Never add, subtract, divide, round or convert, and give no difference or percentage that no answer has: put the two figures side by side instead. The parts are in `total`, `groups`, `share` and `daily_average`. A number of messages, payments, rows, categories or merchants is a figure too: copy it from an answer, or name the things and give no number. Do not count them yourself or add two counts together, also not when a glance would do: write “the categories”, not “nine categories”.
- **State the days.** Give the first and the last day of `period`, also when the owner named the period in words. When it is `null`, the rows have the days, as for a trip.
- **Name what has no value.** When the `count` in `unvalued` is not zero, say how many transactions are counted but in no amount, because their exchange rate is not known, and give the totals of each currency from `totals`, incoming and outgoing apart. Do the same for `unvalued` of a period you compare with.
- **Say that converted amounts are estimates**, in one sentence of every report: amounts that were converted from another currency use a daily rate, which is not what the bank charged.
- **Pass on `incomplete`.** When the answer has it, say near the top that the list or the figures may not be full, why, from its `error`, and when the messages were last fetched, from its `last_caught_up_at`: date and time in the owner's timezone, which is `timezone` in `period`, or in `settings` of `ledger_status` when there is no period. When the time is `null`, say that they were never fetched to the end.
- **Keep apart what was left out.** The amounts of `left_out` are neither income nor spending. Report them after the figures, each with its reason, and never as a part of them. The reason `refund_pair` is a purchase and its refund that cancel each other in this period: name it so.
- **Name a refund of another period.** A row whose `refund_pair` has a `date` outside the days of the report counts in this one: say that this income is the refund of a purchase of that day, or that this purchase was refunded on that day.
- **Compare a running period fairly.** When `previous_same_span` is there, the period has not ended. Say so, and compare its total with that of `previous_same_span`, giving the days of both. When you also give the figures of the whole period before, from `previous`, say that they are for more days.
- **Show a row in one short line:** its day, its merchant or `merchant_code`, and its amount in its own currency. Add `base_amount` when it differs, as an estimate when the row is `converted`, or say that the row has no value yet when it is `null`. When the row has a `comment`, add it after the line, word for word and in its own language: it is what the owner said about this payment. Such a row never shares its line, or its cell of a table, with another row, also in a short list of one day.
- **Name the rest.** When `other` is not `null`, say how many groups it holds. Groups by tag may overlap and need not add up to the total.
- **Write in the owner's language**, with their names for categories, merchants and tags unchanged.

Lead with what the owner asked. Then the groups, largest first, as the answer has them. Leave out what is zero or empty, but none of the points above that applies.
