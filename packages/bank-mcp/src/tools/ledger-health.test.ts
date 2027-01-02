import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { LineSessionState } from '@raidenyn/line-client';
import type { Principal, RequestContext } from '@raidenyn/mcp-runtime';
import { LedgerStore, type WriteKeys } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceError } from '../ledger/source-port';
import { registerBankTools, type BankToolDeps } from './index';

const NOW = Date.parse('2026-06-05T16:00:00Z');
const HOUR = 3_600_000;
const ALICE = 'u-alice-private';
const BOB = 'u-bob-private';
const EMPTY = {
  state: 'unconfigured', line_sources: 0, never_caught_up: 0, oldest_caught_up_at: null, newest_caught_up_at: null,
  last_errors: { line_session_expired: 0, unavailable: 0 }, line_auth: null,
};

let store: LedgerStore;
let server: McpServer;
let client: Client;
let owner: string;
const checkLineAuth = vi.fn<(principal: Principal) => Promise<LineSessionState>>();

/** Stands for everything that the tool must not touch. */
const untouchable = (name: string): never => new Proxy({}, {
  get: (_target, property) => { throw new Error(`${name}.${String(property)} was used`); },
}) as never;

let keys = 0;
const write = (): WriteKeys => ({ idempotencyKey: `key-${keys += 1}`, requestHash: 'hash' });

/** A LINE source, caught up `hoursAgo` unless that is `null`, whose latest catch-up then failed with `failure`. */
function lineSource(of: string, sourceId: string, hoursAgo: number | null, failure?: SourceError): void {
  const { source } = store.addSource(of, {
    provider: 'line', source_id: sourceId, label: `Label ${sourceId}`, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
  }, write());
  if (hoursAgo !== null) store.publishRefresh(of, [{ source, at: NOW - hoursAgo * HOUR }], []);
  if (failure) store.publishRefresh(of, [], [], [{ source, error: failure }]);
}

const call = (args: Record<string, unknown> = {}): Promise<CallToolResult> =>
  client.callTool({ name: 'ledger_health', arguments: args }) as Promise<CallToolResult>;

async function health(args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await call(args);
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Record<string, unknown>;
}

const database = (): Database.Database => (store as unknown as { db: Database.Database }).db;

/** Every row of every table, and how many rows this connection has changed. */
function everything(): unknown {
  const tables = database().prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all() as string[];
  return [database().prepare('SELECT total_changes()').pluck().get(), ...tables.map((name) => [name, database().prepare(`SELECT * FROM "${name}"`).all()])];
}

beforeEach(async () => {
  owner = ALICE;
  checkLineAuth.mockReset().mockResolvedValue('alive');
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => NOW });
  const deps: BankToolDeps<Principal> = {
    ledger: store, checkLineAuth, createMessageReader: () => { throw new Error('a message reader was opened'); },
    refresher: untouchable('refresher'), templates: untouchable('templates'), presets: untouchable('presets'), regex: untouchable('regex'),
  };
  const context = { get principal() { return { subject: owner, scopes: [] }; } } as unknown as RequestContext<Principal>;
  server = new McpServer({ name: 'health-test', version: '0.0.0' });
  registerBankTools(server, context, deps);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'health-client', version: '0.0.0' });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
});

