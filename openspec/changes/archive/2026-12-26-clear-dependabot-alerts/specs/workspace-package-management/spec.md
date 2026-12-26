## ADDED Requirements

### Requirement: Dependency overrides are scoped and reviewed

Every entry of `overrides` in `pnpm-workspace.yaml` MUST name the dependent and
its exact version in its selector (`<dependent>@<version>><dependency>`), so that
it stops applying when the dependent is upgraded. A comment beside the entries
MUST give the reason and say when to remove them. The release tests MUST list
the reviewed selectors and MUST fail when the lockfile no longer holds the
dependent version that a selector names.

#### Scenario: OpenSpec pulls in patched packages

- **WHEN** `pnpm install --frozen-lockfile` completes in a fresh checkout
- **THEN** `@fission-ai/openspec` 2.1.1 resolves `cross-spawn` 7.1.1 or later and `skills` 1.12.2 or later
- **AND** `pnpm exec openspec validate --all --strict` passes

#### Scenario: Unreviewed override is rejected

- **WHEN** an entry is added to `overrides` and the reviewed list in the release tests does not name it
- **THEN** the package manager release test fails

#### Scenario: Stale override is reported

- **WHEN** the dependent is upgraded, so that the lockfile no longer holds the version a selector names
- **THEN** the package manager release test fails and names that selector
