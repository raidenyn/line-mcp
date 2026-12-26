import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import { LedgerError, invalidArgument } from '../ledger/errors';
import { parseLimit, parseLineSourceId } from '../ledger/validation';
import { readFromLine } from '../line-read-failure';
import { detectPresets } from '../preset-store';
import { RegexExecutionError } from '../regex-executor';
import { filterSampleMessages, pageSampleMessages, parseSampleDate, type SamplePosition } from '../sample-messages';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { truncateRawText } from './raw-text';

const COUNT_DEFAULT = 20;
const COUNT_MAX = 50;

const DESCRIPTION =
  'Fetch raw text messages from a LINE chat for regex template derivation. ' +
  'Use this BEFORE writing transaction templates: it shows raw message content with UTC timestamps ' +
  'so you can identify anchor strings, field boundaries, and when the bank changed its message format. ' +
  'Returns only text messages and notices sent as a flex message (images, stickers and other content are excluded), oldest first. ' +
  'A flex message is shown as its short text in square brackets, like in a chat export, with a second line "รายการ <merchant>" when its card has one. ' +
  'raw_text is shortened to 500 characters and then ends with "…". ' +
  'With since, the messages from that date come in pages of count: follow next_cursor with the same arguments until it is null. ' +
  'preset_suggestions names built-in presets that read messages of this answer which no saved template reads: ' +
  'apply one with manage_templates, action apply_preset.';

const INPUT = {
  chatMid: z.unknown().optional().meta({ type: 'string', description: 'Required. Chat MID from list_chats.' }),
  count: z.unknown().optional().meta({
    type: 'integer',
    description: `Most messages in one answer, 1 to ${COUNT_MAX}. Default ${COUNT_DEFAULT}. ` +
      'Without since, the newest count messages of the chat are read, and those without a text are left out.',
  }),
  since: z.unknown().optional().meta({ type: 'string', description: 'ISO date: messages from this date onwards, oldest first, in pages.' }),
  until: z.unknown().optional().meta({ type: 'string', description: 'ISO date: exclude messages after this date.' }),
  cursor: z.unknown().optional().meta({
    type: 'string', description: 'The next_cursor of the page before, with the same chatMid, since and until.',
  }),
};

const isId = (entry: unknown): entry is string => typeof entry === 'string' && entry !== '';

export function registerSampleMessages<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an unknown argument is refused and not dropped.
  server.registerTool('sample_messages', { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const principal = context.principal;
    return runTool(async () => {
      for (const name of Object.keys(input)) {
        if (!Object.hasOwn(INPUT, name)) {
          throw invalidArgument(name, `sample_messages has no argument ${JSON.stringify(name)}`);
        }
      }
      const chatMid = parseLineSourceId(input.chatMid, 'chatMid');
      const count = parseLimit(input.count, 'count', COUNT_DEFAULT, COUNT_MAX);
      const sinceMs = parseSampleDate(input.since, 'since');
      const untilMs = parseSampleDate(input.until, 'until');
      if (input.cursor !== undefined && sinceMs === undefined) {
        throw invalidArgument('cursor', 'cursor continues a call with since; repeat its arguments');
      }
      // Sampling needs no ledger; without one there is no source to refuse.
      deps.ledger?.requireChat(principal.subject, chatMid, 'chatMid');
      const query = queryHash({ chatMid, sinceMs, untilMs });
      const after = decodeCursor<SamplePosition>(input.cursor, 'messages', query, [isPosition, isId]);

      // Opening the reader is inside, because missing credentials fail there.
      const messages = await readFromLine(async () => {
        const reader = await deps.createMessageReader(principal);
        return sinceMs === undefined ? reader.getMessages(chatMid, count) : reader.getMessagesInRange(chatMid, sinceMs);
      });
      const { page, last } = pageSampleMessages(filterSampleMessages(messages, untilMs), count, after);

      return {
        messages: page.map((message) => ({
          time: new Date(parseInt(message.createdTime, 10)).toISOString(),
          raw_text: truncateRawText(message.text!),
        })),
        next_cursor: last === null ? null : encodeCursor('messages', query, last),
        // Matched on the full texts, not on the shortened ones.
        preset_suggestions: await suggestPresets(deps, chatMid, page),
      };
    });
  });
}

/** All or nothing: a template that cannot be run fails the call and is named. */
async function suggestPresets<P extends Principal>(
  deps: BankToolDeps<P>, chatMid: string, page: Parameters<typeof detectPresets>[1],
): ReturnType<typeof detectPresets> {
  try {
    return await detectPresets(deps.regex, page, deps.templates.load(chatMid).templates, deps.presets.loadAll());
  } catch (error) {
    if (!(error instanceof RegexExecutionError)) throw error;
    throw new LedgerError('internal_error', `The preset suggestions could not be worked out. ${error.message}`, {
      details: { reason: 'template_check_failed' },
    });
  }
}
