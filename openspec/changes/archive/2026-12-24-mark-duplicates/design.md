## Context

The column `duplicate_of`, its place in the trace and the conditions that read it exist since M1; nothing sets it. The
decisions, constraints and rejected alternatives are in `brainstorm.md` (Key Decisions, Outcome). Paths are under
`packages/bank-mcp/src`.

## Goals / Non-Goals

**Goals:** mark and unmark in one stored-or-refused call; at least one of a group is never marked; every list, figure, tag
filter and count follows one condition.

**Non-Goals:** automatic marks, merging, deleting; a change to `duplicate_group`; clearing the flag `possible_duplicates`.

## Decisions

- **Order in `classify`:** revision check; plan answers, tags, tokens, decisions and marks; write answers, tokens (without the transactions that an entry marks), marks, then one trace entry per transaction answered, accepted or marked; tags and decisions; the revision; the counts. A tag filter or token of the call therefore sees the rows as they were before it.
- **Joint result (`planMarks`):** with `next(id)` the mark an entry gives, else the stored one, the call is refused when an entry's `duplicate_of` has a `next` that is not null, or when a transaction without an entry points to one that is marked now. These two cover every chain, because the stored state has none. Ids are looked up with the owner, so a foreign one is `not_found` before that. The transactions that point to others are read once for the whole call.
- **One condition (`filterConditions`):** `marked_duplicate` given: that condition. Not given: marked ones are hidden, unless the query names ids or has `needs_review: true`, whose own condition already leaves out the marked ones without a proposal.
- **Counts:** `OPEN_UNMARKED` serves `transactionCounts`, `NEEDS_REVIEW` and the numbers of `classify`.
- **Shapes:** argument, result and `details` are in Key Decisions of `brainstorm.md` and in the specs. All fields are additive.

## Risks / Trade-offs

- [The owner forgets a marked row] → `marked_duplicate: true` lists them, a proposal brings one back to the review list, and the guide says so.
- [A row that stays keeps `possible_duplicates` after it is settled] → the task keeps the flag as a hint; the guide tells the agent that one with `duplicate_of` is settled.
- [Marking many copies of an imported export] → about 700 entries fit into the request limit of 100 kB; one indexed update and one trace entry each.
- [A mark on the transaction that was answered, keeping an open copy] → allowed, since state and marks are independent; the guide advises to keep the checked one.

## Migration Plan

None: no schema step. An older server reads the column already and would list marked rows again, without counting them. No release is dispatched before the end of M4.

## Open Questions

None.
