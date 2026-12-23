# Verification Report

**Change**: `adopt-agent-harness-v5`
**Verified at**: `2026-12-23`, commit `836abbe`

## Result

- `openspec validate --all --strict`: every item valid. Tasks: 9 of 9. Delta specs: synced at archive.
- `./verify task-end` on a clean checkout: passed, with `NODE_OPTIONS=--dns-result-order=ipv4first` until #172 is
  merged. Earlier runs failed on two load-sensitive tests: the regex event-loop test, solved by running the tests after
  lint, and the smoke redaction tests with a 500 ms limit, which passed on three repeats alone.

## Evidence

| Scenario | Proof |
|---|---|
| Same commit verdicts | Old and new checker agree on all 171 commits of `main` (24 rejected by both) and 31 seeded messages, recorded before commitlint was removed; `lint --range` with the installed settings rejects the same number |
| Bad header in a fresh clone | `pnpm install`, then `git commit -m "update stuff"`: rejected |
| Staged secret | gitleaks 8.30.1 on `PATH`, a staged token-shaped string: the commit is rejected |
| Tampered copy | one edited file in each of the six tools: every `check` exits 1 and names the file |
| Push gate | denied with `no fast pass`; runs after `./verify` |
| Pull request gate | denied after a fast pass only |
| Protected paths, publish | an LTSM edit and `pnpm publish` are denied |
| Review fixes | gate patterns have a table test of commands that must and must not match; a merge commit titled `update stuff` fails the CI script |
| Rule after a command | the documentation rule arrived after `git commit` in the implementing Claude Code session |

## Open

- OpenCode and a fresh Claude Code session: to be shown live after the merge, with the telemetry report.
- CI on `53d0afa` failed one existing test, `oauth-router.test.ts` "automatically starts QR login with the only saved
  certificate". Likely cause: the login started by an earlier case saves `umid.json` after the store was cleared, so the
  page offers two accounts. Adding that file by hand gives the same error; the timing did not reproduce locally. The
  test and the code it covers are unchanged here.
- A rule at its skill: covered by `commit-types` and `search-first`; to be shown in the same sessions.

**Decision**: PASS WITH WARNINGS (the live checks above).
