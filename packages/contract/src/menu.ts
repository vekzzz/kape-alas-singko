import { z } from 'zod';
import { artKindSchema } from './common.js';
import { menuGroupSchema, menuItemSchema, optionGroupSchema, optionValueSchema } from './read.js';

// ---------------------------------------------------------------------------
// Menu items, as the admin edits them
// ---------------------------------------------------------------------------

/** What a manager may type into the item form. The forms and the API check the same limits. */
export const ITEM_LIMITS = {
  nameMax: 40,
  descriptionMax: 200,
  noteMax: 80,
  /** ₱10,000, in centavos. */
  priceMaxCentavos: 1_000_000,
} as const;

/**
 * The colour sets an item can have. A manager picks one by name; free colours are not offered, so the menu keeps
 * looking designed. They are the sets the seeded menu already uses, so every existing item matches one.
 * `tone` is the drink or pastry, `stageBackground` the page behind it, `stageInk` the text on that page.
 */
export const ITEM_LOOKS = [
  { id: 'rose', label: 'Rose', tone: '#1c0508', stageBackground: '#ff99d3', stageInk: '#3d0012' },
  { id: 'midnight', label: 'Midnight', tone: '#24080b', stageBackground: '#1f0a0d', stageInk: '#ffb9df' },
  { id: 'peach', label: 'Peach', tone: '#c98b6b', stageBackground: '#e9b792', stageInk: '#33110a' },
  { id: 'honey', label: 'Honey', tone: '#dba785', stageBackground: '#dca845', stageInk: '#2b1400' },
  { id: 'cream', label: 'Cream', tone: '#e3b592', stageBackground: '#f6cfa6', stageInk: '#3a1608' },
  { id: 'cocoa', label: 'Cocoa', tone: '#7a3b2a', stageBackground: '#5a2418', stageInk: '#ffd9b8' },
  { id: 'brick', label: 'Brick', tone: '#3a0f0c', stageBackground: '#802e21', stageInk: '#fff1e3' },
  { id: 'plum', label: 'Plum', tone: '#42120d', stageBackground: '#641c44', stageInk: '#ffc9e6' },
  { id: 'barako', label: 'Barako', tone: '#160405', stageBackground: '#1d1210', stageInk: '#f3cc7c' },
  { id: 'toffee', label: 'Toffee', tone: '#2e0b0a', stageBackground: '#664220', stageInk: '#fff3df' },
  { id: 'ocean', label: 'Ocean', tone: '#1a0507', stageBackground: '#113a4a', stageInk: '#c6ecff' },
  { id: 'citrus', label: 'Citrus', tone: '#c9772e', stageBackground: '#f2b632', stageInk: '#2b1400' },
  { id: 'chestnut', label: 'Chestnut', tone: '#6b3124', stageBackground: '#693324', stageInk: '#ffe2cb' },
  { id: 'mint', label: 'Mint', tone: '#4a2018', stageBackground: '#bfe3d0', stageInk: '#0f3326' },
  { id: 'toast', label: 'Toast', tone: '#e0a05c', stageBackground: '#f0c878', stageInk: '#3d1a00' },
  { id: 'butter', label: 'Butter', tone: '#f0c878', stageBackground: '#ffd66b', stageInk: '#3d1a00' },
  { id: 'caramel', label: 'Caramel', tone: '#b06a3a', stageBackground: '#6e3f1f', stageInk: '#fff3e0' },
  { id: 'ube', label: 'Ube', tone: '#8a4a7a', stageBackground: '#633557', stageInk: '#ffe3f5' },
] as const;

export type ItemLook = (typeof ITEM_LOOKS)[number]['id'];
export const ITEM_LOOK_IDS = ITEM_LOOKS.map((look) => look.id) as [ItemLook, ...ItemLook[]];
export const itemLookSchema = z.enum(ITEM_LOOK_IDS);

/** The look whose colours these are, or null for colours that match none (an item set up by hand in the database). */
export function lookOf(colours: { tone: string; stageBackground: string; stageInk: string }): ItemLook | null {
  const found = ITEM_LOOKS.find((look) => look.tone === colours.tone && look.stageBackground === colours.stageBackground && look.stageInk === colours.stageInk);
  return found?.id ?? null;
}

/** The most an item's count can be set to. */
export const STOCK_MAX = 999;

