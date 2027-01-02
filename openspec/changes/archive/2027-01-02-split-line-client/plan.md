Planning: detailed

# Split the LINE Client Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Track progress in `tasks.md`; Task N here is the task with that number there.

**Goal:** `packages/line-client/src/client.ts` becomes nine files with one job each, every function at 15 or less, and nothing that uses the package notices.

**Architecture:** Each part is a class that gets its parts in the constructor, or plain functions. `LineSession` holds the login in use; `LineTransport` gets it per request. Code moves; only three functions are rewritten.

**Tech Stack:** TypeScript (CommonJS), Vitest, Biome through `scripts/complexity.mjs`.

**Spec:** issue #307 and `design.md` in this folder. No delta spec; `openspec/specs/line-message-read` and `line-session-refresh` must stay true.

## Global Constraints

- "Any change of behaviour, log text or error text" is out of scope. Method bodies and their comments move as they are, except for the renames listed per file.
- Add no `await` and make no function `async` that is not so today. `LineSession.send`, `throwIfNotRenewed` and the methods of `LineClient` are not `async`.
- Do not touch `signer.ts`, other packages, `tests/smoke` or a dependency. Add no entry to `biome.json`, raise no limit, suppress nothing.
- Names and assertions of the test cases stay.
- A refactoring has no failing test. Its red state is the limit: remove the entry from `biome.json`, see `node scripts/complexity.mjs --check` fail, split, see it pass. Run that check and single test files by themselves, and `./verify` once when the task is green: after a failed `./verify`, a changed test or `biome.json` makes the next pass flagged.
- Commit after each green task: `refactor(line-client): …` for 1.1 and 1.2, `test(line-client): …` for 1.3, `docs: …` for 2.1 and 2.2, with the attribution line of the session.

## Dependencies between tasks

Strictly in order. After 1.1 `client.ts` still holds the class with everything else, its limit of 24 unchanged (`walkHistory`). After 1.2 the source is final, and the old `client.test.ts` proves it. After 1.3 only documents are missing. Build, tests and check pass after every task.

## Review Focus

- A login starts while a demanded renewal runs: the request must end with its own error and never be repeated with the new session. Pinned by "reports the original error, unrepeated, when a login starts and …" (session).
- A broken error object reaches `classifyLineReadError`: it must still return a result. Pinned by "throwing proxy" and "null-proto" (errors).
- LINE replays a page, or pins it to one millisecond: the walk must end, and only the typed read keeps the last messages. Pinned by "progress-guard stop keeps received messages" and the two "terminates when …" cases (history).
- Two clients of one account renew at once, or one after the other: one renewal, both get its tokens. Pinned by the deduplication cases and "lets a late client take over a finished refresh" (session).
- A renewal after a completed login: `getCompletedAuth()` must show the new tokens, because it is the same object as the login in use. No case pins it, and the issue fixes the number of cases, so the reviewer checks `establishSession`: `this.session.auth = this.completedAuth`.

---

### Task 1.1: Types and errors

**Files:**
- Create: `packages/line-client/src/types.ts`, `errors.ts`, `errors.test.ts`
- Modify: `client.ts`, `client.test.ts`, `index.ts`, `cached-message-reader.ts`, `cached-message-reader.test.ts`, `export-parser.ts`, `message-range.ts`, `message-range.test.ts`

**Interfaces — produces:**
- `types.ts`: `AuthData`, `Chat`, `Message`, `RawMessage`, `LineReadErrorKind`, `LineReadError`, `RangeCoverage`, `MessageRange`, `LineReadResult`, `MessageRangeOptions`.
- `errors.ts`: the three classes, `SESSION_EXPIRED_MESSAGE: string`, `classifyLineReadError(err: unknown, context?: { refreshFailedTransiently?: boolean }): LineReadError`, `isCertificateRejection(err: unknown): boolean`, `isRefreshDemand(err: unknown): boolean`, `refreshFailureStatus(err: unknown): number | null`, `isTransientStatus(status: number): boolean`, `abortedReadResult(): LineReadResult`. Not exported: `AUTH_RETRY_REQUIRED`, `MUST_REFRESH_V3_TOKEN`, `lineReadError`, `SESSION_ENDED_ANSWERS`, `endsSession` and the two functions of step 3.

- [ ] **Step 1:** Before any edit, save the evidence of the old state where a later session finds it. Expected: 202 lines in `before.txt`. If the folder is missing later, make it again from a scratch clone at `origin/main`.

