import { describe, expect, it } from 'vitest';
import { changedFields } from './writeAudit.js';

describe('changedFields', () => {
  it('keeps only what changed, on both sides', () => {
    expect(changedFields({ name: 'Ana', role: 'barista', isActive: true }, { name: 'Ana', role: 'manager', isActive: true })).toEqual({
      before: { role: 'barista' },
      after: { role: 'manager' },
    });
  });

  it('says so when nothing changed', () => {
    expect(changedFields({ name: 'Ana' }, { name: 'Ana' })).toBeNull();
  });

  it('treats a field that was missing as changed', () => {
    expect(changedFields({}, { note: 'x' })).toEqual({ before: { note: undefined }, after: { note: 'x' } });
  });
});
