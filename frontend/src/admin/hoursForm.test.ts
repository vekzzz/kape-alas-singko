import type { OpeningHours } from '@kape/contract';
import { describe, expect, it } from 'vitest';
import { DISPLAY_ORDER, clockText, describeDay, hoursProblems, sameHours } from './hoursForm';

const day = (weekday: number, opensAt = '05:00', closesAt = '21:00', isClosed = false): OpeningHours => ({ weekday, opensAt, closesAt, isClosed });
const week = () => Array.from({ length: 7 }, (_, weekday) => day(weekday));

describe('DISPLAY_ORDER', () => {
  it('lists every weekday once, Monday first and Sunday last', () => {
    expect([...DISPLAY_ORDER].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(DISPLAY_ORDER[0]).toBe(1);
    expect(DISPLAY_ORDER.at(-1)).toBe(0);
  });
});

describe('hoursProblems', () => {
  it('is empty for a good week', () => {
    expect(hoursProblems(week())).toEqual({});
  });

  it('names the day that closes before it opens, or at the same time', () => {
    expect(hoursProblems([day(1, '18:00', '09:00'), day(2, '05:00', '05:00'), day(3)])).toEqual({ 1: 'Closing has to be after opening', 2: 'Closing has to be after opening' });
  });

  it('asks for a time that was cleared', () => {
    expect(hoursProblems([day(1, '', '21:00')])).toEqual({ 1: 'Set both times' });
  });
});

describe('sameHours', () => {
  it('sees an unchanged week and any change', () => {
    expect(sameHours(week(), week())).toBe(true);
    const changed = week();
    changed[3] = day(3, '06:00');
    expect(sameHours(week(), changed)).toBe(false);
    changed[3] = day(3, '05:00', '21:00', true);
    expect(sameHours(week(), changed)).toBe(false);
    expect(sameHours(week(), week().slice(1))).toBe(false);
  });
});

describe('describeDay and clockText', () => {
  it('reads like a sign on the door', () => {
    expect(describeDay(day(1))).toBe('Monday 5:00 AM – 9:00 PM');
    expect(describeDay(day(0, '05:00', '21:00', true))).toBe('Sunday closed');
    expect(clockText('00:30')).toBe('12:30 AM');
    expect(clockText('12:00')).toBe('12:00 PM');
    expect(clockText('13:15')).toBe('1:15 PM');
  });
});
