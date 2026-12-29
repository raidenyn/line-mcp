import { describe, expect, it, vi } from 'vitest';
import { type ClosingRow, type ClosureCode, type ClosureFacts, CLOSURE_CODES, basisOf, judge, resolvedBy, changedSince, reasonsToOpen, type Standing } from './statement-closure';
import type { Check } from './statements';

const row = (id: string, more: Partial<ClosingRow> = {}): ClosingRow => ({
  id, hidden: false, duplicate_of: null, origin: 'line', base_amount: 100, evidence_changed: false, correction: null,
  linked_entry: null, late: [], ...more,
});

const check = (more: Partial<Check> = {}): Check => ({
  place: 'whole', card_id: null, opening_balance: '0.00', debits: '1.00', credits: '0.00', expected_closing_balance: '1.00',
  closing_balance: '1.00', difference: '0.00', ...more,
});

/** A bill of one entry linked to its alert, in which everything is resolved. */
function facts(more: Partial<ClosureFacts> = {}): ClosureFacts {
  return {
    held: new Set(), posted: [{ entry_id: 'e1', billed: 100, row: row('t1', { linked_entry: 'e1' }) }], left: [],
    origins: new Map(), checked: new Set(), open: { rows: new Map(), entries: new Map() }, entries: new Set(['e1']),
    checks: { extracted: [check()], linked: [check()] }, ...more,
  };
}

const linked = (more: Partial<ClosingRow>): ClosureFacts['posted'] => [{ entry_id: 'e1', billed: 100, row: row('t1', { linked_entry: 'e1', ...more }) }];
const left = (more: Partial<ClosingRow> = {}, deferred = false): ClosureFacts['left'] => [{ row: row('t2', more), deferred }];
const item = (transaction: string | null, entry: string | null = 'e1'): object => ({ entry_id: entry, transaction_id: transaction });
const pending = { correction: {} as ClosingRow['correction'] };

describe('judge', () => {
  it('finds nothing when everything is resolved', () => {
    expect(judge(facts())).toEqual([]);
  });

  it.each([
    'draft', 'overlap', 'staged_version', 'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read',
  ] as const)('gives the held code %s without items', (code) => {
    expect(judge(facts({ held: new Set([code]) }))).toEqual([{ code, items: null }]);
  });

  it.each<[ClosureCode, Partial<ClosureFacts>, object[]]>([
    ['entry_open', { posted: [{ entry_id: 'e1', billed: 100, row: null }] }, [item(null)]],
    ['hidden_link', { posted: linked({ hidden: true }) }, [item('t1')]],
    ['duplicate_link', { posted: linked({ duplicate_of: 't9' }) }, [item('t1')]],
    ['not_at_billed_amount', { posted: linked({ base_amount: 101 }) }, [item('t1')]],
    ['not_at_billed_amount', { posted: linked({ base_amount: null }) }, [item('t1')]],
    ['transaction_open', { left: left() }, [item('t2', null)]],
    ['evidence_changed', { posted: linked({ evidence_changed: true }) }, [item('t1')]],
    ['evidence_changed', { left: left({ evidence_changed: true }, true) }, [item('t2', null)]],
    ['correction_pending', { posted: linked(pending) }, [item('t1')]],
    ['under_investigation', { open: { rows: new Map([['t1', 'i1']]), entries: new Map() } }, [item('t1')]],
  ])('gives %s with its items', (code, more, items) => {
    expect(judge(facts(more)).filter((finding) => finding.code === code)).toEqual([{ code, items }]);
  });

  it.each([
    ['extracted_difference', { extracted: [check(), check({ expected_closing_balance: '1.01' })], linked: [check()] }],
    ['linked_difference', { extracted: [check()], linked: [check({ expected_closing_balance: null })] }],
    ['linked_difference', { extracted: [check()], linked: [check({ place: 'section 1', closing_balance: '2.00' }), check()] }],
  ] as const)('gives %s without items', (code, checks) => {
    expect(judge(facts({ checks }))).toEqual([{ code, items: null }]);
  });

  it('gives the findings in the order of the codes', () => {
    const all = judge(facts({
      held: new Set(['deferred_read', 'draft']), posted: [{ entry_id: 'e1', billed: 100, row: null }], left: left(pending),
      checks: { extracted: [check({ closing_balance: null })], linked: [check({ closing_balance: '9.00' })] },
    }));
    expect(all.map(({ code }) => code)).toEqual([
      'draft', 'deferred_read', 'entry_open', 'transaction_open', 'correction_pending', 'extracted_difference', 'linked_difference',
    ]);
    expect([...CLOSURE_CODES].filter((code) => all.some((finding) => finding.code === code))).toEqual(all.map(({ code }) => code));
  });

  it('asks nothing about a left row that another statement linked', () => {
    const open = { rows: new Map([['t2', 'i1']]), entries: new Map() };
    expect(judge(facts({ open, left: left({ linked_entry: 'other', evidence_changed: true, ...pending }) }))).toEqual([]);
  });

  it.each([{ hidden: true }, { duplicate_of: 't9' }])('asks no resolution of %o but keeps its questions', (how) => {
    const found = judge(facts({ left: left({ ...how, evidence_changed: true, ...pending }) }));
    expect(found.map(({ code }) => code)).toEqual(['evidence_changed', 'correction_pending']);
  });

  it('counts one investigation of an entry and its linked row once, with both ids', () => {
    const open = { rows: new Map([['t1', 'i1']]), entries: new Map([['e1', 'i1']]) };
    expect(judge(facts({ open }))).toEqual([{ code: 'under_investigation', items: [item('t1')] }]);
  });

  it('names the entry alone when its transaction is not in the bill', () => {
    const open = { rows: new Map([['t9', 'i1']]), entries: new Map([['e1', 'i1'], ['old', 'i2']]) };
    expect(judge(facts({ open }))).toEqual([{ code: 'under_investigation', items: [item(null)] }]);
  });

  it.each<[string, Partial<ClosingRow>, ReadonlyMap<string, 'line' | 'statement'>, string]>([
    ['the alert linked', { origin: 'line', late: ['a1'] }, new Map([['a1', 'statement']]), 't1'],
    ['the alert late', { origin: 'statement', late: ['a1'] }, new Map([['a1', 'line']]), 'a1'],
  ])('gives possible_double with %s until the alert is checked', (_name, more, origins, alert) => {
    const found = facts({ posted: linked(more), origins });
    expect(judge(found)).toEqual([{ code: 'possible_double', items: [item('t1')] }]);
    expect(judge({ ...found, checked: new Set([alert]) })).toEqual([]);
  });

  it('gives no possible_double for two rows of one side', () => {
    expect(judge(facts({ posted: linked({ late: ['a1'] }), origins: new Map([['a1', 'line']]) }))).toEqual([]);
  });
});

