import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import { LedgerError, invalidArgument } from '../ledger/errors';
import type { WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import { snapshotWrite, type TemplateEffect, type WriteSnapshot } from '../ledger/template-check';
import {
  LINE_SOURCE_ID_RE, normalizeTimezone, optionalIdempotencyKey, parseLimit, parseText,
} from '../ledger/validation';
import { RegexExecutionError } from '../regex-executor';
import {
  NamedTemplateSchema, currentPattern, templateRevision, withAlias, withTemplate, withTemplateActive,
  withoutAlias, withoutTemplate, type NamedTemplate, type TemplateSet,
} from '../template-store';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { toLoggedValues } from './logged-values';
import { PAGING_FIELDS } from './paging';
import { truncateRawText } from './raw-text';

const TOOL = 'manage_templates';
const WRITE_ACTIONS = [
  'upsert', 'deactivate', 'reactivate', 'delete', 'upsert_alias', 'delete_alias', 'apply_preset',
] as const;
const LIST_ACTIONS = ['list', 'list_aliases', 'list_presets'] as const;
const ACTIONS = [...WRITE_ACTIONS, ...LIST_ACTIONS];
type WriteAction = (typeof WRITE_ACTIONS)[number];
type ListAction = (typeof LIST_ACTIONS)[number];
type Action = WriteAction | ListAction;

const WRITE_FIELDS = ['confirm_token', 'idempotency_key', 'expected_revision', 'limit', 'cursor'] as const;
const PAGE_FIELDS = ['limit', 'cursor'] as const;

/** The declared fields each action may use; anything else is `invalid_argument`. */
const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
  upsert: ['chatMid', 'template', ...WRITE_FIELDS],
  deactivate: ['chatMid', 'name', ...WRITE_FIELDS],
  reactivate: ['chatMid', 'name', ...WRITE_FIELDS],
  delete: ['chatMid', 'name', ...WRITE_FIELDS],
  upsert_alias: ['chatMid', 'alias', 'canonical', ...WRITE_FIELDS],
  delete_alias: ['chatMid', 'alias', ...WRITE_FIELDS],
  apply_preset: ['chatMid', 'preset_name', ...WRITE_FIELDS],
  list: ['chatMid', ...PAGE_FIELDS],
  list_aliases: ['chatMid', ...PAGE_FIELDS],
  list_presets: ['chatMid', ...PAGE_FIELDS],
};

const DECLARED_FIELDS = [
  'chatMid', 'template', 'name', 'alias', 'canonical', 'preset_name', ...WRITE_FIELDS,
] as const;

const PAIRS_SHOWN = 20;
const FAILING_SHOWN = 20;

const GUIDANCE =
  'When the bank changes its message format, add a new template with valid_from at the time of the change and leave the old one alone; ' +
  'edit a template only to repair a mistake in it.';

const PATTERN_RULES =
  'Required for action: upsert. Pattern rules: ' +
  'Use named capture groups — (?<original_amount>...) and (?<original_currency>...) are REQUIRED; ' +
  '(?<amount>...), (?<currency>...), (?<merchant>...), (?<date>...), (?<balance>...), (?<account>...) are optional. ' +
  '(?<amount>) captures the amount in the account currency when the message states one. ' +
  '(?<currency>) captures the account default currency (e.g. "THB"); (?<original_currency>) captures the transaction currency (e.g. "USD" for foreign spends). ' +
  'In the expense ledger, amount with currency is the base amount when that currency is the base currency; balance and account serve a cross-check. ' +
  'Pattern is compiled with the "s" flag (dotAll) — . matches newlines, enabling one pattern for bilingual messages. ' +
  'Backslashes must be doubled in JSON strings: \\\\d, \\\\s, \\\\. — but / does NOT need escaping. ' +
  'Bank messages often use non-breaking spaces (U+00A0) — use \\\\s+ instead of a literal space at word boundaries. ' +
  'amount_sign: "debit" is money out, "credit" money in, unless the captured amount has a sign. ' +
  'date_format hint: "DD/MM", "DD/MM/YYYY", or "DD/MM/YYYY HH:mm" — omit if date is already ISO-parseable. ' +
  'valid_from / valid_until: ISO 8601 with timezone offset, e.g. "2025-03-01T00:00:00+07:00". ' +
  'Messages outside this window skip this template — use when the bank changed its message format. ' +
  'timezone: IANA name for dates the message writes without an offset, when it differs from the timezone of the source. ' +
  'active is ignored here: use the actions deactivate and reactivate.';

