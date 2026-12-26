import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { dayMs, startOfDay } from '../ledger/dates';
import { fetchError, invalidArgument } from '../ledger/errors';
import type { RangeRequestResult } from '../ledger/refresh';
import type { SourceProvider } from '../ledger/source-port';
import { requestHash } from '../ledger/request-hash';
import {
  LABEL_MAX,
  normalizeCurrency,
  normalizeTimezone,
  optionalIdempotencyKey,
  optionalNullableString,
  optionalRevision,
  optionalString,
  parseLineSourceId,
  parseDay,
  parseText,
} from '../ledger/validation';
import type { WriteKeys } from '../ledger/ledger-store';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage, planSourcePage } from './paging';

const ACTIONS = [
  'add_source',
  'get_source',
  'list_sources',
  'update_source',
  'get_settings',
  'update_settings',
  'add_account',
  'list_accounts',
  'update_account',
  'add_card',
  'list_cards',
  'update_card',
  'request_range',
] as const;
type Action = (typeof ACTIONS)[number];

const DAY_MS = 86_400_000;

const PROVIDERS = ['line', 'standalone'] as const;
const LINE_ONLY = ['line'] as const;

/** The fields of `add_account` that only the other provider takes. */
const OTHER_PROVIDER_FIELDS: Record<SourceProvider, readonly string[]> = {
  line: ['timezone', 'review_from', 'base_currency', 'owner_timezone'],
  standalone: ['source_id'],
};

const WRITE_KEYS = ['idempotency_key', 'expected_revision'] as const;

/** The declared fields each action may use; anything else is `invalid_argument`. */
const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
  add_source: [
    'provider', 'source_id', 'label', 'timezone', 'review_from',
    'base_currency', 'owner_timezone', ...WRITE_KEYS,
  ],
  get_source: ['provider', 'source_id'],
  list_sources: ['limit', 'cursor'],
  update_source: ['provider', 'source_id', 'label', 'timezone', 'review_from', ...WRITE_KEYS],
  get_settings: [],
  update_settings: ['timezone', 'base_currency', ...WRITE_KEYS],
  add_account: [
    'provider', 'source_id', 'name', 'identifier', 'timezone', 'review_from', 'base_currency', 'owner_timezone', ...WRITE_KEYS,
  ],
  list_accounts: ['provider', 'source_id', 'limit', 'cursor'],
  update_account: ['account_id', 'name', 'identifier', ...WRITE_KEYS],
  add_card: ['provider', 'account_id', 'name', 'identifier', ...WRITE_KEYS],
  list_cards: ['account_id', 'limit', 'cursor'],
  update_card: ['card_id', 'account_id', 'name', 'identifier', ...WRITE_KEYS],
  request_range: ['provider', 'source_id', 'date_from', 'date_to'],
};

const DECLARED_FIELDS = [
  'provider', 'source_id', 'label', 'timezone', 'review_from',
  'base_currency', 'owner_timezone', 'account_id', 'card_id', 'name', 'identifier',
  'date_from', 'date_to', 'limit', 'cursor', ...WRITE_KEYS,
] as const;

