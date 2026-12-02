import { describe, expect, it } from 'vitest';
import { parseStock, stepStock } from './stock';

describe('stepStock', () => {
  it('moves a count up and down by one', () => {
    expect(stepStock(5, 1)).toBe(6);
    expect(stepStock(5, -1)).toBe(4);
  });

  it('stops at 0 and at 999', () => {
    expect(stepStock(0, -1)).toBe(0);
    expect(stepStock(999, 1)).toBe(999);
  });
});

describe('parseStock', () => {
  it('reads a whole number from 0 to 999', () => {
    expect(parseStock('12')).toBe(12);
    expect(parseStock(' 0 ')).toBe(0);
    expect(parseStock('999')).toBe(999);
  });

  it('refuses anything else', () => {
    for (const text of ['', 'a', '-1', '1.5', '1000', '12 left', '1,5']) expect(parseStock(text), text).toBeNull();
  });
});