export const adminMenuItemSchema = menuItemSchema.omit({ remaining: true }).extend({
  /** How many are left, or null when the item is not counted. Counted items sell out at 0. */
  stockQuantity: z.number().int().nullable(),
  /** The preset these colours match, or null. */
  look: itemLookSchema.nullable(),
  isActive: z.boolean(),
  position: z.number().int(),
  /** Send it back with an edit. If the item changed in between, the answer is EDIT_CONFLICT. */
  updatedAt: z.iso.datetime(),
});
export type AdminMenuItem = z.infer<typeof adminMenuItemSchema>;

/** A menu group as the admin sees it: archived ones included, each with a version for editing. */
export const adminMenuGroupSchema = menuGroupSchema.extend({
  isActive: z.boolean(),
  /** Send it back with an edit. If the group changed in between, the answer is EDIT_CONFLICT. */
  updatedAt: z.iso.datetime(),
});
export type AdminMenuGroup = z.infer<typeof adminMenuGroupSchema>;

export const adminOptionValueSchema = optionValueSchema.extend({ updatedAt: z.iso.datetime() });
export type AdminOptionValue = z.infer<typeof adminOptionValueSchema>;

export const adminOptionGroupSchema = optionGroupSchema.extend({ values: z.array(adminOptionValueSchema) });
export type AdminOptionGroup = z.infer<typeof adminOptionGroupSchema>;

/** Everything the menu screens need: archived items and groups included, in group and position order. */
export const adminMenuResponseSchema = z.object({
  groups: z.array(adminMenuGroupSchema),
  optionGroups: z.array(adminOptionGroupSchema),
  items: z.array(adminMenuItemSchema),
});
export type AdminMenuResponse = z.infer<typeof adminMenuResponseSchema>;

const stockQuantitySchema = z.number('Use a whole number').int('Use a whole number').min(0, 'The count cannot be negative').max(STOCK_MAX, `The count cannot be more than ${STOCK_MAX}`).nullable();

const itemFields = {
  groupId: z.string().min(1, 'Pick a menu group'),
  name: z.string().trim().min(1, 'Give the item a name').max(ITEM_LIMITS.nameMax, `Keep the name to ${ITEM_LIMITS.nameMax} characters`),
  description: z
    .string()
    .trim()
    .min(1, 'Describe the item in a line or two')
    .max(ITEM_LIMITS.descriptionMax, `Keep the description to ${ITEM_LIMITS.descriptionMax} characters`),
  note: z
    .string()
    .trim()
    .max(ITEM_LIMITS.noteMax, `Keep the note to ${ITEM_LIMITS.noteMax} characters`)
    .nullable()
    .transform((note) => (note === '' ? null : note)),
  basePriceCentavos: z
    .number('Enter a price')
    .int('Enter a price in whole centavos')
    .min(0, 'The price cannot be negative')
    .max(ITEM_LIMITS.priceMaxCentavos, 'The price is more than ₱10,000'),
  look: itemLookSchema,
  art: artKindSchema,
  coffeeRatio: z.number('Use a number from 0 to 1').min(0, 'Use a number from 0 to 1').max(1, 'Use a number from 0 to 1').nullable(),
  icedOnly: z.boolean(),
  /** The customizations offered, each with the value picked at first. Replaces the item's whole list. */
  options: z
    .array(z.object({ optionGroupId: z.string().min(1), defaultValueId: z.number().int().positive() }))
    .max(10, 'Too many options')
    .refine((options) => new Set(options.map((option) => option.optionGroupId)).size === options.length, 'An option can only be offered once'),
};

export const adminMenuItemCreateRequestSchema = z.object({ ...itemFields, /** Leave out, or null, for an item that is not counted. */ stockQuantity: stockQuantitySchema.optional() });
export type AdminMenuItemCreateRequest = z.input<typeof adminMenuItemCreateRequestSchema>;

export const adminMenuItemPatchRequestSchema = z
  .object({ ...itemFields, stockQuantity: stockQuantitySchema })
  .partial()
  .extend({
    isSoldOut: z.boolean().optional(),
    /** `false` archives the item (hidden from customers); `true` restores it to the end of its group. */
    isActive: z.boolean().optional(),
    updatedAt: z.iso.datetime(),
  })
  .refine((patch) => Object.entries(patch).some(([key, value]) => key !== 'updatedAt' && value !== undefined), 'Nothing to change');
export type AdminMenuItemPatchRequest = z.input<typeof adminMenuItemPatchRequestSchema>;

