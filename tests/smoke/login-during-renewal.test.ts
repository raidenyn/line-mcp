import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { loadStoredAuthRecord } from '@raidenyn/line-mcp';
import {
  startMockLineServer,
  reserveFreePort,
  createTemporaryDataRoot,
  startApplication,
  connectMcp,
  type RunningMock,
  type RunningApp,
  type McpConnection,
} from '../support/process-harness';
import { startLineHold } from '../support/line-hold';
import { buildMockFixtures, MOCK_ACCOUNT_MID } from '../support/mock-line-server/fixtures';
import { authorizeWithPkce, prepareSeededDataRoot } from '../support/smoke-helpers';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const epochSeconds = Math.floor(Date.now() / 1000);

describe('A login while a renewal of the same account waits for LINE', () => {
  let mock: RunningMock;
  beforeAll(async () => { mock = await startMockLineServer(PROJECT_ROOT); }, 60_000);
  afterAll(async () => { await mock.shutdown({ verify: true }); }, 15_000);

  it('leaves the new login on disk and in use', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-login-renewal-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    const line = await startLineHold(mock.origin, '/tokenRefresh', '/qrCodeLoginV2');
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'login-during-renewal', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: ['pin'], expectedRejections: {},
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'standalone', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;

      const duringLogin = client.callTool({ name: 'list_chats', arguments: {} });
      await line.holding;
      await authorizeWithPkce(app.origin, { expectPin: true });
      expect((await duringLogin).isError).toBeFalsy();

      const steps = line.sent.map(request => request.split(' ')[0]);
      // The read whose renewal was held goes first; the login waits in the queue behind it.
      expect(steps.indexOf('getEncryptedIdentityV3')).toBeGreaterThan(steps.indexOf('getAllChatMids'));
      const loginToken = line.sent[steps.indexOf('getEncryptedIdentityV3')].split(' ')[1];
      const stored = loadStoredAuthRecord(MOCK_ACCOUNT_MID, path.join(dataRoot, 'auth'));
      expect(stored?.accessToken).toBe(loginToken);
      line.sent.length = 0;
      expect((await client.callTool({ name: 'list_chats', arguments: {} })).isError).toBeFalsy();
      expect(new Set(line.sent.map(request => request.split(' ')[1]))).toEqual(new Set([loginToken]));
      expect((await mock.report()).verificationErrors).toEqual([]);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      await line.close();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