```bash
before="$(git rev-parse --git-dir)/split-line-client"; mkdir -p "$before"
pnpm run build && cp packages/line-client/dist/{index,client}.d.ts "$before/"
pnpm exec vitest list packages/line-client/src/client.test.ts 2>/dev/null > "$before/before.txt"
```

- [ ] **Step 2:** Move the types and the errors. `client.ts` imports them and keeps no copy and no re-export.
- [ ] **Step 3:** Split `classifyLineReadError`. Its `LineHttpError` and `LineApiError` branches become the bodies of two functions, unchanged but for `refreshFailedTransiently`:

```ts
// Call this inside the try of classifyLineReadError: reading a broken error can throw.
function classifyHttpError(err: LineHttpError, refreshFailedTransiently?: boolean): LineReadError
// Call this inside the try of classifyLineReadError: reading a broken error can throw.
function classifyApiError(err: LineApiError): LineReadError

// in the try of classifyLineReadError, in the old order:
    if (err instanceof LineHttpError) return classifyHttpError(err, context?.refreshFailedTransiently);
    if (err instanceof LineApiError) return classifyApiError(err);
```

- [ ] **Step 4:** In `index.ts`, export `LineClient` from `./client`, the two error classes and `classifyLineReadError` from `./errors`, and the nine types from `./types`; import `LineClient` and the types the same way. Point the `./client` type imports of the other five files at `./types`.
- [ ] **Step 5:** Move `describe('classifyLineReadError')` to `errors.test.ts`, with imports from `vitest` and `./errors` only and no mock. In `client.test.ts`, import the error classes from `./errors` and the types from `./types`.
- [ ] **Step 6:** Run `pnpm exec tsc -b && pnpm exec vitest run packages/line-client/src/errors.test.ts packages/line-client/src/client.test.ts`. Expected: 202 passed. Then `./verify`, tick, commit.

### Task 1.2: The remaining parts

**Files:**
- Create: `packages/line-client/src/transport.ts`, `session.ts`, `login.ts`, `contacts.ts`, `history.ts`, `media.ts`
- Modify: `client.ts` (only the class is left), `client.test.ts` (private access), `index.ts` (one comment), `biome.json`

**Interfaces — consumes:** the exports of Task 1.1.

**Interfaces — produces:**

```ts
// transport.ts — also holds BASE_HEADERS, logFailedAnswer and lineHttpError, not exported
export const DEFAULT_LINE_API_BASE_URL: string;
export type ReadRequest = { signal?: AbortSignal };
export interface RequestOptions { /* unchanged */ }
/** Signs and sends one request to LINE's gateway and reads the answer. It keeps no login. */
export class LineTransport {
  constructor(fetchFn: typeof globalThis.fetch, baseUrl: string); // drops one trailing slash
  async send<T>(auth: AuthData | null, path: string, args: unknown, opts: RequestOptions = {}): Promise<T>;
}

// session.ts — also holds TOKEN_REFRESH_PATH, TALK_SERVICE_PREFIX, MAX_REFRESH_LEAD_SECONDS,
// RefreshLockResult, jwtTimes, refreshLead, and the constants refreshLocks and lastRenewals, not exported
/** The login one client uses: requests in its name, and the renewal of its tokens. */
export class LineSession {
  auth: AuthData | null; // a copy of the constructor's `auth`
  constructor(auth: AuthData | null | undefined, transport: LineTransport, pending: PendingLogin,
    onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>);
  isAuthenticated(): boolean; // this.auth !== null || this.pending.completion !== null
  async request<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T>;
  private send<T>(path: string, args: unknown, opts?: RequestOptions): Promise<T>; // this.transport.send<T>(this.auth, …)
  async ensureAuthenticated(): Promise<void>;
  async authenticateForRead(): Promise<{ refreshFailedStatus: number | null }>;
  // private and unchanged: refreshIfExpired, refreshOutcome, renewAccessToken, refreshTokens, refreshFailed
}

// login.ts — also holds LoginAttempt, not exported
/** How far a login has come. LineLogin writes it; LineSession reads it before a request and marks the PIN as shown. */
export class PendingLogin {
  completion: (() => Promise<void>) | null = null;
  error: Error | null = null;
  pin: Promise<string | null> | null = null;
  pinAcknowledged = false;
}
/** The QR code login, from the code to the tokens and identity keys of the session. */
export class LineLogin {
  completedAuth: AuthData | null;
  constructor(session: LineSession, pending: PendingLogin);
  async waitForPin(): Promise<string | null>;
  async waitForCompletion(): Promise<void>;
  async login(certificate?: string): Promise<{ qrUrl: string }>;
  // private and unchanged: completeLogin, isSuperseded, waitForQrScan, verifyCertificate, confirmPin, waitForPinEntry, establishSession
}

// contacts.ts
/** The chats and contacts of the account, its own name, and the names of senders. */
export class LineContacts {
  constructor(session: LineSession);
  async getProfileDisplayName(): Promise<string>;
  async listChats(): Promise<Chat[]>;
  async resolveContactNames(mids: string[], read?: ReadRequest): Promise<void>;
  nameOf(mid: string): string | undefined; // from the name cache
  // private and unchanged: fetchContactsV2
}

// history.ts
/** The messages of a chat: the newest ones, or those of a period. */
export class LineHistory {
  private rangePageSize = 200;
  constructor(session: LineSession, contacts: LineContacts);
  async getMessages(chatMid: string, count: number, resolveNames: boolean): Promise<Message[]>;
  async getMessagesInRange(chatMid: string, sinceMs: number, resolveNames: boolean, pageSize: number): Promise<Message[]>;
  async getMessagesBetween(chatMid: string, sinceMs: number, untilMs: number, options: MessageRangeOptions): Promise<LineReadResult>;
  // private: fetchRawPage, fetchPreviousRawPage, mapRawMessages unchanged; walkHistory by step 5
}

// media.ts
export async function getImageBuffer(fetchFn: typeof globalThis.fetch, url: string): Promise<{ buffer: Buffer; mimeType: string }>;
```

