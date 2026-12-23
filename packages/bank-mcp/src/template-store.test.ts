import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

vi.mock('fs', async importOriginal => {
  const original = await importOriginal<typeof import('fs')>();
  return {
    ...original,
    readFileSync: vi.fn(original.readFileSync),
    writeFileSync: vi.fn(original.writeFileSync),
    renameSync: vi.fn(original.renameSync),
  };
});

const { mkdtempSync, rmSync, writeFileSync, readFileSync } = fs;
// The real fs bindings, captured before any mockImplementation overrides them.
// Used by tests that need to write partial bytes to a mocked-failure target.
const realWriteFileSync = fs.writeFileSync.getMockImplementation() as typeof fs.writeFileSync;
import {
  loadTemplates,
  upsertTemplate,
  deleteTemplate,
  listTemplates,
  filterByTime,
  upsertAlias,
  deleteAlias,
  listAliases,
  setTemplateActive,
  templateRevision,
  TemplateStore,
  withTemplate,
  withTemplateActive,
  withoutTemplate,
  withAlias,
  withoutAlias,
  type TemplateSet,
  NamedTemplate,
} from './template-store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'line-tmpl-'));
});
afterEach(() => {
  vi.clearAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const TMPL_A: NamedTemplate = {
  name: 'uob-debit-v1',
  pattern: 'spent\\s+(?<original_currency>THB)\\s+(?<original_amount>[\\d,.]+)',
  amount_sign: 'debit',
  valid_until: '2025-02-28T23:59:59+07:00',
};
const TMPL_B: NamedTemplate = {
  name: 'uob-debit-v2',
  pattern: 'deducted\\s+(?<original_currency>THB)\\s+(?<original_amount>[\\d,.]+)',
  amount_sign: 'debit',
  valid_from: '2025-03-01T00:00:00+07:00',
};

describe('loadTemplates', () => {
  it('returns empty array for missing file', () => {
    const result = loadTemplates('mid123', dir);
    expect(result.templates).toEqual([]);
  });

  it('throws when an existing file contains malformed JSON', () => {
    writeFileSync(join(dir, 'mid123.json'), '{"templates":[');

    expect(() => loadTemplates('mid123', dir)).toThrow();
  });

  it('propagates a non-ENOENT read error without attempting a write', () => {
    writeFileSync(join(dir, 'mid123.json'), JSON.stringify({ templates: [TMPL_A] }));
    // Clear spy call history so only the mutation's calls are asserted below.
    vi.mocked(fs.writeFileSync).mockClear();
    vi.mocked(fs.renameSync).mockClear();
    const readErr = new Error('permission denied') as NodeJS.ErrnoException;
    readErr.code = 'EACCES';
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      throw readErr;
    });

    expect(() => upsertTemplate('mid123', TMPL_B, dir)).toThrow('permission denied');
    expect(vi.mocked(fs.writeFileSync)).not.toHaveBeenCalled();
    expect(vi.mocked(fs.renameSync)).not.toHaveBeenCalled();
  });
});

describe('upsertTemplate', () => {
  it('creates file and inserts template', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    expect(loadTemplates('mid123', dir).templates).toEqual([TMPL_A]);
  });

  it('replaces template with same name', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    const updated = { ...TMPL_A, valid_until: '2025-03-31T23:59:59+07:00' };
    upsertTemplate('mid123', updated, dir);
    const result = loadTemplates('mid123', dir).templates;
    expect(result).toHaveLength(1);
    expect(result[0].valid_until).toBe('2025-03-31T23:59:59+07:00');
  });

  it('inserts second template without replacing first', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertTemplate('mid123', TMPL_B, dir);
    expect(loadTemplates('mid123', dir).templates).toHaveLength(2);
  });
});

