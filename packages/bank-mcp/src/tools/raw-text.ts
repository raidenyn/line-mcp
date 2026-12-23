/** Most characters of raw message text in any bank tool answer, the ellipsis included. */
export const RAW_TEXT_MAX = 500;

/** Shortens raw message text for a bank tool answer; a shortened text ends with an ellipsis. */
export function truncateRawText(text: string): string {
  const characters = Array.from(text);
  return characters.length <= RAW_TEXT_MAX ? text : `${characters.slice(0, RAW_TEXT_MAX - 1).join('')}…`;
}