describe('resolvedBy', () => {
  const resolved = resolvedBy([
    { code: 'entry_open', items: [{ entry_id: 'e1', transaction_id: null }] },
    { code: 'under_investigation', items: [{ entry_id: 'e2', transaction_id: 't3' }] },
    { code: 'draft', items: null },
  ]);

  it('is false for a named entry and for the transaction of an item without one', () => {
    expect([resolved(item(null) as never), resolved({ entry_id: null, transaction_id: 't3' })]).toEqual([false, false]);
    expect([resolved({ entry_id: 'e9', transaction_id: null }), resolved({ entry_id: null, transaction_id: 't9' })]).toEqual([true, true]);
  });
});

describe('what a statement is closed as', () => {
  const facts = {
    version: 'v1', coverage: '{"account":"a"}', deferred: ['t2', 't1'],
    linked: [['e2', 't4', 100, 'THB', 'out', '2026-12-11', null, 100, 'a', null], ['e1', 't3', 50, 'THB', 'out', '2026-12-10', null, 50, 'a', 'c']],
  };

  it('is the same for another order of rows and deferred payments, and holds no text of a row', () => {
    const basis = basisOf(facts);
    expect(basisOf({ ...facts, linked: [...facts.linked].reverse(), deferred: ['t1', 't2'] })).toEqual(basis);
    expect(basis.deferred).toEqual(['t1', 't2']);
    expect(basis.linked).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs with another amount of a row', () => {
    const [first, second] = facts.linked;
    expect(basisOf({ ...facts, linked: [[...first.slice(0, 2), 101, ...first.slice(3)], second] }).linked).not.toBe(basisOf(facts).linked);
  });
});

describe('why a closed statement is opened again', () => {
  const basis = { version: 'v1', coverage: 'c', linked: 'h', deferred: ['t1'] };
  const nowAs = (more: Partial<typeof basis>, codes: ClosureCode[] = []): Standing =>
    ({ basis: { ...basis, ...more }, findings: codes.map((code) => ({ code, items: null })) });

  it.each<[string, Partial<typeof basis>, string[]]>([
    ['nothing', {}, []],
    ['another version', { version: 'v2' }, ['version_changed']],
    ['another coverage', { coverage: 'd' }, ['coverage_changed']],
    ['other linked rows', { linked: 'i' }, ['linked_row_changed']],
    ['a deferral that ended', { deferred: [] }, ['deferral_ended']],
    ['a deferral that was added', { deferred: ['t1', 't2'] }, []],
    ['another version with other rows', { version: 'v2', linked: 'i' }, ['version_changed']],
    ['all', { version: 'v2', coverage: 'd', deferred: [] }, ['version_changed', 'coverage_changed', 'deferral_ended']],
  ])('has for %s the reasons', (_, more, reasons) => {
    expect(changedSince(basis, { ...basis, ...more })).toEqual(reasons);
  });

  it.each<ClosureCode>(['staged_version', 'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read'])(
    'leaves %s aside', (code) => {
      expect(reasonsToOpen(basis, nowAs({}, [code]))).toEqual([]);
      expect(reasonsToOpen(basis, nowAs({}, [code, 'entry_open']))).toEqual(['entry_open']);
    });

  it('names what changed before the conditions', () => {
    expect(reasonsToOpen(basis, nowAs({ linked: 'i' }, ['draft', 'hidden_link']))).toEqual(['linked_row_changed', 'draft', 'hidden_link']);
  });
});

describe('basisOf', () => {
  it('digests the linked rows in the same order in every locale', () => {
    const basis = (): string => basisOf({ version: 'v1', coverage: '{}', linked: [['aa11', 't1'], ['zz22', 't2']], deferred: [] }).linked;
    const here = basis();
    const reversed = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(function (this: string, other: string) {
      return this < other ? 1 : -1;
    });
    try {
      expect(basis()).toBe(here);
    } finally {
      reversed.mockRestore();
    }
  });
});
