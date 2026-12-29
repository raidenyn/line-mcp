# record-payment

**When to use:** When the owner tells you about a payment that no bank message reports, such as cash, or says that a payment they had recorded is wrong, was recorded twice or has now arrived from the bank.

The owner reports the payment. You add it as they said it, and you change it only when they say so: a wrong amount, day or time is corrected, and another wrong fact is hidden and added again.

## Order of work

1. Read `line://guide/tools/add_transactions` and `line://guide/tools/adjust_transactions`. They explain the arguments and the refusals.
2. Look whether the ledger has the payment already, hidden rows and other accounts included, see [Look first](#look-first).
3. Ask only for what is missing, see [Ask for what is missing](#ask-for-what-is-missing). Never guess an amount, a day or an account.
4. Add it, see [Add it](#add-it).
5. Show the stored row, and settle its category, see [Show and settle](#show-and-settle).

To undo an addition, see [Undo](#undo). When the bank later reports the same payment, see [The bank reports it too](#the-bank-reports-it-too).

## Look first

Search a few days around the day of the payment, with its amount as `amount_min` and `amount_max`, over all accounts.

```json list_transactions
{ "filter": { "date_from": "<first day>", "date_to": "<last day>", "amount_min": "<amount>", "amount_max": "<amount>" }, "limit": 50 }
```

A hidden row is on no list, so search again for these:

```json list_transactions
{ "filter": { "date_from": "<first day>", "date_to": "<last day>", "amount_min": "<amount>", "amount_max": "<amount>", "hidden": true }, "limit": 50 }
```

When an answer has `incomplete`, LINE could not be read and the bank's message may still arrive: say so, and ask before you add anything.

When one of the lists has a payment of this amount, show it and ask whether it is the same one, before you add anything. A hidden one that the owner means is restored, see [Undo](#undo), and not added again.

## Ask for what is missing

You need the account, the day, the direction, the amount with its currency and what was paid. Take each from the owner's words, and ask only for what they left open.

The accounts are in the answer of this call:

```json manage_accounts
{ "action": "list_accounts" }
```

When more than one account fits, ask which one it is. When the owner names an account that the ledger does not have, ask whether to add it, as `line://guide/tools/manage_accounts` describes, and never choose another account instead.

## Add it

```json add_transactions
{
  "transactions": [{ "account_id": "<account id>", "date": "<day>", "description": "<what was paid>", "direction": "out", "amount": "<amount>", "currency": "<currency>" }],
  "idempotency_key": "<new key>"
}
```

- `idempotency_key` is a new text of your own for each request of the owner. Send the same key with the same arguments again only when the answer was lost: the payment is stored once.
- `time` and `card_id` go into the entry only when the owner named them.
- When the answer is `conflict` with `writes_disabled`, the server has turned these writes off. Tell the owner that nothing was stored and that whoever runs the server can turn them on, and do not try again.

## Show and settle

Show the stored row from the answer: its day, amount, account and what was paid, and that the owner added it. When its `base_amount` is missing, say that its value in the base currency is not known yet.

When the row has no category, settle it now by its id, also when its day is before the review start: then it comes on no review list. The `merchant_code` of an added row is the owner's own words. Use `line://skills/identify-merchant` for it only when it is the name of a shop or a service; else ask the owner for the category, and never search for those words. Store what the owner said, and what they explained about the payment as its comment:

```json classify_transactions
{ "answers": [{ "transaction_id": "<added transaction id>", "category": "<category>" }], "idempotency_key": "<new key>" }
```

## Undo

Only when the owner says so. Take the `revision` that the list shows for the row, say why in `reason`, and what that rests on in `evidence`, such as what the owner said.

```json adjust_transactions
{
  "adjustments": [{ "transaction_id": "<added transaction id>", "expected_revision": "<revision>", "operation": "hide", "reason": "<reason>", "evidence": "<evidence>" }],
  "idempotency_key": "<new key>"
}
```

A hidden payment is in no list, review or total. To bring it back, send the same call with the operation `restore` and its current `revision`.

- Hide a row of a bank message only when the owner says that it is no payment, see `line://skills/save-statement`.
- A wrong amount, day or time: correct the added row with this reason, and hide nothing. Then say what the payment counts now.

```json adjust_transactions
{
  "adjustments": [{ "transaction_id": "<added transaction id>", "expected_revision": "<revision>", "operation": "correct", "correction": { "amount": "<corrected amount>" }, "reason": "<reason>", "evidence": "<evidence>" }],
  "idempotency_key": "<new key>"
}
```

- A wrong account, direction or description: hide the added row with this reason, and add a new one with the right facts, see [Add it](#add-it). Give the new row the category, the comment, the tags and the refunded mark that the old one has.
- When the answer is `conflict` because the revision changed, read the row again, show what differs, and ask again only when that matters to the owner.

## The bank reports it too

This is for a payment that the owner recorded by hand (`origin` `manual`); for one added from a statement, `line://skills/save-statement` says what to do. When a bank message for an added payment is stored later, both rows count. Show both, and ask whether they are one payment. Only when the owner says so:

1. Give the row of the bank message the category, the comment, the tags and the refunded mark that only the added one has, with `classify_transactions`, so that no total loses them. When both have a comment and they differ, ask the owner which text the row of the bank message should have.
2. Hide the added one, see [Undo](#undo). Do not mark a duplicate: a row that others are marked as duplicates of cannot be hidden.