- [ ] **Step 1:** Remove the line of `packages/line-client/src/client.ts` from `overrides` in `biome.json` and run `node scripts/complexity.mjs --check`. Expected: FAIL for `walkHistory` (24) and `request` (17).
- [ ] **Step 2:** Move the code by the interfaces above. The issue's table says which method goes where. Classes import each other with `import type`. Renames in the moved bodies:

| Before | After |
|---|---|
| `this.sendRequest(…)` in the session | `this.send(…)` |
| `this.auth` in `sendRequest` | the parameter `auth` |
| `this.lineApiBaseUrl` | `this.baseUrl` in the transport |
| `LineClient.refreshLocks`, `LineClient.lastRenewals` | `refreshLocks`, `lastRenewals` |
| `this.pendingLogin`, `this.pendingLoginError` | `this.pending.completion`, `this.pending.error` |
| `this.loginPinPromise`, `this.pinAcknowledged` | `this.pending.pin`, `this.pending.pinAcknowledged` |
| `this.loginPinResolve`, `this.loginAbortController`, `this.loginGeneration` | `this.resolvePin`, `this.abortController`, `this.generation` in the login |
| `this.request(…)`, `this.auth` outside the session | `this.session.request(…)`, `this.session.auth` |
| `this.ensureAuthenticated()`, `this.authenticateForRead()` outside the session | the same on `this.session` |
| `this.contactNameCache` | `this.names` in the contacts, `this.contacts.nameOf(mid)` in the history |
| `this.resolveContactNames(…)` in the history | `this.contacts.resolveContactNames(…)` |
| `this.fetchFn(url)` in `getImageBuffer` | `fetchFn(url)` |

  Comments follow the renames, for example "changed `auth`" in the transport and "see session.ts" in `index.ts`, whose note on the cloned `auth` named `client.ts`.
- [ ] **Step 3:** In `login()`, drop the fields `pendingAuthSessionId`, `pendingCertificate` and `pendingLongPollingMaxCount` with their assignments, also in `establishSession`. `completeLogin` gets `certificate?.trim() ? certificate : null` and `longPollingMaxCount ?? 2` directly.
- [ ] **Step 4:** In `request`, replace the block `if (failedStatus !== null) { … }` by `throwIfNotRenewed(failedStatus, err);`. The line `if (auth !== this.auth) throw err;` stays directly above it.

```ts
// Ends a request whose demanded renewal failed. Not async, so that nothing can
// run between the check of the login before it and the repeat after it.
function throwIfNotRenewed(failedStatus: number | null, demand: unknown): void {
  if (failedStatus === null) return;
  if (isTransientStatus(failedStatus)) throw new LineHttpError(failedStatus, TOKEN_REFRESH_PATH);
  throw new LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE, { cause: demand });
}
```

