# daily-report

**When to use:** For the daily report, and whenever the owner wants to see or review what is new in the ledger: the payments since the last report, what still has no category, or what waits for their decision.

The server lists and stores. You show the list, ask only about what is open, and store what the owner said in one call. The server keeps no position and no schedule: what nobody reviewed is on the next list again.

## Order of work

1. Read `line://guide/tools/list_transactions`, `line://guide/tools/classify_transactions` and the section "Report wording" of `line://skills/period-report`. They explain the fields that this skill names, and how to word figures.
2. Read every page of what needs review, see [Read the list](#read-the-list).
3. Show the list and ask about what is open, see [Show and ask](#show-and-ask). Settle unknown merchants first, see [Merchants first](#merchants-first).
4. After the answer of the owner, store everything in one call, see [Store everything at once](#store-everything-at-once).
5. Show the same days again, see [Final list](#final-list).

## Read the list

```json list_transactions
{ "filter": { "needs_review": true }, "limit": 50, "include_summary": true }
```

Follow `next_cursor` to the last page, with the same `filter` and `limit`. Keep the `ack_token` of each page unchanged, and the `cursor` that you read the page with: you need it when the page changes.

When the list is empty, say that nothing needs review, pass on `incomplete` when it is there, and stop.

## Show and ask

Put everything into one message:

- **What may be missing.** When an answer has `incomplete`, say it first, as "Report wording" says.
- **Every row of every page**, also those that are fine, because the yes of the owner checks exactly the rows that you show. Word each as "Report wording" says, with its category. Say also when the money came in, and when the row is a `reversal` or `refunded`. Group them by category. When a merchant has many rows in one category, put them on one line, each with its day and amount; a row with a `comment` gets a line of its own, and never shares a line or a table cell with another row. Never write "and 20 more".
- **The summary**, copied from `summary`: income, outcome and net of `total`, each of `groups`, and `left_out` and `unvalued`, by "Report wording".
- **The questions**, numbered, only about these rows:
  - a row without a category. When its state is `suggested`, offer its `suggested_categories`; the owner may name any other. When it is `unidentified`, see [Merchants first](#merchants-first). For a `reversal` ask instead which charge the bank cancelled;
  - a row with a `correction`: show what differs between `old_values` and `new_values`, and ask whether to take the new facts;
  - a row with `possible_duplicates`: show all of them, read with `transaction_ids` those that are not on the list, and ask whether they are one payment and which one stays. When one of them was added from a statement (`origin` `statement`) and the other is a later bank alert, the added row stays, since it has the value of the bill, and the alert is its duplicate; when they are two payments, nothing is marked;
  - a row with an `investigation`: show its `reason`, `evidence` and amount, and ask what happened. See [A row under investigation](#a-row-under-investigation);
  - a row with `evidence_changed: true` that is `hidden: true`, has a `duplicate_of` or has a `corrected`: see [A decision that no longer fits](#a-decision-that-no-longer-fits);
  - a row with `evidence_changed: true` otherwise: say that its bank message no longer fits the bill or account that it was tied to, show what the row and its message say (`overrides.purchase`, `correction` and the message text), and ask whether the tie is still right. See [A tie that no longer fits](#a-tie-that-no-longer-fits).

  A `comment` of the row is what the owner said about it before. When it answers a question already, offer that answer instead of asking what the payment was.
- **One question for all the rest:** is the list right as it is?

Ask nothing about a row that has a category and none of these marks, not even when the category looks odd to you. When there are no questions, the list, the summary and the last question are the whole message, and one yes is enough.

Wait for the answer. Silence, or an answer to something else, is no yes. When the owner answers only some questions, ask once more about the others. What they do not want to decide now waits for the next list:

- A row without a category, and a `correction`: send no answer for it, and the token of its page does not touch it.
- A row with a category, such as a possible duplicate that the owner is not sure about: the token of its page would check it, and no row becomes open again. So send no token for this page. Send an answer with the shown category for each other row of the page that the owner accepted, and say which row stays open. An answer does not notice a row that changed meanwhile, as a token does: read this page again just before the write, and when a row changed, show it and ask first.

### A tie that no longer fits

- When the owner says no, take it back after the one write of the report and before the final list, since both make a page token stale. A row with `statement_links` is unlinked as `line://skills/save-statement` says; a row without one gets `revert` of `adjust_transactions`.
- When the owner says that the tie is still right, take back and revert nothing. Send `accept_evidence` of `adjust_transactions`, after the one write of the report and before the final list; the row then no longer needs review for its message. When the call is refused as `wrong_account`, `direction_differs` or `amount_differs`, say what the message says now and offer the undoing instead.

### A decision that no longer fits

A hidden, marked or corrected row with `evidence_changed: true` has a message that now says something else than when the owner decided. When it has a pending `correction`, ask about the `correction` first, and say that after its acceptance the row still needs one of `accept_evidence`, `restore` or taking the mark off.

`accept_evidence` accepts every decision of the row at once: the hiding, the mark, a correction and a link or assignment (`statement_links`, `overrides.assigned`). So name every decision of the row in the question, and send it only after a yes to all of them.

- A row with `hidden: true`: say that it is hidden and in no total, what its message says now, and ask whether it stays hidden, which is `accept_evidence`, or comes back, which is `restore`. When it is linked or assigned too, ask whether that tie is still right before you accept.
- A row with a `duplicate_of`: show both rows with what the message says now, and ask whether they are still one payment and, when the row is linked or assigned too, whether that tie is still right. Send `accept_evidence` only after a yes to all of it, else undo what no longer holds.

- A row with `corrected`: show the values that it shows now, the earlier ones (`corrected.original`) and what the message says now, and ask whether the correction still holds and whether each other decision of the row does. Send `accept_evidence` only after a yes to all of it.
  - The correction is wrong: first undo the link, settlement, hiding, mark or refund pair under which `correct` is refused. Then send another `correct` with the right values, or `revert` when neither the correction nor an assignment or a day of a deleted statement is to stay. Offer to bring back what is still right, and send `accept_evidence` for what the owner confirmed when the row still has `evidence_changed: true`.
  - The correction is right and the link, hiding or mark is wrong: undo only that, and send `accept_evidence` for the confirmed correction when the row still has `evidence_changed: true`.
  - The correction is right and the assignment or the day of a deleted statement is wrong: say that `revert` takes the correction away too. Undo first a link, a hiding, a mark or a pair, `revert`, send `correct` again with the same values, and offer to bring back what is still right.

Send these after the one write of the report and before the final list, with the current `revision` of the row: read it again when the write changed it, such as by an accepted `correction`.

### A row under investigation

An `investigation` says that the amount of the row is in doubt. After the one write of the report and before the final list, go on as the section "Investigate a differing amount" of `line://skills/save-statement` says when a bill is involved (`entry_id` is set, or the owner has the bill), and otherwise take the step of the outcome and send `resolve` of `reconcile_transactions`. Without an answer, send nothing for it: the row stays on the review list.

## Pair a refund

When the owner says that a payment was refunded in full and the ledger has the credit, pair them after the one write of the report and before the final list: find the credit by its amount and day, and take the `revision` of each row from `list_transactions`. When several credits fit, ask which one; when the amounts or currencies differ, say that a part cannot be paired. Never pair by yourself.

```json adjust_transactions
{
  "adjustments": [{
    "transaction_id": "<purchase id>", "expected_revision": "<purchase revision>", "operation": "pair_refund",
    "refund_id": "<refund id>", "refund_revision": "<refund revision>", "reason": "<reason>", "evidence": "<evidence>"
  }],
  "idempotency_key": "<new key>"
}
```

Say which days have the purchase and the refund: when they are in different periods, each period keeps its own side, and a report over both has neither. When the owner says that a pair is wrong, undo it with the current `revision` of one side:

```json adjust_transactions
{
  "adjustments": [{
    "transaction_id": "<purchase id>", "expected_revision": "<purchase revision>", "operation": "unpair_refund",
    "reason": "<reason>", "evidence": "<evidence>"
  }],
  "idempotency_key": "<new key>"
}
```

## Merchants first

For the `unidentified` rows follow `line://skills/identify-merchant`, for all of them together. Do its search before you send your message, and put its questions into that message, so that the owner is asked once. It stores the merchants that the owner confirmed, and hands back the category of each row that needs an answer, and what the owner explained about a payment. Keep those for your one call.

A new or changed merchant also changes other rows, and the pages that you read before are out of date. So read the whole list again, from the first page, and compare it with the one that you showed:

- When only rows changed that the owner has just answered, and they changed as the owner said, their answers and their yes still hold. Say what changed, and go on.
- When any other row changed, or one is new, show these rows and the new summary, and ask for the yes to the list as it is now. Answers for rows that did not change stay valid.

When no merchant was stored, there is nothing to read again.

## Store everything at once

One call has all of it. Leave out the arguments that have nothing.

```json classify_transactions
{
  "answers": [{ "transaction_id": "<transaction id>", "category": "<category>" }],
  "corrections": [{ "correction_id": "<correction id>", "decision": "accept" }],
  "duplicates": [{ "transaction_id": "<copy id>", "duplicate_of": "<transaction id>" }],
  "comments": [{ "transaction_id": "<transaction id>", "text": "<comment>" }],
  "acknowledge": ["<ack token>"],
  "idempotency_key": "<new key>"
}
```

- `acknowledge` has the token of every page that the owner saw and said yes to, without an exception as under [Show and ask](#show-and-ask). On a day without questions it is the only argument beside the key.
- `answers` has only what the owner said: a category for a row without one, or another one for a row that they corrected. A row that stays as it is needs none: the token of its page checks it. A category that the owner names and does not have yet is added first, with `manage_categories`: a call with an unknown category stores nothing.
- `corrections` has the decision on each proposal. No token accepts one.
- `comments` has what the owner explained about a payment, see [Keep what the owner explained](#keep-what-the-owner-explained).
- `idempotency_key` is a new text of your own for each new call. When you do not know whether a call arrived, send the same call with the same key again: it is stored only once.

What else the owner may say goes into the same call. Only one row that was `checked` before can change its answer in one call: send each further one in a call of its own, with its own key.

- **"That was refunded", or "they cancelled that charge":** when the ledger has the credit of the refund, pair the two instead, see [Pair a refund](#pair-a-refund), and send no `refunded`. Without the credit, an answer with `refunded` for the payment itself. The message of the bank about a cancelled charge is a row of its own with `reversal`: when it has no category, an answer with only its id checks it. A refund of only a part cannot be stored or paired: say so.
- **A tag, such as a trip:** an entry of `tags` with `add` and the ids of the rows. A tag that does not exist yet is added first, with `manage_categories`.
- **"I recorded this one by hand"** about a listed row that the bank reported: it is no entry of `duplicates`. Follow `line://skills/record-payment` for this pair.
- **"That is always Food":** this holds for the merchant and not only for the row. Change it with `manage_merchants` before the call, and read the list again as after [Merchants first](#merchants-first).

**When the call is refused with `conflict`,** nothing of it was stored. Never leave the page or the row out only to get the rest through.

- `stale_tokens` names the pages that changed after you read them. Read each one again with the call of [Read the list](#read-the-list) and the `cursor` that you kept for it. The first page has none. When a page that you read again ends with another row than before, or has a `next_cursor` that it did not have, rows moved between the pages: read the whole list again.
- `not_pending` names corrections that are gone or replaced. Read the whole list again.

Compare the rows with those that you showed, a value in the base currency that arrived meanwhile included. Tell the owner that nothing was stored yet, show each row that changed as it was and as it is now, and each row that is new or gone, and ask again: about a row that lost its category, and for the yes to the rest. When the answer has `incomplete` now, say that too. Then send everything again, with the new tokens and a new key.

### Keep what the owner explained

The owner often says more than a category: what was paid, for whom, why in two parts. A category alone loses that, so store it as the comment of the row, without asking whether you should. Do the same with what you know for certain about this very payment from what the owner told you earlier.

- Take the owner's own words, in their language. Do not translate or reword them, and leave out only what is not about the payment. A text over 500 characters is refused: then shorten it together with the owner.
- "Groceries" as an answer is only a category: it needs no comment. Neither does what the row says already, such as its merchant.
- Never store a guess or what a web search found.
- When the explanation is about several rows, such as one payment in two transfers, each of them gets it.
- When the row has a `comment` already, leave it. When the owner adds something, send the old text with the addition. Replace or remove it only when the owner corrects it, because the old text is gone then.
- When you mark a copy in `duplicates`, its comment is hidden with it. When the copy has one and the row that stays has none, send it for the row that stays, in the same call. When both have one and they differ, ask the owner which text the row that stays should have.
- A row that was `checked` before can get a comment too, any number of them in one call.

## Final list

Read the same days again, whatever the state of the rows, from the first page to the last. The first and the last day are those of the rows on the list. A single row can be much older than the rest, because it has a `correction` or was found when its days were requested again: leave it out of the days, and read it by its id with `transaction_ids`.

```json list_transactions
{ "filter": { "date_from": "<first day>", "date_to": "<last day>" }, "limit": 50, "include_summary": true }
```

Show the rows as before, and the summary, copied from this answer. Say what was stored: how many rows are checked now, which corrections were accepted or rejected, which comments were kept, and which rows are still open.

## When the owner asks

- **"Why did the total change?"** The facts of a row can change after a report. List the rows that changed since then, within the days of that total, and ask the owner for the day of that report when this conversation does not have it. Read `changes` of each row: which amount it had, and when it changed. Only `new`, `revised`, `valued` and `correction_accepted` move a total; a correction that is only proposed or was rejected does not. A `correct` of `adjust_transactions` and its `revert` move a total too: they are in `adjustment_history`, not in `changes`. What counts now is the `base_amount` of the row. When these rows do not explain it, repeat the call without the days: a row may have moved to another day.

  ```json list_transactions
  { "filter": { "date_from": "<first day>", "date_to": "<last day>", "changed_since": "<day of the last report>" }, "include_changes": true, "include_adjustment_history": true, "limit": 50 }
  ```

  A restored payment is on this list, with what happened in `adjustment_history`. A payment that was hidden since then is not, so search for those too:

  ```json list_transactions
  { "filter": { "date_from": "<first day>", "date_to": "<last day>", "changed_since": "<day of the last report>", "hidden": true }, "include_adjustment_history": true, "limit": 50 }
  ```

  A category, a refund, a duplicate or a comment that the owner set is not in `changes`: say that this can be the reason too.

- **"A payment is missing."** First look for it by its amount or day, because it may be stored already. When it is not there, ask LINE for those days again, as `line://guide/tools/manage_accounts` describes:

  ```json manage_accounts
  { "action": "request_range", "provider": "line", "source_id": "<source id>", "date_from": "<first day>", "date_to": "<last day>" }
  ```

  While its `status` is `running`, send the same call again. When it is `failed`, LINE could not be read: say so and why, and offer to try later. What it finds needs review, whatever its day: start again with [Read the list](#read-the-list). Say whether the missing payment is there now. When `reached_start` is `false`, LINE does not have the first of those days any more: say that the ledger may have a gap there, and offer to import an export of the chat, as `line://skills/on-board-owner` describes. When the payment is still missing and `reached_start` is `true`, the bank sent no message, or no template reads it: look at the messages of those days with `sample_messages`, as `line://guide/tools/sample_messages` describes. Give `since` as the start of the first day and `until` as the end of the last day, each with a time and the UTC offset of the owner, such as 2026-12-20T00:00:00+07:00 and 2026-12-20T23:59:59.999+07:00. Follow `next_cursor` to the end. Then tell the owner what you found. When the days were read in full and no message has the payment, or LINE no longer has them, offer to record it as `line://skills/record-payment` describes.
