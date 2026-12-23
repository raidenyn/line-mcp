import { describe, expect, it } from 'vitest';
import { RAW_TEXT_MAX, truncateRawText } from './raw-text';

describe('truncateRawText', () => {
  it('keeps a text of the greatest length and shortens a longer one', () => {
    const longest = 'ก'.repeat(RAW_TEXT_MAX);
    expect(truncateRawText(longest)).toBe(longest);
    expect(truncateRawText(`${longest}ก`)).toBe(`${'ก'.repeat(RAW_TEXT_MAX - 1)}…`);
  });

  it('does not cut an emoji in half', () => {
    expect(truncateRawText('🥇'.repeat(RAW_TEXT_MAX + 1))).toBe(`${'🥇'.repeat(RAW_TEXT_MAX - 1)}…`);
  });
});
