## Context

The evidence, the constraints and the choice of approach are in `brainstorm.md`; issue #308 fixes the rules. This file settles the interfaces, what happens when a turn ends early, and which tests are replaced. The code of every part is in `plan.md`, as it ran in the prototype.

## Goals / Non-Goals

**Goals:** one current login per account and server; no late step can undo a newer login; nothing waits without end; an interface on which sends (M2) and the live stream (M3) can build.

**Non-Goals:** encryption keys, sends, telling others about a new login, more than one sandbox, a limit on how long a request may wait for its turn.

## Decisions

### Parts

| File in `line-client` | What it holds |
|---|---|
| `limits.ts` (new) | all time limits |
| `turn.ts` (new) | `Turn`, `startTurn`, `TurnQueue`: order, time limit, callers that leave |
| `account-session.ts` (new) | `AccountSession`: the current login, renewal, repeat, installation |
| `session.ts` | `LineSession`: what one client sends, and the login that it received but that no session has yet |
| `transport.ts` | sends one request of a turn, with the login it is given |

`turn.ts` knows nothing about LINE. `AccountSession` is exported from the package, because `line-mcp` keeps the sessions.

### The account session (contract for M2 and M3)

| Member | Meaning |
|---|---|
| `current` | the login in use, read only, or `null` |
| `request(transport, path, args, opts)` | waits for its turn and sends with the login in use at that moment; renews and repeats when needed |
| `opts.once` | send at most once: on a renewal demand the login is renewed, and the caller gets the demand as its error, also when the time limit ends that renewal; only a caller that gives up itself gets its own reason |
| `requestWith(login, …)` | a turn that signs with the given login and never renews |
| `install(login, save)` | a turn that runs `save` and then puts the login in use; when `save` fails, nothing changes |
| `adopt(login)` | takes a stored login when the session has none |
| `drop()` | for a client's own session only: its login ends, and a request that waits for a renewal is not repeated |

A request whose login is dropped during an early renewal fails as not authenticated and sends nothing more; today it was sent without a token and LINE refused it.

A turn must not wait for another turn of the same session. `LineHistory` and `LineContacts` therefore call `request()` once per page, and others get their turn in between.

### A turn that ends early

| What happens | Nothing special runs | A renewal runs | A write runs |
|---|---|---|---|
| the caller gives up | the turn is over | the caller gets its answer at once; the turn goes on until the renewal is saved, then it is over | the same |
| the time limit passes | the turn is over, the caller gets `LineTimeoutError` | the same, and the renewal counts as failed; the caller of a request marked `once` gets LINE's demand | the write is finished, then the turn is over |

"A write" is the change of the login together with its write to disk. "Over" means that the queue goes on with the next turn and that `check()` throws in the old one. `check()` stands before the signing, between signing and submit, and before each write. The signal of the turn also aborts its `fetch`, but nothing relies on that: a signature, for example, cannot be aborted.

When the limit passes during the write of a login, `install()` still succeeds, because the login is on disk and in use. When it passes during the write of a renewal, the tokens stay in use, and the request fails because its repeat meets `check()`.

`startTurn` runs the same turn without a queue. It serves image downloads and the requests of a login before LINE has named the account.

### A QR login

1. `startLogin()`: the client has no login. A client with a session of its own drops that one, as today.
2. QR code, certificate and PIN run outside every queue.
3. `qrCodeLoginV2` names the account. The client asks `sessionFor(mid)` for its session and sends the identity and profile requests with `requestWith` and the new tokens.
4. The router calls `install(login, save)` with `save` = `credentialStore.saveAtomic`, and creates the authorization code after it. A client without `sessionFor` takes the login into its own session at once.

`initStorageKey` stays between the identity request and the completed login: it proves that the sandbox accepts the key before the login counts as complete. It takes its own place in the sandbox's queue and holds no turn.

### Who keeps the sessions

`LineAuthProvider` has one map from account to session, per instance. `resolveSession(principal)` loads the stored login when the session is empty; a login that arrives during the load wins. `resolveCredentials` stays as `resolveSession(…)?.current`, because the composed server uses it to ask whether an account exists. The provider's save hook for renewals catches and logs a failed write, so the tokens stay in use. A client built directly keeps today's rule: an error of its `onAuthRefreshed` reaches the caller.

### Renewal

`Operation` carries what the requests of one call share: the abort signal, whether the next request may renew a token that is close to expiry, and the status when LINE refused that renewal. Only the first request of a call renews early, as today, and each call reports only its own refusal. An early renewal that LINE refuses does not stop the request.

### The sandbox

- `answerWithin` races each command, and the start as a whole, against its limit. The start covers the two waits `loaded` and `init`; loading the `happy-dom` module before them has no limit.
- After a missing answer, or any failed start, `broken` is set. `enqueue` throws it before it touches the sandbox. An error that the sandbox answers with is an ordinary failure, as today.
- The global `fetch` is put back in a `finally`.
- `loadedKey` is the whole key material as one string. It is `null` while a new key is being loaded, so a failed load is never taken for a loaded key.

### Tests that are replaced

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

## Risks / Trade-offs

- [Parallel requests of one account, such as the chat list, now run one after the other] → agreed in the RFC; each takes a fraction of a second, and no test came near a time limit.
- [A request that hangs delays the account by up to 60 seconds] → before, it could hang without end; other accounts go on.
- [A write to disk that never ends blocks the account] → the issue asks to finish a begun write; a disk that hangs stops the server in other places too.
- [One slow sandbox command stops signing until a restart] → a command takes milliseconds, the limit is 10 seconds, and the error text names the remedy.
- [Clients built directly with the same login no longer share a renewal] → documented at `createLineClient`; inside the servers all clients go through a session.
