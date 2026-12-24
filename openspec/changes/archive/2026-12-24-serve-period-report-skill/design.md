## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints, and the task fixes the contracts
Skill resources, Skill check, Skill trial and Report wording. Texts, tests and helper exist as a prototype that passes against
`origin/main` at ebfad62 (`prototype/`).

## Goals / Non-Goals

**Goals:**
- An agent that reads the index and one skill answers a period question with one call and copied figures.
- A skill that contradicts the server fails `./verify task-end`, and a new skill needs no change of the check except placeholder values.
- Later skills get a trial by adding a scenario.

**Non-Goals:**
- A check of whether the wording of a skill is good: only a trial shows that.
- A trial in CI.
- A readable time beside `last_caught_up_at`: that would change a tool. The agent converts it, and the trials show it right.

## Decisions

- **Two places name a skill in the product**: the registry `SKILLS` in `resources.ts` (what is registered) and the row in `index.md` (when to use it). The check compares them.
- **What counts as a known name**: tool names, the arguments, fields and fixed values that the tool definitions declare, and every word that a tool guide shows in backticks or in a code block. The prose of descriptions does not count, or nearly every English word would be known.
- **What counts as a name in a skill**: every word in backticks, so a skill puts nothing else into them, and every word with an underscore. The name of a registered skill counts as known.
- **Errors that pass**: `not_found`, `conflict` and `line_session_expired`, because they depend on the ledger and not on the text. All others fail, an answer without a code included.
- **The check runs on the composed registrations in memory**, not over HTTP: `composition.test.ts` already proves the transport.
- **The trial's agent is limited by its command**: only the two resource tools of Claude Code and the tools of the scenario; every other tool of the server is disallowed. The command is built from the list of tools, so a new tool is disallowed too.
- **The trial prepares its data through the tools**, as the smoke tests do, and then closes the gate to LINE. The dates follow the clock, so "the weekly report" always has a finished week with data, an amount without a rate, one that was converted and an internal transfer.

## Risks / Trade-offs

- [An agent does not find the index] → both overviews and the description of the resource name it; key 7 installs a skill that points there.
- [The agent converts the time of the last fetch wrongly] → checked in every trial; when it fails, a readable time in the answer is proposed as a new task.
- [A sign-in is copied into a temporary folder] → mode 0600, without the refresh token, deleted with the folder; the path is given by hand.
- [A trial is stopped while it starts] → the signals are caught before the first folder exists, and take effect when the server is ready; the sign-in is written last.
- [A trial killed with SIGKILL leaves its folder] → it holds mock data and a sign-in that expires within hours; the steps say to look for `skill-trial-*`.
- [Claude Code changes a flag or a file] → only the trial breaks, never CI.
- [`./verify` does not notice a changed Markdown file] → `docs/ARCHITECTURE.md` says to run the test by itself.
