# agent-rule-delivery Specification

## Purpose

How the repository's written rules reach an agent when they matter, and which commands and edits they stop, on Claude Code and OpenCode.

## Requirements

### Requirement: Rules arrive at their moment
The copied rule engine SHALL deliver the repository's rules on Claude Code and OpenCode: the commit policy before
`git commit` and `gh pr create` or `edit`, the search order before a recursive grep, and the documentation reminder
after `git commit`. `AGENTS.md` MUST hold one generated pointer line per rule.

#### Scenario: Stale pointers
- **WHEN** a rule file changes its pointer and `rule-engine pointers --check` runs
- **THEN** it exits non-zero

### Requirement: Unverified work is not pushed or proposed
`git push` SHALL be denied to an agent until the fast verify level passed for the current tree. `gh pr create` SHALL be
denied until the full level passed on a clean checkout of the current commit.

#### Scenario: Push before verify
- **WHEN** an agent runs `git push` with no current fast pass
- **THEN** the call is denied with the command to run

#### Scenario: Push after verify
- **WHEN** the fast level passed and nothing changed since
- **THEN** `git push` runs

#### Scenario: Pull request before the full level
- **WHEN** an agent runs `gh pr create` with only a fast pass
- **THEN** the call is denied

### Requirement: Protected files cannot be edited
Edit tools SHALL be denied on `packages/line-client/assets/ltsm/`, `.agents/harness/`, `.git/`, `data/`, `.env`,
`.line-auth.json` and `.line-mcp-tokens.json`.

#### Scenario: Edit of an LTSM asset
- **WHEN** an agent edits a file under `packages/line-client/assets/ltsm/`
- **THEN** the call is denied and the rule names the notice to read

### Requirement: Publishing a package is stopped once
The first `npm publish` or `pnpm publish` of a session SHALL be denied with the rule that forbids it.

#### Scenario: Publish attempt
- **WHEN** an agent runs `pnpm publish` for the first time in a session
- **THEN** the call is denied and the text says public npm distribution is not approved

### Requirement: An applied change is finalized
A turn end SHALL be held when the session applied a Superspec change that has an `apply.md` receipt, no `finalize.md`
and no archived copy, unless the verification of that iteration failed. The hold MUST come at most once per change,
iteration and verification state, and its text MUST say how to go on.

#### Scenario: Turn end before finalize
- **WHEN** the session that applied a change has written `apply.md` and ends its turn before `finalize.md` exists
- **THEN** the turn is held and the agent is told to follow the schema's next step

#### Scenario: Finalized change
- **WHEN** `finalize.md` exists or the change is archived
- **THEN** the turn end is not held

### Requirement: Unreviewed heads are not marked ready or merged
The head review gate SHALL deny `gh pr ready` and `gh pr merge` to an agent for a pull request that changes `openspec/changes/`, unless
the orientation section of its description has a `Head review:` line that covers the current head. The gate MUST
exempt `gh pr ready --undo` and `gh pr merge --disable-auto`. Another rule may still deny such a call once to deliver
its text.

#### Scenario: Ready without a head review
- **WHEN** an agent runs `gh pr ready` for a pull request with an OpenSpec change and no `Head review:` line
- **THEN** the call is denied and the text says what is missing

#### Scenario: Pull request without an OpenSpec change
- **WHEN** an agent runs `gh pr ready` for a pull request that changes nothing under `openspec/changes/`
- **THEN** the head review gate allows the call

#### Scenario: Back to draft
- **WHEN** an agent runs `gh pr ready --undo` for a pull request without a `Head review:` line
- **THEN** the head review gate allows the call

### Requirement: A conductor run hands off its phase
A turn end SHALL be held, once per phase, in a checkout whose conductor run mark has an open phase, unless another
session owns the run. In such a run, a subagent call of the main Claude Code agent that is not isolated
in a worktree or remotely MUST be denied unless it sets `run_in_background: false`. A
checkout without a run mark MUST NOT be affected.

#### Scenario: Open phase
- **WHEN** the session that owns the run mark ends its turn while the phase has no hand-off
- **THEN** the turn is held once with the text of the `conductor-run` rule

#### Scenario: Background subagent
- **WHEN** the main agent of a conductor run on Claude Code starts a subagent in the background
- **THEN** the call is denied and the text says to make it in the foreground

#### Scenario: Ordinary session
- **WHEN** a session ends its turn in a checkout without a run mark
- **THEN** the conductor stop does nothing

### Requirement: The Superspec reminder arrives at its steps
The rule engine SHALL deliver the Superspec reminder at the OpenSpec skills its rule lists and after
`openspec instructions` and `git push`. It SHALL deny a `gh pr create` or `gh pr ready` once when the reminder has not
reached that agent context since its last compaction.

#### Scenario: Pull request command without the reminder
- **WHEN** an agent whose context has not had the reminder runs `gh pr ready` twice
- **THEN** the first call is denied with the reminder and the second is not denied by it

### Requirement: One writer at a time
A subagent that may write in the session's checkout SHALL be denied to the main agent while another writing subagent or
a Superspec review of the session still runs, and to a subagent while one that it started itself still runs.

#### Scenario: Second writer
- **WHEN** an agent starts a writing subagent while another one is running
- **THEN** the call is denied
