## Why

Dependabot reports 24 open alerts on `main` (1 critical, 19 high, 3 medium, 1 low), all on transitive packages in `pnpm-lock.yaml`. `cross-spawn` and `hono` reach the published container images. A plain lockfile refresh does not clear them: the pinned OpenSpec CLI holds `cross-spawn` and, through `skills`, `tar` at vulnerable versions.

## What Changes

- Add two pnpm overrides, limited to `@fission-ai/openspec@2.1.1`: `cross-spawn` `^7.1.1` and `skills` `^1.12.2`, which brings `tar` 8.
- Refresh `cross-spawn` and `hono` in the lockfile inside their current ranges.
- Upgrade `eslint` to `^10.17.0` and `typescript-eslint` to `^8.77.0`, which bring `minimatch` 11.
- Test that each override is reviewed and that its dependent version is still locked.

No package source, tool or API changes. Pull request title: `fix(deps): clear the open Dependabot alerts`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-package-management`: adds a requirement for dependency overrides.

## Impact

- `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, `tests/release/package-manager.test.ts`, `AGENTS.md`.
- Runtime: both container images get newer `cross-spawn` and `hono`, inside their current major versions.
- Development: the lint tools and the packages below the OpenSpec CLI.
