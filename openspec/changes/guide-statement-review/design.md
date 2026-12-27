## Context

`packages/bank-mcp/docs/skills/save-statement.md` is served at `line://skills/save-statement`. `packages/server/src/skills.test.ts` holds each skill against the real tools: names, addresses and every call. The decisions, the evidence and the constraints are in `brainstorm.md`.

## Goals / Non-Goals

**Goals:** the four parts of the Design Summary in `brainstorm.md`, each proved by a test named "agent procedure scenario 1" to "4" in `packages/server/src/skills.test.ts`.

**Non-Goals:** a new skill, tool, argument, stored value or trial scenario; settlement, investigation and closure.

## Decisions

The approach, its alternatives and the calls on open points are in `brainstorm.md`, sections Approach and alternatives and Key Decisions. What an implementer needs beside them:

- **Order of the skill.** Existing sections and their calls stay in their order. New: "Days without a year" under "Take the entries", "Settle the added payments" under "Add what is missing" (with the call of `classify_transactions` and the second `compare`), then "Credits of the bill", "Report what is left", and "Unlink, hide or delete" before "Delete".
- **Tests prove behaviour where the server has one.** The table of years is sent as a bill and must preview without a problem or a warning. The calls of the review run in the order of the text and end with linked entries. The refund call is followed by the totals of each month and of both. Only what is pure advice is checked by words, with short patterns.
- **Placeholders.** The new calls use placeholders that `placeholders()` of the test file has already: `<added transaction id>`, `<category>`, `<purchase id>`, `<purchase revision>`, `<refund id>`, `<refund revision>`, `<reason>`, `<evidence>`, `<new key>`.
- **Constraints that apply:** those listed under Outcome in `brainstorm.md`.

## Risks / Trade-offs

- [The skill gets longer, and an agent may skip parts] → each part has a heading, and "Order of work" links it.
- [An agent works out a wrong year] → `posting_outside_period` warns, the owner sees the years with the preview, and an open bill can be replaced.
- [Installed copies of `expense-ledger` keep the old description] → they still lead to the index; only the new trigger words are missing.

## Migration Plan

None: texts only. A rollback serves the old texts.

## Open Questions

None.
