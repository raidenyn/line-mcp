import { describe, expect, it } from 'vitest';
import { FILTER_SCHEMA, parseFilter } from './filter';

describe('parseFilter', () => {
  it('declares every field of the filter set', () => {
    expect(Object.keys(FILTER_SCHEMA.properties).sort()).toEqual([
      'accounts', 'amount_max', 'amount_min', 'cards', 'categories', 'changed_since', 'counts_in_totals', 'currency',
      'date_from', 'date_to', 'direction', 'evidence_changed', 'has_account', 'has_card', 'has_comment', 'has_merchant', 'has_override',
      'has_statement_link', 'has_tag', 'hidden', 'marked_duplicate', 'merchants', 'needs_review', 'period', 'report_period', 'sources', 'state', 'statements', 'tags',
      'under_investigation',
    ]);
  });

  it('tells that needs_review leaves out marked duplicates', () => {
    expect(FILTER_SCHEMA.properties.needs_review.description).toContain('duplicate');
  });

  it('brings equal filters into one form', () => {
    const parsed = parseFilter({ sources: ['c-b', 'c-a', 'c-b'], currency: ' thb ', amount_min: 100 });
    expect(parsed).toEqual({ sources: ['c-a', 'c-b'], currency: 'THB', amount_min: '100' });
    expect(parseFilter({ amount_min: '100', currency: 'THB', sources: ['c-a', 'c-b'] })).toEqual(parsed);
    expect(parseFilter({ amount_min: '0100.00', amount_max: '100.50' })).toEqual({ amount_min: '100', amount_max: '100.5' });
    expect(parseFilter(undefined)).toEqual({});
    expect(parseFilter({ report_period: { to: null, from: '2026-01-01' } }))
      .toEqual(parseFilter({ report_period: { from: '2026-01-01', to: null } }));
    expect(parseFilter({ changed_since: '2026-01-01' })).toEqual({ changed_since: '2026-01-01' });
    expect(parseFilter({ currency: 'บาท' })).toEqual({ currency: 'บาท' });
  });

  it.each([
    ['filter', null],
    ['filter', []],
    ['filter', 'today'],
    ['filter.currencies', { currencies: ['THB'] }],
    ['filter.changed_since', { changed_since: '2026-02-30' }],
    ['filter.changed_since', { changed_since: 1767225600000 }],
    ['filter.report_period', { report_period: 'this_month' }],
    ['filter.report_period.from', { report_period: {} }],
    ['filter.report_period.to', { report_period: { from: '2026-01-01' } }],
    ['filter.report_period.days', { report_period: { from: null, to: null, days: 3 } }],
    ['filter.report_period.from', { report_period: { from: '2026-02-30', to: null } }],
    ['filter.report_period.from', { report_period: { from: '2026-02-02', to: '2026-02-01' } }],
    ['filter.period', { period: 'last_week' }],
    ['filter.period', { period: 'today', date_from: '2026-01-01' }],
    ['filter.period', { period: 'today', date_to: '2026-01-01' }],
    ['filter.date_from', { date_from: '2026-02-30' }],
    ['filter.date_from', { date_from: '2026-02-02', date_to: '2026-02-01' }],
    ['filter.date_to', { date_to: 20260101 }],
    ['filter.sources', { sources: 'c-a' }],
    ['filter.sources', { sources: [] }],
    ['filter.sources', { sources: ['a/b'] }],
    ['filter.sources', { sources: Array.from({ length: 101 }, (_, index) => `c-${index}`) }],
    ['filter.merchants', { merchants: [' '] }],
    ['filter.tags', { tags: [5] }],
    ['filter.state', { state: 'closed' }],
    ['filter.needs_review', { needs_review: 'true' }],
    ['filter.counts_in_totals', { counts_in_totals: null }],
    ['filter.currency', { currency: ' ' }],
    ['filter.has_account', { has_account: 'false' }],
    ['filter.has_card', { has_card: null }],
    ['filter.has_merchant', { has_merchant: 0 }],
    ['filter.has_tag', { has_tag: [] }],
    ['filter.direction', { direction: 'debit' }],
    ['filter.has_statement_link', { has_statement_link: 'true' }],
    ['filter.evidence_changed', { evidence_changed: 'false' }],
    ['filter.has_override', { has_override: 1 }],
    ['filter.under_investigation', { under_investigation: 'true' }],
    ['filter.statements', { statements: [] }],
    ['filter.statements', { statements: 'x' }],
    ['filter.amount_min', { amount_min: -1 }],
    ['filter.amount_min', { amount_min: '1,000' }],
    ['filter.amount_min', { amount_min: 1e21 }],
    ['filter.amount_min', { amount_min: '2', amount_max: '1.99' }],
    ['filter.amount_max', { amount_max: '1.00001' }],
  ])('refuses %s: %j', (field, value) => {
    expect(() => parseFilter(value)).toThrowError(expect.objectContaining({ code: 'invalid_argument', details: { field } }));
  });
});
