Planning: detailed

# Four Most Complex Functions Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Track progress in `tasks.md`; Task N here is the task with that number there.

**Goal:** `checkWrite`, `completeLogin`, the handler of `list_transactions` and `planAction`, with every function split out of them, score 15 or less with the same behaviour, and the limits in `biome.json` follow.

**Architecture:** Each function is split into private functions or methods in its own file. Code moves; it is not rewritten. Branches without a test get one first, on the unchanged code.

**Tech Stack:** TypeScript, Vitest, Biome through `scripts/complexity.mjs`.

**Spec:** issue #217 and `design.md` in this folder; evidence in `brainstorm.md`. No delta spec: no requirement changes.

## Global Constraints

- No behaviour change: log lines, error texts, the order of validation and of LINE requests, and comments that explain them stay.
- No new dependency, file, export or suppression comment. Touch no function other than the four, except the call of `completeLogin` in `login()`.
- No limit in `biome.json` goes up. Lower it in the commit that lowers the score. An `overrides` entry is one line; mind the comma of its neighbours.
- Existing tests are not edited. The tests of tasks 1.1, 2.1, 3.1 and 3.3 are not edited in the task after each.
- Keep `biome.json`'s limit for `packages/line-client/src/client.test.ts` at 25.
- A refactoring has no failing test. Its red state is the limit: lower the limit first, see `node scripts/complexity.mjs --check` fail, split, see it pass. Run that check by itself, never through `./verify`: after a failed `./verify`, a changed `biome.json` or test makes the next pass flagged.
- Run `./verify` once each task is green, then commit with the attribution line of the session.

## Dependencies between tasks

1.1 before 1.2, 2.1 before 2.2, 3.1 before 3.2 and 3.3 before 3.4: the tests must have passed on the old code. The groups are independent of each other, but all edit `biome.json`, so they run in sequence. 4.1 is last. After every task the build, the tests and the check pass.

## Review Focus

- A second `login()` while the first waits, at each waiting point: the first must send, log and store nothing more. Tested in 1.1.
- The PIN poll expires again and again: the login goes on after the tenth poll, as today. Tested in 1.1.
- LINE answers the QR poll with 400 or 403 because the scan was faster: the login goes on. Tested in 1.1.
- LINE refuses the certificate check with another code or nested code: the login fails and asks for no PIN. Tested in 1.1.
- A later template fails on a message that an earlier one read: the message still counts. Tested in 2.1.
- Two wrong arguments in one call: the same field as before is refused. No test sends two; the bodies keep their order, which the reviewer checks against `design.md`.

---

### Task 1.1: Tests for the login

**Files:**
- Test: `packages/line-client/src/client.test.ts`

- [ ] **Step 1:** Add `initStorageKey` to the import from `./signer`:

```ts
import { getHmac, initStorageKey, signForAccount } from './signer';
```

- [ ] **Step 2:** Add at the end of `describe('LineClient QR login')`, after the last `it`, where `makeLoginFetch` is in scope:

