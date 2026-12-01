import { describe, expect, it } from 'vitest';
import { pageFromHash } from './useHashRoute';

describe('pageFromHash', () => {
  it('reads each page', () => {
    expect(pageFromHash('#/today')).toBe('today');
    expect(pageFromHash('#/orders')).toBe('orders');
    expect(pageFromHash('#/reports')).toBe('reports');
    expect(pageFromHash('#/shop')).toBe('shop');
    expect(pageFromHash('#/menu')).toBe('menu');
    expect(pageFromHash('#/groups')).toBe('groups');
    expect(pageFromHash('#/staff')).toBe('staff');
    expect(pageFromHash('#/audit')).toBe('audit');
  });

  it('falls back to Today for nothing or nonsense', () => {
    expect(pageFromHash('')).toBe('today');
    expect(pageFromHash('#')).toBe('today');
    expect(pageFromHash('#/nowhere')).toBe('today');
    expect(pageFromHash('#/constructor')).toBe('today');
  });

  it('ignores anything after the page name', () => {
    expect(pageFromHash('#/staff/12')).toBe('staff');
    expect(pageFromHash('#/audit?entity=staff')).toBe('audit');
    expect(pageFromHash('#staff')).toBe('staff');
  });
});
