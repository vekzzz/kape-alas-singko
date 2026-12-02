import { clockToMinutes, localMoment } from './zonedTime.js';

export type Hours = { weekday: number; opensAt: string; closesAt: string; isClosed: boolean };

/**
 * Whether a pickup time could still be offered under these hours: the shop is open that day, it is not a closure date,
 * and the slot starts no earlier than opening and no later than one slot before closing (the same rule as the
 * slots customers choose from).
 */
export function isPickupOffered(pickupAt: Date, timezone: string, slotMinutes: number, hours: readonly Hours[], closedDates: ReadonlySet<string>): boolean {
  const local = localMoment(pickupAt, timezone);
  if (closedDates.has(local.date)) return false;
  const day = hours.find((entry) => entry.weekday === local.weekday);
  if (!day || day.isClosed) return false;
  return local.minutes >= clockToMinutes(day.opensAt) && local.minutes <= clockToMinutes(day.closesAt) - slotMinutes;
}
