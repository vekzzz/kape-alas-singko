import { REPORT_MAX_DAYS } from '@kape/contract';

export type Range = { from: string; to: string };

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** Days from the first to the last, both included. */
export function daysIn({ from, to }: Range): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'month', label: 'This month so far' },
] as const;
export type PresetId = (typeof PRESETS)[number]['id'];

/** The range a shortcut stands for, ending today (a shop-local date). */
export function presetRange(preset: PresetId, today: string): Range {
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') return { from: addDays(today, -6), to: today };
  return { from: `${today.slice(0, 8)}01`, to: today };
}

/** What is wrong with a range, in words, or null when it is fine. */
export function rangeProblem(range: Range): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(range.from) || !/^\d{4}-\d{2}-\d{2}$/.test(range.to)) return 'Pick both days.';
  if (range.from > range.to) return 'The first day is after the last day.';
  if (daysIn(range) > REPORT_MAX_DAYS) return `Pick at most ${REPORT_MAX_DAYS} days at a time.`;
  return null;
}

/** The share of the biggest value, 0 to 100, for a bar. The biggest is full; nothing at all is empty. */
export function barPercent(value: number, max: number): number {
  return max <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

/** "7 AM" for hour 7, "12 PM" for 12, "12 AM" for 0. */
export function hourLabel(hour: number): string {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve} ${suffix}`;
}

export function csvFilename(kind: string, range: Range): string {
  return `sales-${kind}-${range.from}_${range.to}.csv`;
}
