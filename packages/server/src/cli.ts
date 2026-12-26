#!/usr/bin/env node
import * as path from 'path';
import type { AuthData } from '@raidenyn/line-client';
import { createServer } from './server';

// The executable owns process.cwd()/DATA_DIR resolution and all other
// environment configuration — server.ts's factory itself never reads
// DATA_DIR, and its ONLY other env reads (PORT/BASE_PATH/PUBLIC_URL, mirroring
// @raidenyn/line-mcp's own standalone.ts) are innocuous request-time
// defaults, not persistent-data paths. The one auth-affecting exception,
// the e2e test-token bypass, is resolved HERE and passed in explicitly so
// server.ts never touches TEST_TOKEN / LINE_AUTH_DATA itself. This is also
// the ONLY reader of BANK_REGEX_TIMEOUT_MS — passed to createServer as
// `regexTimeoutMs`; the executor (not this CLI) defaults and clamps it.
// It is also the only reader of BANK_REFRESH_INTERVAL_MS, passed as
// `bankRefreshIntervalMs`; `normalizeRefreshIntervalMs` defaults and bounds it.
// It is also the only reader of BANK_RECONCILIATION_WRITES, passed as
// `bankReconciliationWrites`; `parseSwitch` refuses any text but on and off.
function resolveDataRoot(): string {
  return process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
}

/**
 * Parses the BANK_REGEX_TIMEOUT_MS environment variable into a number for
 * the composed server's `ServerOptions.regexTimeoutMs`. Returns `undefined`
 * when the variable is unset or blank (the executor's own default applies)
 * and `NaN` when set to a non-numeric value (the executor treats NaN as the
 * 100 ms default via `normalizeRegexTimeoutMs`). This helper only parses;
 * it does NOT clamp — `normalizeRegexTimeoutMs` in `@raidenyn/bank-mcp`
 * remains the single place that defaults (100 ms) and clamps (10–1000 ms).
 */
export function resolveRegexTimeoutMs(raw: string | undefined): number | undefined {
  return parseMilliseconds(raw);
}

/** `undefined` for an unset or blank variable, else its number (`NaN` when it is none). */
export function parseMilliseconds(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  return Number(raw);
}

/** `on` or `off` in any case, `undefined` for an unset or blank variable; anything else stops the start. */
export function parseSwitch(name: string, raw: string | undefined): boolean | undefined {
  const value = raw?.trim().toLowerCase();
  if (!value) return undefined;
  if (value !== 'on' && value !== 'off') throw new Error(`${name} must be on or off`);
  return value === 'on';
}

function resolveTestAuth(): ReadonlyArray<{ token: string; authData: AuthData }> | undefined {
  const token = process.env.TEST_TOKEN;
  const authRaw = process.env.LINE_AUTH_DATA;
  if (!token || !authRaw) return undefined;
  try {
    const authData = JSON.parse(authRaw) as AuthData;
    process.stderr.write('[LINE] Test token seeded from TEST_TOKEN + LINE_AUTH_DATA\n');
    return [{ token, authData }];
  } catch {
    process.stderr.write('[LINE] Warning: failed to seed test token — LINE_AUTH_DATA is not valid JSON\n');
    return undefined;
  }
}

async function main(): Promise<void> {
  const server = createServer({
    dataRoot: resolveDataRoot(),
    testAuth: resolveTestAuth(),
    lineApiBaseUrl: process.env.LINE_API_BASE_URL,
    regexTimeoutMs: resolveRegexTimeoutMs(process.env.BANK_REGEX_TIMEOUT_MS),
    bankRefreshIntervalMs: parseMilliseconds(process.env.BANK_REFRESH_INTERVAL_MS),
    bankReconciliationWrites: parseSwitch('BANK_RECONCILIATION_WRITES', process.env.BANK_RECONCILIATION_WRITES),
  });
  await server.start();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stderr.write(`[cli] Received ${signal}, shutting down\n`);
    server.stop().then(
      () => process.exit(0),
      (err) => {
        process.stderr.write(`[cli] Error during shutdown: ${err}\n`);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Only auto-starts when this file is the process entry point — never when
// imported as a module (e.g. by a test exercising createServer directly).
if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`Fatal: ${err}\n`);
    process.exit(1);
  });
}