const DESCRIPTION =
  'Create, update, deactivate, delete, or list saved transaction regex templates and currency aliases of a LINE chat. ' +
  'Templates are persisted in data/templates/<chatMid>.json and used by the expense ledger. ' +
  `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
  'Recommended workflow: call sample_messages first to inspect raw message text, ' +
  'then save the templates here, then add the chat as a source (manage_accounts) and call ledger_status or list_transactions. ' +
  'Every write is two calls. The first saves nothing and returns status "not_saved", the effect of the write on the messages your ' +
  'expense ledger has recorded for the chat, and a confirm_token. The effect shows overlaps with other active templates, newly read ' +
  'messages and the transactions that would change. Repeat the call with that confirm_token, and without cursor, to save. ' +
  'A write is refused with conflict when two active templates would read the same message, when a template of it fails to run, or when ' +
  'anything changed since the effect: ask for the effect again. idempotency_key and expected_revision belong to the confirming call. ' +
  `${GUIDANCE} ` +
  'After any change the next refresh of the expense ledger reads every recorded message of the chat again. ' +
  'The list actions come in pages: follow next_cursor until it is null. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

type FieldType = 'string' | 'integer';

function field(description: string, type: FieldType): z.ZodOptional<z.ZodUnknown> {
  return z.unknown().optional().meta({ type, description });
}

/** The template argument as `tools/list` shows it; the handler applies the schema itself. */
function templateField(): z.ZodOptional<z.ZodUnknown> {
  const json: Record<string, unknown> = { ...z.toJSONSchema(NamedTemplateSchema) };
  delete json.$schema;
  return z.unknown().optional().meta({ ...json, description: PATTERN_RULES });
}

/** What a write does to a chat's templates, worked out on the set that is saved now. */
interface Planned {
  after: TemplateSet;
  /** Templates the write saves or turns on, and that are active in `after`. */
  written: string[];
  /** Templates the write saves or applies that stay deactivated. */
  stillDeactivated: string[];
}
type Plan = (before: TemplateSet) => Planned;

interface Loaded extends Planned {
  before: TemplateSet;
}

/** A missing template or alias: `not_found`, or a changed state when a confirmation finds it gone. */
function missing(message: string): LedgerError {
  return new LedgerError('not_found', message);
}

export function registerManageTemplates<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool(
    TOOL,
    {
      description: DESCRIPTION,
      inputSchema: {
        chatMid: field('Chat MID from list_chats. Not needed for list_presets.', 'string'),
        action: field(
          `Required. One of ${ACTIONS.join(', ')}. ` +
          '"upsert" saves or replaces a template by name. "deactivate" keeps a template but lets it read no message, "reactivate" undoes that. ' +
          '"delete" removes a template. "list" returns the templates in reading order. ' +
          '"upsert_alias" maps a currency string of the messages to a code (alias "บาท", canonical "THB"), "delete_alias" removes one, ' +
          '"list_aliases" returns them. "list_presets" lists the built-in bank presets, "apply_preset" copies one into the chat.',
          'string',
        ),
        template: templateField(),
        name: field('Template name, for deactivate, reactivate and delete.', 'string'),
        alias: field('Currency string captured by regex, for upsert_alias and delete_alias.', 'string'),
        canonical: field('Currency code to normalise to, e.g. "THB", for upsert_alias.', 'string'),
        preset_name: field('Preset to apply, for apply_preset. list_presets shows the names.', 'string'),
        confirm_token: field('The token of the effect you accept: saves the write.', 'string'),
        idempotency_key: field('On the confirming call, a key of 1-200 characters: a repeat returns the stored answer.', 'string'),
        expected_revision: field('On the confirming call, refuse with conflict unless this is the revision of the chat templates.', 'string'),
        ...PAGING_FIELDS,
      },
    },
    async (args) => {
      const input = args as Record<string, unknown>;
      return runTool(async () => {
        const action = parseAction(input.action);
        for (const name of DECLARED_FIELDS) {
          if (input[name] !== undefined && !ALLOWED_FIELDS[action].includes(name)) {
            throw invalidArgument(name, `${name} is not used by action ${action}`);
          }
        }
        if (action === 'list_presets') return listPresets(input, deps);
        const chatMid = parseChatMid(input.chatMid);
        if (action === 'list') return listTemplates(chatMid, input, deps);
        if (action === 'list_aliases') return listAliases(chatMid, input, deps);
        const owner = context.principal.subject;
        if (input.confirm_token === undefined) {
          const plan = await planWrite(action, input, deps);
          return showEffect({ action, chatMid, owner, plan, input, deps });
        }
        // The key is looked up before anything that depends on the present state.
        const keys = confirmKeys(input);
        const replayed = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
        if (replayed !== undefined) return replayed;
        const plan = await planWrite(action, input, deps);
        return saveWrite({ action, chatMid, owner, plan, input, deps }, keys);
      });
    },
  );
}

interface Write<P extends Principal> {
  action: WriteAction;
  chatMid: string;
  owner: string;
  plan: Plan;
  input: Record<string, unknown>;
  deps: BankToolDeps<P>;
}

function load<P extends Principal>({ chatMid, plan, deps }: Write<P>): Loaded {
  const before = deps.templates.load(chatMid);
  return { before, ...plan(before) };
}

function snapshotOf<P extends Principal>(write: Write<P>, { before, after, written }: Loaded): WriteSnapshot {
  const { deps, owner, chatMid, action } = write;
  return snapshotWrite(deps.ledger, owner, chatMid, { action, before, after, written });
}

async function showEffect<P extends Principal>(write: Write<P>): Promise<Record<string, unknown>> {
  const { action, chatMid, owner, input, deps } = write;
  for (const name of ['idempotency_key', 'expected_revision'] as const) {
    if (input[name] !== undefined) throw invalidArgument(name, `${name} belongs to the confirming call`);
  }
  const limit = parseLimit(input.limit);
  const { cursor } = input;
  const query = without(input, ['limit', 'cursor']);
  const fingerprint = queryHash(query);
  const after = decodeCursor<[number]>(cursor, 'template_changes', fingerprint, [isPosition]);

  let planned = load(write);
  if (cursor === undefined) {
    const source = deps.ledger.findOwnSource(owner, chatMid);
    if (source) {
      await deps.refresher.refresh(owner, [source]);
      planned = load(write);
    }
  }
  const snapshot = snapshotOf(write, planned);
  const effect = await deps.refresher.templateEffect(owner, snapshot, { retryFailed: cursor === undefined });
  const changes = changedPage(effect, snapshot.base, after?.[0] ?? 0, limit, fingerprint);
  const revision = templateRevision(planned.before);
  if (cursor !== undefined) {
    return { status: 'not_saved', action, chatMid, revision, effect: { changed_transactions: changes } };
  }
  const blocked = blockedBy(effect, planned.written);
  return {
    status: 'not_saved',
    action,
    chatMid,
    revision,
    effect: effectAnswer(action, snapshot, effect, changes),
    still_deactivated: planned.stillDeactivated,
    blocked_by: blocked,
    confirm_token: snapshot.token,
    next: nextStep(action, blocked, snapshot.source !== null),
  };
}

/** The idempotency key of a confirming call, with the arguments it stands for: all but `limit`. */
function confirmKeys(input: Record<string, unknown>): WriteKeys {
  const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
  return {
    tool: TOOL,
    idempotencyKey,
    requestHash: idempotencyKey === undefined ? undefined : requestHash(without(input, ['limit'])),
  };
}

async function saveWrite<P extends Principal>(write: Write<P>, keys: WriteKeys): Promise<Record<string, unknown>> {
  const { action, chatMid, owner, input, deps } = write;
  if (input.cursor !== undefined) {
    throw invalidArgument('cursor', 'leave cursor out of the confirming call');
  }
  parseLimit(input.limit);
  const token = parseText(input.confirm_token, 'confirm_token');
  const expected = input.expected_revision === undefined
    ? undefined
    : parseText(input.expected_revision, 'expected_revision');
  // Again, with no await before the first look at the state: a call with the same key may have saved meanwhile.
  const meanwhile = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (meanwhile !== undefined) return meanwhile;
  /** The state the token was given for, or `conflict`. */
  const unchanged = (): { planned: Loaded; snapshot: WriteSnapshot } => {
    let planned: Loaded;
    try {
      planned = load(write);
    } catch (error) {
      // The effect was worked out, so the name was there: it was removed since. A missing preset is
      // found earlier, when the write is planned.
      if (error instanceof LedgerError && error.code === 'not_found') {
        throw outdated(templateRevision(deps.templates.load(chatMid)));
      }
      throw error;
    }
    const revision = templateRevision(planned.before);
    if (expected !== undefined && expected !== revision) {
      throw new LedgerError('conflict', 'The templates of this chat are at another revision.', {
        action: 'Ask for the effect again, without confirm_token.',
        details: { current_revision: revision },
      });
    }
    const snapshot = snapshotOf(write, planned);
    if (snapshot.token !== token) throw outdated(revision);
    return { planned, snapshot };
  };

  const { planned, snapshot } = unchanged();
  const effect = await deps.refresher.templateEffect(owner, snapshot);
  refuseBlocked(effect, planned.written, templateRevision(planned.before));
  return deps.ledger.write(owner, keys, () => {
    const { planned: current } = unchanged();
    deps.templates.save(chatMid, current.after);
    return {
      status: 'saved',
      action,
      chatMid,
      revision: templateRevision(current.after),
      still_deactivated: current.stillDeactivated,
      next: savedNext(current.stillDeactivated),
    };
  });
}

function outdated(revision: string): LedgerError {
  return new LedgerError('conflict', 'The templates, the messages or the arguments are not those of this effect.', {
    action: 'Ask for the effect again, without confirm_token.',
    details: { reason: 'effect_outdated', current_revision: revision },
  });
}

/** The names of the written templates that could not be run. */
function stoppedWritten(effect: TemplateEffect, written: readonly string[]): string[] {
  return effect.failing.filter((f) => f.stopped && written.includes(f.template)).map((f) => f.template);
}

function blockedBy(effect: TemplateEffect, written: readonly string[]): string[] {
  return [
    ...(effect.overlaps.pairs.length > 0 ? ['overlap'] : []),
    ...(stoppedWritten(effect, written).length > 0 ? ['failing_template'] : []),
  ];
}

function refuseBlocked(effect: TemplateEffect, written: readonly string[], revision: string): void {
  if (effect.overlaps.pairs.length > 0) {
    throw new LedgerError('conflict', 'Two active templates would read the same message.', {
      action: 'Deactivate the other template first, then ask for the effect again.',
      details: {
        reason: 'overlap',
        current_revision: revision,
        pairs: effect.overlaps.pairs.slice(0, PAIRS_SHOWN)
          .map(({ template, other, messages }) => ({ template, other_template: other, messages })),
      },
    });
  }
  const failing = stoppedWritten(effect, written);
  if (failing.length > 0) {
    throw new LedgerError('conflict', 'A template of this write fails to run on recorded messages.', {
      action: 'Fix its pattern, then ask for the effect again.',
      details: { reason: 'failing_template', current_revision: revision, templates: failing.slice(0, FAILING_SHOWN) },
    });
  }
}

/** The changed transactions after `after`, with `base` given whenever there are any. */
function changedPage(
  effect: TemplateEffect, base: string | null, after: number, limit: number, fingerprint: string,
): { count: number; items: Array<Record<string, unknown>>; next_cursor: string | null } {
  const rest = effect.changed.filter(({ seq }) => seq > after);
  const page = rest.slice(0, limit);
  return {
    count: effect.changed.length,
    items: page.map(({ id, before, after: values }) => ({
      id, old_values: toLoggedValues(before, base!), new_values: toLoggedValues(values, base!),
    })),
    next_cursor: rest.length > page.length
      ? encodeCursor('template_changes', fingerprint, [page[page.length - 1].seq])
      : null,
  };
}

function effectAnswer(
  action: WriteAction, { source, base, records }: WriteSnapshot, effect: TemplateEffect,
  changes: Record<string, unknown>,
): Record<string, unknown> {
  const aliasWrite = action === 'upsert_alias' || action === 'delete_alias';
  return {
    source_registered: source !== null,
    messages_checked: records.length,
    messages_not_checked: effect.notChecked,
    last_caught_up_at: source?.last_caught_up_at ?? null,
    last_error: source?.last_error ?? null,
    base_currency: base,
    ...(aliasWrite ? {} : {
      overlaps: {
        messages: effect.overlaps.messages,
        pairs: effect.overlaps.pairs.length,
        items: effect.overlaps.pairs.slice(0, PAIRS_SHOWN).map(({ template, other, messages, example }) => ({
          template,
          other_template: other,
          messages,
          example: { created_at: example.createdAtMs, raw_text: truncateRawText(example.text) },
        })),
      },
    }),
    failing_templates: effect.failing.slice(0, FAILING_SHOWN).map(({ template }) => template),
    newly_read: {
      count: effect.newlyRead.count,
      examples: effect.newlyRead.examples.map(({ template, message, values }) => ({
        template,
        created_at: message.createdAtMs,
        raw_text: truncateRawText(message.text),
        values: toLoggedValues(values, base!),
      })),
    },
    changed_transactions: changes,
    no_longer_read: effect.noLongerRead,
  };
}

function nextStep(action: WriteAction, blocked: readonly string[], registered: boolean): string {
  const steps: string[] = [];
  if (blocked.includes('overlap')) {
    steps.push('Not saved: two active templates would read the same message. Deactivate the other template first (action deactivate), then ask for this effect again.');
  }
  if (blocked.includes('failing_template')) {
    steps.push('Not saved: a template of this write failed to run on recorded messages. Fix its pattern and ask again.');
  }
  if (blocked.length === 0) {
    steps.push('Nothing is saved yet. To save, repeat this call with confirm_token and the same arguments, without cursor.');
  }
  if (action === 'upsert') steps.push(GUIDANCE);
  if (!registered) {
    steps.push('This chat is no source of your expense ledger, so no message was checked: manage_accounts add_source registers it.');
  }
  return steps.join(' ');
}

function savedNext(stillDeactivated: readonly string[]): string {
  const saved = 'Saved. The next refresh of the expense ledger reads every recorded message of the chat again.';
  return stillDeactivated.length === 0
    ? saved
    : `${saved} Still deactivated: ${stillDeactivated.map((n) => `'${n}'`).join(', ')}. Use action reactivate to use it again.`;
}

/** Those of `names` that are deactivated in the set. */
function deactivatedOf(set: TemplateSet, names: readonly string[]): string[] {
  return set.templates.filter((t) => t.active === false && names.includes(t.name)).map((t) => t.name);
}

function saved(after: TemplateSet, names: readonly string[]): Planned {
  const stillDeactivated = deactivatedOf(after, names);
  return { after, written: names.filter((n) => !stillDeactivated.includes(n)), stillDeactivated };
}

/** A change that writes no template. */
const unwritten = (after: TemplateSet): Planned => ({ after, written: [], stillDeactivated: [] });

/** A template the tool saves: its pattern compiles and its timezone is a canonical name. */
async function checkTemplate<P extends Principal>(
  template: NamedTemplate, field: string, context: string, deps: BankToolDeps<P>,
): Promise<NamedTemplate> {
  try {
    await deps.regex.validate(currentPattern(template.pattern), 's', context);
  } catch (error) {
    if (error instanceof RegexExecutionError && ['invalid', 'timeout', 'pattern_too_large'].includes(error.code)) {
      throw invalidArgument(`${field}.pattern`, error.message);
    }
    throw error;
  }
  return template.timezone === undefined
    ? template
    : { ...template, timezone: normalizeTimezone(template.timezone, `${field}.timezone`) };
}

/** Validates one write's own arguments and returns what it does to a set. */
async function planWrite<P extends Principal>(
  action: WriteAction, input: Record<string, unknown>, deps: BankToolDeps<P>,
): Promise<Plan> {
  switch (action) {
    case 'upsert': {
      if (input.template === undefined) throw invalidArgument('template', 'template is required for action: upsert');
      const parsed = NamedTemplateSchema.safeParse(input.template);
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        const field = ['template', ...issue.path].join('.');
        throw invalidArgument(field, `${field}: ${issue.message}`);
      }
      const template = await checkTemplate(parsed.data, 'template', `template "${parsed.data.name}"`, deps);
      return (before) => saved(withTemplate(before, template), [template.name]);
    }
    case 'deactivate':
    case 'reactivate': {
      const name = parseName(input.name, 'name');
      return (before) => {
        const after = withTemplateActive(before, name, action === 'reactivate');
        if (!after) throw missing(`No template named '${name}' found for this chat.`);
        return action === 'reactivate' ? saved(after, [name]) : unwritten(after);
      };
    }
    case 'delete': {
      const name = parseName(input.name, 'name');
      return (before) => {
        const after = withoutTemplate(before, name);
        if (!after) throw missing(`No template named '${name}' found for this chat.`);
        return unwritten(after);
      };
    }
    case 'upsert_alias': {
      const alias = parseName(input.alias, 'alias');
      const canonical = parseName(input.canonical, 'canonical');
      return (before) => unwritten(withAlias(before, alias, canonical));
    }
    case 'delete_alias': {
      const alias = parseName(input.alias, 'alias');
      return (before) => {
        const after = withoutAlias(before, alias);
        if (!after) throw missing(`No alias '${alias}' found for this chat.`);
        return unwritten(after);
      };
    }
    case 'apply_preset': {
      const presetName = parseName(input.preset_name, 'preset_name');
      const preset = deps.presets.get(presetName);
      if (!preset) {
        throw new LedgerError('not_found', `Preset '${presetName}' not found.`, {
          details: { available: Object.keys(deps.presets.loadAll()).sort() },
        });
      }
      const templates: NamedTemplate[] = [];
      for (const template of preset.templates) {
        templates.push(await checkTemplate(template, 'preset_name', `preset "${presetName}" template "${template.name}"`, deps));
      }
      return (before) => {
        let after = templates.reduce(withTemplate, before);
        for (const [alias, canonical] of Object.entries(preset.currency_aliases)) after = withAlias(after, alias, canonical);
        return saved(after, templates.map((t) => t.name));
      };
    }
  }
}

/** A name as it was given: templates and aliases are compared exactly. */
function parseName(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') throw invalidArgument(field, `${field} is required, as a text`);
  return value;
}

function parseAction(value: unknown): Action {
  if (value === undefined) throw invalidArgument('action', 'action is required');
  if (typeof value !== 'string' || !(ACTIONS as readonly string[]).includes(value)) {
    throw invalidArgument('action', `action must be one of ${ACTIONS.join(', ')}`);
  }
  return value as Action;
}

function parseChatMid(value: unknown): string {
  if (typeof value !== 'string' || !LINE_SOURCE_ID_RE.test(value)) {
    throw invalidArgument('chatMid', 'chatMid must be 1-100 letters, digits, underscores or hyphens');
  }
  return value;
}

/** The arguments without the named ones. */
function without(input: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([name]) => !names.includes(name)));
}

/** One page of a list sorted by a text, continuing after the last text returned. */
function textPage<T>(
  input: Record<string, unknown>, list: string, query: string, rows: readonly T[], key: (row: T) => string,
): { rows: T[]; next_cursor: string | null } {
  const limit = parseLimit(input.limit);
  const after = decodeCursor<[string]>(input.cursor, list, query, [(v): v is string => typeof v === 'string']);
  const rest = [...rows]
    .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
    .filter((row) => after === undefined || key(row) > after[0]);
  const page = rest.slice(0, limit);
  return {
    rows: page,
    next_cursor: rest.length > page.length ? encodeCursor(list, query, [key(page[page.length - 1])]) : null,
  };
}

function listTemplates<P extends Principal>(
  chatMid: string, input: Record<string, unknown>, deps: BankToolDeps<P>,
): Record<string, unknown> {
  const limit = parseLimit(input.limit);
  const query = queryHash({ chatMid });
  const from = decodeCursor<[number]>(input.cursor, 'templates', query, [isPosition])?.[0] ?? 0;
  const set = deps.templates.load(chatMid);
  const end = from + limit;
  return {
    chatMid,
    revision: templateRevision(set),
    templates: set.templates.slice(from, end),
    next_cursor: end < set.templates.length ? encodeCursor('templates', query, [end]) : null,
  };
}

function listAliases<P extends Principal>(
  chatMid: string, input: Record<string, unknown>, deps: BankToolDeps<P>,
): Record<string, unknown> {
  const set = deps.templates.load(chatMid);
  const { rows, next_cursor } = textPage(
    input, 'aliases', queryHash({ chatMid }), Object.entries(set.currency_aliases), ([alias]) => alias,
  );
  return {
    chatMid,
    revision: templateRevision(set),
    aliases: rows.map(([alias, canonical]) => ({ alias, canonical })),
    next_cursor,
  };
}

function listPresets<P extends Principal>(input: Record<string, unknown>, deps: BankToolDeps<P>): Record<string, unknown> {
  const { rows, next_cursor } = textPage(
    input, 'presets', '', Object.entries(deps.presets.loadAll()), ([name]) => name,
  );
  return {
    presets: rows.map(([name, preset]) => ({
      name,
      description: preset.description,
      template_count: preset.templates.length,
      currency_alias_count: Object.keys(preset.currency_aliases).length,
    })),
    next_cursor,
  };
}
