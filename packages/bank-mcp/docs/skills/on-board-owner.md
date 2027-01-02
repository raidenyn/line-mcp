# on-board-owner

**When to use:** When the owner has no ledger yet, when setting it up was left unfinished, when they add another chat of a bank, or when the bank began to write its messages in a new form.

You find out, propose and show. The owner decides, and the server stores each step at once. So the owner can stop after any step, and a later session goes on from what is stored.

**Numbers.** The point "Copy every figure" of "Report wording" in `line://skills/period-report` holds from your first reply on, also before the ledger exists: show the payments that you read in the messages without a total and without their number.

## Order of work

1. See what is there already:

   ```json ledger_status
   {}
   ```

   When it answers `setup_required`, there is nothing yet: go on with step 2. Otherwise see [Go on later](#go-on-later).
2. Find the chats of the banks, and ask what only the owner knows, see [Ask first](#ask-first).
3. Add the chats, see [Add the chats](#add-the-chats), and import older history when the owner has an export, see [Import older history](#import-older-history).
4. Set up the templates of each chat, see [Templates](#templates).
5. Settle the merchants, the most frequent ones first, and name the accounts, see [Merchants and accounts](#merchants-and-accounts).
6. Review the list, see [First review](#first-review).

Before a step, read the guides that it names. After each step say in one sentence what is stored now and what comes next.

## Ask first

```json list_chats
{}
```

Pick the chats whose name looks like a bank or a card. When no name does, ask the owner. Look at the messages of these chats only, never at those of other people:

```json sample_messages
{ "chatMid": "<source id>", "count": 50 }
```

Then ask everything in one message. It has all four of these points, the last one too, even when the messages that you read seem to go back far enough:

- **Which chats** feed the ledger: name those that you found, with one example of a payment from each.
- **The base currency**, in which all figures are. Say that it can never be changed later.
- **The timezone** of the owner, which decides on which day a payment falls.
- **Older history:** LINE serves only about the last two weeks of a chat, and the review looks back three months. An export of the chat from the LINE app of the phone fills the rest (`line://guide/tools/initiate_import` says where it is made). Ask whether they want that, where the file is, and **in which timezone its dates are**: the file does not say, and it is the one that the phone had, which need not be the timezone of the owner.

Never guess a currency or a timezone, and never take one from the messages, the language or your own clock: store them only after the owner named or confirmed them. An answer such as "baht" or "Bangkok time" is enough. When one of them is missing in the answer, ask again before you store anything.

## Add the chats

Read `line://guide/tools/manage_accounts`. Only the first chat of the ledger takes the currency and the timezone; leave both out for each further one.

```json manage_accounts
{ "action": "add_source", "provider": "line", "source_id": "<source id>", "label": "<name of the bank>", "base_currency": "<base currency>", "owner_timezone": "<owner timezone>" }
```

Leave `review_from` out: the review then starts three months back. The answer has the date. Tell the owner: older payments are stored and counted, but they are not on the list to review. Set another date only when the owner wants one, or after an import, as below.

**Money without a chat.** When the owner names cash, or a bank that sends nothing to LINE, add it as an account without LINE, and tell them that its payments are recorded one by one when they report them, as `line://skills/record-payment` describes. It can also be the first record of the ledger; then give it the currency and the timezone as for a chat.

```json manage_accounts
{ "action": "add_account", "provider": "standalone", "name": "<account name>" }
```

## Import older history

Do this before the templates, so that they are tried on the old messages too. Read `line://guide/tools/initiate_import` and `line://guide/tools/complete_import`.

1. Get the address for the upload, which works once and for 15 minutes:

   ```json initiate_import
   {}
   ```

2. Upload the file with the command of the guide. When you cannot run commands, give the command to the owner, and ask for the answer that it prints. Its `chat_name` must be the chat that you mean: when it is another one, stop and ask.
3. Complete the import only with the timezone that the owner gave for the dates of this file. A wrong one moves every payment by hours, and nothing notices it.

   ```json complete_import
   { "file_ref_id": "<file reference>", "timezone": "<timezone of the export>", "chat_mid": "<source id>" }
   ```

4. Take the day of `from` in `date_range`, in the timezone of the source. `from` is in UTC, so its day can be the one before. When this day is later than `review_from` of the source, look whether the chat has messages of the bank between the start of the review and the file. Give both ends with a time and an offset: `since` is midnight of the day of `review_from` in the timezone of the source, and `until` is one second before `from`, such as 2026-11-23T17:29:59Z, because the imported messages are in the answer too.

   ```json sample_messages
   { "chatMid": "<source id>", "since": "<start of the review>", "until": "<just before the first message of the file>", "count": 50 }
   ```

   When there is none, the history is shorter than three months: let the review start with the first day of the file.

   ```json manage_accounts
   { "action": "update_source", "provider": "line", "source_id": "<source id>", "review_from": "<first day>" }
   ```

   In every other case leave `review_from` as it is. An export that only fills a gap must not move it: older rows that nobody reviewed would leave the list without a word. When an earlier import had moved it, and the first day of a new file is older, offer to set it back to that day, but to no more than three months ago. Never set it to a later day than it has: when three months ago is later, leave it. Tell the owner from which day on the payments are reviewed.

## Templates

A template reads the messages of one form. Read `line://guide/tools/sample_messages` and `line://guide/tools/manage_templates`, which says how a pattern is written. Templates belong to the chat, so it can have some although the ledger is new:

```json manage_templates
{ "action": "list", "chatMid": "<source id>" }
```

When a chat that you have just added has some, call `ledger_status`, show the owner a few rows of `list_transactions` with `include_raw_text`, and ask whether they are read correctly. In a later session the owner has said yes to them already: do not ask about them again. Only when the ledger has no merchant and no checked row yet, show a few rows with their text all the same, as information and without a question, because the owner may have stopped before they saw any. When the owner says that one reads wrongly, correct that one by steps 3 to 5 below. Otherwise write templates only for the forms that none of them reads. For each chat:

1. Look at all messages from the review start on, with `since` as midnight of that day and the offset of the owner. When an imported file begins earlier, start with its first day, so that older forms are seen too. Follow `next_cursor` to the last page. A salary, a card bill or a cancelled charge comes seldom, and the bank may have changed its form on the way:

   ```json sample_messages
   { "chatMid": "<source id>", "since": "<start of the review>", "count": 50 }
   ```

2. When `preset_suggestions` names a preset, ask for its effect. It saves nothing yet.

   ```json manage_templates
   { "action": "apply_preset", "chatMid": "<source id>", "preset_name": "<preset>" }
   ```

   For the forms that no preset reads, write a template for each: money out, money in, and with `reversal` a cancelled charge. Capture the merchant and the account whenever the message has them, because the merchants and the accounts of the ledger depend on them.

   ```json manage_templates
   { "action": "upsert", "chatMid": "<source id>", "template": { "name": "<template>", "pattern": "<template pattern>", "amount_sign": "debit" } }
   ```

3. Check the effect yourself: the examples must have the right amount, currency, direction and day. Compare `messages_checked` with the number of messages that the templates read, and find out what the rest is. When an example is wrong or a payment is not read, correct the pattern and ask for the effect again.
4. Show the owner, for every template together in one message, one to three examples: the text of the bank, and beside it what the ledger reads, which is the day, the amount with its currency, in or out, the merchant and the account. Say how many messages each write reads, from `count` of `newly_read`, and how many were checked, from `messages_checked`, and which kinds of messages no template reads, such as advertising. Give no other number of messages, because no answer has one. Ask whether that is right, and wait for the yes. Without it, save nothing.
5. Save each one: the same call again with its `confirm_token`.

   ```json manage_templates
   { "action": "upsert", "chatMid": "<source id>", "template": { "name": "<template>", "pattern": "<template pattern>", "amount_sign": "debit" }, "confirm_token": "<confirm token>" }
   ```

   Each save makes the tokens of the other effects old. So for the next template ask for the effect once more, and confirm it when it reads what the owner saw. When it reads something else, show that first.

Then call `ledger_status` again. The first time it can take longer than one answer waits: when `last_caught_up_at` of a LINE source is still `null`, call it once more. When `last_error` is there, tell the owner why.

**When the bank changes the form of its messages later,** payments since then are missing. Look at the messages since that day, and add a new template under a new name, with `valid_from` set to the time of the first message in the new form. Leave the old template as it is: it still reads the old messages. Change a template only to repair a mistake in it. Show the effect and wait for the yes as above.

```json manage_templates
{ "action": "upsert", "chatMid": "<source id>", "template": { "name": "<new template>", "pattern": "<template pattern>", "amount_sign": "debit", "valid_from": "<time of the first new message>" } }
```

## Merchants and accounts

One answer about a merchant covers all its payments, so begin with those that come most often. Read every page:

```json list_transactions
{ "filter": { "needs_review": true, "state": "unidentified" }, "limit": 50 }
```

Put the codes that look like one merchant together, and order these groups by how many payments they have. Then follow `line://skills/identify-merchant` for them, with these differences:

- You have the rows already. Do not collect them again.
- Ask about up to ten merchants in one message, as a numbered list, the most frequent first: the code, the day and amount of one of its payments, the merchant you propose with how sure you are, and one category. Do not say how many payments it has, because no answer has that number. Offer one category for a merchant whenever that fits, because then all its payments have it at once. With several, each payment needs an answer of its own.
- Do not ask here which category a single payment has. The review asks that, and stores the answer at once.
- Store the merchants and categories that the owner confirmed.

The first message also has two other questions:

- **The categories.** The owner has none yet but `internal transfer`. Propose about ten names that fit the payments you saw, in the language of the owner. Say that they can take, rename or leave out any, and that more can be added at any time. Add only those that they took.
- **The accounts.** For each different `account_identifier` of the rows, ask whether it is an account or a card, how it is called, and to which account a card belongs. Store the answer:

  ```json manage_accounts
  { "action": "add_account", "provider": "line", "source_id": "<source id>", "name": "<account name>", "identifier": "<account identifier>" }
  ```

  ```json manage_accounts
  { "action": "add_card", "account_id": "<account id>", "name": "<card name>", "identifier": "<card identifier>" }
  ```

Go on with the next ten until every merchant with more than two payments is settled. Leave the rest to the review, and say so. The owner need not answer everything: what stays open comes again.

## First review

Now do the steps of `line://skills/daily-report` over everything that needs review.

The owner may say that some payments of a merchant with several categories always have one of them, such as all of one amount. Answer those rows in the write and keep the merchant as it is. Never split, rename or change the patterns of a confirmed merchant for this: when you think a change would help, show the merchants and patterns that it makes, and wait for the yes.

When more than 100 rows need review, a single list is too long to check. Then take one month after the other, the newest first, each as a report of its own with its own questions and its own write: put the days of the month into the filter of every call that reads the list. When a month alone has more than 100 rows, split it by days until no part has more than 100.

```json list_transactions
{ "filter": { "needs_review": true, "date_from": "<first day>", "date_to": "<last day>" }, "limit": 50, "include_summary": true }
```

After each part say what is still open, and ask whether to go on now or later. After the last one read the list without days: what is left belongs to no part that you did, and is one more report.

When nothing needs review any more, look whether every chat was read:

```json ledger_health
{}
```

When `never_caught_up` is not 0, or `last_errors` has a number that is not 0, call `ledger_status`: it fetches again and shows the `last_error` of each chat. Tell the owner which chat still fails and why, and do not call the ledger ready until this look is clean. Otherwise say that it is ready: which chats, accounts, merchants and categories it has, from which day on it was reviewed, and that the owner can ask for the daily report from now on.

## Go on later

Ask for nothing that is stored. Read it instead:

- `settings` and `sources` of `ledger_status` have the currency, the timezone, the chats and their review start.
- The templates of each chat are in the list that [Templates](#templates) begins with.
- The accounts, the categories and the merchants:

  ```json manage_accounts
  { "action": "list_accounts" }
  ```

  ```json manage_accounts
  { "action": "list_cards" }
  ```

  ```json manage_categories
  { "action": "list_categories", "limit": 200 }
  ```

  ```json manage_merchants
  { "action": "list_merchants", "limit": 200 }
  ```

Then go on with the first step that is not done:

- A chat without templates, or with payments that none of them reads, needs [Templates](#templates). Look at its messages as described there: the owner may have stopped between two templates.
- `unidentified` rows need [Merchants and accounts](#merchants-and-accounts). So do rows with an `account_identifier` that no account or card holds, which `has_account` set to `false` finds; ask then only about these.
- What else needs review needs the [First review](#first-review).

Tell the owner in one or two sentences what is there, and put your next question into the same message.

The ledger does not know whether the owner was asked about an export or about another chat. Do not ask again: say once, at the end, that both can be added at any time.
