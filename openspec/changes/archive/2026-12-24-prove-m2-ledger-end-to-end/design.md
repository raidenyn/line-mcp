## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints. The tests and documents exist
as prototypes that pass against `origin/main` at 6a0ec91 (`prototype/`), and each tested claim fails when its behaviour is broken.

## Goals / Non-Goals

**Goals:**
- Each acceptance criterion of the task has a test or a recorded number.
- A later milestone that changes or removes a part of a contract fails `contracts.test.ts`; a filter field added later fails the combined test until it joins it.

**Non-Goals:**
- A second copy of the edge cases that the earlier tasks test.
- Running the v0.2.0 release in the suite.
- A target for the question rate, or a change of the classification because of it.

## Decisions

- **The expected sums come from the messages.** The scenario has one table with the text, the amount and the expected group of each message, and
  adds the amounts up itself; nothing the server answers is used as an expected value.
- **Nothing is written means no row differs.** The contract test compares every row of every `ledger_` table before and after a refused call.
  The same call without the bad part is then accepted, so the bad part was the reason.
- **Each filter field is shown to work twice**: the filter with all fields finds one transaction, and the same filter with one field changed finds none.
- **Delivery by a control route.** `/__mock/deliver` is beside the other control routes of the mock and is reset with them. The scenario waits
  for the messenger sync that a start runs, because its request is in the route counts.
- **The old release is represented by what it defines and writes**: its database definitions, its template loader (`tests/support/template-store-v0.2.0.ts`),
  a template it saves and a row of its `categories` table.
- **The measurement reads the trace only.** The script starts the built server with LINE at a closed local port and refuses every other
  outgoing request, so nothing of the exports leaves the machine through it.

## Risks / Trade-offs

- [The route counts of the scenario change when a later task adds a fetch] → a comment says where each request comes from.
- [The rate of the exports is not the rate of daily use: the owner sets up merchants once with the whole period in view, so a merchant that
  first appears in a later month is already known] → the record says so and gives the counts, not a forecast.
- [The owner's files do not arrive] → the plan asks once and waits, as the owner chose; only the owner can turn it into a deferral.
- [Texts of bank messages are in this thread's session] → the owner was told; no file, commit, pull request or issue gets them.
