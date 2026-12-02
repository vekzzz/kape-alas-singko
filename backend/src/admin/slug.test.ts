import { describe, expect, it } from 'vitest';
import { ITEM_ID_PATTERN, slugify, uniqueSlug } from './slug.js';

describe('slugify', () => {
  it('lowercases and joins words with hyphens', () => {
    expect(slugify('Spanish Latte')).toBe('spanish-latte');
  });

  it('drops accents and punctuation', () => {
    expect(slugify('Kapé  "Special" #1!')).toBe('kape-special-1');
  });

  it('never starts or ends with a hyphen', () => {
    expect(slugify('  --Iced Tablea--  ')).toBe('iced-tablea');
  });

  it('keeps to 40 characters without a trailing hyphen', () => {
    const slug = slugify('A very very long name for a drink that goes on and on and on');
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('falls back to "item" when nothing usable is left', () => {
    expect(slugify('☕☕')).toBe('item');
    expect(slugify('')).toBe('item');
  });

  it('always makes something the address pattern accepts', () => {
    for (const name of ['Latte', 'ube cheese pandesal', '100% Arabica', 'Café—Crème']) expect(ITEM_ID_PATTERN.test(slugify(name))).toBe(true);
  });
});

describe('uniqueSlug', () => {
  it('uses the base when free', () => {
    expect(uniqueSlug('latte', new Set(['mocha']))).toBe('latte');
  });

  it('counts up from 2 past the ones taken', () => {
    expect(uniqueSlug('latte', new Set(['latte']))).toBe('latte-2');
    expect(uniqueSlug('latte', new Set(['latte', 'latte-2', 'latte-3']))).toBe('latte-4');
  });

  it('stays within 40 characters when it has to add a number', () => {
    const base = 'x'.repeat(40);
    expect(uniqueSlug(base, new Set([base])).length).toBeLessThanOrEqual(40);
  });
});
