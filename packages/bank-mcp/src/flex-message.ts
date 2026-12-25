/**
 * Bank notices that LINE sends as flex messages, in the form a chat export
 * gives them. The ledger uses this file, so it must not import `@raidenyn/line-client`.
 */

/** The parts of a LINE message that are read here. */
export interface LineMessage {
  id: string;
  /** Epoch milliseconds as text. */
  createdTime: string;
  contentType: number;
  text?: string;
  contentMetadata?: Record<string, string>;
}

const TEXT_CONTENT_TYPE = 0;
const FLEX_CONTENT_TYPE = 22;
/** Prefix the export parser gives the ids of imported messages. */
const IMPORTED_ID_PREFIX = 'export-';

/** The label of the card's line that names the merchant, and the word before it in the text. */
const MERCHANT_LABEL = 'รายการ';
/** The other labels of a card: one of them after the merchant label means that the value is missing. */
const OTHER_LABELS: readonly string[] = ['จากบัญชี', 'เข้าบัญชี', 'วันที่/เวลา', 'ยอดเงินที่ใช้ได้'];
/** A notice as an export writes it, and the merchant line after it. */
const NOTICE_WITH_MERCHANT = new RegExp(`^(\\[.*\\])\\n${MERCHANT_LABEL} [^\\n]*$`, 's');

export const isImported = ({ id }: Pick<LineMessage, 'id'>): boolean => id.startsWith(IMPORTED_ID_PREFIX);

/** The text a chat export has for the same message: a notice loses its merchant line, other text stays. */
export function exportedText(text: string): string {
  return NOTICE_WITH_MERCHANT.exec(text)?.[1] ?? text;
}

/** Equal for messages that an export writes with the same text in the same minute. */
export const minuteAndText = (createdAtMs: number, text: string): string =>
  `${Math.floor(createdAtMs / 60_000)} ${exportedText(text)}`;

/** The texts of a flex card in document order; the text of a node can also be in its spans. */
function cardTexts(node: unknown): string[] {
  if (node === null || typeof node !== 'object') return [];
  const { type, text, contents } = node as { type?: unknown; text?: unknown; contents?: unknown };
  if (type !== 'text') return Object.values(node).flatMap(cardTexts);
  const parts = Array.isArray(contents) && contents.length > 0 ? contents.map((span: { text?: unknown } | null) => span?.text) : [text];
  return [parts.filter((part) => typeof part === 'string').join('').replace(/\s+/g, ' ').trim()];
}

function merchantOf(json: string | undefined): string | null {
  try {
    const texts = cardTexts(JSON.parse(json ?? 'null'));
    const label = texts.indexOf(MERCHANT_LABEL);
    const value = label === -1 ? undefined : texts[label + 1];
    return value && !OTHER_LABELS.includes(value) ? value : null;
  } catch {
    // No JSON, or nested deeper than the stack: the short text is enough.
    return null;
  }
}

function readableText({ contentType, text, contentMetadata }: LineMessage): string | null {
  if (contentType === TEXT_CONTENT_TYPE) return text || null;
  const short = contentType === FLEX_CONTENT_TYPE ? contentMetadata?.ALT_TEXT : undefined;
  if (typeof short !== 'string' || short.trim() === '') return null;
  const merchant = merchantOf(contentMetadata?.FLEX_JSON);
  const notice = `[${short.replace(/\r\n?/g, '\n')}]`;
  return merchant === null ? notice : `${notice}\n${MERCHANT_LABEL} ${merchant}`;
}

/**
 * The messages a template can read, each with its text, in the order given.
 * A flex message replaces one imported copy of it. The LINE cache cannot do
 * that, because it compares the stored `text`, which a flex message does not have.
 */
export function readableMessages<T extends LineMessage>(messages: readonly T[]): Array<T & { text: string }> {
  const readable = messages.flatMap((message) => {
    const text = readableText(message);
    return text === null ? [] : [{ ...message, text }];
  });
  const key = ({ createdTime, text }: { createdTime: string; text: string }): string => minuteAndText(Number(createdTime), text);
  const cards = new Map<string, number>();
  for (const message of readable) {
    if (message.contentType === FLEX_CONTENT_TYPE) cards.set(key(message), (cards.get(key(message)) ?? 0) + 1);
  }
  return readable.filter((message) => {
    const left = isImported(message) ? cards.get(key(message)) ?? 0 : 0;
    if (left > 0) cards.set(key(message), left - 1);
    return left === 0;
  });
}