const DESCRIPTION =
  'Manage the expense ledger: its LINE chat sources, accounts without LINE (cash, a bank that sends nothing to LINE), the accounts of a source with the cards under them, and the owner settings (base currency, timezone). ' +
  `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
  'add_source needs provider "line", source_id (the chat MID), and for the first source base_currency and owner_timezone; label, timezone, review_from are optional. ' +
  'The list actions come in pages: follow next_cursor until it is null. ' +
  'get_source and update_source need provider and source_id. update_source changes label, timezone or review_from. ' +
  'An account without LINE has provider "standalone": add_account with that provider and a name creates it with a source of its own, ' +
  'also as the first record of a ledger (then with base_currency and owner_timezone), and answers settings, source and account. ' +
  'timezone and review_from are optional. Nothing is fetched for it, and request_range, sample_messages and manage_templates refuse it. ' +
  'Names of such accounts, and of the cards of one account, are unique. ' +
  'update_settings changes the owner timezone or repeats the base currency, which can never change after the first source. ' +
  'add_account with provider "line" needs source_id and name; add_card needs account_id, name and identifier, ' +
  'except with provider "standalone", where the identifier is optional. A card sits under an account, never under a card. ' +
  'identifier is the text that the messages of the bank carry for the account or card, exactly as account_identifier in list_transactions shows it: ' +
  'every transaction of the source with that identifier, stored before or after, belongs to it. ' +
  'request_range fetches the messages of a source from LINE again, from date_from to date_to, to close a gap in history: it needs provider, source_id and both dates. ' +
  'Transactions it adds need review whatever their date; stored ones keep their id. status is "done", "failed" with an error that no later answer repeats, ' +
  'or "running" after 15 seconds: the work goes on, and the same call takes its result later. ' +
  'With reached_start false LINE serves nothing as old as date_from: import a chat export for that. ' +
  'Every write accepts idempotency_key and expected_revision; read actions and request_range do not. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

export function registerManageAccounts<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool(
    'manage_accounts',
    {
      description: DESCRIPTION,
      inputSchema: {
        action: field(`Required. One of ${ACTIONS.join(', ')}.`, 'string'),
        provider: field('"line" for a LINE chat, "standalone" for an account without LINE.', 'string'),
        source_id: field('The LINE chat MID of the source, a string of 1-100 letters, digits, underscores or hyphens; for an account without LINE the id the server made, which add_account does not take.', 'string'),
        label: field('A label for the source, up to 200 characters. On update_source, null clears it.', ['string', 'null']),
        timezone: field('The source own IANA timezone, on add_source and on add_account without LINE. On update_source, null returns it to the owner timezone.', ['string', 'null']),
        review_from: field('The first date to review, written YYYY-MM-DD, of a chat or of an account without LINE. Defaults to three calendar months before today.', 'string'),
        base_currency: field('The owner base currency as an ISO 4217 code. Required for the first source or account without LINE and never changes after.', 'string'),
        owner_timezone: field('The owner IANA timezone. Required for the first source or account without LINE; later changes use update_settings.', 'string'),
        account_id: field('The id of an account. On update_card, the account of the same source to move the card to. On list_cards, only its cards.', 'string'),
        card_id: field('The id of a card.', 'string'),
        name: field('A name for the account or card, 1-200 characters.', 'string'),
        identifier: field('What bank messages carry for this account or card, such as "x1234": the account_identifier of its transactions. Compared exactly. On an update, null clears it. For an account without LINE it is optional, and never a full card number.', ['string', 'null']),
        date_from: field('The first day to fetch again, YYYY-MM-DD in the owner timezone.', 'string'),
        date_to: field('The last day to fetch again, included. YYYY-MM-DD in the owner timezone.', 'string'),
        idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
        expected_revision: field('Refuse the write with conflict when this does not match the current revision.', 'integer'),
        ...PAGING_FIELDS,
      },
    },
    async (args) => {
      const input = args as Record<string, unknown>;
      const owner = context.principal.subject;
      return runTool(() => {
        const action = parseAction(input.action, ACTIONS);
        refuseUnusedFields(input, action, DECLARED_FIELDS, ALLOWED_FIELDS[action]);

        // Validate every field of the chosen action (including that an update
        // actually changes something) before hashing or touching the store, so
        // a bad argument is invalid_argument even before setup.
        const perform = planAction(action, input, deps, owner);
        const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
        const expectedRevision = optionalRevision(input.expected_revision);
        return perform({
          idempotencyKey,
          requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
          expectedRevision,
        });
      });
    },
  );
}

type Perform = (keys: WriteKeys) => Record<string, unknown> | Promise<Record<string, unknown>>;

type LedgerDeps = Pick<BankToolDeps<Principal>, 'ledger' | 'refresher'>;

/** The fields that create the owner settings with the first record. */
function parseSetup(input: Record<string, unknown>): { base_currency?: string; owner_timezone?: string } {
  return {
    base_currency: input.base_currency === undefined
      ? undefined
      : normalizeCurrency(input.base_currency, 'base_currency'),
    owner_timezone: input.owner_timezone === undefined
      ? undefined
      : normalizeTimezone(input.owner_timezone, 'owner_timezone'),
  };
}

function parseOwnTimezone(input: Record<string, unknown>): string | undefined {
  return input.timezone === undefined ? undefined : normalizeTimezone(input.timezone, 'timezone');
}

function parseReviewFrom(input: Record<string, unknown>): string | undefined {
  return input.review_from === undefined ? undefined : parseDay(input.review_from, 'review_from');
}

function planAddSource(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  if (input.provider === 'standalone') {
    throw invalidArgument('provider', 'add_source adds LINE chats; add an account without LINE with action add_account');
  }
  const provider = requireProvider(input.provider, LINE_ONLY);
  const sourceId = parseLineSourceId(input.source_id);
  const setup = parseSetup(input);
  const timezone = parseOwnTimezone(input);
  const label = optionalString(input.label, 'label', LABEL_MAX);
  const reviewFrom = parseReviewFrom(input);
  return (keys) => ledger.addSource(owner, {
    provider,
    source_id: sourceId,
    label,
    timezone,
    review_from: reviewFrom,
    ...setup,
  }, keys);
}

function planGetSource(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const provider = requireProvider(input.provider, PROVIDERS);
  const sourceId = parseLineSourceId(input.source_id);
  return () => ledger.getSource(owner, provider, sourceId);
}

function planUpdateSource(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const provider = requireProvider(input.provider, PROVIDERS);
  const sourceId = parseLineSourceId(input.source_id);
  const label = optionalNullableString(input.label, 'label', LABEL_MAX);
  const rawTimezone = optionalNullableString(input.timezone, 'timezone', 100);
  const timezone = rawTimezone === undefined || rawTimezone === null
    ? rawTimezone
    : normalizeTimezone(rawTimezone, 'timezone');
  const reviewFrom = parseReviewFrom(input);
  if (label === undefined && timezone === undefined && reviewFrom === undefined) {
    throw invalidArgument('action', 'update_source needs a label, a timezone or a review_from');
  }
  return (keys) => ledger.updateSource(owner, provider, sourceId, {
    label,
    timezone,
    review_from: reviewFrom,
  }, keys);
}

function planUpdateSettings(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const timezone = input.timezone === undefined
    ? undefined
    : normalizeTimezone(input.timezone, 'timezone');
  const baseCurrency = input.base_currency === undefined
    ? undefined
    : normalizeCurrency(input.base_currency, 'base_currency');
  if (timezone === undefined && baseCurrency === undefined) {
    throw invalidArgument('action', 'update_settings needs a timezone or a base_currency');
  }
  return (keys) => ledger.updateSettings(owner, {
    timezone,
    base_currency: baseCurrency,
  }, keys);
}

function planAddAccount(input: Record<string, unknown>, deps: LedgerDeps, owner: string): Perform {
  const provider = requireProvider(input.provider, PROVIDERS);
  const other = OTHER_PROVIDER_FIELDS[provider].find((name) => input[name] !== undefined);
  if (other !== undefined) {
    throw invalidArgument(other, `add_account with provider "${provider}" does not take ${other}`);
  }
  return provider === 'line' ? planAddLineAccount(input, deps, owner) : planAddStandaloneAccount(input, deps, owner);
}

function parseNewAccount(input: Record<string, unknown>): { name: string; identifier: string | null } {
  return {
    name: parseText(input.name, 'name'),
    identifier: input.identifier === undefined ? null : parseText(input.identifier, 'identifier'),
  };
}

function planAddLineAccount(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const sourceId = parseLineSourceId(input.source_id);
  const account = { source_id: sourceId, ...parseNewAccount(input) };
  return (keys) => ledger.addAccount(owner, account, keys);
}

function planAddStandaloneAccount(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const account = {
    ...parseNewAccount(input),
    ...parseSetup(input),
    timezone: parseOwnTimezone(input),
    review_from: parseReviewFrom(input),
  };
  return (keys) => ledger.addStandaloneAccount(owner, account, keys);
}

function planListAccounts(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  let within: { provider: SourceProvider; source_id: string } | undefined;
  if (input.provider !== undefined || input.source_id !== undefined) {
    within = { provider: requireProvider(input.provider, PROVIDERS), source_id: parseLineSourceId(input.source_id) };
  }
  return planListPage(input, 'accounts', within?.source_id, (limit, after) => ledger.accountPage(owner, within, limit, after));
}

function planUpdateAccount(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const accountId = parseText(input.account_id, 'account_id');
  const patch = parseAccountPatch(input);
  if (patch.name === undefined && patch.identifier === undefined) {
    throw invalidArgument('action', 'update_account needs a name or an identifier');
  }
  return (keys) => ledger.updateAccount(owner, accountId, patch, keys);
}

function planAddCard(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const provider = input.provider === undefined ? undefined : requireProvider(input.provider, PROVIDERS);
  // Only a card of a standalone account may be without one; it has to say so.
  const optional = provider === 'standalone' && input.identifier === undefined;
  const card = {
    provider,
    account_id: parseText(input.account_id, 'account_id'),
    name: parseText(input.name, 'name'),
    identifier: optional ? null : parseText(input.identifier, 'identifier'),
  };
  return (keys) => ledger.addCard(owner, card, keys);
}

function planListCards(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const accountId = input.account_id === undefined ? undefined : parseText(input.account_id, 'account_id');
  return planListPage(input, 'cards', accountId, (limit, after) => ledger.cardPage(owner, accountId, limit, after));
}

function planUpdateCard(input: Record<string, unknown>, { ledger }: LedgerDeps, owner: string): Perform {
  const cardId = parseText(input.card_id, 'card_id');
  const patch = {
    ...parseAccountPatch(input),
    account_id: input.account_id === undefined ? undefined : parseText(input.account_id, 'account_id'),
  };
  if (patch.name === undefined && patch.identifier === undefined && patch.account_id === undefined) {
    throw invalidArgument('action', 'update_card needs a name, an identifier or an account_id');
  }
  return (keys) => ledger.updateCard(owner, cardId, patch, keys);
}

function planRequestRange(input: Record<string, unknown>, { ledger, refresher }: LedgerDeps, owner: string): Perform {
  const provider = requireProvider(input.provider, LINE_ONLY);
  const sourceId = parseLineSourceId(input.source_id);
  const from = parseDay(input.date_from, 'date_from');
  const to = parseDay(input.date_to, 'date_to');
  if (from > to) throw invalidArgument('date_to', 'date_to must not be before date_from');
  return async () => {
    const { timezone } = ledger.getSettings(owner);
    const { source } = ledger.getSource(owner, provider, sourceId);
    // A day before 1970 starts at 0, which is before 0 in some timezones.
    const sinceMs = Math.max(0, startOfDay(timezone, dayMs(from)));
    const untilMs = Math.max(sinceMs, startOfDay(timezone, dayMs(to) + DAY_MS) - 1);
    const result = await refresher.requestRange(owner, source, { sinceMs, untilMs });
    return { range: { provider, source_id: sourceId, date_from: from, date_to: to, timezone, ...toRangeStatus(result) } };
  };
}

/** Validates one action's fields and returns the store call that performs it. */
function planAction(action: Action, input: Record<string, unknown>, deps: LedgerDeps, owner: string): Perform {
  switch (action) {
    case 'add_source':
      return planAddSource(input, deps, owner);
    case 'get_source':
      return planGetSource(input, deps, owner);
    case 'list_sources': {
      const readPage = planSourcePage(input);
      return () => readPage(deps.ledger, owner);
    }
    case 'update_source':
      return planUpdateSource(input, deps, owner);
    case 'get_settings':
      return () => ({ settings: deps.ledger.getSettings(owner) });
    case 'update_settings':
      return planUpdateSettings(input, deps, owner);
    case 'add_account':
      return planAddAccount(input, deps, owner);
    case 'list_accounts':
      return planListAccounts(input, deps, owner);
    case 'update_account':
      return planUpdateAccount(input, deps, owner);
    case 'add_card':
      return planAddCard(input, deps, owner);
    case 'list_cards':
      return planListCards(input, deps, owner);
    case 'update_card':
      return planUpdateCard(input, deps, owner);
    case 'request_range':
      return planRequestRange(input, deps, owner);
  }
}

function toRangeStatus(result: RangeRequestResult | null): Record<string, unknown> {
  if (result === null) {
    return {
      status: 'running',
      message: 'LINE is still being read and what it returns will be stored. Repeat this call to get the result.',
    };
  }
  if (!result.ok) return { status: 'failed', error: fetchError(result.error) };
  return {
    status: 'done',
    messages_found: result.messagesFound,
    transactions_added: result.transactionsAdded,
    reached_start: result.reachedStart,
  };
}

function parseAccountPatch(input: Record<string, unknown>): { name?: string; identifier?: string | null } {
  return {
    name: input.name === undefined ? undefined : parseText(input.name, 'name'),
    identifier: input.identifier === undefined || input.identifier === null
      ? input.identifier
      : parseText(input.identifier, 'identifier'),
  };
}

function requireProvider<P extends SourceProvider>(value: unknown, allowed: readonly P[]): P {
  if (value === undefined) {
    throw invalidArgument('provider', 'provider is required');
  }
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw invalidArgument('provider', `provider must be ${allowed.map((name) => `"${name}"`).join(' or ')}`);
  }
  return value as P;
}
