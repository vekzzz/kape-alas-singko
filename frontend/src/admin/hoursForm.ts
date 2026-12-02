import type { OpeningHours } from '@kape/contract';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The week as people read it: Monday first, Sunday last. The data counts Sunday as 0. */
export const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** What is wrong with a week, by weekday, in words. Empty when it can be saved. */
export function hoursProblems(hours: readonly OpeningHours[]): Record<number, string> {
  const problems: Record<number, string> = {};
  for (const day of hours) {
    if (!/^\d{2}:\d{2}$/.test(day.opensAt) || !/^\d{2}:\d{2}$/.test(day.closesAt)) problems[day.weekday] = 'Set both times';
    else if (minutes(day.closesAt) <= minutes(day.opensAt)) problems[day.weekday] = 'Closing has to be after opening';
  }
  return problems;
}

export function sameHours(a: readonly OpeningHours[], b: readonly OpeningHours[]): boolean {
  return a.length === b.length && a.every((day, index) => day.weekday === b[index]?.weekday && day.opensAt === b[index]?.opensAt && day.closesAt === b[index]?.closesAt && day.isClosed === b[index]?.isClosed);
}

/** One line for a day, like "Monday 5:00 AM – 9:00 PM" or "Sunday closed". */
export function describeDay(day: OpeningHours): string {
  const name = DAY_NAMES[day.weekday] ?? String(day.weekday);
  return day.isClosed ? `${name} closed` : `${name} ${clockText(day.opensAt)} – ${clockText(day.closesAt)}`;
}

/** "05:00" as "5:00 AM", "21:00" as "9:00 PM". */
export function clockText(clock: string): string {
  const hours = Number(clock.slice(0, 2));
  const suffix = hours < 12 ? 'AM' : 'PM';
  return `${hours % 12 === 0 ? 12 : hours % 12}:${clock.slice(3, 5)} ${suffix}`;
}
