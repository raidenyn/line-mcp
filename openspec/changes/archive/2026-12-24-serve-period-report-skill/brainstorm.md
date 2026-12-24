## Design Summary

The composed server serves two more kinds of text beside its guides: `line://skills`, an index, and `line://skills/period-report`, which
says how to answer the weekly report and any question about a period from `analyze_transactions` without calculating. Both are Markdown
files of `packages/bank-mcp/docs/skills/`, registered like the tool guides. A test, the Skill check, holds every served skill against the
real tools. A helper starts the LINE mock and the compiled server for a real agent, the Skill trial. No tool changes.

Input: task `expense-ledger/m4-agent-skills/6`, https://github.com/raidenyn/line-mcp/issues/231.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at ebfad62): no scope, criterion, dependency or contract has to change.

- Prerequisite: #226 is closed by the merged PR #230; it reports the nine tools as built and the Filter set tested on real data. "Ready to start when" has no conditions.
- Every starting point is where the task says. The count of fifteen also stands in comments of `Dockerfile` and `packages/server/src/registrations.ts`, and `composition.test.ts` counts eighteen texts in "names no removed tool"; all three follow the new rule.

Assumptions, tested in a throwaway clone of ebfad62 outside the worktree:
- Files under `packages/bank-mcp/docs/` reach the image — `Dockerfile` copies the whole `packages/` tree into the `server` target and strips only sources; the `line-mcp` target has no `bank-mcp`.
- A text can be checked against the real tools in-process — `skills.test.ts`: 24 tests pass with the texts as delivered; 21 broken texts each give one problem with the skill and the word; a changed period name and a renamed field in the real text failed it too.
- A messenger tool can be checked without calling LINE — with the validator that the MCP SDK exports, no new dependency.
- `claude -p` reads MCP resources and follows the skill — three sessions with claude-opus-5-6 against the compiled server during an outage: the weekly report, Food by month, the rows behind a figure. The agent read the index, the skill and the guide, then made one tool call per question. Each figure stood in an answer, and each point of Report wording that applied was followed. In an earlier run a session with claude-sonnet-5-6 left out that converted amounts are estimates; the text then got "in one sentence of every report".
- A trip can be answered without a period — the answer has `period: null`; a session with claude-opus-5-6 took the first and the last day from the rows and the timezone from `ledger_status`, and gave no figure per day.
- An agent can state the time of `last_caught_up_at`, which is epoch milliseconds — right in every session that was run.
- A temporary configuration folder isolates the agent — not by itself: from the second session on Claude Code added the plugins of the account to it. The documented settings `syncClaudeAiPlugins` and `syncClaudeAiSkills`, both `false`, stop that; three sessions then had only built-in plugins.
- Vitest cannot be loaded outside its runner — so the helper cannot import `smoke-helpers.ts`; `prepareSeededDataRoot` moves to a file of its own.

Constraints:
- No change of a tool, fourteen tools, no new dependency; the installed skill, other skills and schedules are other tasks — the task, Out of scope.
- The contracts Skill resources, Skill check, Skill trial and Report wording as the task states them; Tool envelope and Filter set are consumed as they are — the task.
- The server searches nothing, asks nothing and schedules nothing — the RFC, Server and agent.
- Only the data of the mock is used in a trial, and nothing is written to the configuration of the person — the task, Skill trial.
- Existing tests are changed only where the task names a rule that it replaces — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- A changed `Dockerfile` needs `pnpm run verify:all` — `AGENTS.md`, Pre-PR gate.

## Approach and alternatives

**Chosen: static files, one registry entry per skill, one test over everything served.** The index is a file like the others, and the test
compares its rows with the registered skills, so neither can be forgotten.

Rejected:
- An index generated from the registry: it would put the sentence "when to use it" into code, apart from the texts.
- A skill check of the files in `bank-mcp`: a skill may show messenger tools and address their guides, which only the composed server has.
- A check that looks only at `invalid_argument`: `internal_error` and an answer without a code are faults of a text too. `not_found` and `conflict` depend on the ledger and are accepted.
- A trial inside vitest: it would run in CI, or need a guard against it.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- The Skill check is `packages/server/src/skills.test.ts`, next to `composition.test.ts`, on the same fixture. Each skill gets an owner, and so a ledger, of its own; a call with `add_source` gets an empty one.
- A placeholder is a whole JSON string, `"<words>"`. Its value comes from the function `placeholders` of the check, which reads the filled ledger, so it can be an id, a token or a number. One without a value fails the check, naming it.
- Every code block of a skill is either `json <tool>`, and then sent, or `text`. Any other one fails the check, so no call goes unchecked.
- A word with an underscore is taken for a name also outside backticks.
- "The weekly report" means the last finished week, `previous_week`; `this_week` when the owner asks for the running one.
- To compare the categories of a running period, the skill makes a second call with the days of `previous_same_span`: the first answer has only the total for them.
- The helper runs as `pnpm run skill-trial <scenario> <sign-in file>` and prints the whole command for the agent, so that every later trial is isolated in the same way. The copy of the sign-in has no refresh token: renewing it would end the sign-in of the person.
- The gate that simulates an outage moves from the smoke test to `tests/support/line-gate.ts`, and `offline-rates.cjs` can lack the rate of one currency.

## Work decisions

Design: inline — the contracts are fixed by the task, and the code exists as a tested prototype.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks are small, build on each other and the prototypes are ready to apply.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task settles the contracts, and texts, check and trial ran as prototypes before the proposal was written.
- Reversible: holds — texts, resources and tests; no removed or renamed requirement, no migration, and nothing is released before the end of M4.
- No staged review required: holds — no row of the policy asks or stops for the planned work, and no owner instruction asks for a staged review.
- Re-check: holds
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- "The weekly report" is the last finished week from Saturday to Friday, unless the owner asks for the running one.
- The Skill check also refuses `internal_error`, a placeholder without a value, and a code block that is neither `json <tool>` nor `text`; it accepts `not_found` and `conflict`.
- The trial copies the sign-in without its refresh token and switches off the sync of the account's plugins and skills, which would break the isolation.
- Texts, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds
- Batched review: 2 rounds, clean
- Round 1 of that review found 5 high findings: a trip answer has no period, three gaps in the Skill check, and a stop during the start of the helper. Round 2 found 4 low ones. All are fixed.
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 4 low; one low finding fixed at verify, two deferred and listed in the pull request text of `handoff.md`, the fourth (the trial record) fixed.
- Head review: round 1 found 0 critical, 0 high, 4 low; all four fixed (the running time bucket in the skill, an indented block under a heading in the Skill check, the place of a comment, the handoff).

## Open Questions

None.