```ts
  type LoginFetch = (url: string, init?: RequestInit) => Promise<Response>;
  const EXPIRED_POLL = (): Response => httpErr(400, JSON.stringify({ statusCode: 410 }));

  /** The login fetch with other answers for one route, given in order; after the last one, the usual answer. */
  function loginFetchWith(route: string, answers: Array<() => Response>, verifyResponse = apiOk({}), pollCount = 1) {
    const { fetchFn: base, calls } = makeLoginFetch(verifyResponse);
    const fetchFn = vi.fn<LoginFetch>(async (url, init) => {
      const answer = url.includes(route) ? answers.shift() : undefined;
      const usual = await base(url, init);
      if (answer) return answer();
      if (!url.includes('createQrCode')) return usual;
      return apiOk({ callbackUrl: 'https://line.me/R/nv/QRLogin?sid=session-1', longPollingMaxCount: pollCount });
    });
    const callsTo = (part: string) => calls.filter(call => call.url.includes(part));
    return { fetchFn, callsTo };
  }

  /** Collects what is written to stderr from now on, also when an earlier test left its spy. */
  function captureLogs(): () => string {
    const stderr = vi.spyOn(process.stderr, 'write').mockClear().mockImplementation(() => true);
    return () => {
      const logs = stderr.mock.calls.map(([message]) => String(message)).join('');
      stderr.mockRestore();
      return logs;
    };
  }

  it('sends an empty certificate when none is given', async () => {
    const { fetchFn, callsTo } = loginFetchWith('none', []);
    const client = new LineClient(null, fetchFn);

    await client.login();
    await client.waitForCompletion();

    expect(callsTo('verifyCertificate')[0].body).toEqual([{ authSessionId: 'session-1', certificate: '' }]);
  });

  it.each([400, 403])('goes on after HTTP %i on the QR poll', async (status) => {
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [() => httpErr(status)], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForCompletion();

    expect(callsTo('checkQrCodeVerified')).toHaveLength(1);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('repeats a failed QR poll', async () => {
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [() => httpErr(500)], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);
    const logs = captureLogs();

    await client.login('saved-cert');
    await client.waitForCompletion();

    expect(callsTo('checkQrCodeVerified')).toHaveLength(2);
    expect(logs().split('\n').filter(line => line.includes('] checkQr'))).toEqual([
      '[LINE] checkQrCodeVerified attempt 1/2',
      '[LINE] checkQrCodeVerified failed',
      '[LINE] checkQrCodeVerified attempt 2/2',
    ]);
  });

  it('fails login when the last QR poll fails', async () => {
    const failed = () => httpErr(500);
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [failed, failed, failed], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');

    expect(callsTo('checkQrCodeVerified')).toHaveLength(2);
    expect(callsTo('verifyCertificate')).toHaveLength(0);
  });

  it.each([[1, 2], [10, 10]])('after %i expired PIN polls goes on with %i polls in all', async (expired, polls) => {
    const rejected = apiErr(10051, 'rejected', { code: 2 });
    const answers = Array.from({ length: expired }, () => EXPIRED_POLL);
    const { fetchFn, callsTo } = loginFetchWith('checkPinCodeVerified', answers, rejected);
    const client = new LineClient(null, fetchFn);
    const logs = captureLogs();

    await client.login('stale-cert');
    await client.waitForCompletion();

    expect(callsTo('checkPinCodeVerified')).toHaveLength(polls);
    expect(logs().split('\n').filter(line => line.includes('PIN') || line.includes('poll expired'))).toEqual([
      '[LINE] verifyCertificate: certificate rejected, proceeding with PIN',
      '[LINE] Waiting for PIN entry...',
      ...Array.from({ length: expired }, (_, i) =>
        `[LINE] checkPinCodeVerified poll expired (attempt ${i + 1}), retrying...`),
      '[LINE] PIN confirmed',
    ]);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('fails login on another error of the PIN poll', async () => {
    const rejected = apiErr(10051, 'rejected', { code: 2 });
    const { fetchFn, callsTo } = loginFetchWith('checkPinCodeVerified', [() => httpErr(400)], rejected);
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 400');

    expect(callsTo('checkPinCodeVerified')).toHaveLength(1);
    expect(callsTo('qrCodeLoginV2')).toHaveLength(0);
  });

  it.each<[string, () => Response]>([
    ['code 10051 with another nested code', () => apiErr(10051, 'x', { code: 3 })],
    ['another code with nested code 2', () => apiErr(10052, 'x', { code: 2 })],
    ['HTTP 400, code 10051 with another nested code', () => httpErr(400, JSON.stringify({ code: 10051, data: { code: 3 } }))],
    ['HTTP 400, another code with nested code 2', () => httpErr(400, JSON.stringify({ code: 10052, data: { code: 2 } }))],
  ])('fails login instead of entering PIN on %s', async (_name, answer) => {
    const { fetchFn, callsTo } = loginFetchWith('none', [], answer());
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow();

    expect(callsTo('createPinCode')).toHaveLength(0);
  });

  it.each([
    ['checkQrCodeVerified', apiOk({})],
    ['checkPinCodeVerified', apiErr(10051, 'rejected', { code: 2 })],
  ])('a new login aborts the running %s poll', async (route, verifyResponse) => {
    const { fetchFn: base } = makeLoginFetch(verifyResponse);
    let signal: AbortSignal | null | undefined;
    const fetchFn = vi.fn<LoginFetch>((url, init) => {
      if (!url.includes(route)) return base(url, init);
      signal ??= init?.signal;
      return new Promise<Response>(() => {});
    });
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    expect(signal!.aborted).toBe(false);
    void client.login('certificate-b');
    expect(signal!.aborted).toBe(true);
  });

  // The first login waits for `route`, a second login starts, then the answer arrives.
  it.each<[string, string, (() => Response) | null]>([
    ['a QR poll that fails', 'checkQrCodeVerified', () => httpErr(500)],
    ['a QR poll that counts as scanned', 'checkQrCodeVerified', () => httpErr(400)],
    ['an accepted certificate', 'verifyCertificate', () => apiOk({})],
    ['a rejected certificate', 'verifyCertificate', null],
    ['a created PIN', 'createPinCode', null],
    ['an entered PIN', 'checkPinCodeVerified', null],
    ['an expired PIN poll', 'checkPinCodeVerified', EXPIRED_POLL],
    ['the issued tokens', 'qrCodeLoginV2', null],
    ['the identity keys', 'getEncryptedIdentityV3', null],
  ])('a superseded login does nothing more after %s', async (_name, route, answer) => {
    const { fetchFn: base, calls } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    let release: (() => void) | undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    let superseded = false;
    const fetchFn = vi.fn<LoginFetch>(async (url, init) => {
      if (superseded) return new Promise<Response>(() => {});
      const usual = await base(url, init);
      if (url.includes('createQrCode')) {
        return apiOk({ callbackUrl: 'https://line.me/R/nv/QRLogin?sid=session-1', longPollingMaxCount: 2 });
      }
      if (!url.includes(route)) return usual;
      await held;
      return answer ? answer() : usual;
    });
    vi.mocked(initStorageKey).mockClear();
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(calls.some(call => call.url.includes(route))).toBe(true));
    superseded = true;
    void client.login('certificate-b');
    const pin = client.waitForPin();
    await vi.waitFor(() => expect(fetchFn.mock.lastCall![0]).toContain('createSession'));
    const requests = fetchFn.mock.calls.length;
    const logs = captureLogs();
    release!();
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(fetchFn.mock.calls).toHaveLength(requests);
    expect(logs()).not.toContain('PIN');
    expect(initStorageKey).not.toHaveBeenCalled();
    expect(client.isAuthenticated()).toBe(false);
    expect(client.getCompletedAuth()).toBeNull();
    if (route === 'createPinCode') await expect(Promise.race([pin, Promise.resolve('waiting')])).resolves.toBe('waiting');
  });

  it('a superseded login does not complete after the storage key is ready', async () => {
    const { fetchFn } = makeLoginFetch(apiOk({}));
    let release: (() => void) | undefined;
    vi.mocked(initStorageKey).mockClear();
    vi.mocked(initStorageKey).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined as never); }));
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    fetchFn.mockImplementation(() => new Promise<Response>(() => {}));
    void client.login('certificate-b');
    release!();
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(client.isAuthenticated()).toBe(false);
    expect(client.getCompletedAuth()).toBeNull();
  });
```

