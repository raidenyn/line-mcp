## Context

Design is inline: `brainstorm.md` holds the approach, the decisions and the evidence. The tests below exist as prototypes that pass
against `origin/main` at 1395690, and each one fails when the behaviour it covers is broken.

Constraints that apply here, with their sources, are listed in `brainstorm.md`, Outcome. The ones that shape the design: no product code,
no new dependency, no change to an existing test, and the four contracts are frozen.

## Goals / Non-Goals

**Goals:**
- Each acceptance criterion of the task has a test or a recorded number.
- A later milestone that removes or changes a part of a contract fails `contracts.test.ts`; one that adds a field or a column does not.

**Non-Goals:**
- A time limit for the compare step, or a faster one.
- Running the v0.2.0 release itself.
- A second copy of the edge cases the earlier tasks already test.

## Decisions

- **Each claim is tested at its own boundary** (`brainstorm.md`, Approach): the compiled CLI with the LINE mock and the TCP gate for the
  flow, `createServer` in process for the data root, and an MCP client with the real source port over a fake LINE client for the contracts.
- **How strict the contract lists are.** Exact: members of the port, names of the tools, codes, and actions of the two tools that have
  them. A new action must be sorted into reads, lists or writes, and then the cursor or the write keys are checked for it. At least:
  filter fields, states, and columns, because M2 and M3 extend those.
- **The rollback test names what it compares.** The definitions of v0.2.0 are copied into the test from its tag. Tables with the prefix
  `ledger_` are left out, because v0.2.0 never opens them. The loader is the existing `tests/support/template-store-v0.2.0.ts`.
- **The flow has a fault that a repair fixes.** The first template stops at a comma, so `1,234.50` is stored as `1.00`. The repair revises
  one transaction, and the ids of all four stay the same. The mock already serves these messages.
- **The tests cover existing behaviour, so none fails first.** The plan breaks one line of product code for each test, sees it fail, and
  restores the line.

## Risks / Trade-offs

- [The route counts of the smoke scenario change when a later task adds a fetch] → a comment on the counts says where each request comes from.
- [The measured time depends on the machine] → the record states the chat size, the share of bank messages and the Node version.
- [A displaced session may show as `unavailable` instead of `line_session_expired` until it is checked] → the owner accepted this;
  the RFC says the check is due before the M4 release.
- [At 50,000 messages the compare blocks the event loop for about 0.6 s] → reported in the pull request; no target exists in the RFC.
