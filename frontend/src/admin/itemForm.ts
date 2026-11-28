import {
  adminMenuItemCreateRequestSchema,
  type AdminMenuItem,
  type AdminMenuItemCreateRequest,
  type ArtKind,
  type ItemLook,
  type OptionGroup,
} from '@kape/contract';

/** What the item form holds while a manager types. Text stays text until it is checked on save. */
export type ItemForm = {
  name: string;
  groupId: string;
  description: string;
  note: string;
  /** Pesos as typed: "180" or "180.50". */
  price: string;
  look: ItemLook | '';
  art: ArtKind;
  /** Whether the drawing shows a coffee level at all. */
  hasCoffee: boolean;
  /** 0 to 100, for the slider. */
  coffeePercent: number;
  icedOnly: boolean;
  /** Whether the item is counted: its count goes down with each order and it sells out at 0. */
  countStock: boolean;
  /** How many are left, as typed. Only used when `countStock` is on. */
  stock: string;
  /** An option group id offered by this item, with the value picked at first. Groups not listed are not offered. */
  options: Record<string, number>;
};

/** "180", "180.5", "₱1,200.50" to centavos. Null for empty text, a negative, text, or more than two decimals. */
export function parsePesos(text: string): number | null {
  const cleaned = text.replace(/[₱\s]/g, '');
  // Commas are only thousands separators ("1,200"); "12,5" is more likely a typo than 125, so it is refused.
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned.replace(/,/g, '')) * 100);
}

/** Centavos as the text a manager would type: 17000 is "170", 17050 is "170.50". */
export function pesosText(centavos: number): string {
  const pesos = centavos / 100;
  return Number.isInteger(pesos) ? String(pesos) : pesos.toFixed(2);
}

export function emptyForm(groupId: string): ItemForm {
  return { name: '', groupId, description: '', note: '', price: '', look: '', art: 'cup', hasCoffee: false, coffeePercent: 50, icedOnly: false, countStock: false, stock: '', options: {} };
}

export function formFromItem(item: AdminMenuItem): ItemForm {
  return {
    name: item.name,
    groupId: item.groupId,
    description: item.description,
    note: item.note ?? '',
    price: pesosText(item.basePriceCentavos),
    look: item.look ?? '',
    art: item.art,
    hasCoffee: item.coffeeRatio !== null,
    coffeePercent: Math.round((item.coffeeRatio ?? 0.5) * 100),
    icedOnly: item.icedOnly,
    countStock: item.stockQuantity !== null,
    stock: item.stockQuantity === null ? '' : String(item.stockQuantity),
    options: Object.fromEntries(item.options.flatMap((option) => (option.defaultValueId === null ? [] : [[option.optionGroupId, option.defaultValueId]]))),
  };
}

/** Turns an option on with its first choice picked, or off. */
export function toggleOption(form: ItemForm, group: OptionGroup, offered: boolean): ItemForm {
  const options = { ...form.options };
  if (offered) {
    const first = group.values[0];
    if (first) options[group.id] = first.id;
  } else {
    delete options[group.id];
  }
  return { ...form, options };
}

export type FormResult = { ok: true; request: AdminMenuItemCreateRequest } | { ok: false; errors: Record<string, string> };

/** Checks the form with the same rules the server uses, so the messages match. Keys are the form's field names. */
export function requestFromForm(form: ItemForm): FormResult {
  const centavos = parsePesos(form.price);
  const errors: Record<string, string> = {};
  const stockText = form.stock.trim();
  if (form.countStock && !/^\d+$/.test(stockText)) errors.stockQuantity = 'Enter how many there are, like 12';
  if (centavos === null) errors.price = 'Enter a price like 180 or 180.50';
  if (form.look === '') errors.look = 'Pick a colour set';

  const candidate = {
    groupId: form.groupId,
    name: form.name,
    description: form.description,
    note: form.note,
    basePriceCentavos: centavos ?? 0,
    look: form.look === '' ? 'honey' : form.look,
    art: form.art,
    coffeeRatio: form.hasCoffee ? form.coffeePercent / 100 : null,
    icedOnly: form.icedOnly,
    stockQuantity: form.countStock && /^\d+$/.test(stockText) ? Number(stockText) : null,
    options: Object.entries(form.options).map(([optionGroupId, defaultValueId]) => ({ optionGroupId, defaultValueId })),
  };

  const parsed = adminMenuItemCreateRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      const field = key === 'basePriceCentavos' ? 'price' : key;
      errors[field] ??= issue.message;
    }
  }
  if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, request: candidate as AdminMenuItemCreateRequest };
}
