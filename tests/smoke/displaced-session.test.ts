import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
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
import { buildMockFixtures, MOCK_LEDGER_MID } from '../support/mock-line-server/fixtures';
import { prepareSeededDataRoot } from '../support/smoke-helpers';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const epochSeconds = Math.floor(Date.now() / 1000);

describe('Displaced LINE session', () => {
  let mock: RunningMock;

  beforeAll(async () => {
    mock = await startMockLineServer(PROJECT_ROOT);
  }, 60_000);

  afterAll(async () => {
    await mock.shutdown({ verify: true });
  }, 15_000);

  it('reports a session displaced by another sign-in as expired', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-displaced-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'displaced-session', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: { displaced_session: 2 },
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;
      const lastError = async (): Promise<unknown> => {
        const result = await client.callTool({ name: 'ledger_status', arguments: {} });
        expect(result.isError).toBeFalsy();
        return (result.structuredContent as { sources: Array<{ last_error: unknown }> }).sources[0].last_error;
      };

      const checkedAuth = async (): Promise<unknown> => {
        const result = await client.callTool({ name: 'ledger_health', arguments: { check_line_auth: true } });
        expect(result.isError).toBeFalsy();
        return (result.structuredContent as { line_auth: unknown }).line_auth;
      };

      const added = await client.callTool({
        name: 'manage_accounts',
        arguments: {
          action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
        },
      });
      expect(added.isError).toBeFalsy();
      expect(await lastError()).toBeNull();

      expect(await checkedAuth()).toBe('alive');

      await mock.displace();
      expect(await checkedAuth()).toBe('line_session_expired');
      expect(await lastError()).toEqual({
        code: 'line_session_expired', message: 'LINE session expired; log in again', at: expect.any(Number) as number,
      });

      const report = await mock.report();
      expect(report.verificationErrors).toEqual([]);
      expect(report.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
