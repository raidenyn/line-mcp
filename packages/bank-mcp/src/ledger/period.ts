import { dayAt, dayMs, dayText } from './dates';

/** The named periods; a week runs from Saturday to Friday. */
export const PERIOD_PRESETS = [
  'today', 'yesterday', 'this_week', 'previous_week', 'this_month', 'previous_month', 'this_year', 'previous_year',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** Calendar days in the owner's timezone, both included; `null` is an open end. */
export interface Period {
  from: string | null;
  to: string | null;
}

const DAY_MS = 86_400_000;

/** The Saturday that starts the week of a day; both are UTC midnights. */
export function weekStart(day: number): number {
  return day - ((new Date(day).getUTCDay() + 1) % 7) * DAY_MS;
}

/** The whole days of a preset, seen from `nowMs` in `timezone`. */
export function presetPeriod(preset: PeriodPreset, timezone: string, nowMs: number): Period {
  const today = dayMs(dayAt(timezone, nowMs));
  const date = new Date(today);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const saturday = weekStart(today);
  const days = (from: number, to: number): Period => ({ from: dayText(from), to: dayText(to) });
  switch (preset) {
    case 'today': return days(today, today);
    case 'yesterday': return days(today - DAY_MS, today - DAY_MS);
    case 'this_week': return days(saturday, saturday + 6 * DAY_MS);
    case 'previous_week': return days(saturday - 7 * DAY_MS, saturday - DAY_MS);
    case 'this_month': return days(Date.UTC(year, month, 1), Date.UTC(year, month + 1, 0));
    case 'previous_month': return days(Date.UTC(year, month - 1, 1), Date.UTC(year, month, 0));
    case 'this_year': return days(Date.UTC(year, 0, 1), Date.UTC(year, 11, 31));
    case 'previous_year': return days(Date.UTC(year - 1, 0, 1), Date.UTC(year - 1, 11, 31));
  }
}
