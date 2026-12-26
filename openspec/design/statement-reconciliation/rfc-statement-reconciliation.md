# RFC: Reconcile the expense ledger against bank statements

| Field | Value |
|---|---|
| Status | In review |
| Author | OpenCode |
| Decider | Repository owner |
| Review by | No deadline set |
| Created / Updated | 2026-12-26 / 2026-12-26 |
| Links | [Expense ledger RFC](../../archived/design/expense-ledger/rfc-expense-ledger.md) · [Ledger requirements](../../specs/expense-ledger/spec.md) |

Reading order: [Summary](#summary) and [What changes](#what-changes) for scope; [Today](#how-it-works-today), [Proposal](#proposal), [Contracts](#contracts), [Milestones](#milestones) and [Risks](#drawbacks-and-risks) for design; [Decisions](#decisions-to-approve) last.

## Summary

The agent compares a monthly bank statement billed in the ledger's base currency with the ledger, adds missing purchases and corrects foreign exchange (FX) estimates. The owner can also record cash and maintain accounts without LINE. A statement stays open until every transaction is resolved and totals match exactly. One question remains about conflicting bank-confirmed charges.

## Problem and context

The owner reports missing LINE alerts for small purchases, occasional missed notifications and gaps on supplementary cards. A month can look fully categorized while spending is understated. Even a recorded purchase can differ from the final baht charge. Frequency and financial impact are unmeasured. The owner needs to explain the difference for each billing cycle, including charges that appear only in LINE.

## How it works today

The [bank tools](../../../README.md#expense-ledger) fetch LINE messages, classify transactions and report totals. The [schema](../../../packages/bank-mcp/src/ledger/schema.ts) requires a source per transaction; messages link to transactions separately. An [account filter](../../specs/expense-ledger/spec.md#requirement-account-and-card-filters) includes its cards. A whole account can therefore cover more than one statement.

```mermaid
---
title: Today — how purchases reach the ledger
---
flowchart LR
  O[Owner] -->|asks for review| A[Agent]
  A -->|calls tools| S[LINE MCP server]
  S -->|fetches alerts| L[LINE]
  S -->|requests historical rates| F[FX provider]
  K[Legend: plain = existing]
```

The [prior RFC](../../archived/design/expense-ledger/rfc-expense-ledger.md) deferred manual entry. [Duplicate marks](../../specs/expense-ledger/spec.md#requirement-duplicate-marks) require a second transaction; they cannot explain a solitary LINE alert. [Proposed corrections](../../specs/expense-ledger/spec.md#requirement-proposed-correction) come from rereading messages. [Checked amounts](../../specs/expense-ledger/spec.md#requirement-base-amount-follows-the-facts) currently change only through late valuation or accepted corrections.

## Goals and non-goals

- Replaying a statement after interruption adds zero extra purchases, even beyond the [24-hour retry window](../../specs/expense-ledger/spec.md#requirement-idempotent-writes).
- Account for each statement entry and each in-scope alert. Preserve distinct identical purchases. Never hide an alert automatically.
- Show the original purchase, previous valuation and final charge. Preserve checked categories and explain changes to totals.
- Exclude bank login, server-side PDF parsing, permanent transaction deletion and automatic inference of bank fees.

## What changes

| Component | Today | Proposed | Change | Milestone |
|---|---|---|---|---|
| Account management | Accounts under LINE sources | `manage_accounts` also creates standalone accounts | CHANGED | [M1](#milestones) |
| Entry and listing | Message ingestion | `add_transactions`, origin and review of additions | CHANGED | [M1](#milestones) |
| Statement workflow | No statement record | `reconcile_transactions`, persistent entries, comparison, links, owner deletion and agent skill | NEW | [M1](#milestones) |
| Valuation | Stored base amount | `adjust_transactions`, settlement, history and reversal | CHANGED | [M2](#milestones) |
| Report calculation | Sum current ledger values on request | Same calculation | UNCHANGED | Throughout |
| Exceptions | Duplicate and correction decisions | Investigate, correct, hide, restore and enforce exact closure | CHANGED | [M3](#milestones) |
| Classification | Owner answers | Same `classify_transactions` interface | UNCHANGED | Throughout |

```mermaid
---
title: Proposed — who sees the PDF
---
flowchart LR
  O[Owner] -->|provides PDF and decisions| A[Agent]
  A -->|sends structured entries and decisions| S[LINE MCP server]
  S -->|fetches alerts| L[LINE]
  S -->|requests historical rates| F[FX provider]
  K[Legend: amber = CHANGED, plain = existing]
  classDef changed fill:#ffe4a3,color:#222
  class A,S changed
```

The next pair shows where durable records live.

```mermaid
---
title: Today — ledger writes
---
flowchart LR
  subgraph Server
    T[Bank tools] -->|refresh and classify| R[Ledger]
    R -->|stores messages and purchases| D[(bank.db)]
  end
  K[Legend: plain = existing]
```

```mermaid
---
title: Proposed — ledger writes and comparison
---
flowchart LR
  subgraph Server
    T[Bank tools] -->|refresh, classify and adjust| R[Ledger]
    T -->|submit entries| C[Statement comparison]
    C -->|reads candidates via| R
    R -->|stores purchases, statements and links| D[(bank.db)]
  end
  K[Legend: amber = CHANGED, green = NEW]
  classDef changed fill:#ffe4a3,color:#222
  classDef added fill:#bcf5cf,color:#222
  class T,R,D changed
  class C added
```

Transaction read model, before → after:

```text
id, amount, currency, base_amount, fx_rate
  + origin, revision, statement_links[], settlement?, hidden, adjustment_history?
```

## Proposal

**Agreed direction.** The agent extracts the PDF and interprets discrepancies. The server saves structured entries, compares them and guards writes. Automate clear additions, reliable purchase timestamp corrections and unambiguous FX settlements. The owner decides disputed matches.

**Example** (illustrative). A purchase of USD 29.99 appears once on the same card and purchase date with the same merchant. LINE yielded an estimate of THB 1,031.42. The statement says THB 1,045.67. The agent records the settlement and reports an extra THB 14.25. Two plausible purchases instead would prompt: “Which purchase does this statement line settle?” Neither changes during review.

**Routine: existing workflow.** Following the [tool guide](../../../README.md#expense-ledger), refresh with `ledger_status`, resolve accounts through `manage_accounts`, then use `list_transactions` and `classify_transactions` for normal review. Surface added IDs explicitly even outside the [usual review period](../../specs/expense-ledger/spec.md#requirement-review-and-totals-filters).

The agent calls `reconcile_transactions.preview` without writing. `save` persists a validated extraction and its coverage; `list` and `get` resume work; `compare` recomputes against current data. These are actions on one tool. An incomplete extraction can be saved as a draft. If a page is missing or comparable totals disagree, report the gap and block automatic writes. Ask for clarification when totals are unavailable. A closing balance that includes previous debt is never a purchase subtotal.

`compare` returns matches, one-sided entries, settlement, description and amount differences, ambiguous candidates and prior decisions, with IDs and reasons. Apply eligible actions in batches. Compare again and report unresolved items and differences by currency.

## Contracts

### Entry and scope

**Data model and tool, M1 → M2, M3.** `add_transactions` accepts a batch of account, optional card, purchase date, optional time, description, direction and decimal amount with currency, plus an optional saved entry ID. Store exact minor units. Resolve the account within the authenticated owner's ledger. Origin is `line`, `manual` or `statement`. A link never changes origin. Existing transactions migrate as `line`. Listing exposes origin, links and revision. Additive, provisional through M1.

**Agreed: standalone accounts.** The owner chose to include cash wallets and banks without LINE from M1. No separate rationale given. `manage_accounts` distinguishes `standalone` from `line` accounts. Standalone accounts require neither a chat nor a statement. Use the owner's timezone by default and support a review start date. For example, “Record THB 350 for lunch from Cash” enters ordinary categorization and reports. Account filters include standalone accounts; LINE source filters exclude them.

Standalone reconciliation compares against manual and previously imported transactions. Report unmatched manual entries separately for owner review. Skip LINE refresh, ingestion checks and message operations for standalone accounts. Existing accounts keep their LINE associations. Pause on unknown cards.

### Statement identity

**Persistent model, M1 → M2, M3.** Owner, account, billing dates, covered cards and bank statement identifier when available identify a cycle. Save an immutable extraction version with currency subtotals, entry IDs, purchase and posting dates where available, monetary facts, merchant text and page/row references. Use stable bank references when available. Preserve repeated entries separately. Page positions aid review; they cannot identify purchases across extractions.

Resume the saved version. Changed extraction or overlapping coverage requires owner review. Links are one-to-one; retrying an addition returns its linked ID. Additive, provisional through M1.

Keep the previous version active and its purchases counted as before until the owner resolves changed or dropped entries. Activate the replacement and transfer confirmed links atomically. A purchase can satisfy only one active entry across cycles. Record overlapping evidence as a reference to that entry. Never delete or hide a purchase by replacing a bill.

**Agreed: exact closure.** For `draft → open → reconciled`, the server rechecks coverage, resolutions and arithmetic at close. Every entry and in-scope ledger transaction must be resolved, with no pending investigation. Extracted and reconciled ledger totals must each equal the bank totals in billed minor units. No tolerance, explanatory override or offsetting unresolved errors. Without a verifiable total the statement stays open. Changed coverage, linked facts, restored alerts or new candidates reopen affected cycles; category edits alone do not.

**Agreed: structured retention.** Retain statement metadata, extracted entries, versions, links and reconciliation decisions indefinitely unless the owner explicitly deletes the statement. The server never receives or stores the PDF. No separate rationale given.

`reconcile_transactions.delete` requires explicit owner confirmation for the named statement. Remove its versions, extracted entries, decisions and links from the live ledger. Preserve transactions, their origins, effective settlements and adjustment history. Deletion alone never changes totals. Warn before deletion that reimport loses saved decisions and entry-level replay protection. Compare against surviving purchases before adding anything. Existing backups may retain deleted data.

### Comparison and writes

**Agreed: statement currency.** Before saving or reconciling, compare the statement's billing currency with the ledger base currency. On mismatch, report both currencies and stop without writes. Converting the whole bill cannot establish an exact bank-confirmed base amount. A USD purchase billed in THB qualifies for a THB ledger; a USD bill does not.

Check each printed subtotal against the extracted entries it covers, separating debits and credits in the billed currency. Compare those entries to linked ledger facts on the same basis. A posted payment, fee, refund or reversal participates when the bank includes it, even if [spending reports exclude it](../../specs/expense-ledger/spec.md#requirement-review-and-totals-filters). Opening balances and subtotal lines are controls, never purchases. Missing values remain outstanding.

Missing LINE alerts are routine, especially for small purchases and supplementary cards. Automatically add clearly absent postings, including credits and explicit fees, and run normal categorization. For FX, compare original amounts for identity and billed amounts for totals.

Use posting date for bill membership and purchase date for matching. A missing card on a card-specific bill or uncertain cutoff blocks related additions and closure pending review. After refresh, [failed or deferred reads](../../specs/expense-ledger/spec.md#requirement-failed-template-reads) in the source and comparison window block automatic additions until retried or reviewed. Surface unmatched messages for inspection; plausible unparsed alerts block affected additions. Unrelated notices do not.

**Protocol, M1 → M2, M3.** Search across pages and neighboring dates, including manual, hidden, duplicate and linked rows. Add only when no plausible candidate exists. Never pair identical purchases by order. Automatic links require a unique match in both directions on account or card, direction, original currency and amount, with compatible merchant and purchase timing. Ask about ambiguous matches and substantive description differences.

**Agreed: delayed alerts.** Allow small delays across midnight. Use the statement purchase timestamp when supplied, retaining original LINE evidence. If only a purchase date is printed, correct the date without inventing a time. Never substitute posting time. Preserve existing categorization on a reliable match even if merchant spelling or formatting differs slightly.

Writes require a retry key and current comparison token for statement actions. Recheck scope and affected revisions atomically, including new LINE arrivals. A stale batch changes nothing; compare again. Keep durable links beyond retry expiry. A late alert triggers review against the linked purchase; show potential double counting until the owner resolves it. Additive, provisional through M1.

**Agreed: investigate first.** If the original purchase amount or currency differs on a plausible match, including FX, stop changes to that pair. Show the original LINE message beside the statement record, including amounts and dates, and ask what to do. Identify missing evidence. Never silently correct or create a second purchase. Highlight each LINE-only alert and offer investigation or reversible soft deletion.

In M3, `reconcile_transactions` supports `investigate` and `resolve`. Persist `under_investigation` independently of category, with transaction ID, optional entry ID, reason and evidence references. Expose it in `list_transactions` and resumed comparisons. Keep the transaction visible and counted as before. Owner-directed resolution records the outcome; hiding excludes the charge and restoration reopens review. A note alone cannot clear a difference.

### Adjustments

**Tool and valuation, M2 → M3.** `adjust_transactions` accepts transaction ID, expected revision, operation, reason and evidence. `set_settlement` records the bank charge separately; `revert` reverses the latest applicable adjustment with history. M3 adds `correct`, `hide` and `restore`. Statement links belong to `reconcile_transactions` from M1. Preserve before/after values and actor. Hidden rows remain retrievable and excluded from ordinary lists, review and totals. Explicit listing filters expose hidden status, settlement and reconciliation state; history is opt-in. Additive, provisional through M2.

For an unambiguous FX match, the bank charge replaces an estimate or missing base amount, including on checked rows. Preserve original facts and category. Refresh cannot erase a settlement. Pending corrections require review. [Reports](../../../packages/bank-mcp/src/ledger/ledger-store.ts) sum current `base_amount` values on demand, including for past periods.

**Needs your call.** If the purchase matches but two bank-confirmed charges disagree, investigate before replacing either. Automatically trusting the newer statement saves a question but could silently change a confirmed amount and require reversal later.

While disputed, retain the last settlement in totals and flag it. Accepting incompatible facts requires confirming or removing the settlement in the same decision. Reverting uses the valuation supported by current facts, retaining the old snapshot in history.

### Left to implementation

Tool schemas, storage indexes, candidate date windows tested on examples, paging limits, wording and extraction instructions belong to milestone specifications.

## Alternatives

| Criterion | Agent-led with server checks | Server-led import | Ad hoc comparison |
|---|---|---|---|
| New document layout | Agent interprets | Agent maps to fixed inputs | Owner interprets |
| Repeatability | Saved inputs and deterministic checks | Centralized matching decisions | Depends on notes |
| Exceptions | Owner and agent | Bank-specific rules plus review | Owner |

Server-led matching could enforce consistent decisions across clients while leaving extraction to the agent. The proposed split keeps arithmetic and candidate selection repeatable and lets the owner discuss unfamiliar entries directly with the agent.

### Abandoned ideas

Stateless comparison loses decisions. Keeping PDFs exposes full documents. Treating absent alerts as duplicates requires a counterpart. Closing with an explained difference could conceal a transaction error.

## Drawbacks and risks

- **Extraction error:** offsetting mistakes can pass arithmetic checks. Show source references and make corrections reversible.
- **Late posting:** an alert near cutoff may belong to another bill. Flag it; absence never authorizes hiding.
- **Hard to reverse:** financial details can enter backups. Earlier exports can differ from fresh queries. Minimize retained fields and report deltas.

## Cross-cutting concerns

**Privacy:** enforce owner isolation, mask card identifiers, exclude PDFs, credentials and full card numbers from server storage and logs. Treat document text as data. The agent environment sees the PDF.

**Failures and observability:** failed refresh blocks automatic actions for the affected LINE source. Return counts, reasons and statement revisions; resume committed batches after interruption. Never log merchant text for diagnostics.

**Migration and rollback:** back up before migration. Disable new writes while retaining compatible reads on rollback. An older binary may omit new rows or misstate totals; restoring the backup loses subsequent writes.

**Cost:** storage grows with entries and revisions. The agent processes each document; the owner reviews exceptions. No measured workload yet.

## Milestones

Sequential; each extends the [expense ledger](../../specs/expense-ledger/spec.md). Sizes are planning estimates based on the tool, persistence and workflow boundaries.

| Milestone | Outcome | Produces | Consumes | Depends on | Estimated PRs |
|---|---|---|---|---|---|
| M1 | Record cash, reconcile a LINE or standalone account, categorize additions and resume safely | Entry and scope, Statement identity, Comparison and writes | Existing ledger | None | 5–6 |
| M2 | Settle an FX purchase, see revised totals and undo it | Adjustments | M1 contracts | M1 | 3–4 |
| M3 | Investigate discrepancies, hide or restore alerts, close only balanced bills and reopen on changes | Final exception workflow | M1 contracts, Adjustments | M2 | 3–5 |

## Decisions to approve

| Decision | In one sentence | Needs your call? | Status | Reason | Argued in |
|---|---|---|---|---|---|
| Entry and scope | Include standalone accounts from M1 | Yes | Agreed | No rationale given | [Scope](#entry-and-scope) |
| Statement identity | Keep structured records indefinitely with explicit owner deletion; exclude PDFs | Yes | Agreed on retention | No rationale given | [Identity](#statement-identity) |
| Comparison and writes | Allow delayed alerts, investigate amount conflicts and require exact closure | Yes | Agreed | Banks delay or skip alerts; a residual signals an issue | [Comparison](#comparison-and-writes) |
| Adjustments | Investigate conflicting confirmed charges | Yes | Proposed | — | [Adjustments](#adjustments) |
| Statement currency | Reject bills outside the base currency | Yes | Agreed | No comparable settlement total | [Comparison](#comparison-and-writes) |
| Direction | Agent-led, persistent, automatic clear additions, timestamps and FX | Yes | Agreed | Alerts can be late or absent | [Proposal](#proposal) |
| Classification | Reuse normal owner review | Routine | Per request | Existing tool guide | [Proposal](#proposal) |

## Open questions

| Question | Needs your call? | Blocks decision? | Owner | Needed by | Check |
|---|---|---|---|---|---|
| Do real statements expose usable totals, card scope and purchase dates? | Yes, sample access | No; uncertain cases require review | Owner and implementer | M1 | Compare redacted examples with extracted entries, including repeated purchases and cutoff dates |
| How frequent are omissions and FX differences? | Yes, sample access | No; no savings assumed | Owner | M2 | Count discrepancies on a representative cycle |

## Decision outcome

Awaiting owner review. No implementation authorized.

## Review log

- 2026-12-26: Owner selected automatic additions and clear FX settlements, with other discrepancies discussed. Chose agent-led reconciliation and confirmed persistent statement records. No separate rationale supplied. Draft separates read-only preview from explicit saving and proposes four contract choices.
- 2026-12-26: Independent review raised replacement, subtotal, cutoff, ingestion, settlement and closure questions. Added proposed safeguards under Statement identity, Comparison and writes, and Adjustments. These remain subject to owner review.

- 2026-12-26: Owner chose B over limiting entry to LINE-backed accounts. Added standalone creation, reporting and reconciliation to M1. No separate rationale given.

- 2026-12-26: Owner chose A for retention. Keep structured records indefinitely without PDFs. Included the proposed owner deletion action preserving transactions and adjustment history. No separate rationale given.

- 2026-12-26: Owner refined matching because banks delay or omit alerts. Preserve categories across minor merchant variations, prefer statement purchase timestamps, show both records before non-FX corrections and support investigation or reversible hiding. Owner rejected explained residuals: every difference indicates an issue. Require exact totals and complete resolution.

- 2026-12-26: Owner clarified that report calls use current data, original purchase discrepancies require investigation, and bills settled outside the base currency are out of scope. Removed the suggestion of report recalculation and cross-currency bill review. Conflicting confirmed charges remain a separate question.

## Appendix

No PDF or spike was used. Examples are illustrative. Evidence for the current model comes from the linked ledger requirements, schema and prior design.
