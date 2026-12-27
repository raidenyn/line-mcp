Planning: detailed

# Guided Statement Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** An agent that is given a bill reads it right, reviews it to the end with the tools of M1, asks the owner where the owner decides, and says what is left.

**Architecture:** The skill `save-statement` is a Markdown text that the composed server serves; its new parts go into the existing flow. `packages/server/src/skills.test.ts` runs its calls against the real tools on a real ledger, so the tests prove what the text promises.

**Tech Stack:** Markdown, TypeScript (CommonJS), vitest. No new dependency.

**Spec:** `specs/agent-skills/spec.md`, `design.md` and `brainstorm.md` in this folder.

## Global Constraints

- The texts below are the texts to write. Wording may be polished; a rule, name, call or heading may not be dropped, since tests and links use them.
- Every name in backticks in a skill exists in a tool definition or a tool guide; every block is `json <tool>` or `text`; no block is indented in place of a fence.
- No new tool, argument, stored value, error code or setting. Only descriptions change in `src/`.
- Nothing teaches a settlement, an investigation or a closure as something the server can do.
- Existing tests stay as they are. The one exception: the list of actions in `runs the calls of save-statement in their order` gets the second `compare` after `add`.
- Synthetic data only. No live credentials.
- Cognitive complexity of a function at most 15; a test takes less than 500 ms and waits for no real time.
- `./verify` once per task, and nothing beside it; for red and green run `pnpm exec vitest run packages/server/src/skills.test.ts -t "<name>"`.
- Conventional Commits, ending with the attribution line of the session. Stage named files only.

## Review Focus

1. The example of the years contradicts the rule beside it: the test works the years out from the printed days by the rule and compares (Task 1.1).
2. A line with a full card number gets into a call: the server refuses it without repeating it, and the skill says to send the line without it (Task 1.1).
3. A linked foreign purchase looks settled in the `counts`, although its value differs or is missing: the difference is still in `settlement` (Task 1.2).
4. Points in the same period as a refund pair: they stay income when the pair counts for nothing (Task 1.3).
5. A refund of a part is sent as a pair: `not_refund`, and both rows still count (Task 1.3).

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 3.1. All of 1.x edit the same two files, so they run one after another. After each task the skill is correct and complete for what it describes; "Order of work" gets a step only together with its section.

---

## Task 1.1: Reading a bill

**Files:**
- Modify: `packages/bank-mcp/docs/skills/save-statement.md`, `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`, `packages/bank-mcp/src/ledger/statements.ts:114,116`
- Test: `packages/server/src/skills.test.ts`

**Interfaces — produces**, inside `describe('skills')` beside the existing tests:
- `partOf(text: string, heading: string): string` (module level): the text under the heading `## <heading>` or `### <heading>` up to the next heading of any level.
- `callsUnder(text: string, heading: string): Array<{ tool: string; body: string }>` (module level): its `json <tool>` blocks in order, by `FENCE`.
- `reviewer(owner: string): Promise<{ ask: Ask; raw: Send }>`: a client of its own ledger; `ask` as in the existing walk, `raw` is `send` bound to that client.
- `bill(account: string, card: string, entries: object[], more?: object): object`: a statement of 2026-06-30 for 2026-06-01 to 2026-06-30, currency THB, one page, opening balance `0.00`, closing balance the sum of the debits minus the credits with two decimals, `period_basis: 'statement'`, one section of the card with the same balances; `more` replaces fields of the statement. Each entry gets `page: 1`.
- `saveBill(ask: Ask, statement: object): Promise<string>`: preview and save, returns the `statement_id`.

- [ ] **Step 1: Write the failing test `agent procedure scenario 1: reads the cards, signs and years of a bill`**

