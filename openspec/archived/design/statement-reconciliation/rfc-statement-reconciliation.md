# RFC: Reconcile the expense ledger against bank statements

| Field | Value |
|---|---|
| Status | Accepted |
| Author | OpenCode |
| Decider | Repository owner |
| Review by | No deadline set |
| Created / Updated | 2026-12-26 / 2026-12-26 |
| Links | Partly supersedes [Expense ledger RFC](../expense-ledger/rfc-expense-ledger.md): Balance amounts, Checked-is-final and Corrections need the owner for statement overrides · [Ledger requirements](../../../specs/expense-ledger/spec.md) |

Reading order: [Summary](#summary) and [What changes](#what-changes) for scope; [Today](#how-it-works-today), [Proposal](#proposal), [Contracts](#contracts), [Milestones](#milestones) and [Risks](#drawbacks-and-risks) for design; [Decisions](#decisions-to-approve) last.

## Summary

The agent reconciles monthly statements, adds missing purchases and updates foreign exchange (FX) settlements. The ledger also accepts cash and standalone accounts. Closure requires exact totals and complete resolution. Structured statements in `bank/bank.db` link to ledger transactions.

## Problem and context

The owner reports missed LINE alerts, especially for small purchases and supplementary cards. Monthly spending can be understated and FX estimates can differ from final baht charges.

## How it works today

The [bank tools](../../../../README.md#expense-ledger) fetch LINE messages, classify transactions and report totals. The [schema](../../../../packages/bank-mcp/src/ledger/schema.ts) requires a source per transaction; messages link to transactions separately. An [account filter](../../../specs/expense-ledger/spec.md#requirement-account-and-card-filters) includes its cards. A whole account can therefore cover more than one statement.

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

The [prior RFC](../expense-ledger/rfc-expense-ledger.md) deferred manual entry. [Duplicate marks](../../../specs/expense-ledger/spec.md#requirement-duplicate-marks) require a second transaction; they cannot explain a solitary LINE alert. [Proposed corrections](../../../specs/expense-ledger/spec.md#requirement-proposed-correction) come from rereading messages. [Checked amounts](../../../specs/expense-ledger/spec.md#requirement-base-amount-follows-the-facts) currently change only through late valuation or accepted corrections.

## Goals and non-goals

- Replaying a statement after interruption adds zero extra purchases, even beyond the [24-hour retry window](../../../specs/expense-ledger/spec.md#requirement-idempotent-writes).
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
| Exceptions | Duplicate and correction decisions | Hide/restore additions (M1); investigate, correct, hide/restore alerts and enforce exact closure (M3) | CHANGED | [Milestones](#milestones) |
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

The agent extracts the PDF and interprets discrepancies. The server compares entries and guards writes. The owner decides disputed matches.

**Routine:** [Refresh LINE](../../../../README.md#expense-ledger) with `ledger_status`. List and classify added IDs even outside the [usual review period](../../../specs/expense-ledger/spec.md#requirement-review-and-totals-filters).

`reconcile_transactions` actions: `preview` reads only; `save` records extraction and coverage; `list` and `get` resume; `compare` checks current data. Missing pages, unavailable totals or failed arithmetic permit drafts only. Never use a balance including prior debt as a purchase subtotal.

`compare` returns matches, one-sided entries, settlement, description and amount differences, ambiguous candidates and prior decisions, with IDs and reasons. Apply eligible actions in batches. Compare again and report unresolved items and differences by currency.

## Contracts

### Entry and scope

**Data model and tool, M1 → M2, M3.** `add_transactions` accepts a batch of account, optional card, purchase date, optional time, description, direction and decimal amount with currency, plus an optional saved entry ID. Store exact minor units. Resolve the account within the authenticated owner's ledger. Origin is `line`, `manual` or `statement`. A link never changes origin. Existing transactions migrate as `line`. Listing exposes origin, links and revision. Additive, provisional through M1.

**Agreed: standalone accounts.** `manage_accounts` supports cash wallets and banks without LINE. “Record THB 350 for lunch from Cash” enters ordinary categorization and reports. Added rows bind directly to a stable account or child card ID, overriding [identifier matching](../../../../packages/bank-mcp/src/ledger/accounts.ts) even with null identifiers. Standalone accounts need no chat or statement; use owner timezone by default and support a review start date.

Each standalone account and its cards share a dedicated `standalone` source with local IDs, timezone and `review_from` for [review](../../../../packages/bank-mcp/src/ledger/filter-sql.ts). Account filters include it; LINE filters and message fetching skip it. Value additions at write time. Include standalone sources in [late valuation](../../../specs/expense-ledger/spec.md#requirement-late-valuation). From M1 statement additions use the linked billed amount as `base_amount`, preserving original currency and amount.

### Statement identity

**Storage (M1).** Add owner-scoped tables to the [existing SQLite ledger](../../../../docs/ARCHITECTURE.md) in `bank/bank.db`. Store statements, versions, entries, matches and decisions separately from spending rows. Commit a purchase and its match atomically. A separate database permits independent retention but complicates atomic writes and coordinated restores; splitting later requires migrating links.

```mermaid
---
title: How a statement entry reaches the original LINE message
---
flowchart LR
  subgraph DB["bank/bank.db"]
    S[Statement] -->|has versions| V[Version]
    V -->|contains| E[Entry]
    E -->|optional| M[Match]
    M -->|transaction_id| T[ledger_transactions]
    L[ledger_messages] -->|transaction_id| T
  end
  K[Legend: green = NEW, plain = existing]
  classDef added fill:#bcf5cf,color:#222
  class S,V,E,M added
```

Each match references one versioned entry and one transaction under the same owner. Reuse an existing LINE or manual transaction; create one only for a genuine omission. The [message link](../../../../packages/bank-mcp/src/ledger/schema.ts) already supplies LINE evidence. Unmatched entries have no match. Only ledger transactions feed spending reports.

**Persistent model, M1 → M2, M3.** Identify cycles by owner, account, statement date, covered cards and available bank reference. Confirm missing cycle boundaries from adjacent statements or the owner, never the earliest purchase. Version immutable entries with IDs, transaction and posting dates, amounts, currencies, descriptions, card sections, page references and balance controls. Preserve identical entries separately; page position is not identity.

Resume the saved version. Overlapping coverage requires owner review. Links are one-to-one; retrying an addition returns its linked ID. Additive, provisional through M1.

From M1, `reconcile_transactions.link` and owner-directed `unlink` manage matches. Unlink atomically removes only that link's overrides, restoring underlying purchase time and valuation, preserving the transaction and reopening the entry and cycle. Remember rejected pairings to prevent automatic relinking. Retry against a superseded link returns a conflict.

On statement-created rows, the initial purchase time and billed amount are underlying facts. Unlinking or reverting later overrides preserves them. To exclude an erroneous addition from totals, hide it.

M1 supports owner-reviewed replacement. Keep the prior version active until changed or dropped links are resolved; switch atomically without deleting purchases. From M2 automatically accept verified newer versions of the same cycle differing only in FX settlements and corresponding totals. A purchase satisfies one active posting across cycles. A later bill's informational restatement references it without changing earlier totals; a separately posted adjustment is a distinct entry.

**Agreed: exact closure.** For `draft → open → reconciled`, the server rechecks coverage, resolutions and arithmetic at close. Every entry and in-scope ledger transaction must be resolved, with no pending investigation. Extracted and reconciled ledger totals must each equal the bank totals in billed minor units. No tolerance, explanatory override or offsetting unresolved errors. Without a verifiable total the statement stays open. Changed coverage, linked facts, restored alerts or new candidates reopen affected cycles; category edits alone do not.

**Agreed: structured retention.** Keep structured records indefinitely without sending PDFs to the server.

`reconcile_transactions.delete` requires owner confirmation. Remove versions, entries, decisions and links. Unlike unlinking, deletion retains overrides as reversible transaction adjustments alongside origins and history. Totals stay unchanged. Warn that replay protection is lost and backups may remain. Compare reimports against surviving purchases.

### Comparison and writes

**Agreed: statement currency.** Before saving or reconciling, compare the statement's billing currency with the ledger base currency. On mismatch, report both currencies and stop without writes. Converting the whole bill cannot establish an exact bank-confirmed base amount. A USD purchase billed in THB qualifies for a THB ledger; a USD bill does not.

For each card section verify **opening balance + debits − credits = closing balance** using extracted entries, then linked ledger facts. Check combined balances too. Include payments, fees, refunds and reversals even when [excluded from spending](../../../specs/expense-ledger/spec.md#requirement-review-and-totals-filters). Never import balances or subtotals. Preserve section context across pages. See [sample checks](#appendix).

Missing LINE alerts are routine, especially for small purchases and supplementary cards. Automatically add clearly absent postings, including credits and explicit fees, and run normal categorization. For FX, compare original amounts for identity and billed amounts for totals.

Record confirmed points redemptions as separate income, preserving the original expense. A repayment on the paying account is evidence for an internal transfer, never the receiving card's own posting. Confirm an unregistered card once before importing its section. An authorization hold alone cannot establish a settled match.

Scope covers specified accounts/cards by posting date, provisionally purchase date when missing, plus linked rows and prior deferrals. Include unassigned LINE transactions from the same source in the comparison window. They block affected additions and closure until linked by the owner, assigned and reassessed, or confirmed elsewhere. Uncertain cutoffs require review. Resolve alerts by linking, confirmed duplicate, owner hiding or confirming another cycle. Owner-confirmed deferral keeps purchases visible and requires comparison on the next covered bill, reopening it if closed. Never defer a statement entry.

An owner link or explicit assignment binds an unassigned LINE row directly to the same-source account or card, as for additions. Unlink removes only link-derived assignments.

[Failed reads](../../../specs/expense-ledger/spec.md#requirement-failed-template-reads), deferred reads and plausible unparsed alerts block affected additions pending retry or review.

**Protocol, M1 → M2, M3.** Search around each printed transaction date even outside the cycle, including unassigned, manual, hidden, duplicate and linked rows. Add only when no plausible candidate exists. Never pair by order. Require mutual uniqueness on account/card, direction, original currency and amount with compatible merchant and timing. Ask about ambiguity or substantive description differences.

**Agreed: delayed alerts.** Allow small delays across midnight. Use the statement purchase timestamp when supplied, retaining original LINE evidence. If only a purchase date is printed, correct the date without inventing a time. Never substitute posting time. Preserve existing categorization on a reliable match even if merchant spelling or formatting differs slightly.

Writes require a retry key and current comparison token for statement actions. Recheck scope and affected revisions atomically, including new LINE arrivals. A stale batch changes nothing; compare again. Keep durable links beyond retry expiry. A late alert triggers review against the linked purchase; show potential double counting until the owner resolves it. Additive, provisional through M1.

**Agreed: investigate original amounts.** Only a difference in the original transaction amount triggers an amount investigation. Stop changes to that pair, show the original LINE message and statement record, and ask what to do. Missing or incomparable currencies require match clarification. Highlight LINE-only alerts and offer manual investigation or reversible soft deletion.

In M3, `reconcile_transactions` supports `investigate` and `resolve`. Persist `under_investigation` independently of category, with transaction ID, optional entry ID, reason and evidence references. Expose it in `list_transactions` and resumed comparisons. Keep the transaction visible and counted as before. Owner-directed resolution records the outcome; hiding excludes the charge and restoration reopens review. A note alone cannot clear a difference.

### Adjustments

**Tool and valuation, M1 → M2, M3.** `adjust_transactions` takes ID, expected revision, operation, reason and evidence. Log actor and before/after values. M1 supports `hide`/`restore` for additions and `revert` for retained overrides; M2 adds `set_settlement` and its reversal; M3 extends visibility controls to LINE and adds `correct`. Hidden rows remain searchable outside normal lists, review and totals. Expose status filters and optional history. Additive, provisional through M2.

Store statement purchase time and settlement separately from [LINE facts](../../../../packages/bank-mcp/src/ledger/corrections.ts). Rereads compare against LINE evidence. Neither refresh nor accepted LINE corrections overwrite overrides; incompatible new evidence reopens review. If LINE shows only baht, M2 requires owner confirmation before atomically adopting the statement's original foreign amount, currency and settlement. Revert restores underlying values together.

**Agreed: settlement updates.** For the same USD 100 purchase, automatically replace THB 3,485 with THB 3,495 on the bill holding the active posting or its newer version, even on checked rows. USD 100 versus USD 101 requires investigation. Preserve category and history. Reject stale replays; clarify uncertain version order. [Reports](../../../../packages/bank-mcp/src/ledger/ledger-store.ts) sum current `base_amount` values on demand.

### Left to implementation

Tool schemas, storage indexes, candidate date windows tested on examples, paging limits, wording and extraction instructions belong to milestone specifications.

## Alternatives

| Criterion | Agent-led with server checks | Server-led import | Ad hoc comparison |
|---|---|---|---|
| New document layout | Agent interprets | Agent maps to fixed inputs | Owner interprets |
| Repeatability | Saved inputs and deterministic checks | Centralized matching decisions | Depends on notes |
| Exceptions | Owner and agent | Bank-specific rules plus review | Owner |

Server rules standardize matching across clients. Agent review handles unfamiliar entries while the server checks arithmetic.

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

**Cost:** storage grows with revisions. The owner reviews exceptions.

## Milestones

Sequential; each extends the [expense ledger](../../../specs/expense-ledger/spec.md). Sizes are planning estimates based on the tool, persistence and workflow boundaries.

| Milestone | Outcome | Produces | Consumes | Depends on | Estimated PRs |
|---|---|---|---|---|---|
| M1 | Record, categorize and undo additions; compare, replace and resume bills | Entry and scope, Statement identity, Comparison and writes, Adjustments | Existing ledger | None | 5–6 |
| M2 | Settle an FX purchase, see revised totals and undo it | FX workflow | M1 contracts | M1 | 3–4 |
| M3 | Investigate discrepancies, hide or restore alerts, close only balanced bills and reopen on changes | Final exception workflow | M1 contracts, Adjustments | M2 | 3–5 |

## Decisions to approve

| Decision | In one sentence | Needs your call? | Status | Reason | Argued in |
|---|---|---|---|---|---|
| Entry and scope | Include standalone accounts from M1 | Yes | Agreed | No rationale given | [Scope](#entry-and-scope) |
| Statement identity | Keep structured records indefinitely; map entries to transactions in `bank.db` | Yes | Agreed | Atomic writes | [Identity](#statement-identity) |
| Comparison and writes | Allow delayed alerts, investigate amount conflicts and require exact closure | Yes | Agreed | Banks delay or skip alerts; a residual signals an issue | [Comparison](#comparison-and-writes) |
| Adjustments | Apply newer settlements automatically when original amounts match | Yes | Agreed | Bank exchange rates can drift | [Adjustments](#adjustments) |
| Statement currency | Reject bills outside the base currency | Yes | Agreed | No comparable settlement total | [Comparison](#comparison-and-writes) |
| Direction | Agent-led, persistent, automatic clear additions, timestamps and FX | Yes | Agreed | Alerts can be late or absent | [Proposal](#proposal) |
| Classification | Reuse normal owner review | Routine | Per request | Existing tool guide | [Proposal](#proposal) |

## Open questions

The [sample comparison](#appendix) answers both feasibility questions for these bills. No population frequency is assumed. No blocking questions remain.

## Decision outcome

Accepted 2026-12-26 by the repository owner, who requested merge after Fable review and then RFC breakdown.

## Review log

- 2026-12-26: Owner selected automatic additions and clear FX settlements, with other discrepancies discussed. Chose agent-led reconciliation and confirmed persistent statement records. No separate rationale supplied. Draft separates read-only preview from explicit saving and proposes four contract choices.
- 2026-12-26: Independent review raised replacement, subtotal, cutoff, ingestion, settlement and closure questions. Added proposed safeguards under Statement identity, Comparison and writes, and Adjustments. These remain subject to owner review.

- 2026-12-26: Owner chose B over limiting entry to LINE-backed accounts. Added standalone creation, reporting and reconciliation to M1. No separate rationale given.

- 2026-12-26: Owner chose A for retention. Keep structured records indefinitely without PDFs. Included the proposed owner deletion action preserving transactions and adjustment history. No separate rationale given.

- 2026-12-26: Owner refined matching because banks delay or omit alerts. Preserve categories across minor merchant variations, prefer statement purchase timestamps, show both records before non-FX corrections and support investigation or reversible hiding. Owner rejected explained residuals: every difference indicates an issue. Require exact totals and complete resolution.

- 2026-12-26: Owner clarified that report calls use current data, original purchase discrepancies require investigation, and bills settled outside the base currency are out of scope. Removed the suggestion of report recalculation and cross-currency bill review. Conflicting confirmed charges remain a separate question.

- 2026-12-26: Owner rejected investigating changed bank-confirmed settlements because exchange rates can drift. Only differing original amounts trigger amount investigation. Updated settlement and version replacement rules accordingly.

- Fable review 1: clarified LINE overrides, cutoff deferrals, M1 undo and replacement, same-cycle FX revisions, direct account references and owner-confirmed FX enrichment. Deferral is proposed to avoid hiding legitimate purchases.

- Fable review 2: specified a dedicated standalone source to preserve review settings, reversible M1 links to correct mismatches, and the active bill as settlement authority.

- Fable review 3: included unassigned LINE alerts to prevent duplicates, kept standalone late valuation, specified billed values on M1 additions and distinguished deletion from unlinking.

- Fable review 4: no material blockers at `bdbae3f`. Clarified that statement-created rows retain their original facts and that owners can bind unassigned alerts directly. Review stopped after four rounds.

- Owner requested explicit storage and mapping. Proposed same-database matching for atomicity. Field availability and discrepancy counts need paired examples; no sample was found in the checkout.

- Owner supplied two statements. Verified available fields, section balances and combined totals. Updated cycle identity, matching and arithmetic for date-only entries, late postings and opening balances. No paired LINE data was supplied.

- Owner confirmed the delayed credit was a points redemption and can count as income. Compared both statements with read-only LINE and ledger data supplied by Hermes. Added guidance for redemptions, transfers, holds and previously unseen cards.

- 2026-12-26: Fable cleared the sample-informed revision. Carry refund classification and missing-year handling into M1. Owner authorized merge after review. Archived alongside the earlier ledger RFC.

## Appendix

**Statement check (December 2026).** Can an agent extract both layouts and reproduce printed balances? Stop after checking all sections and overall totals. Local PyMuPDF extraction grouped text by position and summed signed decimal amounts. Both owner-supplied PDFs provided selectable text, masked card references, transaction and posting dates without times, descriptions, original FX amounts and currencies, and baht charges. Dates on entries omitted the year. One format used a leading minus encoded as a soft hyphen; the other used a trailing credit marker. Both balanced exactly, including the multi-card statement with sections spanning pages. One credit posted more than a month after its transaction date.

**Alert coverage and FX (same samples).** Compared statement postings by card, direction, original amount, currency, merchant and transaction date against Hermes's read-only ledger and LINE text results. Checked neighboring days and investigated unmatched primary-card postings. One bill had candidates for every posting. The other had gaps on the registered card and no alerts for an entire second card. Two likely matches crossed a date boundary. Every matched purchase with an available conversion estimate settled above that estimate; another lacked a rate. A points redemption and the original spend are distinct. A payment visible on the paying side lacked a corresponding card alert.

These are sample observations, not proof of missing bank notifications. Previous cutoff evidence was incomplete. No unmatched alert was removed. Use synthetic fixtures for regression tests. Private documents, counts, amounts, extracted rows and sample-specific checks stay outside the repository.
