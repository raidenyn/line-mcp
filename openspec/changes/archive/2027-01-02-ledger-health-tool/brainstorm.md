## Design Summary

A new bank tool `ledger_health` of the composed server answers how the ledger's automatic catch-up is doing, without changing anything. It is the only tool with `annotations.readOnlyHint: true`, so that `hermes connectors call mcp:line ledger_health`, which refuses every other tool with `NOT_READ_ONLY`, can run it from a script without a model. By default it reads the stored catch-up state and sends nothing to LINE. With `check_line_auth: true` it also asks LINE once whether the sign-in of the caller is still accepted, with a client that cannot renew or store a token.

Capabilities: `expense-ledger` for the tool, `line-session-refresh` for the check of a session, `agent-skills` for the call in a skill and the trial.

## Outcome

Outcome: ready
Authority: the owner's request and the owner's later message of 2027-01-02, both under Key Decisions.

Assumptions, read in the code at a886bc2:
- The stored state is enough for the default answer: `ledger_sources` has `last_caught_up_at` and `last_error` per source, and `LedgerStore.listSources` reads them with two `SELECT`s and nothing else. No schema step is needed.
- A stored error has one of two codes: `publishRefresh` writes it only through `fetchError` of `ledger/errors.ts`, as `line_session_expired` or `unavailable`.
- An ordinary LINE call is no read-only check: `LineClient.request` renews the access token when LINE demands it (nested code 119), every read renews it when it is close to expiry, and the renewal is stored through `onAuthRefreshed`. `LineClient.sendRequest` alone does neither.
- `TalkService/getProfile` is a light read that the sign-in already uses; it touches no chat, and the LINE mock serves it.
- Resolving the credentials writes nothing to disk: `freshestCredential` of `line-auth-provider.ts` reads the file at most once and keeps it in memory.
- Answering a request opens no LINE client: `createMcpHost` verifies the bearer token and registers the tools.
- `hermes connectors call` takes the arguments as `--args '<JSON>'` and runs only tools marked read-only; asked of Hermes on 2027-01-02, who read `hermes connectors call --help`.

Constraints:
- Every row and lookup is scoped to `principal.subject` — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- An argument that a tool does not have is refused as `invalid_argument` — the same spec, Validation inside the envelope, and `contracts.test.ts`.
- Nothing under `src/ledger/` imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Every bank tool is called in a skill — `openspec/specs/agent-skills/spec.md`, Every bank tool in a skill.
- No log line has a token, a certificate or an account id — `openspec/specs/line-session-refresh/spec.md`.
- Cognitive complexity at most 15 — `AGENTS.md`, Code style. `docs/ARCHITECTURE.md` changes in the same pull request.
- A change of `Dockerfile` or `docker-compose.yml` needs `pnpm run verify:all` — `AGENTS.md`.

## Approach and alternatives

**Chosen:** a tool whose dependencies are only `listSources` of the store and a function that checks the sign-in, so that the code of the tool has no way to a refresh or a write.

- Mark `ledger_status` read-only, or give it a flag: it fetches and stores; the owner excluded it.
- Reuse `getProfileDisplayName` for the check: it renews the token when LINE demands it, which spends the refresh token and must then store the new pair. That is a write.
- Check the sign-in in every call: each monitor run would then depend on LINE. The owner asked that the tool be able to do it, and the first request asked for no contact with LINE, so it is an argument.

## Key Decisions

Owner, 2027-01-02, the request (through Hermes): "a narrow, truly read-only MCP tool tentatively named `ledger_health`"; "truly read-only for every input"; "Use authenticated principal.subject as the only owner selector"; "no schema migration"; "Never return owner, source/chat IDs, source names, messages, transactions or amounts"; "Standalone accounts must not count as LINE". The same request said "No upstream LINE fetch/refresh, cache updates, provider login, writes".

Owner, 2027-01-02, later: "The endpoint should be able to query line servers to confirm current auth is alive". This replaces the exclusion of LINE for this one check. What stays excluded: fetching messages, renewing a token, signing in and every write.

Also excluded by the owner: a merge, a release, a deployment, changes of server-config, OAuth or Hermes, and any change of the three refreshing tools.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Answer**, always with the same fields: `state` (`unconfigured`, `no_line_sources`, `configured`), `line_sources`, `never_caught_up`, `oldest_caught_up_at`, `newest_caught_up_at` (epoch milliseconds or `null`), `last_errors: { line_session_expired, unavailable }` (numbers of sources), `line_auth`.
- **Before setup** it is a success with `state: "unconfigured"` and not `setup_required`, because a health check has to tell this apart from a failure.
- **`line_auth`**: `null` when not asked; else `alive`, `line_session_expired` (LINE refuses the sign-in, or none is stored), `renewal_due` (LINE wants the token renewed first, which this tool may not do; the next fetch does it) or `unavailable`.
- **No threshold**: the answer has times and no verdict "stale", because the refresh interval is configurable and the caller knows what is late.
- **Annotations**: `readOnlyHint: true` and `openWorldHint: true`, since it can ask LINE.

## Work decisions

Design: detailed — the check of the session touches three packages, and which LINE answers give which value has to be fixed in one place.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other and share the test fixtures.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — one small tool and one function; a wrong detail changes only these.
- Reversible: holds — nothing is removed or renamed, and there is no migration.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and the owner asked for no staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Planning review, round 1: 2 high (no `plan.md` yet; a compiled fixture was missing from task 2.1) and 5 low findings, all fixed.
- The check of the sign-in is an argument, `check_line_auth`, and off by default.
- `renewal_due` exists because a check that may not write cannot confirm a sign-in whose token LINE wants renewed.
- The skill `on-board-owner` calls `ledger_health` at the end of the set-up, because every bank tool has to be called in a skill. No trial by hand was run for this sentence.
- Apply, whole-branch review: round 1 of 5 found no critical or high point and five low ones, round 2 two low ones (a slow unit test, a missing cause in the guide); all are fixed. Round 3 ended clean.
- Apply, test changes: a reviewer that edited nothing read and accepted the test files that the verify gate flagged.
- Apply, task 1 was committed while its `./verify` pass was flagged as not counting, and was first ticked on it. The tick was withdrawn until the changes were accepted and `./verify task-end` passed.
- Verify: no agent trial of `on-board-owner`, and the Hermes commands were not run against a live server.
- Auto-merge not armed: the owner asked not to merge.
- Head review: round 1 of 5 found no critical or high point and one low one, an outdated line in `handoff.md`; it is fixed.
- Merge of `main` after #312 split the LINE client: `LineClient.checkSession` became the module `session-check.ts`, which uses the transport without a session. Its eleven tests moved to `session-check.test.ts` unchanged. `verify.md` is about the tree before this merge; the checks were run again on the pushed head.

## Open Questions

None.