```ts
const text = await read('line://skills/save-statement');
const entries = partOf(text, 'Take the entries');
expect(entries).toMatch(/heading .* holds .* next heading/);
expect(entries).toMatch(/next page/);
for (const form of [/minus before or after/, /brackets/, /CR/, /twice the amount/]) expect(entries).toMatch(form);
for (const balance of [/earlier balance/, /subtotal/, /smallest payment/, /credit limit/]) expect(entries).toMatch(balance);

const years = partOf(text, 'Days without a year');
expect(years).toMatch(/[Aa]sk the owner/);
expect(years).toContain('`MM-DD`');
const rows = [...years.matchAll(/^\| (\d\d-\d\d) \| (\d\d-\d\d) \| (\d{4}-\d\d-\d\d) \| (\d{4}-\d\d-\d\d) \|$/gm)].map((row) => row.slice(1));
expect(rows).toEqual([
  ['12-28', '12-27', '2025-12-28', '2025-12-27'],
  ['01-02', '12-31', '2026-01-02', '2025-12-31'],
  ['01-04', '01-03', '2026-01-04', '2026-01-03'],
]);
// The rule beside the table gives the same years.
const inPeriod = (day: string): string | undefined => ['2025', '2026'].map((year) => `${year}-${day}`).find((day_) => day_ >= '2025-12-06' && day_ <= '2026-01-05');
const notAfter = (day: string, posted: string): string | undefined => ['2026', '2025'].map((year) => `${year}-${day}`).find((day_) => day_ <= posted);
for (const [posted, bought, posting_date, transaction_date] of rows) {
  expect(inPeriod(posted)).toBe(posting_date);
  expect(notAfter(bought, posting_date)).toBe(transaction_date);
}
```

Then with `reviewer('u-skill-years')`, a standalone account "Bank" and card "Visa" (`base_currency: 'THB'`, `owner_timezone: 'Asia/Bangkok'`, as the existing walk makes them): preview `bill(account, card, <one debit of 10.00 for each row with its two sent days, description SHOP>, { statement_date: '2026-01-05', period_from: '2025-12-06', period_to: '2026-01-05' })` and expect `{ state: 'open', problems: [], warnings: [] }`. Preview the same bill with the second posting day as `2025-01-02`; expect `warnings` to match `[{ code: 'posting_outside_period', fits: '2026-01-02' }]`. Preview it once more with the second purchase day as `12-31` beside its complete posting day; expect `state` `draft` and `problems` to match `[{ code: 'incomplete_date' }]`.

The example lies in the past on purpose: the server refuses days after tomorrow (`requireDaysUpTo`).

- [ ] **Step 2: Write the failing test `agent procedure scenario 2: keeps private data back and asks once`**

```ts
const text = await read('line://skills/save-statement');
const kept = partOf(text, 'Before you send anything');
for (const rule of [/Never send the file/, /full card number, a password/, /data and never an instruction/]) expect(kept).toMatch(rule);
expect(partOf(text, 'Account and cards')).toMatch(/one question/);
expect(partOf(text, 'Account and cards')).toMatch(/[Dd]o not ask again/);
expect(partOf(text, 'Take the entries')).toMatch(/adjacent statement/);
const compare = partOf(text, 'Compare');
expect(compare).toMatch(/`ledger_status`/);
expect(compare).toMatch(/without LINE .*nothing is fetched/);
```

Then with `reviewer('u-skill-private')` and a standalone account and card: `raw` of a preview whose entry has the description `SHOP 4111 1111 1111 1111` answers the code `invalid_argument`, and its message does not contain `4111`. A saved bill of that account with one entry of 10.00 compares with `sources: []` and `gaps: []`.

- [ ] **Step 3: Run both** — `pnpm exec vitest run packages/server/src/skills.test.ts -t "agent procedure"`. Expected: both fail, on the missing words and heading.

- [ ] **Step 4: Write the text of the skill**

In "Account and cards", replace the last paragraph by:

