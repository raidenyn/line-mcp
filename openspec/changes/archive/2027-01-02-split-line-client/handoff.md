# Handoff — split-line-client

## Change

- Change id: `split-line-client`
- Change folder: `openspec/changes/split-line-client/`

## State

- Current task: none — change complete
- Branch: `refactor/307-split-the-line-client-without-changing-i`
- Tasks: `5` of `5` complete

## Verified

Against the state before the split (`52ea2d7`):

- Test cases: 202 before and 202 after, the sorted lists of names are equal; 277 `expect(` calls before and after.
- `dist/index.d.ts`: same exported names. The differences are the modules it names (`./client`, `./errors`, `./types`) and one comment (`see session.ts`).
- `LineClient` in `dist/client.d.ts`: same public members and signatures. The emitted constructor writes `onTokenRefreshed?: (…) => …` where it wrote `((…) => …) | undefined`, because the parameter is no longer a property; the type is the same.
- `pnpm run complexity packages/line-client/src`: the highest source function outside `signer.ts` scores 14 (`walkHistory`, `waitForQrScan`, `send`), the highest test function 15.
- `biome.json`: the entries of `client.ts` and `client.test.ts` are removed, nothing added.
- `pnpm exec vitest run tests/artifacts/line-client-pack.test.ts`: 7 passed.
- `git diff --name-only origin/main...HEAD` lists no file of `line-client-sqlite`, `line-mcp`, `bank-mcp`, `server`, `tests/smoke` or `signer.ts`.

## Remaining

- The pull request, its head review and the merge. Review, verify and finalize are done.

## Risks

- None known beyond those in `design.md`.
