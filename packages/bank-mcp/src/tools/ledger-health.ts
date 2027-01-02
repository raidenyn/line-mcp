import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LineSessionState } from '@raidenyn/line-client';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { LedgerError, invalidArgument } from '../ledger/errors';
import type { LedgerSource, LedgerStore } from '../ledger/ledger-store';
import { isLineSource } from '../ledger/source-port';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { refuseUnknownArguments } from './query';

const TOOL = 'ledger_health';

const DESCRIPTION =
  'Report how the automatic catch-up of the expense ledger is doing, without fetching, storing or changing anything. Meant for a script or monitor; ' +
  'to work with the ledger call ledger_status, which fetches new messages. ' +
  'The answer comes from what earlier catch-ups stored: state (unconfigured, no_line_sources or configured), the number of LINE sources, how many were never caught up, ' +
  'the oldest and the newest last successful catch-up in epoch milliseconds, and how many sources have a failed latest catch-up, by kind. ' +
  'It is no live check of LINE. With check_line_auth true it also asks LINE once whether the sign-in is accepted (line_auth), and never renews it.';

const INPUT = {
  check_line_auth: z.unknown().optional().meta({
    type: 'boolean', description: 'Also ask LINE with one request whether the sign-in of this owner is still accepted. Default false: nothing is sent to LINE.',
  }),
};

/** As `last_error` names it; the other states keep their names. */
const shownAuth = (state: LineSessionState): string => (state === 'session_expired' ? 'line_session_expired' : state);

function parseCheck(value: unknown): boolean {
  if (value !== undefined && typeof value !== 'boolean') throw invalidArgument('check_line_auth', 'check_line_auth must be true or false');
  return value === true;
}

/** The owner's sources, `null` before setup. */
function sourcesOf(ledger: Pick<LedgerStore, 'listSources'>, owner: string): LedgerSource[] | null {
  try {
    return ledger.listSources(owner).sources;
  } catch (error) {
    if (error instanceof LedgerError && error.code === 'setup_required') return null;
    throw error;
  }
}

/** Numbers and times only: nothing here says which source they are of. */
function toHealth(sources: readonly LedgerSource[] | null): Record<string, unknown> {
  const lines = (sources ?? []).filter(isLineSource);
  const times = lines.flatMap(({ last_caught_up_at: at }) => (at === null ? [] : [at])).sort((a, b) => a - b);
  const failures = lines.flatMap(({ last_error: error }) => (error === null ? [] : [error.code]));
  const expired = failures.filter((code) => code === 'line_session_expired').length;
  const configured = lines.length > 0 ? 'configured' : 'no_line_sources';
  return {
    state: sources === null ? 'unconfigured' : configured,
    line_sources: lines.length,
    never_caught_up: lines.length - times.length,
    oldest_caught_up_at: times.at(0) ?? null,
    newest_caught_up_at: times.at(-1) ?? null,
    last_errors: { line_session_expired: expired, unavailable: failures.length - expired },
  };
}

/** Takes only what it may use, so that no refresh and no write is within its reach. */
export function registerLedgerHealth<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  { ledger, checkLineAuth }: { ledger: Pick<LedgerStore, 'listSources'>; checkLineAuth: BankToolDeps<P>['checkLineAuth'] },
): void {
  server.registerTool(TOOL, {
    description: DESCRIPTION,
    // Loose, so that an argument the tool does not have, such as an owner, is refused and not dropped.
    inputSchema: z.looseObject(INPUT),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (args) => {
    const input = args as Record<string, unknown>;
    const principal = context.principal;
    return runTool(async () => {
      refuseUnknownArguments(TOOL, INPUT, input);
      const check = parseCheck(input.check_line_auth);
      const health = toHealth(sourcesOf(ledger, principal.subject));
      if (!check) return { ...health, line_auth: null };
      const auth = await checkLineAuth(principal).catch((): LineSessionState => 'unavailable');
      return { ...health, line_auth: shownAuth(auth) };
    });
  });
}
