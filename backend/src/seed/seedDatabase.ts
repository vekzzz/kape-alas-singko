import type { Database } from '../db/client.js';
import {
  menuGroups,
  menuItemOptionGroups,
  menuItems,
  openingHours,
  optionGroups,
  optionValues,
  shopSettings,
} from '../db/schema.js';
import { MENU_GROUPS, MENU_ITEMS, OPENING_HOURS, OPTION_GROUPS, SHOP } from './data.js';

const toCentavos = (pesos: number) => Math.round(pesos * 100);

/**
 * Loads the starting menu and shop defaults. Safe to run again at any time: it only adds what is missing and never
 * overwrites a row that exists, so prices, names, options, sold-out switches and hours that a manager changed in the
 * admin survive. (To start the menu over, empty the database; to change a live item, use the admin.)
 */
export async function seedDatabase(db: Database) {
  await db.transaction(async (tx) => {
    await tx
      .insert(menuGroups)
      .values([...MENU_GROUPS])
      .onConflictDoNothing();

    await tx
      .insert(optionGroups)
      .values(OPTION_GROUPS.map((group, position) => ({ id: group.id, label: group.label, kind: group.kind, position })))
      .onConflictDoNothing();

    const valueRows = OPTION_GROUPS.flatMap((group) =>
      group.values.map((value, position) => ({
        groupId: group.id,
        code: value.code,
        label: value.label,
        priceDeltaCentavos: toCentavos(value.priceDeltaPesos),
        position,
      })),
    );
    await tx.insert(optionValues).values(valueRows).onConflictDoNothing();
    const savedValues = await tx.select({ id: optionValues.id, groupId: optionValues.groupId, code: optionValues.code }).from(optionValues);
    const valueId = new Map(savedValues.map((value) => [`${value.groupId}:${value.code}`, value.id]));

    const positionInGroup = new Map<string, number>();
    const itemRows = MENU_ITEMS.map((item) => {
      const position = positionInGroup.get(item.group) ?? 0;
      positionInGroup.set(item.group, position + 1);
      return {
        id: item.id,
        groupId: item.group,
        name: item.name,
        description: item.description,
        note: item.note ?? null,
        basePriceCentavos: toCentavos(item.pricePesos),
        tone: item.tone,
        stageBackground: item.stageBackground,
        stageInk: item.stageInk,
        art: item.art,
        coffeeRatio: item.coffeeRatio ?? null,
        icedOnly: item.icedOnly ?? false,
        isSoldOut: item.soldOut ?? false,
        position,
      };
    });
    const added = new Set((await tx.insert(menuItems).values(itemRows).onConflictDoNothing().returning({ id: menuItems.id })).map((row) => row.id));

    const offered = MENU_ITEMS.flatMap((item) =>
      item.options.map((optionGroupId) => {
        const group = OPTION_GROUPS.find((candidate) => candidate.id === optionGroupId)!;
        const defaultCode = item.defaults?.[optionGroupId] ?? group.values[0].code;
        const defaultValueId = valueId.get(`${optionGroupId}:${defaultCode}`);
        if (defaultValueId === undefined) throw new Error(`${item.id}: no ${optionGroupId} value called ${defaultCode}`);
        return { menuItemId: item.id, optionGroupId, defaultValueId };
      }),
    );
    // Options go only to items this run just added: an item that was already there keeps what a manager gave it.
    const newLinks = offered.filter((link) => added.has(link.menuItemId));
    if (newLinks.length > 0) await tx.insert(menuItemOptionGroups).values(newLinks);

    await tx.insert(shopSettings).values({ id: 1, ...SHOP }).onConflictDoNothing();
    await tx.insert(openingHours).values(OPENING_HOURS).onConflictDoNothing();
  });
}
