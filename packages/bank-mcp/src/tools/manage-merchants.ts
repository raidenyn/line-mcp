import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { invalidArgument } from '../ledger/errors';
import { UNCATEGORISED } from '../ledger/filter';
import type { WriteKeys } from '../ledger/ledger-store';
import { codeKey } from '../ledger/merchants';
import { requestHash } from '../ledger/request-hash';
import { LIST_MAX, labelKey, optionalIdempotencyKey, optionalRevision, parseText } from '../ledger/validation';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage } from './paging';

const TOOL = 'manage_merchants';
const ACTIONS = ['add_merchant', 'list_merchants', 'update_merchant', 'delete_merchant'] as const;
type Action = (typeof ACTIONS)[number];

const WRITE_KEYS = ['idempotency_key', 'expected_revision'] as const;

/** The fields each action may use besides `action`; anything else is `invalid_argument`. */
const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
  add_merchant: ['name', 'patterns', 'categories', ...WRITE_KEYS],
  list_merchants: ['limit', 'cursor'],
  update_merchant: ['name', 'new_name', 'patterns', 'categories', ...WRITE_KEYS],
  delete_merchant: ['name', ...WRITE_KEYS],
};

const DESCRIPTION =
  'Keep the merchants of the signed-in owner, which give the transactions of the expense ledger their categories. ' +
  `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
  'add_merchant needs name, patterns and categories; update_merchant needs name and what changes: new_name, patterns or categories; delete_merchant needs name. ' +
  'A pattern is compared with the whole merchant_code of a transaction, without regard to case; * stands for any text, also none, so "Grab*" matches "GRAB_1234". ' +
  'A transaction whose code one merchant matches gets its category when the merchant has one (state auto), or its categories as suggestions when it has several (state suggested). ' +
  'When no merchant matches, or more than one, it is unidentified. ' +
  'The category "internal transfer" keeps the transactions of a merchant, such as a card bill payment, out of income and spending. ' +
  'Every write is applied at once to all open transactions and to none that is checked; transactions in the answer gives how many changed and to which state. ' +
  'Give a merchant only the categories the owner named. ' +
  'A merchant is always named by its name. Names are compared without regard to case and returned as the owner wrote them. ' +
  'A merchant of a checked transaction cannot be deleted: conflict, with the number of uses. ' +
  'list_merchants comes in pages: follow next_cursor until it is null. ' +
  'Every write accepts idempotency_key and expected_revision; list_merchants does not. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const texts = (description: string): z.ZodOptional<z.ZodUnknown> =>
  z.unknown().optional().meta({ type: 'array', items: { type: 'string' }, description });

export function registerManageMerchants<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool(
    TOOL,
    {
      description: DESCRIPTION,
      // Loose, so that an argument the tool does not have is refused and not dropped.
      inputSchema: z.looseObject({
        action: field(`Required. One of ${ACTIONS.join(', ')}.`, 'string'),
        name: field('The name of the merchant, 1-200 characters. On update_merchant, its name now.', 'string'),
        new_name: field('For update_merchant: the new name, 1-200 characters.', 'string'),
        patterns: texts(`1 to ${LIST_MAX} texts for its merchant codes; * stands for any text. On update_merchant they replace all patterns.`),
        categories: texts(`1 to ${LIST_MAX} names of manage_categories, the likeliest first. On update_merchant they replace all categories.`),
        idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
        expected_revision: field(
          'Refuse the write with conflict when this does not match the current revision: of the merchant, or of the owner settings for add_merchant.',
          'integer',
        ),
        ...PAGING_FIELDS,
      }),
    },
    async (args) => {
      const input = args as Record<string, unknown>;
      const owner = context.principal.subject;
      return runTool(() => {
        const action = parseAction(input.action, ACTIONS);
        refuseUnusedFields(input, action, Object.keys(input), ['action', ...ALLOWED_FIELDS[action]]);
        // Every argument is checked before the store is asked, so a bad one is invalid_argument also before setup.
        const perform = planAction(action, input, deps, owner);
        const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
        return perform({
          tool: TOOL,
          idempotencyKey,
          requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
          expectedRevision: optionalRevision(input.expected_revision),
        });
      });
    },
  );
}

function planAction<P extends Principal>(
  action: Action, input: Record<string, unknown>, deps: BankToolDeps<P>, owner: string,
): (keys: WriteKeys) => Record<string, unknown> {
  switch (action) {
    case 'add_merchant': {
      const merchant = {
        name: parseNewName(input.name, 'name'), patterns: parsePatterns(input.patterns), categories: parseCategories(input.categories),
      };
      return (keys) => ({ ...deps.ledger.addMerchant(owner, merchant, keys) });
    }
    case 'list_merchants':
      return planListPage(input, 'merchants', undefined, (limit, after) => deps.ledger.merchantPage(owner, limit, after));
    case 'update_merchant': {
      const name = parseText(input.name, 'name');
      if (input.new_name === undefined && input.patterns === undefined && input.categories === undefined) {
        throw invalidArgument('action', 'update_merchant needs a new_name, patterns or categories');
      }
      const patch = {
        name: input.new_name === undefined ? undefined : parseNewName(input.new_name, 'new_name'),
        patterns: input.patterns === undefined ? undefined : parsePatterns(input.patterns),
        categories: input.categories === undefined ? undefined : parseCategories(input.categories),
      };
      return (keys) => ({ ...deps.ledger.updateMerchant(owner, name, patch, keys) });
    }
    case 'delete_merchant': {
      const name = parseText(input.name, 'name');
      return (keys) => ({ ...deps.ledger.deleteMerchant(owner, name, keys) });
    }
  }
}

function parseNewName(value: unknown, name: string): string {
  const text = parseText(value, name);
  if (labelKey(text) === UNCATEGORISED) throw invalidArgument(name, `"${UNCATEGORISED}" is a reserved name`);
  return text;
}

/** A list of 1 to 100 texts in the order given; of those with one key, the first. */
function parseList(value: unknown, name: string, keyOf: (text: string) => string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > LIST_MAX) {
    throw invalidArgument(name, `${name} must be a list of 1 to ${LIST_MAX} texts`);
  }
  const found = new Map<string, string>();
  for (const entry of value as unknown[]) {
    const text = parseText(entry, name);
    if (!found.has(keyOf(text))) found.set(keyOf(text), text);
  }
  return [...found.values()];
}

function parsePatterns(value: unknown): string[] {
  const patterns = parseList(value, 'patterns', codeKey);
  if (patterns.some((pattern) => /^[*\s]*$/.test(pattern))) {
    throw invalidArgument('patterns', 'a pattern needs text besides *, or it would match every merchant code');
  }
  return patterns;
}

function parseCategories(value: unknown): string[] {
  const categories = parseList(value, 'categories', labelKey);
  if (categories.some((name) => labelKey(name) === UNCATEGORISED)) {
    throw invalidArgument('categories', `"${UNCATEGORISED}" is no category: name the owner's categories`);
  }
  return categories;
}