describe('deleteTemplate', () => {
  it('returns false when name not found', () => {
    expect(deleteTemplate('mid123', 'nonexistent', dir)).toBe(false);
  });

  it('removes template and returns true', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertTemplate('mid123', TMPL_B, dir);
    expect(deleteTemplate('mid123', 'uob-debit-v1', dir)).toBe(true);
    const remaining = loadTemplates('mid123', dir).templates;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].name).toBe('uob-debit-v2');
  });
});

describe('listTemplates', () => {
  it('returns full objects in insertion order', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertTemplate('mid123', TMPL_B, dir);
    expect(listTemplates('mid123', dir)).toEqual([TMPL_A, TMPL_B]);
  });

  it('returns empty array when no file exists', () => {
    expect(listTemplates('mid123', dir)).toEqual([]);
  });
});

describe('filterByTime', () => {
  // TMPL_A valid until 2025-02-28T23:59:59+07:00 = 2025-02-28T16:59:59.000Z = 1740761999000 ms UTC
  // TMPL_B valid from 2025-03-01T00:00:00+07:00  = 2025-02-28T17:00:00.000Z = 1740762000000 ms UTC
  const beforeCutover = new Date('2025-02-15T00:00:00.000Z').getTime();
  const afterCutover = new Date('2025-03-15T00:00:00.000Z').getTime();

  it('returns only template valid before cutover', () => {
    const result = filterByTime([TMPL_A, TMPL_B], beforeCutover);
    expect(result.map(t => t.name)).toEqual(['uob-debit-v1']);
  });

  it('returns only template valid after cutover', () => {
    const result = filterByTime([TMPL_A, TMPL_B], afterCutover);
    expect(result.map(t => t.name)).toEqual(['uob-debit-v2']);
  });

  it('returns all templates when no validity range set', () => {
    const noRange: NamedTemplate = { name: 'open', pattern: '(?<original_currency>THB) (?<original_amount>[\\d.]+)' };
    expect(filterByTime([noRange], beforeCutover)).toEqual([noRange]);
    expect(filterByTime([noRange], afterCutover)).toEqual([noRange]);
  });

  it('treats unparseable valid_from as always-valid', () => {
    const bad: NamedTemplate = { name: 'bad', pattern: '(?<original_currency>THB) (?<original_amount>[\\d.]+)', valid_from: 'not-a-date' };
    expect(filterByTime([bad], beforeCutover)).toEqual([bad]);
  });

  it('treats unparseable valid_until as always-valid', () => {
    const bad: NamedTemplate = { name: 'bad', pattern: '(?<original_currency>THB) (?<original_amount>[\\d.]+)', valid_until: 'not-a-date' };
    expect(filterByTime([bad], afterCutover)).toEqual([bad]);
  });
});

describe('path traversal guard', () => {
  it('throws for chatMid with slash', () => {
    expect(() => loadTemplates('../etc/passwd', dir)).toThrow('Invalid chatMid');
  });

  it('throws for chatMid with dot', () => {
    expect(() => loadTemplates('mid.123', dir)).toThrow('Invalid chatMid');
  });
});

