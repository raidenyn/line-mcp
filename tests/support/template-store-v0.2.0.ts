// The template loader of release v0.2.0, copied from
// packages/bank-mcp/src/template-store.ts at that tag; only the types are
// written out here. It proves that a rollback can read the current files, so
// it changes only when another release becomes the one to roll back to.
import * as crypto from 'crypto';
import * as fs from 'fs';
import { join } from 'path';

export interface NamedTemplate {
  name: string;
  pattern: string;
  amount_sign?: 'debit' | 'credit';
  date_format?: string;
  valid_from?: string;
  valid_until?: string;
}

const SAFE_MID_RE = /^[a-zA-Z0-9_-]+$/;

function safeFilePath(chatMid: string, storeDir: string): string {
  if (!SAFE_MID_RE.test(chatMid)) throw new Error(`Invalid chatMid: ${chatMid}`);
  return join(storeDir, `${chatMid}.json`);
}

export function loadTemplates(
  chatMid: string,
  storeDir: string,
): { templates: NamedTemplate[]; currency_aliases: Record<string, string> } {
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
    templates?: NamedTemplate[];
  };
  const rawAliases: Record<string, string> = raw.currency_aliases ?? {};
  const rawTemplates: NamedTemplate[] = raw.templates ?? [];
  const migrated = rawTemplates.map((t) => {
    let newPattern = t.pattern;
    // Only rename old group names to new ones if the new name isn't already present,
    // otherwise we'd create duplicate named capture groups (invalid regex).
    if (!/\(\?<original_amount>/.test(newPattern)) {
      newPattern = newPattern.replace(/\(\?<amount>/g, '(?<original_amount>');
    }
    if (!/\(\?<original_currency>/.test(newPattern)) {
      newPattern = newPattern.replace(/\(\?<currency>/g, '(?<original_currency>');
    }
    return newPattern === t.pattern ? t : { ...t, pattern: newPattern };
  });
  if (migrated.some((t, i) => t !== rawTemplates[i])) {
    writeTemplates(chatMid, migrated, rawAliases, storeDir);
    process.stderr.write(
      `[LINE] Migrated template patterns for chat ${chatMid}: renamed legacy capture group names where safe\n`,
    );
  }
  return { templates: migrated, currency_aliases: rawAliases };
}

function writeTemplates(
  chatMid: string,
  templates: NamedTemplate[],
  aliases: Record<string, string>,
  storeDir: string,
): void {
  const destination = safeFilePath(chatMid, storeDir);
  const serialized = JSON.stringify({ templates, currency_aliases: aliases }, null, 2);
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

export function upsertTemplate(chatMid: string, template: NamedTemplate, storeDir: string): void {
  const { templates, currency_aliases } = loadTemplates(chatMid, storeDir);
  const idx = templates.findIndex((t) => t.name === template.name);
  if (idx >= 0) templates[idx] = template;
  else templates.push(template);
  writeTemplates(chatMid, templates, currency_aliases, storeDir);
}

export function filterByTime(templates: NamedTemplate[], timestampMs: number): NamedTemplate[] {
  return templates.filter((t) => {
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
