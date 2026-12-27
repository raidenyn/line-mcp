import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import * as requestClientModule from './request-client';
import { createServer, type ComposedServer } from './server';
import { fakeCreateRequestClient, mkdtemp } from './test-support';

const OWNER = `u${'1'.repeat(32)}`;
const AUTH_DATA = {
  accessToken: 'access', refreshToken: 'refresh', certificate: 'cert',
  wrappedNonce: 'nonce', kdfParameter1: 'k1', kdfParameter2: 'k2', mid: OWNER,
};
const ENTRIES = 500;

/** Every character of a string literal written as `\uXXXX`, the longest way JSON can send it. */
const escaped = (body: string): string => body.replace(/"(?:[^"\\]|\\.)*"/g, (literal) =>
  `"${[...(JSON.parse(literal) as string)].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}"`);

describe('the longest statement over HTTP', () => {
  let dataRoot: string;
  let server: ComposedServer;
  let client: Client;
  let url: URL;
  const headers = { Authorization: 'Bearer t' };

  beforeAll(async () => {
    dataRoot = mkdtemp('server-statement-size-');
    vi.spyOn(requestClientModule, 'createServerRequestClientFactory')
      .mockImplementation((deps) => fakeCreateRequestClient(deps.cache));
    server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }] });
    const { port } = await server.start();
    url = new URL(`http://127.0.0.1:${port}/mcp`);
    client = new Client({ name: 'statement-size-test', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  });

  afterAll(async () => {
    await client.close();
    await server.stop();
    vi.restoreAllMocks();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  let call: { name: string; arguments: Record<string, unknown> };

  beforeAll(async () => {
    const added = await client.callTool({
      name: 'manage_accounts',
      arguments: {
        action: 'add_account', provider: 'standalone', name: 'Bank', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      },
    });
    const { account } = added.structuredContent as { account: { id: string } };
    const entry = { page: 1, posting_date: '2026-01-02', description: 'ก'.repeat(200), direction: 'debit', billed_amount: '1.00' };
    call = {
      name: 'reconcile_transactions',
      arguments: {
        action: 'preview',
        statement: {
          account_id: account.id, statement_date: '2026-01-05', currency: 'THB', page_count: 1, pages: [1],
          sections: [{ entries: Array.from({ length: ENTRIES }, () => entry) }],
        },
      },
    };
    expect(Buffer.byteLength(JSON.stringify(call))).toBeGreaterThan(100 * 1024);
  });

  it('is previewed', async () => {
    const result = await client.callTool(call);
    expect(result.structuredContent).toMatchObject({ entries: ENTRIES });
  });

  it('is previewed with every character escaped', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: escaped(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: call })),
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(`"entries":${ENTRIES}`);
  });
});
