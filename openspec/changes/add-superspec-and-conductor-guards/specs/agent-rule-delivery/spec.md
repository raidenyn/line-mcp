## ADDED Requirements

### Requirement: An applied change is finalized
A turn end SHALL be held when the session applied a Superspec change, every task of it is ticked and it has no
`finalize.md`. The text MUST say how to go on.

#### Scenario: Turn end before finalize
- **WHEN** an agent ticks the last task of a change and ends its turn before `finalize.md` exists
- **THEN** the turn is held and the agent is told to follow the schema's next step

### Requirement: Unreviewed heads are not marked ready or merged
`gh pr ready` and `gh pr merge` SHALL be denied to an agent for a pull request that changes `openspec/changes/`, unless
the orientation section of its description has a `Head review:` line that covers the current head.

#### Scenario: Ready without a head review
- **WHEN** an agent runs `gh pr ready` for a pull request with an OpenSpec change and no `Head review:` line
- **THEN** the call is denied and the text says what is missing

#### Scenario: Pull request without an OpenSpec change
- **WHEN** an agent runs `gh pr ready` for a pull request that changes nothing under `openspec/changes/`
- **THEN** the call is allowed

### Requirement: A conductor run hands off its phase
A turn end SHALL be held, once per phase, in a checkout whose conductor run mark has an open phase. A checkout without a
run mark MUST NOT be held.

#### Scenario: Open phase
- **WHEN** the session that owns the run mark ends its turn while the phase has no hand-off
- **THEN** the turn is held once with the text of the `conductor-run` rule

#### Scenario: Ordinary session
- **WHEN** a session ends its turn in a checkout without a run mark
- **THEN** the conductor stop does nothing