- [ ] **Step 3:** Run `pnpm exec vitest run packages/line-client/src/client.test.ts`. Expected: 183 passed, with `client.ts` unchanged. A failure means the test is wrong, not the code.
- [ ] **Step 4:** Run `pnpm run complexity packages/line-client/src/client.test.ts`. Expected: highest score 25, as before.
- [ ] **Step 5:** `./verify`, then commit: `test(line-client): cover failed, expired and superseded QR logins`

### Task 1.2: Split `completeLogin`

**Files:**
- Modify: `packages/line-client/src/client.ts:641-790`, the call in `login()` (line 619), the module functions above the class
- Modify: `biome.json`, limit of `packages/line-client/src/client.ts`

**Interfaces** (all private to the file):

```ts
// Internal: one login() call. `generation` tells whether a newer call replaced it.
interface LoginAttempt {
  generation: number;
  authSessionId: string;
  signal: AbortSignal;
}
function isCertificateRejection(err: unknown): boolean

// methods of LineClient
private async completeLogin(attempt: LoginAttempt, certificate: string | null, longPollingMaxCount: number): Promise<void>
private isSuperseded(attempt: LoginAttempt): boolean
private async waitForQrScan(attempt: LoginAttempt, longPollingMaxCount: number): Promise<void>
private async verifyCertificate(attempt: LoginAttempt, certificate: string | null): Promise<boolean> // accepted?
private async confirmPin(attempt: LoginAttempt): Promise<void>
private async waitForPinEntry(attempt: LoginAttempt): Promise<void>
private async establishSession(attempt: LoginAttempt): Promise<void>
```