- [ ] **Step 5:** Split `walkHistory`. `MAX_ITERATIONS = 1000` becomes a constant of the module. The comments on the progress guard move to `stopAfterPage`, those on the end of the loop to `stopOfWalk`.

```ts
type PageStop = 'history_end' | 'truncated';
type WalkStop = 'reached_since' | PageStop;

function oldestOf(page: RawMessage[]): RawMessage; // the reduce of today

// Returns null when the walk goes on.
function stopAfterPage(page: RawMessage[], fresh: RawMessage[], oldest: RawMessage): PageStop | null {
  if (fresh.length === 0) {
    return page.length === 0 || (page.length === 1 && page[0].id === oldest.id)
      ? 'history_end'
      : 'truncated';
  }
  const freshOldestTime = fresh.reduce((min, m) => {
    const t = parseInt(m.createdTime, 10);
    return t < min ? t : min;
  }, Infinity);
  return freshOldestTime >= parseInt(oldest.createdTime, 10) ? 'truncated' : null;
}

// Why the walk as a whole ended. `pageStop` is the reason of its last previous page, if that page ended it.
function stopOfWalk(raw: RawMessage[], sinceMs: number, pageStop: PageStop | null, lastPageShort: boolean): WalkStop {
  if (raw.some(m => parseInt(m.createdTime, 10) < sinceMs)) return 'reached_since';
  if (pageStop) return pageStop;
  return lastPageShort ? 'history_end' : 'truncated';
}

// in the loop, after `fresh` is known; seenIds, allRaw and currentPage are updated below it as today:
      pageStop = stopAfterPage(page, fresh, oldest);
      if (pageStop) {
        // getMessagesInRange discards the non-advancing messages; the typed
        // read keeps what it received before stopping.
        if (opts.keepNonAdvancing) allRaw.push(...fresh);
        break;
      }

// after the loop:
    return { raw: allRaw, stop: stopOfWalk(allRaw, sinceMs, pageStop, currentPage.length < pageSize) };
```

- [ ] **Step 6:** Reduce `client.ts` to the class. The constructor keeps its four parameters, types and defaults; `fetchFn` stays a `private readonly` parameter property for the images, `onTokenRefreshed` becomes a plain parameter.

```ts
    const pending = new PendingLogin();
    this.session = new LineSession(auth, new LineTransport(fetchFn, lineApiBaseUrl), pending, onTokenRefreshed);
    this.qrLogin = new LineLogin(this.session, pending);
    this.contacts = new LineContacts(this.session);
    this.history = new LineHistory(this.session, this.contacts);
```

  The fields are `private readonly`. Each public method keeps its signature, with its defaults (`count = 50`, `resolveNames = true`, `pageSize = 200`, `options = {}`), is not `async`, and returns the result of the part. `getCompletedAuth()` returns `this.qrLogin.completedAuth`. The doc comment of `getMessagesBetween` stays here; the method in `history.ts` points to it.
- [ ] **Step 7:** In `client.test.ts`, change only the access to private members: `authenticateForRead` goes through `client.session`, the two reads of `auth` through `client.session.auth`, `setPageSize` through `client.history.rangePageSize`.
- [ ] **Step 8:** Run `pnpm exec tsc -b && pnpm exec vitest run packages/line-client/src/client.test.ts && node scripts/complexity.mjs --check`. Expected: every case passes, the check passes, and `pnpm run complexity packages/line-client/src` shows no source but `signer.ts` above 14. Then `./verify`, tick, commit.

### Task 1.3: The tests

**Files:**
- Create: `tests/support/line-client-fixtures.ts`; in `packages/line-client/src`: `transport.test.ts`, `session.test.ts`, `login.test.ts`, `contacts.test.ts`, `history.test.ts`, `media.test.ts`
- Modify: `packages/line-client/src/client.test.ts`, `biome.json`

**Interfaces — produces:** `line-client-fixtures.ts` exports `makeFakeJwt`, `baseAuth`, `soonAuth`, `apiOk`, `apiErr`, `httpErr` unchanged, and:

```ts
/** The private session of a client: the login in use, and the check before a typed read. */
export function sessionOf(client: object): { auth: AuthData; authenticateForRead(): Promise<{ refreshFailedStatus: number | null }> };
export function authenticateForRead(client: object): Promise<{ refreshFailedStatus: number | null }>;
```

  It imports only `type { AuthData }` from `@raidenyn/line-client`.

