## Design Summary

A bank can issue a bill again only because foreign purchases were converted at another rate. The bill is staged as today. The review of the staged version then says, under `automatic`, whether it can be put in force without the owner, and if not, every reason. When it can, one call `activate` with `automatic: true` and `order_basis` puts it in force, keeps every link and settles each purchase whose billed amount changed at the new amount, in one write.

The server decides what an automatic switch is, not the agent: it compares both versions itself, looks at what the links rest on, and checks all of it again inside the write. The one thing it cannot know is which bill is newer. The agent says how that is known (`printed` or `owner`), and the ledger keeps it with the history.

The review by the owner, its decisions and its answer do not change.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m2/7` (issue #283) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- `statement-reconciliation/m2/5` and `m2/6` are merged and the last schema step is 21 — PR #284 and #285, commit acb7fce, `packages/bank-mcp/src/ledger/schema.ts`; issues #281 and #282 are closed.
- The number of the version in force only rises: a staged version always gets `MAX(version) + 1`, and only a staged version, or the next version of a draft, is put in force — read in `statement-store.ts` (`writeStaged`, `putInForce`, `store`). So a version above the one in force was never in force.
- A version and its entries never change, so whether two versions say the same can be worked out when it is asked, also for versions stored before the upgrade — `statement-store.ts`, `content`.
- An open statement has exact arithmetic: every balance is there, and each closing balance is the opening one plus its posted entries — `checkStatement` and `stateOf` in `statements.ts`.
- A comparison names the messages and days that block a settlement only while the row is not at the billed amount: a settled row has no action — `settlementOffer` in `statement-comparison.ts`. The check of a changed linked entry needs its own way in.
- A kept link keeps what it replaced and its remembered reversal, so an unlink after the switch gives back what was there before the first link — `Switch.keep` in `statement-replacement.ts`.
- SQLite adds `INTEGER NOT NULL DEFAULT 0 CHECK (… IN (0, 1))` and a nullable `TEXT` column to tables with rows — tried in a scratch script with better-sqlite3 of this repository.
- An older build ignores additive columns — `applySchemaSteps` and the round trips in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints: `AGENTS.md` (Hard rules, Code style, Workflow), `.agents/hooked-rules/`, and the task's Design constraints: isolate owners; no PDF, full card number, credential or merchant text in logs; a copy before a migration; `BANK_RECONCILIATION_WRITES=off` refuses new writes while reads go on; no new dependency; synthetic data in tests; existing tests are not changed to pass, but for the lists that a new step or argument extends and the one behaviour that the task changes (see Decided without you).

## Approach and alternatives

**Chosen: a second, looser pairing of the entries beside the one of the review.** The review pairs entries that say exactly the same. The automatic check pairs them again, with the billed amount left out for posted entries, purchases and refunds alike, that print an original in another currency, and accepts only when this pairing is complete and both totals follow. The existing switch then runs with this pairing and no decisions, and settles the changed links.

**Loosening the pairing of the review itself.** One pairing, but the review by the owner would then keep links to entries that changed, which M1 promises to ask about. Rejected.

**Letting the agent send a move for every changed link, with a flag.** No new comparison in the server, but the agent would decide what a safe change is, and the owner's `relink` history would be written by an agent. Rejected.

For **which versions were in force**:

- **Chosen: a mark on the versions that were taken away.** A version below the one in force without the mark was in force, or is from before the upgrade and counts as such.
- **A mark on the versions that were in force.** An older build that runs in between would put a version in force without the mark, and its replay would be accepted. Rejected: an unknown must fall on the owner's side.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**Comparing two versions**
- Equal must be: statement date, bank reference, currency, period, `period_basis`, the cards (`statement_changed`), and every opening balance (`totals_changed`). A bill with a new date or reference goes to the owner.
- A closing balance that does not follow from the changed entries is `totals_changed` too. In an open version with equal opening balances that cannot happen, since its arithmetic is exact, so such a bill is also a `draft`: the review names both, and the confirming call answers `blocked`.
- Entries that say the same but for the billed amount are told apart only when that is needed: when the old and new billed amounts are the same, each as many times, they are paired by amount and nothing changed; when every new amount is the same, any pairing gives the same result; else they are `entries_alike`.
- A changed entry without a link is named nowhere and changes no payment.
- When only page numbers, the page count or the order differ, the switch is allowed and settles nothing.

**Reasons**
- `blocked_by` is a flat list of codes, each once, in a fixed order: `draft`, `overlap`, `statement_changed`, `entries_changed`, `totals_changed`, `entries_alike`, `stale_replay`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`, `near_cutoff`, `evidence_changed`, `correction_pending`, `hidden`, `marked_duplicate`, `settlement_reversed`, `original_differs`. Codes that a comparison has already mean the same here.
- All reasons that can be worked out are named together, also those of the links when the entries differ too.
- An owner's reversal stands only for a changed linked entry. An unchanged one stays unsettled and is kept.

