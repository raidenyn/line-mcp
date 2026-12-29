import { describe, expect, it } from 'vitest';

import { AUTOMATIC_BLOCKS, automaticOf, type AutomaticBlock } from './statement-automatic';
import type { OpenInvestigations } from './open-investigations';
import type { SettlingBlocks } from './statement-comparison';
import type { Newer } from './statement-newer';
import type { MatchRow } from './statement-replacement';
import type { StagedContent } from './statement-store';

const staged = (more: { state?: string; reviewed?: boolean; replay?: boolean } = {}): StagedContent => ({
  next: { state: more.state ?? 'open' },
  overlaps: more.reviewed === undefined ? [] : [{ shown: { reviewed: more.reviewed } }],
  replay: more.replay ?? false,
} as unknown as StagedContent);

const newer = (differences: Newer['differences'] = [], ...changed: string[]): Newer =>
  ({ differences, correspondence: { partner: new Map(), alike: new Set(), removed: [], added: [] }, changed: new Set(changed) });

const row = (more: Partial<MatchRow> = {}): MatchRow => ({
  link_id: 'l', revision: 1, state: 'active', entry_id: 'e', transaction_id: 't', transaction_revision: 1, origin: 'line',
  hidden: 0, duplicate_of: null, evidence_changed: 0, correction_id: null, ...more,
});

const blocks = (source: SettlingBlocks['source'] = [], codes: string[] = [], fits = true): SettlingBlocks =>
  ({ source, entries: new Map([['e', { codes: codes as SettlingBlocks['source'], fits }]]) });

const investigated = (rows: string[] = [], entries: string[] = []): OpenInvestigations =>
  ({ rows: new Map(rows.map((id) => [id, 'i'])), entries: new Map(entries.map((id) => [id, 'i'])) });

const judged = (
  { from = staged(), of = newer([], 'e'), rows = [row()], at = blocks(), open = investigated() } = {},
): AutomaticBlock[] => automaticOf(from, of, rows, at, open).blocked_by;

describe('the judgement of a newer bill', () => {
  it('allows one with nothing that holds', () => {
    expect(automaticOf(staged(), newer([], 'e'), [row()], blocks(), investigated())).toEqual({ allowed: true, blocked_by: [] });
  });

  it('names every code that holds, in their order', () => {
    const found = automaticOf(
      staged({ state: 'draft', reviewed: false, replay: true }),
      newer(['statement_changed', 'entries_changed', 'totals_changed', 'entries_alike'], 'e'),
      [row({ evidence_changed: 1, hidden: 1, duplicate_of: 't' })],
      blocks(['refresh_failed', 'not_caught_up'], [
        'unread_messages', 'failed_read', 'deferred_read', 'near_cutoff', 'correction_pending', 'settlement_reversed',
      ], false),
      investigated(['t']),
    );
    expect(found).toEqual({ allowed: false, blocked_by: [...AUTOMATIC_BLOCKS] });
  });

  it.each<[AutomaticBlock, Parameters<typeof judged>[0]]>([
    ['draft', { from: staged({ state: 'draft' }) }],
    ['overlap', { from: staged({ reviewed: false }) }],
    ['statement_changed', { of: newer(['statement_changed']) }],
    ['entries_changed', { of: newer(['entries_changed']) }],
    ['totals_changed', { of: newer(['totals_changed']) }],
    ['entries_alike', { of: newer(['entries_alike']) }],
    ['stale_replay', { from: staged({ replay: true }) }],
    ['refresh_failed', { at: blocks(['refresh_failed']) }],
    ['not_caught_up', { at: blocks(['not_caught_up']) }],
    ['unread_messages', { at: blocks([], ['unread_messages']) }],
    ['failed_read', { at: blocks([], ['failed_read']) }],
    ['deferred_read', { at: blocks([], ['deferred_read']) }],
    ['near_cutoff', { at: blocks([], ['near_cutoff']) }],
    ['evidence_changed', { of: newer(), rows: [row({ evidence_changed: 1 })] }],
    ['correction_pending', { at: blocks([], ['correction_pending']) }],
    ['hidden', { rows: [row({ hidden: 1 })] }],
    ['marked_duplicate', { rows: [row({ duplicate_of: 't2' })] }],
    ['settlement_reversed', { at: blocks([], ['settlement_reversed']) }],
    ['original_differs', { at: blocks([], [], false) }],
    ['under_investigation', { open: investigated(['t']) }],
    ['under_investigation', { open: investigated([], ['e']) }],
  ])('gives %s from its one input', (code, input) => {
    expect(judged(input)).toEqual([code]);
  });

  it('gives no overlap for one that the owner confirmed', () => {
    expect(judged({ from: staged({ reviewed: true }) })).toEqual([]);
  });

  const gaps = () => blocks([], ['unread_messages', 'failed_read', 'near_cutoff', 'correction_pending'], false);

  it.each<[string, Parameters<typeof judged>[0]]>([
    ['an unchanged link', { of: newer(), rows: [row({ hidden: 1, duplicate_of: 't2' })], at: gaps() }],
    ['a reference', { rows: [row({ state: 'reference', hidden: 1, duplicate_of: 't2' })], at: gaps() }],
    ['an unchanged link under investigation', { of: newer(), open: investigated(['t'], ['e']) }],
  ])('gives nothing from the row or the gaps of %s', (_name, input) => {
    expect(judged(input)).toEqual([]);
  });
});
