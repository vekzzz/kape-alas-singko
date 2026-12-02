import type { MenuResponse } from '@kape/contract';
import { asc, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { menuGroups, menuItemOptionGroups, menuItems, optionGroups, optionValues } from '../db/schema.js';

/** The menu shows "Only N left" at this many or fewer. Above it the exact count stays private. */
export const LOW_STOCK = 3;

/** The whole customer-facing menu, nested, in display order. Archived groups and items are left out. */
export async function loadMenu(db: Database): Promise<MenuResponse> {
  const [groups, groupRows, valueRows, itemRows, linkRows] = await Promise.all([
    db.select().from(menuGroups).where(eq(menuGroups.isActive, true)).orderBy(asc(menuGroups.morningPosition)),
    db.select().from(optionGroups).orderBy(asc(optionGroups.position)),
    db.select().from(optionValues).orderBy(asc(optionValues.position)),
    db.select().from(menuItems).where(eq(menuItems.isActive, true)).orderBy(asc(menuItems.groupId), asc(menuItems.position)),
    db.select().from(menuItemOptionGroups),
  ]);

  const valuesByGroup = Map.groupBy(valueRows, (value) => value.groupId);
  const linksByItem = Map.groupBy(linkRows, (link) => link.menuItemId);
  const optionOrder = new Map(groupRows.map((group, index) => [group.id, index]));

  return {
    groups: groups.map(({ id, name, tagline, morningPosition, afternoonPosition }) => ({ id, name, tagline, morningPosition, afternoonPosition })),
    optionGroups: groupRows.map((group) => ({
      id: group.id,
      label: group.label,
      kind: group.kind as MenuResponse['optionGroups'][number]['kind'],
      values: (valuesByGroup.get(group.id) ?? []).map(({ id, code, label, priceDeltaCentavos }) => ({ id, code, label, priceDeltaCentavos })),
    })),
    items: itemRows.map((item) => ({
      id: item.id,
      groupId: item.groupId,
      name: item.name,
      description: item.description,
      note: item.note,
      basePriceCentavos: item.basePriceCentavos,
      tone: item.tone,
      stageBackground: item.stageBackground,
      stageInk: item.stageInk,
      art: item.art as MenuResponse['items'][number]['art'],
      coffeeRatio: item.coffeeRatio,
      icedOnly: item.icedOnly,
      // A counted item sells out when its count reaches 0, as if staff had marked it.
      isSoldOut: item.isSoldOut || item.stockQuantity === 0,
      remaining: item.stockQuantity !== null && item.stockQuantity > 0 && item.stockQuantity <= LOW_STOCK ? item.stockQuantity : null,
      options: (linksByItem.get(item.id) ?? [])
        .map((link) => ({ optionGroupId: link.optionGroupId, defaultValueId: link.defaultValueId }))
        .sort((a, b) => (optionOrder.get(a.optionGroupId) ?? 0) - (optionOrder.get(b.optionGroupId) ?? 0)),
    })),
  };
}
