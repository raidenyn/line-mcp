import * as fs from 'fs';
import * as path from 'path';
import { createTokenCodec } from '@raidenyn/mcp-runtime';
import { persistAuthData } from '@raidenyn/line-mcp';
import { MOCK_ACCOUNT_MID, type MockFixtures } from './mock-line-server/fixtures';

/** A data root with the signing secret and the sign-in of the mock account; returns a bearer token for it. */
export function prepareSeededDataRoot(input: {
  dataRoot: string;
  appPort: number;
  fixtures: MockFixtures;
  ttlSeconds?: number;
}): string {
  const secret = 'mock-mcp-signing-secret';
  fs.mkdirSync(input.dataRoot, { recursive: true });
  fs.writeFileSync(path.join(input.dataRoot, 'secret'), secret, 'utf8');
  persistAuthData(input.fixtures.seededAuth, 'Mock LINE Account', path.join(input.dataRoot, 'auth'));
  return createTokenCodec({
    secret,
    issuer: `http://localhost:${input.appPort}`,
    audience: `http://localhost:${input.appPort}/mcp`,
  }).issueAccessToken({ subject: MOCK_ACCOUNT_MID, scopes: ['line'], ttlSeconds: input.ttlSeconds ?? 3600 });
}
