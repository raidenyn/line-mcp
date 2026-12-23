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
