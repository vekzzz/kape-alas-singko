import { describe, expect, it } from 'vitest';
import { isPickupOffered, type Hours } from './openHours.js';
import { instantAt } from './zonedTime.js';

const TZ = 'Asia/Manila';
const week: Hours[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: '05:00', closesAt: '21:00', isClosed: false }));
const at = (date: string, hours: number, minutes = 0) => instantAt(date, hours * 60 + minutes, TZ);
const none = new Set<string>();

describe('isPickupOffered', () => {
  it('accepts a time inside opening hours, first slot to last', () => {
    expect(isPickupOffered(at('2026-11-28', 5), TZ, 15, week, none)).toBe(true);
    expect(isPickupOffered(at('2026-11-28', 12, 30), TZ, 15, week, none)).toBe(true);
    expect(isPickupOffered(at('2026-11-28', 20, 45), TZ, 15, week, none)).toBe(true);
  });

  it('refuses before opening, and at or after the last slot', () => {
    expect(isPickupOffered(at('2026-11-28', 4, 45), TZ, 15, week, none)).toBe(false);
    expect(isPickupOffered(at('2026-11-28', 21), TZ, 15, week, none)).toBe(false);
    expect(isPickupOffered(at('2026-11-28', 22), TZ, 15, week, none)).toBe(false);
  });

  it('follows the slot length', () => {
    expect(isPickupOffered(at('2026-11-28', 20, 30), TZ, 30, week, none)).toBe(true);
    expect(isPickupOffered(at('2026-11-28', 20, 45), TZ, 30, week, none)).toBe(false);
  });

  it('refuses a closed weekday and a closure date', () => {
    const saturdayClosed = week.map((day) => (day.weekday === 6 ? { ...day, isClosed: true } : day));
    expect(isPickupOffered(at('2026-11-28', 9), TZ, 15, saturdayClosed, none)).toBe(false);
    expect(isPickupOffered(at('2026-11-27', 9), TZ, 15, saturdayClosed, none)).toBe(true);
    expect(isPickupOffered(at('2026-11-27', 9), TZ, 15, week, new Set(['2026-11-27']))).toBe(false);
  });

  it('uses each weekday\'s own hours', () => {
    const shortSaturday = week.map((day) => (day.weekday === 6 ? { ...day, opensAt: '07:00', closesAt: '12:00' } : day));
    expect(isPickupOffered(at('2026-11-28', 6), TZ, 15, shortSaturday, none)).toBe(false);
    expect(isPickupOffered(at('2026-11-28', 11, 45), TZ, 15, shortSaturday, none)).toBe(true);
    expect(isPickupOffered(at('2026-11-28', 15), TZ, 15, shortSaturday, none)).toBe(false);
  });

  it('counts a missing weekday as closed, and reads Postgres times with seconds', () => {
    expect(isPickupOffered(at('2026-11-28', 9), TZ, 15, [], none)).toBe(false);
    expect(isPickupOffered(at('2026-11-28', 9), TZ, 15, [{ weekday: 6, opensAt: '05:00:00', closesAt: '21:00:00', isClosed: false }], none)).toBe(true);
  });
});
