import * as crypto from 'crypto';
import * as fs from 'fs';
import { join } from 'path';
import { z } from 'zod';
import { canonicalJson } from './ledger/request-hash';
import { TransactionTemplateSchema } from './transaction-parser';

export const NamedTemplateSchema = TransactionTemplateSchema.extend({
  name: z.string().min(1).describe('Unique name for this template within the chat'),
  valid_from: z.string().optional().describe(
    'ISO 8601 datetime with timezone offset e.g. "2025-03-01T00:00:00+07:00". ' +
    'Messages before this time skip this template. Omit for beginning of time.'
  ),
  valid_until: z.string().optional().describe(
    'ISO 8601 datetime with timezone offset e.g. "2025-02-28T23:59:59+07:00". ' +
    'Messages after this time skip this template. Omit if template is still active.'
  ),
  timezone: z.string().optional().describe(
    'IANA timezone of dates that the message writes without an offset, e.g. "Asia/Tokyo". ' +
    'Only the expense ledger uses it. Omit for the timezone of the source.'
  ),
  reversal: z.boolean().optional().describe(
    'true when the messages this template reads report a charge that the bank cancelled. ' +
    'The expense ledger marks their transactions as reversals and leaves them out of the totals.'
  ),
});
/** A saved template. A deactivated one has `active: false` and reads no message. */
export type NamedTemplate = z.infer<typeof NamedTemplateSchema> & { active?: false };

/** The templates of a chat in reading order, with its currency aliases. */
export interface TemplateSet {
  templates: NamedTemplate[];
  currency_aliases: Record<string, string>;
}

/** Changes with every change of a chat's templates or aliases, and only then. */
export function templateRevision({ templates, currency_aliases }: TemplateSet): string {
  return crypto.createHash('sha256').update(canonicalJson([templates, currency_aliases])).digest('hex');
}

/**
 * A template as the file holds it. Releases up to v0.2.0 do not know `active`,
 * so a deactivated template also gets a `valid_until` that ends before every
 * message, and keeps its own one beside it.
 */
type StoredTemplate = NamedTemplate & { active_valid_until?: string };
const BEFORE_EVERY_MESSAGE = '1970-01-01T00:00:00Z';

function toStored(template: NamedTemplate): StoredTemplate {
  if (template.active !== false) return template;
  const { valid_until: own, ...rest } = template;
  return { ...rest, valid_until: BEFORE_EVERY_MESSAGE, ...(own === undefined ? {} : { active_valid_until: own }) };
}

function fromStored(stored: StoredTemplate): NamedTemplate {
  if (stored.active !== false) return stored;
  const { active_valid_until: valid_until, ...template } = { ...stored, valid_until: undefined };
  return { ...template, valid_until };
}

const SAFE_MID_RE = /^[a-zA-Z0-9_-]+$/;

function safeFilePath(chatMid: string, storeDir: string): string {
  if (!SAFE_MID_RE.test(chatMid)) throw new Error(`Invalid chatMid: ${chatMid}`);
  return join(storeDir, `${chatMid}.json`);
}

export function loadTemplates(
  chatMid: string,
  storeDir: string,
): TemplateSet {
  const path = safeFilePath(chatMid, storeDir);
  let contents: string;
  try {
    contents = fs.readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { templates: [], currency_aliases: {} };
    }
    throw error;
  }

  const raw = JSON.parse(contents) as {
    currency_aliases?: Record<string, string>;
    templates?: StoredTemplate[];
  };
  const rawAliases: Record<string, string> = raw.currency_aliases ?? {};
  const rawTemplates = (raw.templates ?? []).map(fromStored);
  const migrated = rawTemplates.map((t) => {
    const pattern = currentPattern(t.pattern);
    return pattern === t.pattern ? t : { ...t, pattern };
  });
  if (migrated.some((t, i) => t !== rawTemplates[i])) {
    writeTemplates(chatMid, migrated, rawAliases, storeDir);
    process.stderr.write(
      `[LINE] Migrated template patterns for chat ${chatMid}: renamed legacy capture group names where safe\n`,
    );
  }
  return { templates: migrated, currency_aliases: rawAliases };
}

/**
 * A pattern as it is read back: the old group names `amount` and `currency` are
 * renamed, unless the new name is already there, which would make the regex invalid.
 */