- [ ] **Step 1:** Set the limit of `client.ts` in `biome.json` from 52 to 24. Run `node scripts/complexity.mjs --check`. Expected: it fails for `completeLogin` with 52.
- [ ] **Step 2:** Write `completeLogin` like this. The checks for a superseded login after each helper are needed, although the helpers check too (`design.md`, `completeLogin`):

```ts
await this.waitForQrScan(attempt, longPollingMaxCount);
if (this.isSuperseded(attempt)) return;

const certificateAccepted = await this.verifyCertificate(attempt, certificate);
if (this.isSuperseded(attempt)) return;

if (certificateAccepted) {
  this.loginPinResolve?.(null);
  this.loginPinResolve = null;
} else {
  await this.confirmPin(attempt);
  if (this.isSuperseded(attempt)) return;
}

await this.establishSession(attempt);
```

- [ ] **Step 3:** Move the old body into the helpers, with its comments and log lines. Both polls keep the options `{ longPoll: true, sessionId: authSessionId, signal }` with the signal of the attempt. After a successful poll both return at once, without a check of their own: the caller checks, and with one more check `waitForQrScan` would score 16:
  - `waitForQrScan`: the QR loop. Success, a superseded login and HTTP 400/403 return; other errors repeat; the last one throws. In the `catch`, the line `checkQrCodeVerified failed` is written before the check for a superseded login, as today.
  - `verifyCertificate`: `true` when the request succeeds. In the `catch`: superseded returns `false`, then an error that is no `isCertificateRejection` is thrown, then the line `certificate rejected, proceeding with PIN` is written and `false` returned.
  - `confirmPin`: `createPinCode`, check, resolve `loginPinResolve` with the PIN and clear it, write `Waiting for PIN entry...`, `waitForPinEntry`, check, write `PIN confirmed`.
  - `waitForPinEntry`: the loop of 10 polls. Success and a superseded login return; only HTTP 400 with `apiStatus` 410 repeats, with its log line counting from 1; other errors throw. After the tenth expired poll it returns normally.
  - `establishSession`: everything from `qrCodeLoginV2` to `pendingAuthSessionId = null`, with its three checks.
- [ ] **Step 4:** In `login()`, call `this.completeLogin({ generation, authSessionId, signal: abortController.signal }, this.pendingCertificate, this.pendingLongPollingMaxCount)`. The `.catch` after it stays.
- [ ] **Step 5:** Run the `Verify:` command of task 1.2. Expected: 183 passed in `client.test.ts`, and the check passes. `pnpm run complexity packages/line-client/src/client.ts` shows `walkHistory` 24 as the highest, and at most 14 for the functions above. Read these scores: with the limit of the file at 24, `--check` does not prove 15.
- [ ] **Step 6:** `./verify`, then commit: `refactor(line-client): split the QR login into its steps`

### Task 2.1: Tests for the template check

**Files:**
- Test: `packages/bank-mcp/src/ledger/template-check.test.ts`

- [ ] **Step 1:** Add to `describe('template check: overlaps and newly read')`, after `counts two written templates against each other`:

```ts
it('counts a message once in the pair of two written templates, and ignores one that no template reads', async () => {
  messages('PAY 1 THB', 'nothing');
  const effect = await check(set(), set(PAY, ANY), ['pay', 'any']);
  expect(effect.overlaps.pairs).toMatchObject([{ template: 'pay', other: 'any', messages: 1 }]);
  expect(effect).toMatchObject({ notChecked: 0, newlyRead: { count: 1 }, noLongerRead: 0 });
});

it('lists the pair with the most messages first', async () => {
  messages('GET 1 THB', 'PAY 2 THB', 'PAY 3 THB');
  const effect = await check(set(PAY, GET), set(PAY, GET, ANY), ['any']);
  expect(effect.overlaps.pairs.map((pair) => [pair.other, pair.messages])).toEqual([['pay', 2], ['get', 1]]);
  expect(effect.overlaps.messages).toBe(3);
});
```

