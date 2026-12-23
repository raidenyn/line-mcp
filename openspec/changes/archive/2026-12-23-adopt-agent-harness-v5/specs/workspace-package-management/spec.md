## MODIFIED Requirements

### Requirement: Docker images ship a production-only, link-complete tree

Both runtime images MUST contain no broken symlinks under `/app`, MUST NOT
contain development-only packages (TypeScript, Vitest, ESLint, semantic-release) in the shipped `node_modules`, and the standalone `line-mcp` image
MUST NOT contain or link to the `bank-mcp` or `server` packages.

#### Scenario: Composed image layout

- **WHEN** the `server` image is inspected
- **THEN** no symlink under `/app` is dangling
- **AND** `/app/node_modules/.pnpm` contains no `typescript@`, `vitest@`, `eslint@` or `semantic-release@` entries

#### Scenario: Standalone image layout

- **WHEN** the `line-mcp` image is inspected
- **THEN** no symlink under `/app` is dangling
- **AND** no path or symlink target under `/app` refers to `packages/bank-mcp` or `packages/server`

## ADDED Requirements

### Requirement: Scripts and hard rules use pnpm

Repository scripts and hooks that run an installed tool MUST invoke it through
pnpm or the local `node_modules/.bin`, never through a runner that downloads packages. The `AGENTS.md` hard rule
MUST name both `npm publish` and `pnpm publish` as forbidden.

#### Scenario: Publishing stays forbidden for both managers

- **WHEN** a reader checks the `AGENTS.md` hard rules
- **THEN** both `npm publish` and `pnpm publish` are forbidden

## REMOVED Requirements

### Requirement: Hooks and hard rules use pnpm
**Reason**: The lint-on-edit hook, husky and commitlint are gone.
**Migration**: "Scripts and hard rules use pnpm" here, and the capability `commit-policy-checks`.
