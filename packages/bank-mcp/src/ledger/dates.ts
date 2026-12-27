/** When a transaction happened, as the ledger stores it. */
export interface TransactionDate {
  /** Calendar day `YYYY-MM-DD`: as written for wall-clock time, else in the source's timezone. */
  date: string;
  /** Epoch milliseconds, or `null` when the message states only a day. */
  occurred_at: number | null;
}

interface Day {
  year: number | null;
  month: number;
  day: number;
}

interface Clock {
  hour: number;
  minute: number;
  second: number;
  ms: number;
  /** Minutes east of UTC, or `null` for wall-clock time. */
  offset: number | null;
}

const DAY_MS = 86_400_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\\s+)?';

const YEAR_FIRST = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?!\d)/;
const DAY_FIRST = new RegExp(`^${WEEKDAY}(\\d{1,2})(?:\\s+|-)${MONTH}\\b(?:(?:,?\\s+|-)(\\d{4}|\\d{2})(?![\\d:]))?`, 'i');
const MONTH_FIRST = new RegExp(`^${WEEKDAY}${MONTH}\\s+(\\d{1,2})(?![\\d:])(?:,?\\s+(\\d{4}|\\d{2})(?![\\d:]))?`, 'i');
const TIME =
  /^(?:t|,?\s+(?:at\s+)?)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(?!\d)(?:\s*(am|pm)\b)?(?:\s*(?:z|(?:utc|gmt)(?!\s*[+\-−]\s*\d)|(?:utc|gmt)?\s*([+\-−])(\d{1,2})(?::?(\d{2}))?)(?![\w:+\-−]|\.\d))?/i;