describe('loadTemplates migration', () => {
  it('migrates old (?<amount>) and (?<currency>) group names to new names on load', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({
        templates: [
          {
            name: 'old-tmpl',
            pattern: 'spent\\s+(?<currency>THB)\\s+(?<amount>[\\d,.]+)',
            amount_sign: 'debit',
          },
        ],
      }),
    );

    const result = loadTemplates('mid123', dir);
    expect(result.templates[0].pattern).toBe(
      'spent\\s+(?<original_currency>THB)\\s+(?<original_amount>[\\d,.]+)',
    );
  });

  it('rewrites the file so subsequent loads return the migrated pattern', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({
        templates: [{ name: 'old', pattern: 'pay (?<currency>\\w+) (?<amount>[\\d.]+)' }],
      }),
    );

    loadTemplates('mid123', dir); // triggers migration + rewrite
    const reloaded = loadTemplates('mid123', dir);
    expect(reloaded.templates[0].pattern).toBe('pay (?<original_currency>\\w+) (?<original_amount>[\\d.]+)');
  });

  it('preserves other named groups during migration', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({
        templates: [
          {
            name: 'complex',
            pattern: 'spent (?<currency>\\w+) (?<amount>[\\d.]+) at (?<merchant>.+)',
          },
        ],
      }),
    );

    const result = loadTemplates('mid123', dir);
    expect(result.templates[0].pattern).toBe(
      'spent (?<original_currency>\\w+) (?<original_amount>[\\d.]+) at (?<merchant>.+)',
    );
  });

  it('does not migrate patterns that already use new group names', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({
        templates: [
          {
            name: 'new-tmpl',
            pattern: 'spent (?<original_currency>\\w+) (?<original_amount>[\\d.]+)',
          },
        ],
      }),
    );

    const result = loadTemplates('mid123', dir);
    expect(result.templates[0].pattern).toBe(
      'spent (?<original_currency>\\w+) (?<original_amount>[\\d.]+)',
    );
  });

  it('does not rename (?<amount> when (?<original_amount> already exists (prevents duplicate groups)', () => {
    const migrateDir = mkdtempSync(join(tmpdir(), 'bank-tmpl-migrate-'));
    writeFileSync(
      join(migrateDir, 'mid123.json'),
      JSON.stringify({
        templates: [{
          name: 'fx',
          pattern: 'FX (?<original_currency>USD) (?<original_amount>[\\d.]+) CHARGED (?<amount>[\\d.]+)',
        }],
      }),
    );
    const { templates } = loadTemplates('mid123', migrateDir);
    expect(templates[0].pattern).toBe(
      'FX (?<original_currency>USD) (?<original_amount>[\\d.]+) CHARGED (?<amount>[\\d.]+)',
    );
    rmSync(migrateDir, { recursive: true, force: true });
  });

  it('throws and preserves the legacy snapshot when migration rename fails', () => {
    const file = join(dir, 'mid123.json');
    const legacy = JSON.stringify({
      templates: [{ name: 'old', pattern: 'pay (?<currency>\\w+) (?<amount>[\\d.]+)' }],
      currency_aliases: { baht: 'THB' },
    });
    writeFileSync(file, legacy);
    vi.mocked(fs.renameSync).mockImplementationOnce(() => {
      throw new Error('rename denied');
    });

    expect(() => loadTemplates('mid123', dir)).toThrow('rename denied');
    expect(readFileSync(file, 'utf8')).toBe(legacy);
    expect(fs.readdirSync(dir)).toEqual(['mid123.json']);

    const retried = loadTemplates('mid123', dir);
    expect(retried.templates[0].pattern)
      .toBe('pay (?<original_currency>\\w+) (?<original_amount>[\\d.]+)');
  });
});

describe('loadTemplates currency_aliases', () => {
  it('returns empty object when key absent', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    expect(loadTemplates('mid123', dir).currency_aliases).toEqual({});
  });

  it('returns aliases stored in file', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({ templates: [], currency_aliases: { 'บาท': 'THB' } }),
    );
    expect(loadTemplates('mid123', dir).currency_aliases).toEqual({ 'บาท': 'THB' });
  });
});

describe('upsertAlias', () => {
  it('creates alias and persists to file', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    expect(listAliases('mid123', dir)).toEqual({ 'บาท': 'THB' });
  });

  it('replaces existing alias with same key', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    upsertAlias('mid123', 'บาท', 'BAHT', dir);
    expect(listAliases('mid123', dir)['บาท']).toBe('BAHT');
  });

  it('does not erase existing templates', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertAlias('mid123', 'บาท', 'THB', dir);
    expect(loadTemplates('mid123', dir).templates).toEqual([TMPL_A]);
  });
});

