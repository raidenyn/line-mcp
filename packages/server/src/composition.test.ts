import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'net';
import { createMcpHost } from '@raidenyn/mcp-runtime';
import { LineAuthProvider, FileCredentialStore, publicEndpointConfig, type LinePrincipal } from '@raidenyn/line-mcp';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LEDGER_INSTRUCTIONS } from '@raidenyn/bank-mcp';
import * as fs from 'fs';
import { buildComposedFixture, mkdtemp, type ComposedFixture } from './test-support';
import { buildRegistrations } from './registrations';

const AUTH_DATA_TEMPLATE = {
  accessToken: 'access', refreshToken: 'refresh', certificate: 'cert',
  wrappedNonce: 'nonce', kdfParameter1: 'k1', kdfParameter2: 'k2',
};

// The composed server's real tool/resource registration wiring, driven end to
// end over a real HTTP MCP client roundtrip — never just a registration-count
// assertion against a bare McpServer. Only the raw LINE network layer is
// faked (see test-support.ts); createMcpHost, the real registerLineTools/
// registerBankTools/registerLineResources/registerBankResources, and the
// real MCP protocol transport are all exercised as in production.
describe('composed server — tool/resource registration (real MCP roundtrip)', () => {
  let fixture: ComposedFixture;
  let authStoreDir: string;
  let httpServer: ReturnType<import('express').Express['listen']>;
  let client: Client;
  let transport: StreamableHTTPClientTransport;

  beforeAll(async () => {
    authStoreDir = mkdtemp('server-composition-auth-');
    // Reuse the REAL packaged docs/guide directory (not a synthetic stand-in)
    // so this test proves the actual shipped composed overview is reachable.
    fixture = buildComposedFixture(`${__dirname}/../docs/guide`);

    const credentialStore = new FileCredentialStore(authStoreDir);
    const authProvider = new LineAuthProvider({
      secret: 'test-secret',
      endpoints: publicEndpointConfig(0, ''),
      credentialStore,
      authStoreDir,
    });
    authProvider.seedTestToken('test-token', { ...AUTH_DATA_TEMPLATE, mid: 'u-test' });

    const host = createMcpHost<LinePrincipal>({
      name: 'test-composed',
      version: '0.0.0',
      instructions: LEDGER_INSTRUCTIONS,
      basePath: '',
      authProvider,
      registrations: buildRegistrations(fixture.deps),
    });

    httpServer = host.app.listen(0);
    await new Promise<void>((resolve) => httpServer.once('listening', resolve));
    const port = (httpServer.address() as AddressInfo).port;

    transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer test-token' } },
    });
    client = new Client({ name: 'composition-test', version: '0.0.0' });
    await client.connect(transport);
  });

  afterAll(async () => {
    await transport?.close().catch(() => {});
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await fixture?.cleanup();
    fs.rmSync(authStoreDir, { recursive: true, force: true });
  });

  it('lists exactly eighteen tools, with no duplicates', async () => {
    const result = await client.listTools();
    const names = result.tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length); // no duplicate registrations
    expect(names.sort()).toEqual(
      [
        'list_chats', 'get_messages', 'get_image', 'initiate_import', 'complete_import',
        'manage_templates', 'sample_messages',
        'ledger_status', 'ledger_health', 'manage_accounts', 'manage_categories', 'list_transactions',
        'manage_merchants', 'analyze_transactions', 'classify_transactions', 'add_transactions', 'adjust_transactions',
        'reconcile_transactions',
      ].sort(),
    );
  });

  it('offers the skill to install when a client connects, and in the description of ledger_status', async () => {
    const instructions = client.getInstructions() ?? '';
    for (const part of ['line://skills and', 'line://skills/expense-ledger', 'offer the owner to install it', 'only after a yes', 'do not offer it again']) {
      expect(instructions).toContain(part);
    }
    // Clients cut long instructions, Claude Code at 4096 characters by default; this leaves room for a stricter one.
    expect(instructions.length).toBeLessThan(2048);
    const { tools } = await client.listTools();
    const offering = tools.filter(({ description }) => description?.includes('line://skills/expense-ledger'));
    expect(offering.map(({ name }) => name)).toEqual(['ledger_status']);
    expect(offering[0].description).toMatch(/no skill named expense-ledger, offer the owner .* only after a yes\.$/);
  });

  it('tells the agent to add a template for a new message format', async () => {
    const { tools } = await client.listTools();
    const description = tools.find((tool) => tool.name === 'manage_templates')?.description;
    expect(description).toContain('add a new template with valid_from');
    expect(description).toContain('edit a template only to repair a mistake');
    const inputs = tools.find((tool) => tool.name === 'manage_templates')?.inputSchema.properties;
    expect(JSON.stringify(inputs)).toContain('active is ignored here');
  });

  it('lists one composed overview, eighteen tool guides and the skills with their index, with no duplicates', async () => {
    const result = await client.listResources();
    const uris = result.resources.map((r) => r.uri);
    expect(new Set(uris).size).toBe(uris.length); // no duplicate registrations
    const skills = uris.filter((uri) => uri.startsWith('line://skills'));
    expect([...skills].sort()).toEqual([
      'line://skills', 'line://skills/daily-report', 'line://skills/expense-ledger', 'line://skills/identify-merchant',
      'line://skills/on-board-owner', 'line://skills/period-report', 'line://skills/record-payment',
      'line://skills/save-statement',
    ]);
    // The index names the six skills, and not the one that only leads to it.
    const [index] = (await client.readResource({ uri: 'line://skills' })).contents;
    const rows = [...('text' in index ? index.text : '').matchAll(/^\| `([\w-]+)` \|/gm)].map(([, name]) => name);
    expect(rows.sort()).toEqual(['daily-report', 'identify-merchant', 'on-board-owner', 'period-report', 'record-payment', 'save-statement']);
    expect(uris.filter((uri) => !skills.includes(uri)).sort()).toEqual(
      [
        'line://guide',
        'line://guide/tools/list_chats',
        'line://guide/tools/get_messages',
        'line://guide/tools/get_image',
        'line://guide/tools/initiate_import',
        'line://guide/tools/complete_import',
        'line://guide/tools/sample_messages',
        'line://guide/tools/manage_templates',
        'line://guide/tools/ledger_status',
        'line://guide/tools/ledger_health',
        'line://guide/tools/manage_accounts',
        'line://guide/tools/manage_categories',
        'line://guide/tools/list_transactions',
        'line://guide/tools/manage_merchants',
        'line://guide/tools/analyze_transactions',
        'line://guide/tools/classify_transactions',
        'line://guide/tools/add_transactions',
        'line://guide/tools/adjust_transactions',
        'line://guide/tools/reconcile_transactions',
      ].sort(),
    );
  });

  it('reads the composed (eighteen-tool) overview at line://guide — not either package-relative one', async () => {
    const result = await client.readResource({ uri: 'line://guide' });
    const item = result.contents[0];
    expect(item.mimeType).toBe('text/markdown');
    expect('text' in item).toBe(true);
    if ('text' in item) {
      // The composed overview mentions both messenger AND bank workflows —
      // the trimmed line-mcp-only overview does not mention transaction
      // parsing at all (see packages/line-mcp/docs/guide/overview.md).
      expect(item.text).toMatch(/bank transaction/i);
      expect(item.text).toMatch(/list_transactions/);
      expect(item.text).toMatch(/list_chats/);
    }
  });

  it.each([
    ['line://skills', '`line://skills/period-report`'], ['line://skills', '`line://skills/identify-merchant`'],
    ['line://skills', '`line://skills/on-board-owner`'], ['line://skills/on-board-owner', '# on-board-owner'],
    ['line://skills', '`line://skills/daily-report`'], ['line://skills/daily-report', '# daily-report'],
    ['line://skills/period-report', '# period-report'], ['line://skills/identify-merchant', '# identify-merchant'],
    ['line://skills', '`line://skills/record-payment`'], ['line://skills/record-payment', '# record-payment'],
    ['line://skills', '`line://skills/save-statement`'], ['line://skills/save-statement', '# save-statement'],
  ])('reads %s with %s', async (uri, part) => {
    const [item] = (await client.readResource({ uri })).contents;
    expect(item).toMatchObject({ uri, mimeType: 'text/markdown' });
    expect('text' in item && item.text).toContain(part);
  });

  it('names the index of the skills in both overviews that serve it, and not in the one of the standalone server', async () => {
    const [composed] = (await client.readResource({ uri: 'line://guide' })).contents;
    expect('text' in composed && composed.text).toContain('`line://skills`');
    const overview = (name: string): string => fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8');
    expect(overview('bank-mcp')).toContain('`line://skills`');
    expect(overview('line-mcp')).not.toContain('line://skills');
  });

  const REMOVED = ['get_transactions', 'summarize_transactions'];

  it.each(REMOVED)('answers %s as an unknown tool', async (name) => {
    const result = await client.callTool({ name, arguments: {} });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(`Tool ${name} not found`);
  });

  it('names no removed tool in any tool definition or guide', async () => {
    const texts = [JSON.stringify(await client.listTools())];
    const { resources } = await client.listResources();
    for (const { uri } of resources) texts.push(JSON.stringify(await client.readResource({ uri })));
    // The two overviews that only the packages serve on their own.
    for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
    expect(texts).toHaveLength(resources.length + 3);
    for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
  });

});