/** An offset or a dotted `p.m.` that `TIME` could not read must not be dropped silently. */
const UNREAD_SUFFIX = /^[\s,(]*(?:(?:z|utc|gmt)(?![a-z])|[ap]\.\s*m|[+\-−]\d)/i;

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

/** Milliseconds of the UTC midnight of a real day, else `null`. */
function utcDay(year: number, month: number, day: number): number | null {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime()
    : null;
}

/** One formatter for each timezone in use: making one costs far more than using it. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

/** The wall clock of `timezone` at an instant, as if it were UTC. */
function wallClockAt(timezone: string, instantMs: number): number {
  const parts = formatterOf(timezone).formatToParts(new Date(instantMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const midnight = Date.UTC(get('year'), get('month') - 1, get('day'));
  return midnight + (get('hour') * 3600 + get('minute') * 60 + get('second')) * 1000 + (instantMs % 1000);
}

/** The instant of a wall-clock time. In a clock change it always takes the same one of two readings. */
function instantOf(timezone: string, wallMs: number): number {
  const offsetAt = (instantMs: number): number => wallClockAt(timezone, instantMs) - instantMs;
  return wallMs - offsetAt(wallMs - offsetAt(wallMs));
}

/** The calendar day of a UTC time. */
export function dayText(utcMs: number): string {
  const date = new Date(utcMs);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The UTC midnight of a day written `YYYY-MM-DD`. */
export function dayMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** The calendar day of an instant in `timezone`. */
export function dayAt(timezone: string, instantMs: number): string {
  return dayText(wallClockAt(timezone, instantMs));
}

/** The first instant of a day in `timezone`, also when a clock change skips or repeats midnight. */
export function startOfDay(timezone: string, utcMidnightMs: number): number {
  // Nothing stored is older than 1970, and the runtime cannot tell the first years AD from BC.
  const wall = Math.max(utcMidnightMs, 0);
  const offsets = [wall - DAY_MS, wall + DAY_MS].map((near) => wallClockAt(timezone, near) - near);
  return Math.min(...offsets.map((offset) => wall - offset).filter((instant) => wallClockAt(timezone, instant) >= wall));
}

/**
 * Gives the day whose hours, from its `startOfDay` to that of the next day, hold an instant. It is the day on which a
 * period puts the instant, also when a clock change repeats midnight and the clock shows the day before again.
 * The starts are kept, because working one out is slow.
 */
export function dayFinder(): (timezone: string, instantMs: number) => string {
  const starts = new Map<string, number>();
  const start = (timezone: string, day: number): number => {
    const key = `${day} ${timezone}`;
    const known = starts.get(key);
    if (known !== undefined) return known;
    const found = startOfDay(timezone, day);
    starts.set(key, found);
    return found;
  };
  return (timezone, instantMs) => {
    // No timezone is a whole day away from UTC, so it is the UTC day, the one before or the one after.
    const day = Math.floor(instantMs / DAY_MS) * DAY_MS;
    if (instantMs >= start(timezone, day + DAY_MS)) return dayText(day + DAY_MS);
    return dayText(instantMs >= start(timezone, day) ? day : day - DAY_MS);
  };
}

/** The time after a day: `null` when there is none, `undefined` when it is not real. */
function readClock(match: RegExpExecArray | null): Clock | null | undefined {
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? 0);
  const half = match[5]?.toLowerCase();
  if (half !== undefined) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  let offset: number | null = null;
  if (match[6] !== undefined) {
    const hours = Number(match[7]);
    const minutes = Number(match[8] ?? 0);
    if (hours > 14 || minutes > 59) return undefined;
    offset = (hours * 60 + minutes) * (match[6] === '+' ? 1 : -1);
  } else if (/(?:z|utc|gmt)$/i.test(match[0])) {
    offset = 0;
  }
  return { hour, minute, second, ms: Number((match[4] ?? '0').padEnd(3, '0')), offset };
}

function readFormatted(text: string, format: string): { day: Day; rest: string } | null {
  const match = format === 'DD/MM'
    ? /^(\d{1,2})\/(\d{1,2})(?!\d)/.exec(text)
    : /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/.exec(text);
  if (!match) return null;
  return {
    day: { day: Number(match[1]), month: Number(match[2]), year: match[3] === undefined ? null : Number(match[3]) },
    rest: text.slice(match[0].length),
  };
}

function readFree(text: string): { day: Day; rest: string } | null {
  const year = (value: string | undefined): number | null =>
    value === undefined ? null : value.length === 2 ? 2000 + Number(value) : Number(value);
  const month = (value: string): number => MONTHS.indexOf(value.slice(0, 3).toLowerCase()) + 1;
  let match = YEAR_FIRST.exec(text);
  if (match) {
    return { day: { year: Number(match[1]), month: Number(match[3]), day: Number(match[4]) }, rest: text.slice(match[0].length) };
  }
  match = DAY_FIRST.exec(text);
  if (match) {
    return { day: { day: Number(match[1]), month: month(match[2]), year: year(match[3]) }, rest: text.slice(match[0].length) };
  }
  match = MONTH_FIRST.exec(text);
  if (match) {
    return { day: { month: month(match[1]), day: Number(match[2]), year: year(match[3]) }, rest: text.slice(match[0].length) };
  }
  return null;
}

/** UTC midnight of the day; without a year, of the real one nearest to the message's day. */
function resolveDay(day: Day, messageDay: number): number | null {
  if (day.year !== null) return utcDay(day.year, day.month, day.day);
  const messageYear = new Date(messageDay).getUTCFullYear();
  let nearest: number | null = null;
  for (const year of [messageYear - 1, messageYear, messageYear + 1]) {
    const candidate = utcDay(year, day.month, day.day);
    if (candidate === null) continue;
    if (nearest === null || Math.abs(candidate - messageDay) < Math.abs(nearest - messageDay)) nearest = candidate;
  }
  return nearest;
}

/** A day further than this from its message is a Buddhist-era or a mistaken year. */
const MAX_DISTANCE_MS = 366 * DAY_MS;

const FORMATS = new Set(['DD/MM', 'DD/MM/YYYY', 'DD/MM/YYYY HH:mm']);

/**
 * Reads a captured date as wall-clock time in `writtenIn`, or as an instant
 * when it carries an offset; `timezone` is the source's, which gives the day of
 * an instant. Only real days in a closed set of forms, within a
 * year of the message, are read;
 * anything else falls back to the message's own time, because a wrong date
 * stored silently is worse. Never depends on the process timezone.
 */
export function readDate(
  captured: string | undefined,
  format: string | undefined,
  messageMs: number,
  timezone: string,
  writtenIn: string = timezone,
): TransactionDate {
  const fallback: TransactionDate = { date: dayAt(timezone, messageMs), occurred_at: messageMs };
  const text = captured?.trim();
  if (!text) return fallback;

  const formatted = format !== undefined && FORMATS.has(format);
  const read = formatted ? readFormatted(text, format) : readFree(text);
  if (!read) return fallback;
  const time = format === 'DD/MM' ? null : TIME.exec(read.rest);
  const unread = read.rest.slice(time?.[0].length ?? 0);
  if (formatted ? time !== null && UNREAD_SUFFIX.test(unread) : unread.trim() !== '') return fallback;

  const messageDay = Math.floor(wallClockAt(writtenIn, messageMs) / DAY_MS) * DAY_MS;
  const day = resolveDay(read.day, messageDay);
  const clock = readClock(time);
  if (day === null || clock === undefined || Math.abs(day - messageDay) > MAX_DISTANCE_MS) return fallback;
  if (clock === null) return { date: dayText(day), occurred_at: null };

  const wall = day + ((clock.hour * 60 + clock.minute) * 60 + clock.second) * 1000 + clock.ms;
  if (clock.offset === null) return { date: dayText(day), occurred_at: instantOf(writtenIn, wall) };
  const instant = wall - clock.offset * 60_000;
  return { date: dayAt(timezone, instant), occurred_at: instant };
}

/** The instant of a wall-clock time `HH:MM` or `HH:MM:SS` on a day in `timezone`. */
export function instantAt(timezone: string, day: string, time: string): number {
  const [hour, minute, second = 0] = time.split(':').map(Number);
  return instantOf(timezone, dayMs(day) + ((hour * 60 + minute) * 60 + second) * 1000);
}