- [ ] **Step 2:** Add to `describe('template check: unknown readings and limits')`, after `knows nothing of a message whose earlier template failed, …`:

```ts
it('keeps what an earlier template read when a later one fails', async () => {
  messages('PAY 1 THB');
  await ingest(set());
  regex.failing.set(ANY.pattern, 'timeout');
  const effect = await refresher.templateEffect(OWNER, snapshot({ before: set(), after: set(PAY, ANY), written: ['pay'] }));
  expect(effect.newlyRead.count).toBe(1);
  expect(effect.notChecked).toBe(1);
});
```

- [ ] **Step 3:** Run the `Verify:` command of task 2.1. Expected: 26 passed, with `template-check.ts` unchanged.
- [ ] **Step 4:** `./verify`, then commit: `test(bank-mcp): cover overlaps and failures in the template check`

### Task 2.2: Split `checkWrite`

**Files:**
- Modify: `packages/bank-mcp/src/ledger/template-check.ts:95-207`
- Modify: `biome.json`, remove the entry of `packages/bank-mcp/src/ledger/template-check.ts`

**Interfaces** (all private to the file; `checkWrite` keeps its exported signature):

```ts
/** What the active templates make of one message. */
interface MessageReading {
  reads: Array<TemplateMatch<NamedTemplate>>;
  /** A template that had to run failed or was stopped. */
  unchecked: boolean;
  /** That happened before any template read the message, so what the ledger would take is not known. */
  unknown: boolean;
}
type OverlapPairs = Map<string, TemplateEffect['overlaps']['pairs'][number]>;
/** The ledger that the readings are compared with. */
interface LedgerView { store: LedgerStore; owner: string; base: string; rules: MerchantRules }
/** What the write would change in the ledger. */
interface LedgerChanges {
  newlyCount: number;
  newly: Map<NamedTemplate, Array<{ message: SourceMessage; values: LoggedValues }>>;
  changed: TemplateEffect['changed'];
  noLongerRead: number;
}

function newTallies(templates: readonly NamedTemplate[]): Map<NamedTemplate, Tally>
async function runTemplate(regex: RegexExecutorPort, template: NamedTemplate, tally: Tally, text: string): Promise<TemplateMatch<NamedTemplate> | null | 'failed'>
async function readMessage(regex: RegexExecutorPort, templates: readonly NamedTemplate[], tallies: ReadonlyMap<NamedTemplate, Tally>, text: string, firstReadOnly: boolean): Promise<MessageReading>
function addOverlaps(pairs: OverlapPairs, written: ReadonlySet<string>, message: SourceMessage, reads: MessageReading['reads']): boolean // any overlap?
function addNewlyRead(changes: LedgerChanges, ledger: LedgerView, template: NamedTemplate, message: SourceMessage, read: MessageRead): void
function addTransactionChange(changes: LedgerChanges, ledger: LedgerView, transaction: NonNullable<CheckedRecord['transaction']>, unreadable: CheckedRecord['unreadable'], read: MessageRead | null): void
```

- [ ] **Step 1:** Remove the entry from `biome.json`. Run `node scripts/complexity.mjs --check`. Expected: it fails for `checkWrite` with 73.
- [ ] **Step 2:** Move the parts:
  - `runTemplate`: a stopped template does not run. A `RegexExecutionError` outside `NOT_THE_TEMPLATES_FAULT` counts as a failure and stops the template at `FAILURE_LIMIT`; every other error is thrown. Each `'failed'` answer adds 1 to `tally.messages`.
  - `readMessage`: runs the templates in order. A failure sets `unchecked`, and `unknown` only while `reads` is empty. With `firstReadOnly` it stops at the first read.
  - `addOverlaps`: the two loops over `reads`; it answers `seen.size > 0`.
  - `addNewlyRead` and `addTransactionChange`: the branches for a message without and with a stored transaction. In the second, `checked` comes first, then a message no template reads, then the reread.
- [ ] **Step 3:** The loop of `checkWrite` then reads (`firstReadOnly` is `writtenNames.size === 0`, set before the loop with the comment about overlaps):

