/**
 * Whether a staged bill can be put in force without the owner: it differs from the one in force in the billed
 * amounts of foreign purchases only, and nothing stands in the way of settling them. Pure.
 */
import type { OpenInvestigations } from './open-investigations';
import type { SettlingBlocks } from './statement-comparison';
import type { Newer } from './statement-newer';
import type { MatchRow } from './statement-replacement';
import type { StagedContent } from './statement-store';

/** In the order of the answer. */
export const AUTOMATIC_BLOCKS = [
  'draft', 'overlap', 'statement_changed', 'entries_changed', 'totals_changed', 'entries_alike', 'stale_replay',
  'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read', 'near_cutoff', 'evidence_changed',
  'correction_pending', 'hidden', 'marked_duplicate', 'settlement_reversed', 'original_differs', 'under_investigation',
] as const;
export type AutomaticBlock = typeof AUTOMATIC_BLOCKS[number];

export interface Automatic {
  allowed: boolean;
  blocked_by: AutomaticBlock[];
}

/** The codes of the changed purchase that a link stands for. */
function codesOf(row: MatchRow, blocks: SettlingBlocks, open: OpenInvestigations): string[] {
  const found = blocks.entries.get(row.entry_id);
  const investigated = open.rows.has(row.transaction_id) || open.entries.has(row.entry_id);
  return [
    ...found?.codes ?? [],
    ...row.hidden === 1 ? ['hidden'] : [],
    ...row.duplicate_of === null ? [] : ['marked_duplicate'],
    ...found && !found.fits ? ['original_differs'] : [],
    ...investigated ? ['under_investigation'] : [],
  ];
}

export function automaticOf(
  staged: StagedContent, newer: Newer, rows: readonly MatchRow[], blocks: SettlingBlocks, open: OpenInvestigations,
): Automatic {
  const links = rows.filter(({ state }) => state === 'active');
  const holds = new Set<string>([
    ...staged.next.state === 'draft' ? ['draft'] : [],
    ...staged.overlaps.some(({ shown }) => shown.reviewed !== true) ? ['overlap'] : [],
    ...newer.differences,
    ...staged.replay ? ['stale_replay'] : [],
    ...blocks.source,
    ...links.some(({ evidence_changed }) => evidence_changed === 1) ? ['evidence_changed'] : [],
    ...links.filter(({ entry_id }) => newer.changed.has(entry_id)).flatMap((row) => codesOf(row, blocks, open)),
  ]);
  const blocked_by = AUTOMATIC_BLOCKS.filter((code) => holds.has(code));
  return { allowed: blocked_by.length === 0, blocked_by };
}