export function currentPattern(pattern: string): string {
  let renamed = pattern;
  if (!/\(\?<original_amount>/.test(renamed)) renamed = renamed.replace(/\(\?<amount>/g, '(?<original_amount>');
  if (!/\(\?<original_currency>/.test(renamed)) renamed = renamed.replace(/\(\?<currency>/g, '(?<original_currency>');
  return renamed;
}

/*
 * Changes of a set. Each returns a new set in the form that `load` gives after
 * `save`, so that its revision is the one the chat will have.
 */

/** Replaces the template of that name in place, keeping whether it is deactivated, else adds it. */
export function withTemplate(set: TemplateSet, template: NamedTemplate): TemplateSet {
  const idx = set.templates.findIndex((t) => t.name === template.name);
  const current = { ...template, pattern: currentPattern(template.pattern) };
  const templates = [...set.templates];
  if (idx >= 0) templates[idx] = withActive(current, set.templates[idx].active !== false);
  else templates.push(current);
  return { templates, currency_aliases: { ...set.currency_aliases } };
}

/** `null` when the set has no template of that name. */
export function withTemplateActive(set: TemplateSet, name: string, active: boolean): TemplateSet | null {
  const idx = set.templates.findIndex((t) => t.name === name);
  if (idx < 0) return null;
  const templates = [...set.templates];
  templates[idx] = withActive(templates[idx], active);
  return { templates, currency_aliases: { ...set.currency_aliases } };
}

export function withoutTemplate(set: TemplateSet, name: string): TemplateSet | null {
  const templates = set.templates.filter((t) => t.name !== name);
  if (templates.length === set.templates.length) return null;
  return { templates, currency_aliases: { ...set.currency_aliases } };
}

export function withAlias(set: TemplateSet, alias: string, canonical: string): TemplateSet {
  return { templates: [...set.templates], currency_aliases: { ...set.currency_aliases, [alias]: canonical } };
}

export function withoutAlias(set: TemplateSet, alias: string): TemplateSet | null {
  if (!Object.hasOwn(set.currency_aliases, alias)) return null;
  const currency_aliases = { ...set.currency_aliases };
  delete currency_aliases[alias];
  return { templates: [...set.templates], currency_aliases };
}

function writeTemplates(
  chatMid: string,
  templates: NamedTemplate[],
  aliases: Record<string, string>,
  storeDir: string,
): void {
  const destination = safeFilePath(chatMid, storeDir);
  const serialized = JSON.stringify({ templates: templates.map(toStored), currency_aliases: aliases }, null, 2);
  fs.mkdirSync(storeDir, { recursive: true });
  const temporary = join(
    storeDir,
    `.${chatMid}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`,
  );

  try {
    fs.writeFileSync(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporary, destination);
  } catch (error) {
    try {
      fs.unlinkSync(temporary);
    } catch {
      // The temporary file may not have been created or may already be gone.
    }
    throw error;
  }
}

/** Loads a chat's set, applies a change and saves it. Returns false when the change found nothing. */
function changeSet(chatMid: string, storeDir: string, change: (set: TemplateSet) => TemplateSet | null): boolean {
  const set = change(loadTemplates(chatMid, storeDir));
  if (set === null) return false;
  writeTemplates(chatMid, set.templates, set.currency_aliases, storeDir);
  return true;
}

/** Saves a template under its name. Only `setTemplateActive` changes whether a saved one is active. */
export function upsertTemplate(chatMid: string, template: NamedTemplate, storeDir: string): void {
  changeSet(chatMid, storeDir, (set) => withTemplate(set, template));
}

function withActive({ active: _active, ...template }: NamedTemplate, active: boolean): NamedTemplate {
  return active ? template : { ...template, active: false };
}

/** Returns false when the chat has no template of that name. */
export function setTemplateActive(chatMid: string, name: string, active: boolean, storeDir: string): boolean {
  return changeSet(chatMid, storeDir, (set) => withTemplateActive(set, name, active));
}

export function deleteTemplate(chatMid: string, name: string, storeDir: string): boolean {
  return changeSet(chatMid, storeDir, (set) => withoutTemplate(set, name));
}

export function listTemplates(chatMid: string, storeDir: string): NamedTemplate[] {
  return loadTemplates(chatMid, storeDir).templates;
}

export function upsertAlias(
  chatMid: string,
  alias: string,
  canonical: string,
  storeDir: string,
): void {
  changeSet(chatMid, storeDir, (set) => withAlias(set, alias, canonical));
}

export function deleteAlias(
  chatMid: string,
  alias: string,
  storeDir: string,
): boolean {
  return changeSet(chatMid, storeDir, (set) => withoutAlias(set, alias));
}

export function listAliases(
  chatMid: string,
  storeDir: string,
): Record<string, string> {
  return loadTemplates(chatMid, storeDir).currency_aliases;
}

/** The active templates that are valid at a message's time. */
export function filterByTime(templates: NamedTemplate[], timestampMs: number): NamedTemplate[] {
  return templates.filter((t) => {
    if (t.active === false) return false;
    if (t.valid_from) {
      const from = new Date(t.valid_from).getTime();
      if (Number.isFinite(from) && timestampMs < from) return false;
    }
    if (t.valid_until) {
      const until = new Date(t.valid_until).getTime();
      if (Number.isFinite(until) && timestampMs > until) return false;
    }
    return true;
  });
}

/**
 * File-backed store for per-chat transaction templates and currency aliases,
 * bound to an explicit `storeDir` (one JSON file per chat MID beneath it). The
 * directory is injected — there is no implicit process.cwd()-derived default —
 * so the composed server, a standalone bank server, and tests can each point
 * it at their own data root. Templates and aliases are intentionally shared
 * across principals on one data root (the trusted-tenant model): the store is
 * keyed only by chatMid, never by owner.
 */
export class TemplateStore {
  constructor(private readonly storeDir: string) {}

  load(chatMid: string): TemplateSet {
    return loadTemplates(chatMid, this.storeDir);
  }

  /** Replaces the chat's templates and aliases in one atomic step. */
  save(chatMid: string, { templates, currency_aliases }: TemplateSet): void {
    writeTemplates(chatMid, templates, currency_aliases, this.storeDir);
  }

  upsert(chatMid: string, template: NamedTemplate): void {
    upsertTemplate(chatMid, template, this.storeDir);
  }

  setActive(chatMid: string, name: string, active: boolean): boolean {
    return setTemplateActive(chatMid, name, active, this.storeDir);
  }

  delete(chatMid: string, name: string): boolean {
    return deleteTemplate(chatMid, name, this.storeDir);
  }

  list(chatMid: string): NamedTemplate[] {
    return listTemplates(chatMid, this.storeDir);
  }

  upsertAlias(chatMid: string, alias: string, canonical: string): void {
    upsertAlias(chatMid, alias, canonical, this.storeDir);
  }

  deleteAlias(chatMid: string, alias: string): boolean {
    return deleteAlias(chatMid, alias, this.storeDir);
  }

  listAliases(chatMid: string): Record<string, string> {
    return listAliases(chatMid, this.storeDir);
  }
}
