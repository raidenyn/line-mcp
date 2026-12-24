## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints, and the task fixes the contracts Skill
resources, Report wording, Skill check and Skill trial. Text, tests and helper exist as a prototype that passes against `origin/main` at
5822dfe (`prototype/`).

## Goals / Non-Goals

**Goals:**
- On a good day the owner reads one list and says yes once.
- Nothing is checked that the owner did not see, and nothing that they decided is lost.

**Non-Goals:**
- To set up the ledger or review old history; `on-board-owner` will use these steps for it.
- To repeat how a merchant is identified or how a figure is worded.

## Decisions

- **The text follows the other skills**: when to use it, the order of work, then a section for each step with its calls. Its sections are Read the list, Show and ask, Merchants first, Store everything at once, Final list, When the owner asks.
- **One example call with every argument** of the write, so that the Skill check reads them all; the text says to leave out what is empty.
- **`identify-merchant` stays as it is.** It already hands the answer back to "another skill".
- **Placeholders of the Skill check**: `correction id`, `copy id`, `new key`, `source id` and `day of the last report`. The first two are ids that the ledger of the check does not have. The tool checks the names and types of all arguments before it answers `not_found`, which the check accepts, so a wrong field is still found.
- **Steps of a scenario** run at SIGUSR2, one after the other, and each prints its name when it is done. SIGUSR1 belongs to the debugger of Node.
- **The scenario `daily-report`** starts with 57 open rows of three days, so more than one page of 50: one that a merchant with two categories leaves open, one in yen and one card bill among them. The correction is made as a bank would cause it: the first template reads `1,234.50` of the fixture only up to the comma, the row is checked, and the repaired template proposes the full amount.

## Risks / Trade-offs

- [The agent shows a shortened list and still sends the token] → the skill forbids it with its reason; the trial compares the shown rows with the list.
- [A long list is a long message] → one line holds all rows of a merchant; a list of months is the work of `on-board-owner`.
- [The full example call is refused as `not_found` in the check, which hides an error of the state] → such errors depend on the ledger and not on the text; names, types and required arguments are checked before.
- [The yes is used after a merchant write without asking again] → only when nothing else changed than what the owner had just answered; every other change makes the agent ask.
- [A step of the trial runs before the agent has answered] → the implementing session sends the signal between two turns, and waits for the printed name.