describe('deleteAlias', () => {
  it('returns false when alias not found', () => {
    expect(deleteAlias('mid123', 'บาท', dir)).toBe(false);
  });

  it('removes alias and returns true', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    upsertAlias('mid123', 'บ', 'THB', dir);
    expect(deleteAlias('mid123', 'บาท', dir)).toBe(true);
    expect(listAliases('mid123', dir)).toEqual({ 'บ': 'THB' });
  });

  it('does not erase existing templates', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertAlias('mid123', 'บาท', 'THB', dir);
    deleteAlias('mid123', 'บาท', dir);
    expect(loadTemplates('mid123', dir).templates).toEqual([TMPL_A]);
  });
});

describe('listAliases', () => {
  it('returns empty object when no aliases saved', () => {
    expect(listAliases('mid123', dir)).toEqual({});
  });

  it('returns all aliases', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    upsertAlias('mid123', 'บ', 'THB', dir);
    expect(listAliases('mid123', dir)).toEqual({ 'บาท': 'THB', 'บ': 'THB' });
  });
});

describe('corrupt store reads', () => {
  it.each([
    ['listTemplates', () => listTemplates('mid123', dir)],
    ['listAliases', () => listAliases('mid123', dir)],
  ])('%s throws instead of treating an existing malformed store as empty', (_name, read) => {
    writeFileSync(join(dir, 'mid123.json'), '{"templates":[');

    expect(read).toThrow();
  });
});

describe('mutations against a corrupt store', () => {
  const malformed = '{"templates":[';

  it.each([
    ['upsertTemplate', () => upsertTemplate('mid123', TMPL_A, dir)],
    ['deleteTemplate', () => deleteTemplate('mid123', TMPL_A.name, dir)],
    ['upsertAlias', () => upsertAlias('mid123', 'baht', 'THB', dir)],
    ['deleteAlias', () => deleteAlias('mid123', 'baht', dir)],
  ])('%s throws and preserves the malformed file', (_name, mutate) => {
    const file = join(dir, 'mid123.json');
    writeFileSync(file, malformed);

    expect(mutate).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(malformed);
  });
});

describe('upsertTemplate preserves aliases', () => {
  it('does not erase aliases when templates are updated', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    upsertTemplate('mid123', TMPL_A, dir);
    expect(listAliases('mid123', dir)).toEqual({ 'บาท': 'THB' });
  });
});

describe('deleteTemplate preserves aliases', () => {
  it('does not erase aliases when a template is removed', () => {
    upsertAlias('mid123', 'บาท', 'THB', dir);
    upsertTemplate('mid123', TMPL_A, dir);
    deleteTemplate('mid123', TMPL_A.name, dir);
    expect(listAliases('mid123', dir)).toEqual({ 'บาท': 'THB' });
  });
});

describe('migration preserves currency_aliases', () => {
  it('keeps aliases intact after pattern migration and rewrites file with them', () => {
    writeFileSync(
      join(dir, 'mid123.json'),
      JSON.stringify({
        templates: [{ name: 'old', pattern: 'pay (?<currency>\\w+) (?<amount>[\\d.]+)' }],
        currency_aliases: { 'บาท': 'THB' },
      }),
    );
    const result = loadTemplates('mid123', dir);
    expect(result.currency_aliases).toEqual({ 'บาท': 'THB' });
    const file = JSON.parse(readFileSync(join(dir, 'mid123.json'), 'utf8'));
    expect(file.currency_aliases).toEqual({ 'บาท': 'THB' });
  });
});