describe('ledger_health', () => {
  it('is the only bank tool that is marked read-only', async () => {
    const { tools } = await client.listTools();
    expect(tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name)).toEqual(['ledger_health']);
    const tool = tools.find(({ name }) => name === 'ledger_health')!;
    expect(tool.annotations).toEqual({ readOnlyHint: true, openWorldHint: true });
    expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(['check_line_auth']);
  });

  it('answers an owner without a ledger with a success', async () => {
    expect(await health()).toEqual(EMPTY);
    expect(await health({ check_line_auth: true })).toEqual({ ...EMPTY, line_auth: 'alive' });
  });

  it('does not count an account without LINE', async () => {
    store.addStandaloneAccount(ALICE, { name: 'Cash', base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, write());
    expect(await health()).toEqual({ ...EMPTY, state: 'no_line_sources' });
    lineSource(ALICE, 'c-bank', 1);
    expect(await health()).toMatchObject({ state: 'configured', line_sources: 1, never_caught_up: 0 });
  });

  it('shows one stale source and one that was never caught up among fresh ones', async () => {
    lineSource(ALICE, 'c-fresh', 1);
    lineSource(ALICE, 'c-stale', 7 * 24);
    lineSource(ALICE, 'c-new', null);
    expect(await health()).toEqual({
      ...EMPTY, state: 'configured', line_sources: 3, never_caught_up: 1,
      oldest_caught_up_at: NOW - 7 * 24 * HOUR, newest_caught_up_at: NOW - HOUR,
    });
  });

  it('has no times when no source was ever caught up', async () => {
    lineSource(ALICE, 'c-new', null);
    expect(await health()).toEqual({ ...EMPTY, state: 'configured', line_sources: 1, never_caught_up: 1 });
  });

  it('counts recorded failures by kind, an unknown one as unavailable, and keeps the times', async () => {
    lineSource(ALICE, 'c-expired', 2, { code: 'session_expired', message: 'private text 1' });
    lineSource(ALICE, 'c-down', 3, { code: 'unavailable', message: 'private text 2' });
    lineSource(ALICE, 'c-odd', 4, { code: 'unavailable', message: 'private text 3' });
    database().prepare('UPDATE ledger_sources SET last_error = ? WHERE source_id = ?')
      .run(JSON.stringify({ code: 'private code', message: 'private text 3', at: NOW }), 'c-odd');
    const answer = await health();
    expect(answer).toEqual({
      ...EMPTY, state: 'configured', line_sources: 3, oldest_caught_up_at: NOW - 4 * HOUR, newest_caught_up_at: NOW - 2 * HOUR,
      last_errors: { line_session_expired: 1, unavailable: 2 },
    });
    expect(JSON.stringify(await call())).not.toMatch(/private|c-expired|c-down|c-odd|Label/);
  });

  it('answers each owner from their own sources and checks their own sign-in', async () => {
    lineSource(ALICE, 'c-shared', 5, { code: 'unavailable', message: 'x' });
    lineSource(ALICE, 'c-alice', 6);
    lineSource(BOB, 'c-shared', 1);
    expect(await health()).toMatchObject({ line_sources: 2, last_errors: { unavailable: 1 } });
    owner = BOB;
    expect(await health({ check_line_auth: true })).toEqual({
      ...EMPTY, state: 'configured', line_sources: 1, oldest_caught_up_at: NOW - HOUR, newest_caught_up_at: NOW - HOUR, line_auth: 'alive',
    });
    expect(checkLineAuth.mock.calls).toEqual([[expect.objectContaining({ subject: BOB })]]);
  });

  it.each([{}, { check_line_auth: false }])('does not check the sign-in for %j', async (args) => {
    expect((await health(args)).line_auth).toBeNull();
    expect(checkLineAuth).not.toHaveBeenCalled();
  });

  it.each([
    ['alive', 'alive'], ['session_expired', 'line_session_expired'], ['renewal_due', 'renewal_due'], ['unavailable', 'unavailable'],
  ] as const)('shows the checked state %s as %s', async (state, shown) => {
    checkLineAuth.mockResolvedValue(state);
    expect((await health({ check_line_auth: true })).line_auth).toBe(shown);
  });

  it('still answers the stored state when the check fails', async () => {
    lineSource(ALICE, 'c-bank', 1);
    checkLineAuth.mockRejectedValue(new Error('private text'));
    expect(await health({ check_line_auth: true })).toMatchObject({ state: 'configured', line_sources: 1, line_auth: 'unavailable' });
  });

  it.each([
    ['owner', { owner: BOB }], ['source_id', { source_id: 'c-bank', check_line_auth: true }], ['check_line_auth', { check_line_auth: 'true' }],
    ['check_line_auth', { check_line_auth: null }],
  ])('refuses %s in %j', async (field, args) => {
    const read = vi.spyOn(store, 'listSources');
    const result = await call(args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: 'invalid_argument', details: { field } } });
    expect(read).not.toHaveBeenCalled();
    expect(checkLineAuth).not.toHaveBeenCalled();
  });

  it('changes nothing for any input', async () => {
    lineSource(ALICE, 'c-bank', 1, { code: 'unavailable', message: 'x' });
    const before = everything();
    for (const args of [{}, { check_line_auth: true }, { check_line_auth: false }, { check_line_auth: 1 }, { owner: BOB }]) await call(args);
    owner = 'u-nobody';
    await call();
    expect(everything()).toEqual(before);
  });

  it('answers an unexpected failure without its text', async () => {
    vi.spyOn(store, 'listSources').mockImplementation(() => { throw new Error('private text'); });
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const result = await call();
    vi.restoreAllMocks();
    expect(result.structuredContent).toEqual({ error: { code: 'internal_error', message: 'Internal error in the ledger.' } });
  });
});
