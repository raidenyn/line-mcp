## Context

The evidence, the constraints and the alternatives are in `brainstorm.md` (Outcome, Approach and alternatives). Four transitive packages are vulnerable, and OpenSpec 2.1.1 pins two of the paths exactly.

## Goals / Non-Goals

**Goals:**

- Lock only patched versions: `cross-spawn` 7.1.1, `hono` 4.13.26, `tar` 8.0.2 and `minimatch` 11.0.8, or later.
- Keep each override visible, explained and tied to the version it was reviewed for.

**Non-Goals:**

- An upgrade of `@fission-ai/openspec`.
- New major versions of `cross-spawn` or `hono`.
- The auto-dismissed `ws` alert, and the Dependabot configuration of #109.

## Decisions

The decisions are those of `brainstorm.md` (Key Decisions). In terms of files:

- `pnpm-workspace.yaml` holds the overrides, beside `allowBuilds`, with a comment that gives the reason and when to remove them.
- `tests/release/package-manager.test.ts` lists the reviewed selectors, as it does for `allowBuilds`, and compares each dependent with the lockfile. `pnpm-lock.yaml` holds several YAML documents, so the test reads it with `parseAllDocuments`.

## Risks / Trade-offs

- [`skills` 1.12.2 is newer than OpenSpec 2.1.1 was released with] → the commands this repository uses were compared and gave the same output; `verify` runs the strict validation.
- [An OpenSpec upgrade brings `tar` 7 back] → the test fails on the stale selector, so the upgrader reviews the overrides.
- [A runtime package misbehaves in an image] → `pnpm run verify:all` builds and smoke-tests both images.

Rollback is a revert of the pull request.