describe('atomic template writes', () => {
  it('preserves the previous snapshot and cleans up when the temporary write fails', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    const file = join(dir, 'mid123.json');
    const previous = readFileSync(file, 'utf8');
    vi.mocked(fs.writeFileSync).mockImplementationOnce((p, ..._rest) => {
      // Simulate a partial write (e.g. ENOSPC): the temp file is created and
      // partially populated before the call throws. This makes the cleanup
      // assertion meaningful — removing the production `unlinkSync` would
      // leave this partial temp behind and fail `readdirSync`.
      const path = typeof p === 'number' ? undefined : p;
      if (typeof path === 'string' && path.endsWith('.tmp')) {
        realWriteFileSync(path, 'partial');
      }
      const err = new Error('write denied') as NodeJS.ErrnoException;
      err.code = 'ENOSPC';
      throw err;
    });

    expect(() => upsertTemplate('mid123', TMPL_B, dir)).toThrow('write denied');
    expect(readFileSync(file, 'utf8')).toBe(previous);
    expect(fs.readdirSync(dir)).toEqual(['mid123.json']);
  });

  it('preserves the previous snapshot and cleans up when rename fails', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    const file = join(dir, 'mid123.json');
    const previous = readFileSync(file, 'utf8');
    vi.mocked(fs.renameSync).mockImplementationOnce(() => {
      throw new Error('rename denied');
    });

    expect(() => upsertTemplate('mid123', TMPL_B, dir)).toThrow('rename denied');
    expect(readFileSync(file, 'utf8')).toBe(previous);
    expect(fs.readdirSync(dir)).toEqual(['mid123.json']);
  });

  it('leaves no temporary file after a successful replacement', () => {
    upsertTemplate('mid123', TMPL_A, dir);
    upsertTemplate('mid123', TMPL_B, dir);

    expect(fs.readdirSync(dir)).toEqual(['mid123.json']);
    expect(loadTemplates('mid123', dir).templates).toEqual([TMPL_A, TMPL_B]);
  });
});

describe('setTemplateActive', () => {
  it('takes a template out of use and back, in place and with its own end', () => {
    upsertTemplate('chat', TMPL_A, dir);
    upsertTemplate('chat', TMPL_B, dir);
    expect(setTemplateActive('chat', TMPL_A.name, false, dir)).toBe(true);
    const inactive = listTemplates('chat', dir);
    expect(inactive).toEqual([{ ...TMPL_A, active: false }, TMPL_B]);
    expect(filterByTime(inactive, Date.parse('2025-01-01T00:00:00Z'))).toEqual([]);
    expect(setTemplateActive('chat', TMPL_A.name, true, dir)).toBe(true);
    expect(listTemplates('chat', dir)).toEqual([TMPL_A, TMPL_B]);
  });

  it('keeps a template deactivated when it is saved again', () => {
    upsertTemplate('chat', TMPL_B, dir);
    setTemplateActive('chat', TMPL_B.name, false, dir);
    upsertTemplate('chat', { ...TMPL_B, pattern: 'new' }, dir);
    expect(listTemplates('chat', dir)).toEqual([{ ...TMPL_B, pattern: 'new', active: false }]);
  });

  it('returns false for an unknown name', () => {
    expect(setTemplateActive('chat', 'nope', false, dir)).toBe(false);
  });
});

describe('templateRevision', () => {
  const revision = (): string => templateRevision(loadTemplates('chat', dir));

  it('changes with every kind of write and comes back with the content', () => {
    const seen = [revision()];
    const step = (write: () => unknown): void => { write(); seen.push(revision()); };
    step(() => upsertTemplate('chat', TMPL_A, dir));
    step(() => upsertTemplate('chat', { ...TMPL_A, timezone: 'Asia/Tokyo' }, dir));
    step(() => upsertTemplate('chat', TMPL_B, dir));
    upsertTemplate('chat', TMPL_B, dir);
    expect(revision()).toBe(seen[3]);
    step(() => setTemplateActive('chat', TMPL_A.name, false, dir));
    step(() => upsertAlias('chat', 'บาท', 'THB', dir));
    step(() => upsertAlias('chat', 'บาท', 'LAK', dir));
    step(() => deleteAlias('chat', 'บาท', dir));
    expect(seen.pop()).toBe(seen[4]);
    expect(new Set(seen).size).toBe(seen.length);
    deleteTemplate('chat', TMPL_A.name, dir);
    expect(seen).not.toContain(revision());
  });

  it('does not depend on the order of the fields, but on the order of the templates', () => {
    const set = { templates: [TMPL_A, TMPL_B], currency_aliases: { a: 'A', b: 'B' } };
    const reversed = Object.fromEntries(Object.entries(TMPL_A).reverse()) as NamedTemplate;
    expect(templateRevision({ templates: [reversed, TMPL_B], currency_aliases: { b: 'B', a: 'A' } })).toBe(templateRevision(set));
    expect(templateRevision({ ...set, templates: [TMPL_B, TMPL_A] })).not.toBe(templateRevision(set));
  });
});