export const adminMoveRequestSchema = z.object({ direction: z.enum(['up', 'down']) });
export type AdminMoveRequest = z.infer<typeof adminMoveRequestSchema>;

/** After a move: every item of the group, active ones in their new order, then archived ones. */
export const adminMenuItemsResponseSchema = z.object({ items: z.array(adminMenuItemSchema) });
export type AdminMenuItemsResponse = z.infer<typeof adminMenuItemsResponseSchema>;

/** `details` on a 409 EDIT_CONFLICT for a menu item: the item as it is now. */
export const itemEditConflictDetailsSchema = z.object({ current: adminMenuItemSchema });

// ---------------------------------------------------------------------------
// Menu groups and option prices
// ---------------------------------------------------------------------------

export const GROUP_LIMITS = {
  nameMax: 30,
  taglineMax: 120,
  optionLabelMax: 30,
  /** ₱1,000, in centavos. */
  optionDeltaMaxCentavos: 100_000,
} as const;

const groupFields = {
  name: z.string().trim().min(1, 'Give the group a name').max(GROUP_LIMITS.nameMax, `Keep the name to ${GROUP_LIMITS.nameMax} characters`),
  tagline: z.string().trim().min(1, 'Add a line about this group').max(GROUP_LIMITS.taglineMax, `Keep the line to ${GROUP_LIMITS.taglineMax} characters`),
};

export const adminMenuGroupCreateRequestSchema = z.object(groupFields);
export type AdminMenuGroupCreateRequest = z.input<typeof adminMenuGroupCreateRequestSchema>;

export const adminMenuGroupPatchRequestSchema = z
  .object(groupFields)
  .partial()
  .extend({
    /** `false` archives the group (it must have no active items); `true` restores it to the end of both orders. */
    isActive: z.boolean().optional(),
    updatedAt: z.iso.datetime(),
  })
  .refine((patch) => Object.entries(patch).some(([key, value]) => key !== 'updatedAt' && value !== undefined), 'Nothing to change');
export type AdminMenuGroupPatchRequest = z.input<typeof adminMenuGroupPatchRequestSchema>;

/** Which of the two orders a group is moved in: before 11 AM and after 6 PM, or 11 AM to 6 PM. */
export const MENU_ORDERS = ['morning', 'afternoon'] as const;
export const menuOrderSchema = z.enum(MENU_ORDERS);
export type MenuOrder = z.infer<typeof menuOrderSchema>;

export const adminGroupMoveRequestSchema = z.object({ direction: z.enum(['up', 'down']), list: menuOrderSchema });
export type AdminGroupMoveRequest = z.infer<typeof adminGroupMoveRequestSchema>;

export const adminMenuGroupsResponseSchema = z.object({ groups: z.array(adminMenuGroupSchema) });
export type AdminMenuGroupsResponse = z.infer<typeof adminMenuGroupsResponseSchema>;

/** `details` on a 409 IN_USE: what is in the way. */
export const inUseDetailsSchema = z.object({ items: z.array(z.object({ id: z.string(), name: z.string() })) });

/** `details` on a 409 EDIT_CONFLICT for a menu group: the group as it is now. */
export const groupEditConflictDetailsSchema = z.object({ current: adminMenuGroupSchema });

/**
 * Only the price and the label of an existing choice can be edited. (New options and choices need the customer app
 * to draw them, which it does not yet: it knows size, temperature, milk and extra shot.)
 */
export const adminOptionValuePatchRequestSchema = z
  .object({
    label: z.string().trim().min(1, 'Give the choice a name').max(GROUP_LIMITS.optionLabelMax, `Keep the name to ${GROUP_LIMITS.optionLabelMax} characters`),
    priceDeltaCentavos: z
      .number('Enter a price')
      .int('Enter a price in whole centavos')
      .min(0, 'The extra price cannot be negative')
      .max(GROUP_LIMITS.optionDeltaMaxCentavos, 'The extra price is more than ₱1,000'),
  })
  .partial()
  .extend({ updatedAt: z.iso.datetime() })
  .refine((patch) => patch.label !== undefined || patch.priceDeltaCentavos !== undefined, 'Nothing to change');
export type AdminOptionValuePatchRequest = z.input<typeof adminOptionValuePatchRequestSchema>;

export const optionValueEditConflictDetailsSchema = z.object({ current: adminOptionValueSchema });
