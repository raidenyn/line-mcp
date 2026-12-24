import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { invalidArgument } from '../ledger/errors';
import { UNCATEGORISED } from '../ledger/filter';
import type { WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import { TAGS_MAX } from '../ledger/tags';
import { labelKey, optionalIdempotencyKey, optionalRevision, parseText } from '../ledger/validation';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage } from './paging';

const TOOL = 'manage_categories';
const ACTIONS = [
  'add_category', 'list_categories', 'rename_category', 'delete_category', 'add_tag', 'list_tags', 'rename_tag', 'delete_tag',
] as const;
type Action = (typeof ACTIONS)[number];

const WRITE_KEYS = ['idempotency_key', 'expected_revision'] as const;

/** The fields each action may use besides `action`; anything else is `invalid_argument`. */
const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
  add_category: ['name', ...WRITE_KEYS],
  list_categories: ['limit', 'cursor'],
  rename_category: ['name', 'new_name', ...WRITE_KEYS],
  delete_category: ['name', ...WRITE_KEYS],
  add_tag: ['name', ...WRITE_KEYS],
  list_tags: ['limit', 'cursor'],
  rename_tag: ['name', 'new_name', ...WRITE_KEYS],
  delete_tag: ['name', ...WRITE_KEYS],
};

const DESCRIPTION =
  'Keep the categories of the signed-in owner, by which the transactions of the expense ledger are sorted, and their tags, free labels such as a trip. ' +
  `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
  'The add and delete actions need name; the rename actions need name and new_name. ' +
  `A transaction has at most one category and up to ${TAGS_MAX} tags; classify_transactions puts tags on. ` +
  'A category or tag is always named by its name, here, in the filter of list_transactions and on its rows. ' +
  'Names are compared without regard to case and returned as the owner wrote them. ' +
  'Every owner has the built-in category "internal transfer", for money moved between their own accounts; it cannot be renamed or deleted. ' +
  `"${UNCATEGORISED}" is reserved: in a filter it means the transactions without a category. ` +
  'A rename shows on every transaction of the category at once. A category that a transaction is in or that a merchant has cannot be deleted: conflict, with the numbers of uses. ' +
  'A tag that a transaction carries cannot be deleted either: conflict, with their number. ' +
  'The lists come in pages: follow next_cursor until it is null. ' +
  'Every write accepts idempotency_key and expected_revision; the lists do not. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

export function registerManageCategories<P extends Principal>(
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
        name: field('The name of the category or tag, 1-200 characters. On a rename, its name now.', 'string'),
        new_name: field('For the rename actions: the new name, 1-200 characters.', 'string'),
        idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
        expected_revision: field(
          'Refuse the write with conflict when this does not match the current revision: of the category or tag, or of the owner settings for the add actions.',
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
    case 'add_category': {
      const name = parseNewName(input.name, 'name');
      return (keys) => deps.ledger.addCategory(owner, name, keys);
    }
    case 'list_categories':
      return planListPage(input, 'categories', undefined, (limit, after) => deps.ledger.categoryPage(owner, limit, after));
    case 'rename_category': {
      const name = parseText(input.name, 'name');
      const newName = parseNewName(input.new_name, 'new_name');
      return (keys) => deps.ledger.renameCategory(owner, name, newName, keys);
    }
    case 'delete_category': {
      const name = parseText(input.name, 'name');
      return (keys) => deps.ledger.deleteCategory(owner, name, keys);
    }
    case 'add_tag': {
      const name = parseNewName(input.name, 'name');
      return (keys) => deps.ledger.addTag(owner, name, keys);
    }
    case 'list_tags':
      return planListPage(input, 'tags', undefined, (limit, after) => deps.ledger.tagPage(owner, limit, after));
    case 'rename_tag': {
      const name = parseText(input.name, 'name');
      const newName = parseNewName(input.new_name, 'new_name');
      return (keys) => deps.ledger.renameTag(owner, name, newName, keys);
    }
    case 'delete_tag': {
      const name = parseText(input.name, 'name');
      return (keys) => deps.ledger.deleteTag(owner, name, keys);
    }
  }
}

/** A name to store: not the one that a filter reads as "no category". */
function parseNewName(value: unknown, name: string): string {
  const text = parseText(value, name);
  if (labelKey(text) === UNCATEGORISED) {
    throw invalidArgument(name, `"${UNCATEGORISED}" is reserved for transactions without a category`);
  }
  return text;
}