describe('changes of a template set', () => {
  const A = { name: 'a', pattern: 'PAY (?<original_amount>\\d+)', type: 'purchase' as const };
  const B = { name: 'b', pattern: 'GET (?<original_amount>\\d+)', type: 'income' as const };
  const frozen = (): TemplateSet => Object.freeze({
    templates: Object.freeze([Object.freeze({ ...A }), Object.freeze({ ...B })]) as TemplateSet['templates'],
    currency_aliases: Object.freeze({ a: 'THB' }) as Record<string, string>,
  });
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'template-sets-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const viaFiles = (change: (store: TemplateStore) => void): TemplateSet => {
    const store = new TemplateStore(dir);
    store.save('c1', frozen());
    change(store);
    return store.load('c1');
  };

  it('returns a new set and leaves the given one alone', () => {
    const set = frozen();
    const edited = { ...A, pattern: 'PAY (?<original_amount>\\d+) THB' };
    expect(withTemplate(set, edited)).toEqual(viaFiles((s) => s.upsert('c1', edited)));
    expect(withTemplateActive(set, 'a', false)).toEqual(viaFiles((s) => s.setActive('c1', 'a', false)));
    expect(withoutTemplate(set, 'a')).toEqual(viaFiles((s) => s.delete('c1', 'a')));
    expect(withAlias(set, 'b', 'USD')).toEqual(viaFiles((s) => s.upsertAlias('c1', 'b', 'USD')));
    expect(withoutAlias(set, 'a')).toEqual(viaFiles((s) => s.deleteAlias('c1', 'a')));
    expect(set).toEqual(frozen());
  });

  it('returns null for an unknown template or alias', () => {
    expect(withTemplateActive(frozen(), 'x', false)).toBeNull();
    expect(withoutTemplate(frozen(), 'x')).toBeNull();
    expect(withoutAlias(frozen(), 'x')).toBeNull();
    expect(withoutAlias(frozen(), 'toString')).toBeNull();
  });

  it('gives a saved set the revision it is read back with', () => {
    const legacy = { name: 'l', pattern: 'PAY (?<amount>[\\d.]+) (?<currency>[A-Z]+)', type: 'purchase' as const };
    const deactivated = withTemplateActive(
      withTemplate(frozen(), { ...legacy, valid_until: '2026-01-01T00:00:00Z' }), 'l', false,
    )!;
    for (const set of [withTemplate(frozen(), legacy), deactivated]) {
      const store = new TemplateStore(dir);
      store.save('c1', set);
      const loaded = store.load('c1');
      expect(templateRevision(loaded)).toBe(templateRevision(set));
      expect(loaded.templates.find((t) => t.name === 'l')!.pattern)
        .toBe('PAY (?<original_amount>[\\d.]+) (?<original_currency>[A-Z]+)');
    }
  });

  it('saves a whole set at once', () => {
    const set = withTemplateActive(withTemplate(frozen(), { ...A, valid_until: '2026-02-01T00:00:00Z' }), 'a', false)!;
    const store = new TemplateStore(dir);
    store.save('chat', set);
    expect(store.load('chat')).toEqual(set);
  });
});