```ts
for (const { id, createdAtMs, text, imported, unreadable, transaction } of records) {
  const message: SourceMessage = { id, createdAtMs, text, imported };
  const templates = filterByTime(after.templates, createdAtMs);
  const { reads, unchecked, unknown } = await readMessage(regex, templates, tallies, text, firstReadOnly);
  if (unchecked) notChecked += 1;
  if (addOverlaps(pairs, writtenNames, message, reads)) overlapping += 1;

  if (unknown || !source || base === null) continue;
  const ledger: LedgerView = { store, owner, base, rules };
  const [first] = reads;
  const read = first ? readFacts(first, after.currency_aliases, createdAtMs, source.timezone) : null;
  if (transaction) addTransactionChange(changes, ledger, transaction, unreadable, read);
  else if (read) addNewlyRead(changes, ledger, first.template, message, read);
}
```

  The returned object stays as it is, reading `newlyCount`, `newly`, `changed` and `noLongerRead` from `changes`.
- [ ] **Step 4:** Run the `Verify:` command of task 2.2. Expected: all pass; the highest score of the file is `checkWrite` with 14.
- [ ] **Step 5:** `./verify`, then commit: `refactor(bank-mcp): split the check of a template write`

### Task 3.1: Tests for `list_transactions`

**Files:**
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`

- [ ] **Step 1:** Add before `describe('list_transactions answer')`:

```ts
describe('list_transactions period with one bound', () => {
  it.each([
    [{ date_from: '2026-06-01' }, { from: '2026-06-01', to: null }],
    [{ date_to: '2026-06-01' }, { from: null, to: '2026-06-01' }],
  ])('shows the period of %j', async (filter, period) => {
    expect((await list({ filter })).period).toEqual({ ...period, timezone: 'Asia/Bangkok' });
  });
});
```

- [ ] **Step 2:** Add to `describe('list_transactions arguments')`, before `advertises every filter field`:

```ts
it('tells where a filter field belongs, and that another argument does not exist', async () => {
  expect((await refused({ period: 'today' })).message).toBe('period belongs inside filter');
  expect((await refused({ page: 2 })).message).toBe('list_transactions has no argument "page"');
});
```

- [ ] **Step 3:** Run the `Verify:` command of task 3.1. Expected: 101 passed, with `list-transactions.ts` unchanged.
- [ ] **Step 4:** `./verify`, then commit: `test(bank-mcp): cover one-sided periods and refused arguments of list_transactions`

### Task 3.2: Split the handler of `list_transactions`

**Files:**
- Modify: `packages/bank-mcp/src/tools/list-transactions.ts:165-223`
- Modify: `biome.json`, remove the entry of `packages/bank-mcp/src/tools/list-transactions.ts`

**Interfaces** (all private to the file; import the types `TransactionFilter`, `LedgerStore` and `ResolvedFilter`):

```ts
/** The checked arguments of one call. */
interface ListRequest {
  filter: TransactionFilter; ids: string[] | undefined; order: (typeof ORDERS)[number];
  withText: boolean; withChanges: boolean; withSummary: boolean;
  limit: number; query: string; cursor: ReturnType<typeof readCursor>;
}
type ListedPage = ReturnType<LedgerStore['listTransactions']>;

function refuseUnknownArguments(input: Record<string, unknown>): void
function parseRequest(input: Record<string, unknown>): ListRequest
/** The token that accepts the page, `null` when the list is not one to review in ingest order. */
function pageAckToken(owner: string, request: ListRequest, period: ResolvedFilter['period'], page: ListedPage): string | null
/** Reads the page and its figures with no await in between, so all show one state. */
function readAnswer(store: LedgerStore, owner: string, request: ListRequest, resolved: ResolvedFilter, refreshed: readonly SourceRefresh[]): Record<string, unknown>
```

- [ ] **Step 1:** Remove the entry from `biome.json`. Run `node scripts/complexity.mjs --check`. Expected: it fails for the handler with 43.
- [ ] **Step 2:** Move the code in its order. `parseRequest` calls `refuseUnknownArguments` first and ends with `readCursor`. `readAnswer` holds everything after the refresh and is not `async`. The handler keeps:

```ts
const request = parseRequest(input);
const { filter, ids, cursor } = request;
const resolved = store.resolveFilter(owner, filter, cursor && { from: cursor.period[0], to: cursor.period[1] });
if (ids) store.requireTransactions(owner, ids);
const refreshed = await deps.refresher.refresh(owner, resolved.sources);
return readAnswer(store, owner, request, resolved, refreshed);
```

- [ ] **Step 3:** Run the `Verify:` command of task 3.2. Expected: all pass; the highest score of the file is 7.
- [ ] **Step 4:** `./verify`, then commit: `refactor(bank-mcp): split the handler of list_transactions`

### Task 3.3: Tests for `manage_accounts`

**Files:**
- Test: `packages/bank-mcp/src/tools/ledger-tools.test.ts`

- [ ] **Step 1:** Add to `describe('accounts and cards')`, before `refuses a card under a card, in every way to ask for it`:

```ts
  it('lists accounts of a source only with both of its fields, and changes only the identifier of a card', async () => {
    await setupLedger('u-alice');
    const card = await addCard(await addAccount('Savings'), 'Visa', 'x1');
    expect(body(await call({ action: 'list_accounts', provider: 'line' })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'source_id' } });
    expect(body(await call({ action: 'update_card', card_id: card, identifier: 'x2' })).card)
      .toMatchObject({ name: 'Visa', identifier: 'x2', revision: 2 });
  });