- [ ] **Step 1:** Remove the line of `client.test.ts` from `overrides` in `biome.json` and run `node scripts/complexity.mjs --check`. Expected: FAIL for three functions (25, 23, 22).
- [ ] **Step 2:** Move the `describe` blocks whole:

| File | Blocks |
|---|---|
| `client.test.ts` | `LineClient — initial state` |
| `transport.test.ts` | `LineClient gateway base URL`, `LineClient — log of a failed answer` |
| `session.test.ts` | `LineClient — JWT expiry`, `LineClient — concurrent refresh deduplication`, `LineClient — token refresh`, `LineClient — authenticateForRead` |
| `login.test.ts` | `LineClient QR login`, with `settled` above it |
| `contacts.test.ts` | `LineClient.listChats`, `LineClient — contact batching in fetchContactsV2`, `LineClient profile` |
| `history.test.ts` | `LineClient.getMessages`, `LineClient.getMessagesInRange`, `LineClient.getMessagesBetween` |
| `media.test.ts` | `LineClient.getImageBuffer` |

  The `vi.mock('./signer', …)` block with its comment is repeated in `transport`, `session`, `login`, `contacts` and `history`. `client`, `media` and `errors` send no signed request and go without it.
- [ ] **Step 3:** Rewrite the three helpers as ordered tables. The first part that the URL contains answers, in the order of the old conditions; answers are functions, so each call builds its own `Response`:
  - `makeLoginFetch` (login): `const routes: Array<[string, () => Response]>` with its eight routes; no match answers `apiOk({})`. `verifyCertificate` returns the given `verifyResponse` object itself.
  - the fetch in "keeps a newer QR bootstrap unauthenticated when a superseded login completes" (login): `Array<[string, (body: unknown[]) => Response | Promise<Response>]>`. `createSession` is a function of its own that holds back the second session. The handler still records the call first and returns `Promise.resolve(answer)`.
  - `makeFetch` in `LineClient.getMessagesBetween` (history): `Array<[string, Route]>`, built on each call from `routes` with the same defaults; no match answers `apiOk(null)`.

  The two login helpers share `issuedTokens` and `identityKeys`, the answers of `qrCodeLoginV2` and `getEncryptedIdentityV3`.
- [ ] **Step 4:** Run the eight test files and `node scripts/complexity.mjs --check`. Expected: 202 passed, the check passes.
- [ ] **Step 5:** Compare the names with the list of Task 1.1, without the file name and sorted. Expected: no difference.

```bash
names() { grep ' > ' "$1" | sed 's/^[^>]*> //' | sort; }
before="$(git rev-parse --git-dir)/split-line-client"
pnpm exec vitest list packages/line-client/src/{client,transport,session,login,contacts,history,media,errors}.test.ts 2>/dev/null > "$before/after.txt"
diff <(names "$before/before.txt") <(names "$before/after.txt")
```

- [ ] **Step 6:** `./verify`, tick, commit.

### Task 2.1: Architecture document

**Files:** Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1:** In the section on `@raidenyn/line-client`, replace the bullet of `client.ts` by one bullet per file: what it holds, by the tables Parts and State of `design.md`. Keep the facts of the old bullet: the gateway, the impersonated extension, the order of the login, name resolution, and the signed, authorized refresh with its lock per `mid`. Say that `createLineClient()` is in `index.ts`, that the login in use is only in `LineSession.auth`, and that `LineTransport` keeps none.
- [ ] **Step 2:** In the bullet on several LINE accounts, name `refreshLocks` and `lastRenewals` in `packages/line-client/src/session.ts` instead of the static fields of `LineClient`. The behaviour it describes stays.
- [ ] **Step 3:** `./verify`, tick, commit.

### Task 2.2: Evidence

**Files:** Modify: `openspec/changes/split-line-client/handoff.md`

- [ ] **Step 1:** Collect, and write into `handoff.md`: the `diff` of the 202 names; the `diff` of `dist/index.d.ts` against the copy of Task 1.1 in `$(git rev-parse --git-dir)/split-line-client` (only module names and one comment differ) and the constructor and public methods of the class in `dist/client.d.ts` before and after; the output of `pnpm run complexity packages/line-client/src` above 13; `git diff origin/main -- biome.json` (two lines removed); `git diff --stat origin/main...HEAD`.
- [ ] **Step 2:** Run `pnpm exec vitest run tests/artifacts/line-client-pack.test.ts`. Expected: PASS. Record it. Packaging does not change, so `pnpm run verify:all` is not needed.
- [ ] **Step 3:** `./verify`, tick, commit.