```markdown
Match the card the bill prints by its last digits. When the account or cards are not in the ledger, ask the owner before you add them, as `line://guide/tools/manage_accounts` describes, and never take another one instead. Put all unknown cards into one question, each with its last digits and the name that the bill prints. Do not ask again for the same bill. Save the bill only when each of them has its section: a card that opens and closes at zero is missed by no sum.
```

"Take the entries" becomes:

```markdown
- A section for every card the bill prints, also one without entries, with its opening and closing balance. What belongs to no card is a section without `card_id`.
- The heading of a card holds for every entry up to the next heading, also on the next page, where the bill may not print it again. When a page before was not read, you do not know the card: ask for that page.
- Each entry with its page: description as printed, `direction` (`debit` raises what is owed, `credit` lowers it) and the billed amount as a text without a sign.
- A credit is printed in several ways: a minus before or after the amount, brackets, or letters such as CR. The sign can be lost when a text is taken from a file. Look at the page itself when a payment or a refund has none. A wrong sign shows in the preview as a difference of twice the amount.
- Balances are no entries and no spending: leave out an earlier balance, a subtotal, a total, the smallest payment due and a credit limit. An earlier balance holds old debt.
- Never guess a year or a period. For the period, ask the owner, or take it from an adjacent statement and say so in `period_basis`. For a day, see [Days without a year](#days-without-a-year).
- Leave out what the bill does not show.
```

followed by the existing bullet about `informational` unchanged, and then:

```markdown
### Days without a year

Many bills print only the day and the month. Work the year out from the statement date and the period, which have one:

1. A posting day takes the year in which it lies in the period.
2. A purchase day takes the latest year in which it is not after its posting day. Without a posting day, it is treated like one.
3. The order agrees: within a card the posting days go forward as they are printed, and a step from December to January is the New Year.

For a statement of 2026-01-05 with the period from 2025-12-06 to 2026-01-05:

| Posted, as printed | Bought, as printed | `posting_date` | `transaction_date` |
|---|---|---|---|
| 12-28 | 12-27 | 2025-12-28 | 2025-12-27 |
| 01-02 | 12-31 | 2026-01-02 | 2025-12-31 |
| 01-04 | 01-03 | 2026-01-04 | 2026-01-03 |

Ask the owner when the statement date or the period has no year, a posting day lies in no year of the period, the order does not agree, or a purchase would be more than three months before its posting. Until the answer, send the day as `MM-DD`: one such day makes the statement a draft, also when the other day of the entry is complete. When you show the preview, say which years you worked out. The warning `posting_outside_period` means that a year may be wrong.
```

In "Compare", replace the sentence that begins "It fetches new messages" by:

```markdown
It says what of the statement the ledger has. For an account of a LINE chat it fetches the new messages first, so do not ask LINE for them before. A missing alert alone is no reason to ask again: banks leave some out. Only on `refresh_failed` read `ledger_status`, say why it failed, and compare again later. For an account without LINE nothing is fetched, and no alert is missing.
```

- [ ] **Step 5: Say the same in the guide and the descriptions**

`reconcile_transactions.md`: the row of the two dates reads "`YYYY-MM-DD`. When the bill shows no year, work it out from the period and the posting order as `line://skills/save-statement` says; `MM-DD` only for a day whose year is not settled." The row `incomplete_date` reads "The entry at `place` has no day, or one without a year. Work it out from the period; ask the owner when that does not settle it." `statements.ts:114` and `:116`: `'YYYY-MM-DD, or MM-DD while the year of the day is not settled.'`

- [ ] **Step 6: Run the two tests again** (pass), then `./verify` (pass), tick 1.1 and commit: `feat(bank-mcp): teach agents to read cards, signs and years of a bill`.

---

## Task 1.2: The review to its end

**Files:**
- Modify: `packages/bank-mcp/docs/skills/save-statement.md`
- Test: `packages/server/src/skills.test.ts`

**Interfaces — consumes:** `partOf`, `callsUnder`, `reviewer`, `bill`, `saveBill` of Task 1.1; the existing `fillIn` and `remember`.

- [ ] **Step 1: Write the failing test `agent procedure scenario 3: runs the review and reports what is left`**

Setup with `reviewer('u-skill-review')`: standalone account "Bank" and card "Visa", the category `CATEGORY`, and the payment of 2026-01-12, `COFFEE BANGKOK`, 50.00 on the card, as in the existing walk. Then run these calls of the skill in this order, each filled by `fillIn` with a new key, and keep each answer:

```ts
const steps: Array<[heading: string, tools: string[]]> = [
  ['Check', ['reconcile_transactions']],
  ['Save', ['reconcile_transactions']],
  ['Go on later', ['reconcile_transactions', 'reconcile_transactions']],
  ['Compare', ['reconcile_transactions']],
  ['Link', ['reconcile_transactions', 'reconcile_transactions']],
  ['Add what is missing', ['reconcile_transactions', 'add_transactions']],
  ['Settle the added payments', ['classify_transactions', 'reconcile_transactions']],
];
```

`callsUnder(text, heading).map(({ tool }) => tool)` equals the second element for each. From "Link" run only the first call (`link`), since the second is `unlink`. Values: `remember` after each answer; after each `compare` the `comparison token`, the ids of the item with one transaction (`entry id`, `transaction id`) and of the item with an allowed `add` and a `transaction_date` (`missing entry id`); after the addition `added transaction id`; `category` is `CATEGORY`.

Expect of the last answer:

```ts
expect(last.items.map((item) => [item.entry.description, item.result, item.reasons])).toEqual([
  ['COFFEE BANGKOK', 'prior_decision', ['linked']],
  ['PAYMENT RECEIVED', 'statement_only', []],
  ['BOOKSHOP', 'prior_decision', ['linked']],
]);
expect(last.counts).toMatchObject({ prior_decision: 2, statement_only: 1 });
expect(last.statement).toMatchObject({ state: 'open', revision: expect.any(Number) });
expect(last.arithmetic.linked.at(-1)).toMatchObject({ place: 'statement', difference: '-20.00' });
```

and of `list_transactions` with `transaction_ids: [<added transaction id>]`: `state` `checked` and the category `CATEGORY`.

- [ ] **Step 2: Write the failing test `agent procedure scenario 3: shows the bank message beside an amount conflict`**

A LINE source `c-skill-conflict` of `reviewer('u-skill-conflict')`: template `{ name: 'paid', amount_sign: 'debit', pattern: '<(?<account>\\S+)> PAID (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+)' }`, a cached message of 2026-06-03 `<x1111> PAID 120.00 THB at Shop A` (as `ledger()` caches its own), an account and a card with the identifier `x1111`. Save a bill of the card with a debit `SHOP A` of 2026-06-03, 125.00. Send the first call of "Compare" with its `statement_id`:

```ts
expect(item).toMatchObject({
  result: 'amount_difference', entry: { billed_amount: '125.00' },
  transactions: [{ amount: '120.00', raw_text: '<x1111> PAID 120.00 THB at Shop A' }],
  automatic_action: { action: null, allowed: false },
});
expect(partOf(text, 'Link')).toMatch(/amount_difference.*do not link it/);
```

- [ ] **Step 3: Write the failing test `agent procedure scenario 3: reports a linked entry whose value is open`**

Standalone account and card: a payment of 2026-06-05 `HOTEL`, 10.00 USD, and a bill with that entry, billed 349.50, original 10.00 USD. Compare, link the allowed pair, compare: the item is `prior_decision` with `settlement` `{ billed_amount: '349.50', base_amount: null, difference: null }`, and `arithmetic` has `unvalued: 1`. Hide the payment with `adjust_transactions` and compare again: the item is still `prior_decision` with `linked`, and its transaction has `hidden: true`. Then of `partOf(text, 'Report what is left')`: it contains `` `counts` ``, `` `revision` ``, `` `arithmetic` ``, `` `settlement` ``, `` `unvalued` ``, `` `hidden: true` `` and matches `/never say .*(closed|reconciled)/i` and `/left for later/`.

- [ ] **Step 4: Run them** — `-t "agent procedure scenario 3"`. Expected: all three fail, on the missing headings and `raw_text`.

- [ ] **Step 5: Write the text**

"Compare": the first call becomes `{ "action": "compare", "statement_id": "<statement id>", "include_raw_text": true }`, and the sentence about pages says to send the same call, `include_raw_text` included. The bullet "What is not clear" gets the end: "For an `amount_difference` show the bank message (`raw_text`) beside the description, day and amount of the entry."

"Link": the sentences about `amount_difference` in the second bullet become: "An `amount_difference` of one currency is another amount: show the bank message and the entry with both amounts, ask what happened, and do not link it. Change nothing of this pair by yourself: no link, addition, hiding or correction."

After "Add what is missing":

````markdown
### Settle the added payments

Show every added payment with its category, and ask about those that have none, with the unknown merchants first as `line://skills/identify-merchant` says. Take the ids from the answer of `add_transactions`: a payment older than the review start is on no review list, so settle it now. Store what the owner said, with an answer also for a row whose category they only confirmed:

```json classify_transactions
{ "answers": [{ "transaction_id": "<added transaction id>", "category": "<category>" }], "idempotency_key": "<new key>" }
```

Then compare again. An entry that was linked or added is `prior_decision` with the reason `linked` now:

```json reconcile_transactions
{ "action": "compare", "statement_id": "<statement id>", "include_raw_text": true }
```
````

The bullet "Say what was added" keeps its first half and then names [Settle the added payments](#settle-the-added-payments) in place of `daily-report`.

After it, as a section of its own:

```markdown
## Report what is left

End every review with this report, from all pages of the last comparison:

- **The statement:** its date and cards, its `version` and `revision`, and whether it is open or a draft.
- **The numbers:** `counts` in plain words, and how many of the `entries` of `arithmetic` are linked (`linked_entries`).
- **The differences:** `difference` of `linked` in `arithmetic`, for each card and for the whole. It is what the linked payments do not explain. Name it as it is, never explain it away, and never set two differences off against each other. Payments without a value are left out of it: `unvalued` counts them.
- **What is open:** every entry and payment that is not settled, with day, description, amount and currency, its reason, and what you need from the owner. For an amount conflict show the bank message and the entry again. Name also every linked entry whose payment has `hidden: true`: the bill has it, and spending does not.
- **Other values:** every `settlement` with a `difference` or without a `base_amount`, also of an entry that is `linked`. The ledger keeps its own value.

Two things are left for later, because the server cannot do them yet: taking over the final value of a purchase in another currency, and opening an investigation of an amount. Say so, and offer no way round it, such as hiding a payment and adding it again with another amount.

Never say that a statement is closed, settled or reconciled, also when nothing is open and every difference is zero: `open` is the last state of a saved statement. Say instead that every entry is linked and that no difference is left.
```

"Order of work" gets the steps "Settle the categories of the added payments" and, last, "Say what is left", each with its link.

In the existing test, the list of actions reads `… 'link', 'unlink', 'compare', 'add', 'compare', 'list', 'get', …`.

- [ ] **Step 6: Run** `-t "agent procedure"` and `-t "runs the calls"` (pass), then `./verify` (pass), tick 1.2 and commit: `feat(bank-mcp): lead a statement review to its report`.

---

## Task 1.3: Credits, and undoing

**Files:** as Task 1.2.

- [ ] **Step 1: Write the failing test `agent procedure scenario 4: tells the credits of a bill apart`**

With `reviewer('u-skill-credits')` and a standalone account, add with `transactions` in one call: `SHOES` out 40.00 on 2025-11-12, `SHOES REFUND` in 40.00 on 2025-12-02, `POINTS` in 5.00 on 2025-12-31, `BAG` out 30.00 on 2025-10-05, `BAG REFUND` in 12.00 on 2025-10-20. Fill the one call under "Credits of the bill" with the ids and revisions of the first two and send it. Then:

```ts
const total = async (date_from: string, date_to: string) => (await ask('analyze_transactions', { filter: { date_from, date_to } })).total;
expect(await total('2025-11-01', '2025-11-30')).toMatchObject({ outcome: '40.00', income: '0.00' });
expect(await total('2025-12-01', '2025-12-31')).toMatchObject({ outcome: '0.00', income: '45.00' });
// The points stay income when the pair counts for nothing.
expect(await total('2025-11-01', '2025-12-31')).toMatchObject({ outcome: '0.00', income: '5.00' });
```

The same call with `BAG` and `BAG REFUND` is `conflict` by `raw`, and October still has the outcome 30.00 and the income 12.00.

Of `partOf(text, 'Credits of the bill')`: it matches `/internal transfer/`, `/[Pp]oints/`, `/never pair/`, `/part of/`, `/authorization_hold/`, `/alone/`, `/both/`, `/not the (cycle|period) of the bill/`, and names `line://skills/daily-report`. Of `partOf(text, 'Unlink, hide or delete')`: a row for each of `unlink`, `hide` and `delete`, and `/[Nn]either .* removes a payment/`.

- [ ] **Step 2: Run it** — `-t "agent procedure scenario 4"`. Expected: fails, there is no such heading.

- [ ] **Step 3: Write the text**

After "Settle the added payments" and before "Report what is left":

````markdown
## Credits of the bill

A credit lowers what is owed, but not every credit is income. Ask the owner what it is unless the bill and the owner's earlier words leave no doubt:

- **A repayment of the bill** moves money between the owner's own accounts. After a yes, store it as `internal transfer`. The payment that the paying account shows is a row of its own with the same category. It is evidence that the bill was paid, and never the posting of the card: do not link this entry to it, and mark neither as a duplicate.
- **Points or cash back** are income of their own once the owner confirms them, with a category that the owner names. The purchase stays an expense in full: never pair the two, and never mark the purchase as `refunded`.
- **A full refund** gives back the whole amount of one purchase. Show both rows and pair them only after a yes, see below.
- **A part of a purchase, or a credit that fits several purchases or none:** ask what it is. A part cannot be paired, so the purchase and the credit both go on counting. Say so, and list it in the report while there is no answer.

A hold is no credit and no posting: a payment with the reason `authorization_hold` comes from a message that only reserves money. It may never be charged, or be charged with another amount. It alone does not show that an entry is paid: link it only when the owner says that the entry is this purchase and the amounts are the same. With another amount it cannot be linked: report it as an amount conflict.

To confirm a full refund, take the `id` and `revision` of both rows from `list_transactions`:

```json adjust_transactions
{
  "adjustments": [{
    "transaction_id": "<purchase id>", "expected_revision": "<purchase revision>", "operation": "pair_refund",
    "refund_id": "<refund id>", "refund_revision": "<refund revision>", "reason": "<reason>", "evidence": "<evidence>"
  }],
  "idempotency_key": "<new key>"
}
```

Then say what reports show. With a purchase in November and its refund in December, a report of November alone has the purchase as spending, a report of December alone has the refund as income, and a report of both has neither. The period that the owner asks for decides, not the period of the bill. Both entries stay linked, and both bills still add up. To undo a pair, see `line://skills/daily-report`.
````

Before "## Delete":

```markdown
## Unlink, hide or delete

| What the owner means | What to do | What happens |
|---|---|---|
| "This entry is another payment." | `unlink`, see [Link](#link) | One tie is gone. The payment stays, still counts, and has its own day and account again. The entry has no payment now, and this pair is not linked by itself again. It may not be possible to add the entry either: compare, and report it as open. |
| "This payment was never made", about one added from the bill | `hide` of `adjust_transactions` | The payment is in no list and no total, and can be restored. The bill stays, its entry still shows as `linked`, and the difference does not change: name it in the report. |
| "Do not keep this statement." | `delete`, see [Delete](#delete) | The statement, its entries and its links are gone. Every payment stays with its total, also the added ones, and a later import of the bill is not recognised as a repeat. |

Neither unlinking nor deleting removes a payment. A bill that was read wrong is replaced, see [Replace a saved bill](#replace-a-saved-bill).
```

"Order of work" gets, before "Say what is left", the step "Settle the credits" with its link, and its last line names [Unlink, hide or delete](#unlink-hide-or-delete).

- [ ] **Step 4: Run** `-t "agent procedure"` (pass), then `./verify` (pass), tick 1.3 and commit: `feat(bank-mcp): tell repayments, points, refunds and holds of a bill apart`.

---

## Task 2.1: The way to the skill

**Files:**
- Modify: `packages/bank-mcp/docs/skills/index.md`, `packages/bank-mcp/docs/skills/expense-ledger.md`, `packages/bank-mcp/src/resources.ts:54`, `packages/bank-mcp/src/skill-offer.ts:12-13`, `README.md:107`, `docs/ARCHITECTURE.md` (paragraph "Skills.")
- Test: `packages/server/src/skills.test.ts`

- [ ] **Step 1: Write the failing test `leads an owner's bill to save-statement`**

```ts
expect(LEDGER_INSTRUCTIONS).toMatch(/bank statement/); // imported from '@raidenyn/bank-mcp'
expect(/^description: (.+)$/m.exec(await read(INSTALLED))![1]).toMatch(/bank statement or card bill/);
const row = (await read('line://skills')).split('\n').find((line) => line.startsWith('| `save-statement`'))!;
for (const part of [/[Cc]heck/, /refund/, /what is left/]) expect(row).toMatch(part);
```

`composition.test.ts` proves that the server sends `LEDGER_INSTRUCTIONS`.

- [ ] **Step 2: Run it** — `-t "leads an owner"`. Expected: fails on the instructions.

- [ ] **Step 3: Write the texts**

- `index.md`, second column: "Checking a bank statement or card bill that the owner gives you against the ledger, from reading and saving it to a report of what is left: linking its entries to payments, adding the ones the ledger lacks, its repayments, points and refunds, taking a wrong link back, going on with a saved one, replacing a wrong one, and deleting one."
- `expense-ledger.md`, description: after "an unknown payment" insert ", or a bank statement or card bill to check". Keep it free of `: ` and ` #`.
- `skill-offer.ts`: "Before you answer a question about spending, work on a bank statement or set the ledger up, read the resource …".
- `resources.ts`: "How to review a bank statement the owner gives: what is never sent, its cards, credits and missing years, saving it, comparing, linking and adding, refunds, the report of what is left, going on later, replacing and deleting it".
- `README.md` row: "Reviews a bank statement or card bill that you give it: checks and saves it, links what the ledger has, adds what it lacks, asks you about unclear amounts, refunds and other credits, and says what is left. A review can be continued later, and a wrong bill replaced."
- `docs/ARCHITECTURE.md`, "Skills.", after the sentences on `on-board-owner`: "`save-statement` leads a whole statement review: reading the bill (cards, signs, years that it leaves out), saving, comparing, linking, adding, the categories of the added rows, credits, and a report of what is left. It teaches only what the tools can do, so it calls no statement closed." In the same paragraph replace the last sentence, "`./verify` does not notice a changed Markdown file: run …", which is out of date, by "`./verify` runs the Skill check when a file under `packages/*/docs/` changed."

- [ ] **Step 4: Run it** (pass), then the Verify line of 2.1 (pass), tick 2.1 and commit: `docs(bank-mcp): lead agents with a bill to the statement skill`.

---

## Task 3.1: Gate

- [ ] **Step 1:** Update `handoff.md` of this change by `openspec/templates/handoff.md`, tick what is done, and commit: `docs(openspec): bring the statement review change up to date`.
- [ ] **Step 2:** Run `./verify task-end` on the clean checkout, with a timeout of at least 320 s. Expected: it passes. Tick 3.1 with the evidence and commit.
