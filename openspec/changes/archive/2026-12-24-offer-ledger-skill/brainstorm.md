## Design Summary

The composed server tells every client, when it connects, that it has skills at `line://skills`, and that an agent without the skill
`expense-ledger` offers the owner to install it the first time it uses the ledger. The skill is served as `line://skills/expense-ledger`: a
`SKILL.md` of a few lines that leads to the index and names nothing that can go out of date. The description of `ledger_status` repeats the
offer in one sentence, for clients that do not show instructions. The server stores nothing about it.

Input: task `expense-ledger/m4-agent-skills/7`, https://github.com/raidenyn/line-mcp/issues/232.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 6a37b6b): no scope, criterion, dependency or contract has to change.

- Prerequisite: #231 is closed by the merged PR #238, which reports the index, the Skill check and the helper of the Skill trial as built. "Ready to start when" has no conditions.
- Every starting point is where the task says.
- The spec `agent-skills` says that the index has a row for each other resource under `line://skills/`. The contract Installed skill says that this one is not listed, so that requirement and its test get the exception.

Assumptions, tested in a throwaway clone of 6a37b6b outside the worktree:
- The MCP SDK sends instructions — `ServerOptions.instructions` of the pinned SDK; a real client reads them from the compiled server (`getInstructions`).
- Claude Code gives the instructions to the agent — it offered the install in 4 of 4 first conversations without the skill (claude-opus-5-6, Claude Code of this machine), each time at the end of the answer to the question. Its documentation names a cut at 4096 characters by default.
- The agent installs only after a yes — after a yes it wrote the file, byte for byte the served text, to the `skills` folder of its configuration and said where; after a no it answered two more questions and did not offer again.
- The installed skill is found without a word about skills — "Give me the weekly report" in a new session, 3 of 3: the skill, `line://skills`, `line://skills/period-report`, the guide, one call. One of them ran on the file that the agent had written itself.
- OpenCode loads the skill and reads the resources — OpenCode 2.6.6 with a free model and a temporary home: it loaded the skill from `~/.claude/skills`, read the index and `period-report`, and gave the report. Its documentation names `~/.claude/skills` as a folder it reads, and says that it passes on server instructions.
- `claude -p` can write the file — not into a folder named `.claude`: it refuses, whatever rule allows it, because it cannot show its permission prompt. The configuration folder of the helper has another name, and there a rule for that folder is enough. In an interactive session the owner approves the prompt.

Constraints:
- No new tool, no new dependency, no stored record of the offer, no install script or plugin; the texts of the four skills are other tasks — the task, Out of scope.
- The skill has at most ten lines of body and names no tool, argument or rule of the ledger — the task, Installed skill.
- The contracts Skill resources, Skill check, Skill trial and Tool envelope are consumed as they are — the task.
- The server searches nothing, asks nothing and schedules nothing — the RFC, Server and agent.
- A trial that is not about the offer has the skill installed from the start; only the data of the mock is used, and nothing is written to the configuration of the person — the task, Skill trial.
- `mcp-runtime` names no product — `docs/ARCHITECTURE.md`; so the text comes from `bank-mcp`.
- Existing tests change only where the task replaces their rule — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: a generic `instructions` option of the host, and the texts of the offer in one file of `bank-mcp`.** The composed server passes them on.

Rejected:
- Instructions set by a registration: the SDK takes them only when the server is made.
- The offer in every tool description: only `ledger_status` is named by the task, and more would cost context in each session.
- Offering before the question is answered: the owner would have to decide about a file to get a figure.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- The offer comes at the end of the reply that answers the request. No answer to it counts as a no.
- The instructions do not name a path of a host, only "the folder of your personal skills": the agent knows its own. The README has the paths.
- `expense-ledger` is one more entry of `SKILLS` in `resources.ts`, and its file is `docs/skills/expense-ledger.md`. The Skill check covers it like the others, and a test of its own holds the limits of the contract.
- The README installs into `~/.claude/skills`, which Claude Code and OpenCode both read.
- The trial helper gets the scenario `offer`. In all others the skill is installed from the start, read from the server. The skills bundled with Claude Code are switched off (`disableBundledSkills`); two that stay cannot be.

## Work decisions

Design: inline — the contracts are fixed by the task, and the code exists as a tested prototype.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other, share files, and the prototypes are ready to apply.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task settles the contracts, and texts, tests and trials ran as prototypes before the proposal was written.
- Reversible: holds — texts, an optional argument and tests; no removed or renamed requirement, no migration, and nothing is released before the end of M4.
- No staged review required: holds — no row of the policy asks or stops for the planned work, and no owner instruction asks for a staged review.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The agent answers first and offers the install at the end of that reply; no answer counts as a no.
- The requirement "Index of the skills" gets an exception for the installed skill, as the contract says.
- In a trial the configuration folder is not named `.claude`, because `claude -p` cannot ask for the permission to write there.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Round 1 of that review found 2 low findings in the steps of the trials (one output file for two trials; no next session after the install). Both are fixed.
- Texts, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: low findings left as they are (direct executor): the comment on `writeSignIn` in `tests/support/skill-trial.ts`
  and the sentence of `docs/ARCHITECTURE.md` still say the configuration holds only the sign-in; the smoke check for `line://skills` is also
  met by the address of the skill (`composition.test.ts` checks the index address).

## Open Questions

None.