```

- [ ] **Step 2:** Add to `describe('request_range')`, before `reports a failure only in its own answer`:

```ts
  it('fetches a single day', async () => {
    const seen: number[] = [];
    liveFetch = (_chat, sinceMs, untilMs) => { seen.push(sinceMs, untilMs); return served([]); };
    expect(await range({ ...JANUARY, date_to: '2026-01-01' })).toMatchObject({ range: { status: 'done', date_to: '2026-01-01' } });
    expect(seen).toEqual([Date.parse('2026-01-01T00:00:00+07:00'), Date.parse('2026-01-02T00:00:00+07:00') - 1]);
  });
```

- [ ] **Step 3:** Run the `Verify:` command of task 3.3. Expected: 47 passed, with `manage-accounts.ts` unchanged.
- [ ] **Step 4:** `./verify`, then commit: `test(bank-mcp): cover single fields and a single day in manage_accounts`

### Task 3.4: Split `planAction`

**Files:**
- Modify: `packages/bank-mcp/src/tools/manage-accounts.ts:141-288`
- Modify: `biome.json`, remove the entry of `packages/bank-mcp/src/tools/manage-accounts.ts`

**Interfaces** (all private to the file):

```ts
type LedgerDeps = Pick<BankToolDeps<Principal>, 'ledger' | 'refresher'>;
function planAction(action: Action, input: Record<string, unknown>, deps: LedgerDeps, owner: string): Perform
// and one function of this shape per action below:
function planAddSource(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform
```

- [ ] **Step 1:** Remove the entry from `biome.json`. Run `node scripts/complexity.mjs --check`. Expected: it fails for `planAction` with 41.
- [ ] **Step 2:** Move the body of each `case` unchanged into its function, with `deps.ledger` as `ledger`: `planAddSource`, `planGetSource`, `planUpdateSource`, `planUpdateSettings`, `planAddAccount`, `planListAccounts`, `planUpdateAccount`, `planAddCard`, `planListCards`, `planUpdateCard`, and `planRequestRange`, which takes `{ ledger, refresher }`. Each `case` becomes `return planX(input, deps, owner);`. `list_sources` and `get_settings` stay in the `switch`. Do not merge the repeated `=== undefined ? undefined : …` into a helper.
- [ ] **Step 3:** Run the `Verify:` command of task 3.4. Expected: all pass; the highest score of the file is 5.
- [ ] **Step 4:** `./verify`, then commit: `refactor(bank-mcp): split the plans of manage_accounts by action`

### Task 4.1: Record the scores

**Files:**
- Modify: `openspec/changes/refactor-four-most-complex-functions/handoff.md`

- [ ] **Step 1:** Run `pnpm run complexity` on each of the four files. Write a table to `handoff.md`: function, score before (73, 52, 43, 41), score after, and the functions split out with their scores; then the limit of each file before and after. The pull request text takes this table (issue #217, last criterion).
- [ ] **Step 2:** Run the `Verify:` command of task 4.1. Expected: the diff of `biome.json` removes three entries and changes 52 to 24, nothing else; `./verify` passes.
- [ ] **Step 3:** Commit: `docs: record the complexity scores of the refactoring`

The pull request title is `refactor: bring the four most complex functions to the complexity limit`.
