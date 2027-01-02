# Handoff — queue-line-account-requests

## Change

- Change id: `queue-line-account-requests`
- Change folder: `openspec/changes/queue-line-account-requests/`

## State

- Current task: none — all tasks of `tasks.md` are done and reviewed; verify and finalize follow.
- Head commit: `01ba66a0` on `feat/308-give-each-line-account-one-session-and-o` (before this file's commit)
- Tasks: `6` of `6` complete

## Verified

- `./verify` — passed after each task (fast level: lint, `tsc -b`, affected tests, complexity).
- `pnpm exec vitest run tests/smoke/login-during-renewal.test.ts tests/smoke/auth-cross-root-isolation.test.ts` — 3 passed.
- `pnpm exec vitest run packages/server/src` after a build — 229 passed.
- `pnpm exec vitest list packages` at the merge base and on the branch — 4,617 and 4,646 names; the 14 names
  that are gone are all in the table below, and each of the other new names is a new case. The review added
  three more new cases afterwards (4,649).
- Whole-branch review: round 1 found 0 critical, 2 high, 1 low, all fixed in the `fix(line-client)` commit;
  round 2 found nothing.

## Acceptance criteria of issue #308

| Criterion | Evidence |
|---|---|
| A login during a renewal is the one on disk and in use | `account-session.test.ts` "login during a renewal"; `tests/smoke/login-during-renewal.test.ts` |
| Waiting requests use a newly installed login | "login while requests wait" |
| A request without an answer fails at its limit and the next one is sent | "a request that hangs" |
| A hanging image download fails alone | `media.test.ts` "gives up a download that hangs, and keeps no request of the account waiting" |
| A request not to be repeated is sent once, and the login is renewed | "renews for the next request when one must not be repeated"; "reports the demand of a request that must not be repeated, also when its renewal hangs" |
| A late signature and a late renewal do nothing | "submits nothing when the signature comes after the limit and a newer login"; "changes, saves and repeats nothing when a renewal comes after the limit and a newer login" |
| A silent sandbox fails every command; a failed start restores `fetch` | `signer-limits.test.ts`, four cases (command, `loaded`, `init`, a start that throws) |
| The last requests and the installation of a login are turns; the code exists only after the save | `oauth-router.test.ts` "installs the login as a turn of the account, and gives out the code only after it"; `login.test.ts` "sends the last requests of a login as turns of its account, with its own tokens" |
| A limit during the write leaves a whole file | "limit reached while the login is written" |
| Another request is sent between two pages of a walk | "sends another request between two pages of a walk" |
| One renewal for a demand with others waiting | "renewal demand with others waiting" |
| Two accounts do not wait for each other | "two accounts do not wait for each other" |
| A caller that gives up while it waits sends nothing | "sends nothing for a caller that gave up while it waited" |
| Each of two logins is signed with its own key material | `signer.test.ts` "signs the requests of two logins of one account with the key of each, also after a failed save" |
| A failed save: a renewal keeps the new tokens, a login keeps the old one and reports | `token-transition.test.ts` "keeps the renewed tokens in use when they cannot be saved"; `oauth-router.test.ts` "keeps the old login in use and reports the failure when a new login cannot be saved" |
| Two data roots in one process stay apart | `tests/smoke/auth-cross-root-isolation.test.ts`; `line-auth-provider.test.ts` |
| Replaced tests are named with their successors; no new test waits for real time | the table below |
| Standard checks pass | `./verify` per task; `./verify task-end` runs before the pull request |

## Replaced tests

| Test today | Successor |
|---|---|
| `session.test.ts`: two instances with the same mid fire only one tokenRefresh call | two clients built directly with the same mid renew each for itself; `account-session.test.ts`: two clients of one session send one renewal |
| `session.test.ts`: lets a late client take over a finished refresh | lets a late client of the same session use the renewed tokens |
| `session.test.ts`: refresh failure is returned to each joined caller | each overlapping read reports the failure of its own renewal |
| `history.test.ts`: overlapping reads keep their own refresh outcome | same name, without a read that overtakes another |
| `history.test.ts`: header token matches the signed token during an overlapping refresh | header token matches the signed token when a later read renews it |
| `line-auth-provider.test.ts`: prefers the in-memory freshest snapshot over disk | prefers the login of the session over disk |
| … never resolves one provider's recorded credential from another provider on a different dataRoot (same MID) | never resolves one provider's renewed login from another provider on a different dataRoot (same MID) |
| … prefers a fresher snapshot installed by recordRefreshedAuth during a pending disk load | prefers a login that the session got during a pending disk load |
| … returns the snapshot installed by recordRefreshedAuth during a pending disk load that ultimately finds no record | returns the login that the session got during a pending disk load that finds no record |
| `token-transition.test.ts`: persists the exact refreshed snapshot and updates memory first | saves the exact renewed login and keeps it in use |
| … preserves the account display name across a credential refresh | same name, through a renewal |
| … keeps a single freshest entry per MID across separate auth object copies | has one session per MID, whose last renewal wins |
| … refreshes independent MIDs without cross-contamination | same name, through a renewal |
| … keeps the refreshed snapshot in memory when disk persistence fails | keeps the renewed tokens in use when they cannot be saved |
| … never resolves data-root B's refreshed credential from data-root A's provider (same MID) | never resolves data-root B's renewed login from data-root A's provider (same MID) |
| `packages/server/src/request-client.test.ts`: passes cache, resolveCredentials, and onAuthRefreshed straight through … | passes cache and resolveSession straight through … |
| … loads credentials by the exact principal (MID-keyed) | finds the session by the exact principal (MID-keyed) |

Same name, only the wiring changed: the other three cases of `packages/server/src/request-client.test.ts`, both cases of `packages/line-mcp/src/request-client.test.ts`, "forwards lineApiBaseUrl to the LineClient constructed for /authorize", "does not rewrite an absolute image URL", and the helper `authenticateForRead`, which now sends one request, because a renewal happens only inside a turn. Every other case stays as it is.

## Size

41 files, +1,582 and -597 lines outside `openspec/` (code +762 -441, tests +810 -148, docs +10 -8), against an
estimate of about 1,400 lines in about 20 files.

## Differences from the issue

- One time limit covers a whole turn (signing, send, renewal, repeat), not each request in it.
- The factory options `resolveCredentials` and `onAuthRefreshed` and the method `recordRefreshedAuth` are gone;
  `resolveSession` and the account session replace them.
- `list_chats` asks LINE for one thing at a time, contact batches included, so a call that has failed leaves
  nothing in the account's queue (found by the review).
- The entry of `signer.ts` in `biome.json` is removed: the file is now within the limit of 15.

## Remaining

- Verify, finalize and the pull request.

## Risks

- None known beyond those in `design.md`.
