import { describe, expect, it } from 'vitest';
import { describeChange, formatCentavos, formatValue } from './format';

describe('formatCentavos', () => {
  it('shows whole pesos without cents and part pesos with two', () => {
    expect(formatCentavos(17000)).toBe('₱170');
    expect(formatCentavos(17050)).toBe('₱170.50');
    expect(formatCentavos(0)).toBe('₱0');
  });

  it('groups thousands', () => {
    expect(formatCentavos(1234500)).toBe('₱12,345');
  });
});

describe('formatValue', () => {
  it('reads like a person would say it', () => {
    expect(formatValue(true)).toBe('yes');
    expect(formatValue(false)).toBe('no');
    expect(formatValue(null)).toBe('—');
    expect(formatValue('')).toBe('(empty)');
    expect(formatValue('manager')).toBe('manager');
    expect(formatValue(18000)).toBe('18000');
  });
});

describe('describeChange', () => {
  it('pairs each field with what it was and what it became', () => {
    expect(describeChange({ role: 'barista', isActive: true }, { role: 'manager', isActive: false })).toBe('role: barista → manager, isActive: yes → no');
  });

  it('shows a create, which has only an after', () => {
    expect(describeChange(null, { name: 'Carlo', role: 'barista' })).toBe('name: Carlo, role: barista');
  });

  it('says nothing when there is nothing to show', () => {
    expect(describeChange(null, null)).toBe('');
  });
});
