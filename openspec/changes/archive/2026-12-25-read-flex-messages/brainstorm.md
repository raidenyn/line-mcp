## Design Summary

A bank notice that LINE sends as a flex message gets a text when it is read: `[<ALT_TEXT>]`, as a LINE chat export writes it,
and on a second line `รายการ <value>` when the card names the merchant. The ledger's source port and `sample_messages` use
this text. An imported copy of a card that LINE served is left out one for one, and the ledger's record moves from the imported
copy to the card. The LINE cache and every stored schema stay as they are.

Input: https://github.com/raidenyn/line-mcp/issues/243 and the instruction of the thread that started this one.

## Outcome

Outcome: ready
Authority: the owner approved the behavior in the issue on 2026-12-25, as the starting thread reports: read the short text and
the `รายการ` line of the card, and keep a payment that is in both the export and LINE once, with the merchant. The open choices
are left to this change.

Assumptions:
- The cache keeps all that is needed — `mapRawMessages` keeps `contentType` and `contentMetadata`, and the cache stores the whole message as JSON.
- An export writes a card as `[<ALT_TEXT>]` in the same minute — 31 of 31 cards on the real account, as the issue says.
- `apply_preset` replaces saved templates of the same name — `withTemplate` in `packages/bank-mcp/src/tools/manage-templates.ts`.
- A template change reads every recorded message again — spec, Reading again after a template change.

Constraints:
- `SourceMessage` keeps its shape; the tool envelope and the six error codes stay — RFC, Contracts.
- The previous release must open the data root — `packages/server/src/ledger-rollback.test.ts`.
- Nothing under `ledger/` may reach `@raidenyn/line-client`, types included — `tests/architecture/import-boundaries.test.ts`.
- The id-change rule stays: a record is carried over only when exactly one imported copy is gone and one fetched message is new; otherwise all are kept and flagged — RFC, Duplicate-after-restore (agreed by the owner) and Appendix B; existing tests state it.
- No new dependency; made-up data only — the issue.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Cognitive complexity of at most 15 — `AGENTS.md`, Code style.

## Approach and alternatives

**Chosen: derive the text and leave out the imported copy when messages are read.** It works for messages already in the cache,
in either order of import and fetch, and deletes nothing.

Rejected:
- Matching in the cache's `reconciliationKey`: it only acts when a message is written, so a cache that already holds both copies needs a migration that deletes rows; `get_messages` would also lose the readable imported line.
- Storing a derived `text` in the cache: messages already stored would need a rewrite.

## Key Decisions

- The text is `[<ALT_TEXT>]`, then `\nรายการ <value>`. A pattern for an export reads the first line unchanged; the second is optional.
- The merchant is the text node after the node `รายการ`, in document order. When the next node is one of the other labels (`จากบัญชี`, `เข้าบัญชี`, `วันที่/เวลา`, `ยอดเงินที่ใช้ได้`), there is none.
- One imported copy is left out per card with the same text in the same minute. Two equal payments of one minute stay two.
- The ledger compares a notice without its merchant line. The id-change rule itself does not change.
- So one case stays open: two notices with exactly equal text in one minute, ingested from an export **before** LINE serves the cards, are kept and flagged as possible duplicates. This falls short of the issue's criterion for a payment that is in both. It needs two payments of the same amount, account and minute whose notices show no balance (one of 461 had none), because a balance makes the texts differ. Merging them would change the owner's agreed rule, so it is left to the owner and named in the pull request.
- A checked transaction keeps its facts; the merchant of the card comes as a proposed correction, by the existing rule.
- `get_messages` and the cache do not change.

## Work decisions

Design: inline — the places in the code exist and the rules are in Key Decisions.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — a few small functions that build on each other.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the issue settles the behavior and each function is small.
- Reversible: holds — nothing stored is deleted or migrated, and no requirement is removed or renamed.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for it.

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Batched review: one round, whose findings are fixed as below. No second round: the fix removed the rule in question, and the head review covers the result.
- The text form and the place where it is derived, as in Key Decisions.
- Equal notices of one minute that the ledger already has from an export are kept and flagged, not merged: the RFC's agreed rule stays, and the owner decides whether it should change.
- Batched review, round 1: one high finding (the first draft merged equal notices one for one in the ledger, against "Possible duplicates") and three low (the labels were not named, the departure from the RFC was not recorded, no test of a template write). The merge was dropped, the labels are named and the test is planned.
- Whole-branch review by a separate agent before the pull request: no critical or high finding, four low ones, all fixed: a card node with an empty list of spans, the refresh cost in `docs/ARCHITECTURE.md`, the Verify command of task 1.3, and the condition of the scenario "Data root with both copies".
- Head review of a64d912: no critical or high finding, two low ones, both fixed: `messages_found` and `read` count flex messages too in the main spec, and a notice without a balance also needs the preset applied again.

## Open Questions

None.