**Which versions were in force**
- A replay is recognised by what the bill says without pages; `period_basis`, which is not on the bill, is left out, which refuses more.
- Only versions below the one in force are asked, never the one in force itself, so a bill with other page numbers alone is no replay. When such a bill comes a second time, the first version says the same too, and it goes to the owner: the rule of the task is kept as it is written.
- A saved draft counts as having been in force.

**The switch**
- Every changed linked entry is settled, also when its row shows the new amount by chance: the value then rests on the bill. Its history gets one `set_settlement` by `agent` with the new entry; the evidence of the link stays. An adopted original stays adopted.
- Links whose entry did not change get neither history nor revision, as in every switch.
- An automatic call is refused by the first that holds: `writes_disabled`, another revision, `nothing_staged`, `blocked` for a staged draft, `statement_exists`, `stale_token`, then `conflict` with `details.reason: "not_automatic"` and `details.blocked_by`. `not_in_review`, `undecided`, `overlap_unreviewed` and the refusals of moves are of the owner's call only: an unreviewed overlap is a reason of `not_automatic`.

**`order_basis`**
- It is a field of the history entry of each settled transaction and of the answer. A switch that settles nothing has it in its stored answer only: a statement has no history of its own, and none is added.

**Arguments and answer**
- `automatic` is `true` or absent. `automatic: false` is `invalid_argument`, so that no call means something else than it says.
- `activate` with `automatic: true` answers `order_basis` and `settled`, one item for each settled payment with its old and new amount. The answer of the owner's `activate` stays as it is.

**Guard**
- With the guard off the review of a staged version is read, as the task asks; until now it was refused like the switch.

## Work decisions

Design: detailed — the pairing, the reasons with their order, and what counts as in force are contracts that M3 and the skill build on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks share `statement-replacement.ts` and `statement-store.ts` and build on each other's interfaces, so no split has write scopes of its own.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for the planning reviews (the conductor's instruction names 5, which is also the default).
- Proposal review: round 2 of 5 ended clean. Round 1 found that an automatic call would have been refused for missing decisions; it is fixed, with the low findings of both rounds.
- Design review: round 1 of 5 ended clean; its two low findings (what shows that a bill is newer, the texts of the tool) are fixed.
- Specs review: round 3 of 5 ended clean. Round 1 found a reason that was said to stand alone and cannot, round 2 a requirement over the length that the validation allows; both are fixed, with the low findings.
- Tasks review: round 2 of 5 ended clean. Round 1 found that no task proved, for every reason, that the automatic call changes nothing and your own way still works; it is fixed, with two low findings.
- Plan review: round 2 of 5 ended clean. Round 1 found four test set-ups that could not have given the results they named, among them states that a fetch takes away; they are fixed, with the low findings of both rounds.
- With the writes turned off, looking at a staged bill works again; only putting it in force is refused. The specification and three tests said that both are refused; the task asks for the opposite, so they change.
- A reissued bill with another date or reference number is not accepted automatically, also when only exchange rates changed. You are asked as before.
- When a newer bill changes no payment, how its order was known is kept only in the stored answer of that call, not in a history.
- Reviewer: claude-opus-5-6 (medium effort) for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: round 1 ended with 0 critical, 0 high and 4 low findings; all four are fixed (one could have let an agent ask about every link of a bill that only had to wait), and round 2 ended clean.
- Head review: its round 1 found three low errors in documents (the architecture note on the mark of a discarded version stated the rule backwards, the order of the refusals in the guide, the purpose of the ledger specification); all are fixed.

## Open Questions

None.
