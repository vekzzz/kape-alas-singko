import { describe, expect, it } from 'vitest';
import { addDays, barPercent, csvFilename, daysIn, hourLabel, presetRange, rangeProblem } from './reportRange';

describe('addDays and daysIn', () => {
  it('step across months and count both ends', () => {
    expect(addDays('2026-12-01', -6)).toBe('2026-11-25');
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(daysIn({ from: '2026-11-28', to: '2026-11-28' })).toBe(1);
    expect(daysIn({ from: '2026-11-25', to: '2026-12-01' })).toBe(7);
  });
});

describe('presetRange', () => {
  it('knows today, the last seven days and the month so far', () => {
    expect(presetRange('today', '2026-12-05')).toEqual({ from: '2026-12-05', to: '2026-12-05' });
    expect(presetRange('week', '2026-12-05')).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(presetRange('month', '2026-12-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' });
  });

  it('never makes a range the server would refuse', () => {
    for (const preset of ['today', 'week', 'month'] as const) expect(rangeProblem(presetRange(preset, '2026-12-31'))).toBeNull();
  });
});

describe('rangeProblem', () => {
  it('accepts a good range, including the longest', () => {
    expect(rangeProblem({ from: '2026-11-01', to: '2026-11-28' })).toBeNull();
    expect(rangeProblem({ from: '2026-10-29', to: '2026-11-28' })).toBeNull();
  });

  it('says what is wrong', () => {
    expect(rangeProblem({ from: '', to: '2026-11-28' })).toMatch(/both/);
    expect(rangeProblem({ from: '2026-11-28', to: '2026-11-01' })).toMatch(/after/);
    expect(rangeProblem({ from: '2026-10-28', to: '2026-11-28' })).toMatch(/31/);
  });
});

describe('barPercent', () => {
  it('scales to the biggest value', () => {
    expect(barPercent(50, 100)).toBe(50);
    expect(barPercent(100, 100)).toBe(100);
    expect(barPercent(0, 100)).toBe(0);
  });

  it('is empty when there is nothing to compare', () => {
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(-5, 10)).toBe(0);
  });
});

describe('hourLabel', () => {
  it('reads like a clock', () => {
    expect(hourLabel(0)).toBe('12 AM');
    expect(hourLabel(7)).toBe('7 AM');
    expect(hourLabel(12)).toBe('12 PM');
    expect(hourLabel(17)).toBe('5 PM');
  });
});

describe('csvFilename', () => {
  it('matches what the server names the file', () => {
    expect(csvFilename('orders', { from: '2026-11-01', to: '2026-11-28' })).toBe('sales-orders-2026-11-01_2026-11-28.csv');
  });
});
