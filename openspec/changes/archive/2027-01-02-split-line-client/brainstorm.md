## Design Summary

Issue #307: divide `packages/line-client/src/client.ts` (1,161 lines) into nine files with one job each, with no change of behaviour, log text or error text. Each part is a small class that gets what it needs in its constructor; `LineClient` builds the parts and passes each call on. `client.test.ts` is divided the same way, and both entries leave `biome.json`.

## Outcome

Outcome: ready
Authority: issue #307, a task file of the accepted RFC `line-hermes-interpreter` (M1 Read), which `openspec/decision-policy.md` trusts as owner approval. It fixes the files, what each takes and the criteria, and leaves open how the parts hold shared state and which helpers they export to each other.
Assumptions, each probed 2027-01-02 at `a886bc2` with a complete prototype in a scratch clone outside the repository:
- The task matches the code: `client.test.ts` has 202 cases, and `walkHistory` 24, `classifyLineReadError` 18 and `request` 17 are the only functions of `client.ts` above 15.
- The split reaches the limit without an exception: the highest new source functions score 14 (`walkHistory`, `waitForQrScan`, `send`), the highest in the divided tests 15. Both entries can go.
- Behaviour holds: all 202 cases pass with the same names, and so do the other tests of `line-client`, the tests of the other five packages, the smoke tests, `tests/architecture`, `tests/release/complexity.test.ts` and `tests/artifacts/line-client-pack.test.ts`. `tsc -b` and ESLint pass.
- The public surface holds: `dist/index.d.ts` differs only in the modules it names and in one comment, and the constructor and public methods of `LineClient` in `dist/client.d.ts` have the same signatures.
- Three test helpers score 25, 23 and 22. New files may have no exception, so these helpers become tables of routes.
Constraints:
- No change of behaviour, log text or error text; the renewal lock and the last renewal stay shared by the process; `signer.ts` and its exception stay; no change in the packages that use the client or in the smoke tests; no new dependency (issue #307).
- No new entry in `biome.json`, no raised limit, no suppression comment (`AGENTS.md`, Code style).
- A file in `packages/line-client/src` that is not a `.test.ts` is compiled and packed (`packages/line-client/tsconfig.json`, `files` in `package.json`), so shared test helpers live in `tests/support`.
- A test file of `line-client` must not import the package by its own name except through `tests/support` (`tests/support/line-client-built.ts`).
- Structural changes update `docs/ARCHITECTURE.md` in the same PR (`AGENTS.md`, Doc map).
- Every task ends with `Verify: ./verify`; Conventional Commits; `./verify task-end` before the pull request (`AGENTS.md`, `openspec/config.yaml`).

## Approach and alternatives

Chosen: one class per part that has state or needs the session (`LineTransport`, `LineSession`, `LineLogin`, `LineContacts`, `LineHistory`), plain functions for the rest (`errors.ts`, `media.ts`).

- Free functions over one shared state object: rejected. Every part could change every field, and the next task needs one owner of the login in use.
- `client.ts` passes on the names it used to export: rejected. Nothing outside the package imports it, so `index.ts` and the files of the package import from the part that owns a name.

## Key Decisions

- **One owner of the login in use.** `LineSession.auth` is the only field that holds it. `LineTransport.send` gets the login as an argument and keeps none, so the next task can read it when a turn starts.
- **The state of a pending login is its own object.** `PendingLogin` in `login.ts` is given to both the login and the session. `login.ts` and `session.ts` refer to each other by type only, so no module cycle exists at run time.
- **No new `await` between a check and what it protects.** A helper split out of `request` is not `async`: otherwise a new login could start between the check of the session and the repeat.
- **Renewal state moves from `static` fields to constants of the module `session.ts`.** It is shared by all clients of the process, as before.
- **Write-only fields go.** `pendingAuthSessionId` was never read, and `pendingCertificate` and `pendingLongPollingMaxCount` were only read in the call that set them; the last two become arguments.

## Work decisions

Design: detailed — two implementers could place the shared state and the awaits differently, and one placement changes behaviour.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — each step starts from the result of the one before, and all edit the same files; no split passes the delegation test.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — a prototype proved the whole split, so no open decision can invalidate later work.
- Reversible: holds — no requirement, data or configuration migration; reverting the commits undoes it.
- No staged review required: holds — no Ask or Stop row applies to the planned work, and the owner asked for no staged review.

Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode `batch` (criteria).
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Batched review, round 1: 0 critical, 0 high, 1 low, fixed: the saved evidence of the old state has a fixed place and a way to make it again.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (owner instruction: "Review rounds: 5")
- No delta spec (`skip_specs: true`): no requirement changes.
- The issue lets only the access to private members change in the tests, and also forbids new exceptions in `biome.json`. Both cannot hold for three test helpers above 15, so the helpers are rewritten as tables of routes; names and assertions of the cases stay.
- `tests/support/line-client-fixtures.ts` is a new file beside the nine: the helpers that several divided test files share.
- Apply, whole-branch review: 3 rounds, no critical or high finding. Fixed: three comments on the login state and on where signing happens. Deferred low: no test pins that `getCompletedAuth()` shows the tokens of a renewal, because the issue fixes the number of cases (proposed for #308).
- Found, not changed: `ensureAuthenticated` clears the error of a login that failed while the call waited for it, so the call reports "Not authenticated" in place of "Login failed: …". The old client did the same (proposed as a new task).
- Head review, round 1: 0 critical, 0 high, 1 low, fixed: a test comment named the removed field `loginPinPromise`.

## Questions to the owner

None.

## Open Questions

None.
