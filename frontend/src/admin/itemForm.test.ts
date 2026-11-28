import type { AdminMenuItem, OptionGroup } from '@kape/contract';
import { describe, expect, it } from 'vitest';
import { emptyForm, formFromItem, parsePesos, pesosText, requestFromForm, toggleOption } from './itemForm';

const item: AdminMenuItem = {
  id: 'latte',
  groupId: 'espresso',
  name: 'Latte',
  description: 'Espresso with steamed milk.',
  note: null,
  basePriceCentavos: 17000,
  tone: '#dba785',
  stageBackground: '#dca845',
  stageInk: '#2b1400',
  look: 'honey',
  art: 'cup',
  coffeeRatio: 0.4,
  icedOnly: false,
  isSoldOut: false,
  isActive: true,
  position: 3,
  updatedAt: '2026-11-28T01:00:00.000Z',
  options: [
    { optionGroupId: 'size', defaultValueId: 1 },
    { optionGroupId: 'milk', defaultValueId: 5 },
  ],
};

const sizeGroup: OptionGroup = {
  id: 'size',
  label: 'Size',
  kind: 'single',
  values: [
    { id: 1, code: 'regular', label: 'Regular', priceDeltaCentavos: 0 },
    { id: 2, code: 'large', label: 'Large', priceDeltaCentavos: 3000 },
  ],
};

describe('parsePesos', () => {
  it('reads whole pesos, pesos with centavos, and the usual decoration', () => {
    expect(parsePesos('180')).toBe(18000);
    expect(parsePesos('180.5')).toBe(18050);
    expect(parsePesos('180.50')).toBe(18050);
    expect(parsePesos('₱1,200')).toBe(120000);
    expect(parsePesos(' 0 ')).toBe(0);
  });

  it('does not slip on floating point', () => {
    expect(parsePesos('0.29')).toBe(29);
    expect(parsePesos('1.15')).toBe(115);
  });

  it('refuses what is not a price', () => {
    for (const text of ['', 'abc', '-5', '12.345', '1.2.3', '12,5', '.5']) expect(parsePesos(text), text).toBeNull();
  });
});

describe('pesosText', () => {
  it('writes what a person would type', () => {
    expect(pesosText(17000)).toBe('170');
    expect(pesosText(17050)).toBe('170.50');
    expect(pesosText(0)).toBe('0');
  });

  it('round-trips through parsePesos', () => {
    for (const centavos of [0, 5, 29, 17000, 17050, 999999]) expect(parsePesos(pesosText(centavos))).toBe(centavos);
  });
});

describe('formFromItem', () => {
  it('fills the form from an item', () => {
    expect(formFromItem(item)).toEqual({
      name: 'Latte',
      groupId: 'espresso',
      description: 'Espresso with steamed milk.',
      note: '',
      price: '170',
      look: 'honey',
      art: 'cup',
      hasCoffee: true,
      coffeePercent: 40,
      icedOnly: false,
      options: { size: 1, milk: 5 },
    });
  });

  it('shows no coffee level for an item without one', () => {
    expect(formFromItem({ ...item, coffeeRatio: null })).toMatchObject({ hasCoffee: false });
  });
});

describe('toggleOption', () => {
  it('turns an option on with its first choice, and off again', () => {
    const on = toggleOption(emptyForm('espresso'), sizeGroup, true);
    expect(on.options).toEqual({ size: 1 });
    expect(toggleOption(on, sizeGroup, false).options).toEqual({});
  });
});

describe('requestFromForm', () => {
  it('turns a good form into a request for the server', () => {
    const result = requestFromForm(formFromItem(item));
    expect(result).toEqual({
      ok: true,
      request: {
        groupId: 'espresso',
        name: 'Latte',
        description: 'Espresso with steamed milk.',
        note: '',
        basePriceCentavos: 17000,
        look: 'honey',
        art: 'cup',
        coffeeRatio: 0.4,
        icedOnly: false,
        options: [
          { optionGroupId: 'size', defaultValueId: 1 },
          { optionGroupId: 'milk', defaultValueId: 5 },
        ],
      },
    });
  });

  it('sends no coffee level when the item has none', () => {
    const result = requestFromForm({ ...formFromItem(item), hasCoffee: false });
    expect(result.ok && result.request.coffeeRatio).toBeNull();
  });

  it('names every field that is wrong, in the form\'s own words', () => {
    const result = requestFromForm({ ...emptyForm('espresso'), name: ' ', price: '12.345', description: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['description', 'look', 'name', 'price']);
  });

  it('applies the same limits as the server', () => {
    const base = formFromItem(item);
    const tooLong = requestFromForm({ ...base, name: 'x'.repeat(41) });
    expect(tooLong.ok).toBe(false);
    const tooDear = requestFromForm({ ...base, price: '10000.01' });
    expect(!tooDear.ok && tooDear.errors.price).toBeTruthy();
    expect(requestFromForm({ ...base, price: '10000' }).ok).toBe(true);
  });
});
