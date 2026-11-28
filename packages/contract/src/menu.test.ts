import { describe, expect, it } from 'vitest';
import { ART_KINDS } from './common.js';
import { ITEM_LIMITS, ITEM_LOOKS, adminMenuItemCreateRequestSchema, adminMenuItemPatchRequestSchema, lookOf } from './menu.js';

const valid = {
  groupId: 'espresso',
  name: 'Cortado',
  description: 'Equal parts espresso and warm milk.',
  note: null,
  basePriceCentavos: 15000,
  look: 'honey',
  art: 'small-cup',
  coffeeRatio: 0.5,
  icedOnly: false,
  options: [{ optionGroupId: 'size', defaultValueId: 1 }],
};

describe('item looks', () => {
  it('has a unique name and unique colours for each look', () => {
    expect(new Set(ITEM_LOOKS.map((look) => look.id)).size).toBe(ITEM_LOOKS.length);
    expect(new Set(ITEM_LOOKS.map((look) => `${look.tone}${look.stageBackground}${look.stageInk}`)).size).toBe(ITEM_LOOKS.length);
  });

  it('finds the look for its colours, and none for colours that match no look', () => {
    expect(lookOf({ tone: '#dba785', stageBackground: '#dca845', stageInk: '#2b1400' })).toBe('honey');
    expect(lookOf({ tone: '#dba785', stageBackground: '#dca845', stageInk: '#000000' })).toBeNull();
  });

  it('uses hex colours only', () => {
    for (const look of ITEM_LOOKS) for (const colour of [look.tone, look.stageBackground, look.stageInk]) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('creating an item', () => {
  it('accepts a complete item and tidies it', () => {
    const parsed = adminMenuItemCreateRequestSchema.parse({ ...valid, name: '  Cortado ', note: '  ' });
    expect(parsed).toMatchObject({ name: 'Cortado', note: null });
  });

  it('knows every drawing', () => {
    for (const art of ART_KINDS) expect(adminMenuItemCreateRequestSchema.safeParse({ ...valid, art }).success).toBe(true);
  });

  it('keeps to the limits', () => {
    const bad = (overrides: object) => adminMenuItemCreateRequestSchema.safeParse({ ...valid, ...overrides }).success;
    expect(bad({ name: 'x'.repeat(ITEM_LIMITS.nameMax) })).toBe(true);
    expect(bad({ name: 'x'.repeat(ITEM_LIMITS.nameMax + 1) })).toBe(false);
    expect(bad({ description: 'x'.repeat(ITEM_LIMITS.descriptionMax + 1) })).toBe(false);
    expect(bad({ note: 'x'.repeat(ITEM_LIMITS.noteMax + 1) })).toBe(false);
    expect(bad({ basePriceCentavos: ITEM_LIMITS.priceMaxCentavos })).toBe(true);
    expect(bad({ basePriceCentavos: ITEM_LIMITS.priceMaxCentavos + 1 })).toBe(false);
    expect(bad({ basePriceCentavos: 0 })).toBe(true);
    expect(bad({ basePriceCentavos: -1 })).toBe(false);
    expect(bad({ coffeeRatio: 1 })).toBe(true);
    expect(bad({ coffeeRatio: 1.01 })).toBe(false);
  });

  it('refuses a colour set that is not on offer, and an option offered twice', () => {
    expect(adminMenuItemCreateRequestSchema.safeParse({ ...valid, look: '#ff0000' }).success).toBe(false);
    const twice = [
      { optionGroupId: 'size', defaultValueId: 1 },
      { optionGroupId: 'size', defaultValueId: 2 },
    ];
    expect(adminMenuItemCreateRequestSchema.safeParse({ ...valid, options: twice }).success).toBe(false);
  });
});

describe('editing an item', () => {
  const updatedAt = '2026-11-28T01:00:00.000Z';

  it('needs the version and at least one change', () => {
    expect(adminMenuItemPatchRequestSchema.safeParse({ name: 'Latte' }).success).toBe(false);
    expect(adminMenuItemPatchRequestSchema.safeParse({ updatedAt }).success).toBe(false);
    expect(adminMenuItemPatchRequestSchema.safeParse({ name: 'Latte', updatedAt }).success).toBe(true);
  });

  it('applies the same rules to what it changes', () => {
    expect(adminMenuItemPatchRequestSchema.safeParse({ basePriceCentavos: -1, updatedAt }).success).toBe(false);
    expect(adminMenuItemPatchRequestSchema.safeParse({ look: 'neon', updatedAt }).success).toBe(false);
  });

  it('lets a note be cleared with null, and archived with isActive', () => {
    expect(adminMenuItemPatchRequestSchema.parse({ note: null, updatedAt }).note).toBeNull();
    expect(adminMenuItemPatchRequestSchema.safeParse({ isActive: false, updatedAt }).success).toBe(true);
  });
});
