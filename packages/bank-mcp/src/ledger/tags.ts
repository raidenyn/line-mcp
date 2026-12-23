/** Most tags that one transaction can carry. */
export const TAGS_MAX = 20;

/** A tag as the tools show it. It is named by its name, never by an id. */
export interface LedgerTag {
  name: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface TagRow extends LedgerTag {
  /** What `tag_id` of a tagged transaction holds, and the order in which the owner added them. */
  id: number;
}

export const TAG_ROWS = `
  SELECT id, name, revision, created_at, updated_at
  FROM ledger_tags`;

export function toTag({ id: _id, ...tag }: TagRow): LedgerTag {
  return tag;
}
