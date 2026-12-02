import {
  ITEM_LOOKS,
  adminMenuItemCreateRequestSchema,
  adminMenuItemPatchRequestSchema,
  lookOf,
  type AdminMenuItem,
  type AdminMenuItemCreateRequest,
  type AdminMenuItemPatchRequest,
  type AdminMenuResponse,
  type ArtKind,
} from '@kape/contract';
import { and, asc, desc, eq, inArray, like, max } from 'drizzle-orm';
import { changedFields, writeAudit } from '../audit/writeAudit.js';
import type { Database, Executor } from '../db/client.js';
import { menuGroups, menuItemOptionGroups, menuItems, optionGroups, optionValues } from '../db/schema.js';
import { nextVersion, sameVersion } from '../db/version.js';
import { HttpError } from '../http.js';
import { loadAdminGroups } from './groupsAdmin.js';
import { toAdminValue } from './optionsAdmin.js';
import { slugify, uniqueSlug } from './slug.js';

const UNIQUE_VIOLATION = '23505';

type ItemRow = typeof menuItems.$inferSelect;
type Link = { optionGroupId: string; defaultValueId: number | null };

const notFound = () => new HttpError(404, 'NOT_FOUND', 'We could not find that menu item.');
const invalid = (field: string, message: string) => new HttpError(400, 'VALIDATION', 'Some details need another look.', { fields: { [field]: message } });

function toAdminItem(row: ItemRow, links: Link[], optionOrder: Map<string, number>): AdminMenuItem {
  return {
    id: row.id,
    groupId: row.groupId,
    name: row.name,
    description: row.description,
    note: row.note,
    basePriceCentavos: row.basePriceCentavos,
    tone: row.tone,
    stageBackground: row.stageBackground,
    stageInk: row.stageInk,
    look: lookOf(row),
    art: row.art as ArtKind,
    coffeeRatio: row.coffeeRatio,
    icedOnly: row.icedOnly,
    isSoldOut: row.isSoldOut,
    stockQuantity: row.stockQuantity,
    isActive: row.isActive,
    position: row.position,
    updatedAt: row.updatedAt.toISOString(),
    options: [...links].sort((a, b) => (optionOrder.get(a.optionGroupId) ?? 0) - (optionOrder.get(b.optionGroupId) ?? 0)),
  };
}

async function optionOrderMap(tx: Executor): Promise<Map<string, number>> {
  const rows = await tx.select({ id: optionGroups.id }).from(optionGroups).orderBy(asc(optionGroups.position));
  return new Map(rows.map((row, index) => [row.id, index]));
}

/** Items of one group (or all), as the admin shows them: active ones by position, then archived ones. */
async function loadItems(tx: Executor, groupId?: string): Promise<AdminMenuItem[]> {
  const rows = await tx
    .select()
    .from(menuItems)
    .where(groupId ? eq(menuItems.groupId, groupId) : undefined)
    .orderBy(asc(menuItems.groupId), desc(menuItems.isActive), asc(menuItems.position), asc(menuItems.id));
  const ids = rows.map((row) => row.id);
  const links = ids.length > 0 ? await tx.select().from(menuItemOptionGroups).where(inArray(menuItemOptionGroups.menuItemId, ids)) : [];
  const byItem = Map.groupBy(links, (link) => link.menuItemId);
  const order = await optionOrderMap(tx);
  return rows.map((row) => toAdminItem(row, (byItem.get(row.id) ?? []).map(({ optionGroupId, defaultValueId }) => ({ optionGroupId, defaultValueId })), order));
}

async function loadItem(tx: Executor, id: string): Promise<AdminMenuItem | null> {
  const [row] = await tx.select().from(menuItems).where(eq(menuItems.id, id));
  if (!row) return null;
  const links = await tx.select().from(menuItemOptionGroups).where(eq(menuItemOptionGroups.menuItemId, id));
  return toAdminItem(row, links.map(({ optionGroupId, defaultValueId }) => ({ optionGroupId, defaultValueId })), await optionOrderMap(tx));
}

/** The whole menu for the admin: the customer menu's groups and options, with every item, archived or not. */
export async function loadAdminMenu(db: Database): Promise<AdminMenuResponse> {
  const [groups, groupRows, valueRows, items] = await Promise.all([
    loadAdminGroups(db),
    db.select().from(optionGroups).orderBy(asc(optionGroups.position)),
    db.select().from(optionValues).orderBy(asc(optionValues.position)),
    loadItems(db),
  ]);
  const valuesByGroup = Map.groupBy(valueRows, (value) => value.groupId);
  return {
    groups,
    optionGroups: groupRows.map((group) => ({ id: group.id, label: group.label, kind: group.kind as AdminMenuResponse['optionGroups'][number]['kind'], values: (valuesByGroup.get(group.id) ?? []).map(toAdminValue) })),
    items,
  };
}

function lookColours(look: string) {
  const found = ITEM_LOOKS.find((candidate) => candidate.id === look);
  if (!found) throw invalid('look', 'Pick one of the colour sets');
  return { tone: found.tone, stageBackground: found.stageBackground, stageInk: found.stageInk };
}

/** An item can only go into a group that exists and has not been archived. */
async function requireGroup(tx: Executor, groupId: string): Promise<void> {
  const [group] = await tx.select({ isActive: menuGroups.isActive }).from(menuGroups).where(eq(menuGroups.id, groupId));
  if (!group) throw invalid('groupId', 'That menu group does not exist');
  if (!group.isActive) throw invalid('groupId', 'That menu group is archived. Restore it first.');
}

/** Every default must be a value of the option it belongs to, and every option must exist. */
async function requireOptions(tx: Executor, options: { optionGroupId: string; defaultValueId: number }[]): Promise<void> {
  if (options.length === 0) return;
  const values = await tx.select({ id: optionValues.id, groupId: optionValues.groupId }).from(optionValues).where(inArray(optionValues.groupId, options.map((option) => option.optionGroupId)));
  for (const option of options) {
    const known = await tx.select({ id: optionGroups.id }).from(optionGroups).where(eq(optionGroups.id, option.optionGroupId));
    if (known.length === 0) throw invalid('options', `There is no option called ${option.optionGroupId}`);
    if (!values.some((value) => value.id === option.defaultValueId && value.groupId === option.optionGroupId)) {
      throw invalid('options', `The starting choice for ${option.optionGroupId} is not one of its choices`);
    }
  }
}

async function replaceOptions(tx: Executor, itemId: string, options: { optionGroupId: string; defaultValueId: number }[]): Promise<void> {
  await tx.delete(menuItemOptionGroups).where(eq(menuItemOptionGroups.menuItemId, itemId));
  if (options.length > 0) await tx.insert(menuItemOptionGroups).values(options.map((option) => ({ menuItemId: itemId, ...option })));
}

/** One past the last position among the group's active items, so a new or restored item goes at the end. */
async function endOfGroup(tx: Executor, groupId: string): Promise<number> {
  const [row] = await tx.select({ last: max(menuItems.position) }).from(menuItems).where(and(eq(menuItems.groupId, groupId), eq(menuItems.isActive, true)));
  return row?.last === null || row?.last === undefined ? 0 : row.last + 1;
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === UNIQUE_VIOLATION;
}

/** The fields of an item that the audit log keeps, with colours as their preset name. */
function auditable(item: AdminMenuItem) {
  return {
    groupId: item.groupId,
    name: item.name,
    description: item.description,
    note: item.note,
    basePriceCentavos: item.basePriceCentavos,
    look: item.look,
    art: item.art,
    coffeeRatio: item.coffeeRatio,
    icedOnly: item.icedOnly,
    isSoldOut: item.isSoldOut,
    stockQuantity: item.stockQuantity,
    isActive: item.isActive,
    // Sorted, so the same options in a different order are not a change.
    options: item.options.map((option) => `${option.optionGroupId}=${option.defaultValueId}`).sort(),
  };
}

/** Adds an item at the end of its group. Its id is made from its name and never changes after. */
export async function createMenuItem(db: Database, actorId: number, input: AdminMenuItemCreateRequest, now: Date): Promise<AdminMenuItem> {
  const request = adminMenuItemCreateRequestSchema.parse(input);
  const colours = lookColours(request.look);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        await requireGroup(tx, request.groupId);
        await requireOptions(tx, request.options);

        const taken = await tx.select({ id: menuItems.id }).from(menuItems).where(like(menuItems.id, `${slugify(request.name)}%`));
        const id = uniqueSlug(slugify(request.name), new Set(taken.map((row) => row.id)));

        await tx.insert(menuItems).values({
          id,
          groupId: request.groupId,
          name: request.name,
          description: request.description,
          note: request.note,
          basePriceCentavos: request.basePriceCentavos,
          ...colours,
          art: request.art,
          coffeeRatio: request.coffeeRatio,
          icedOnly: request.icedOnly,
          stockQuantity: request.stockQuantity ?? null,
          position: await endOfGroup(tx, request.groupId),
          createdAt: now,
          updatedAt: now,
        });
        await replaceOptions(tx, id, request.options);

        const created = await loadItem(tx, id);
        if (!created) throw new Error('The new menu item was not found');
        await writeAudit(tx, { staffId: actorId, entity: 'menu_item', entityId: id, action: 'create', after: auditable(created) });
        return created;
      });
    } catch (error) {
      // Two managers adding the same name at the same moment: try again, and the second gets the next free id.
      if (!isUniqueViolation(error) || attempt === 2) throw error;
    }
  }
  throw new Error('unreachable');
}

/**
 * Edits an item. The caller sends the `updatedAt` it loaded; if the item has moved on (including a barista marking
 * it sold out), nothing is saved and the answer carries the item as it is now. An item that already looks like the
 * request comes back unchanged, with no new version and no audit entry.
 */
export async function updateMenuItem(db: Database, actorId: number, id: string, request: AdminMenuItemPatchRequest, now: Date): Promise<AdminMenuItem> {
  const patch = adminMenuItemPatchRequestSchema.parse(request);

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(menuItems).where(eq(menuItems.id, id)).for('update');
    if (!row) throw notFound();
    const current = await loadItem(tx, id);
    if (!current) throw notFound();
    if (!sameVersion(row.updatedAt, patch.updatedAt)) {
      throw new HttpError(409, 'EDIT_CONFLICT', 'This item was changed by someone else. Reload to see the latest.', { details: { current } });
    }

    const wanted = {
      groupId: patch.groupId ?? current.groupId,
      name: patch.name ?? current.name,
      description: patch.description ?? current.description,
      note: patch.note === undefined ? current.note : patch.note,
      basePriceCentavos: patch.basePriceCentavos ?? current.basePriceCentavos,
      look: patch.look ?? current.look,
      art: patch.art ?? current.art,
      coffeeRatio: patch.coffeeRatio === undefined ? current.coffeeRatio : patch.coffeeRatio,
      icedOnly: patch.icedOnly ?? current.icedOnly,
      isSoldOut: patch.isSoldOut ?? current.isSoldOut,
      stockQuantity: patch.stockQuantity === undefined ? current.stockQuantity : patch.stockQuantity,
      isActive: patch.isActive ?? current.isActive,
      options: patch.options ?? current.options,
    };
    const before = auditable(current);
    const after = auditable({ ...current, ...wanted });
    const diff = changedFields(before, after);
    if (!diff) return current;

    if (patch.groupId !== undefined && patch.groupId !== current.groupId) await requireGroup(tx, patch.groupId);
    // Bringing an item back into a group that has been archived would leave it hidden anyway.
    if (wanted.isActive && !current.isActive) await requireGroup(tx, wanted.groupId);
    if (patch.options !== undefined) await requireOptions(tx, patch.options);

    const colours = patch.look !== undefined ? lookColours(patch.look) : {};
    const changesGroup = wanted.groupId !== current.groupId;
    const becomesActive = wanted.isActive && !current.isActive;
    await tx
      .update(menuItems)
      .set({
        groupId: wanted.groupId,
        name: wanted.name,
        description: wanted.description,
        note: wanted.note,
        basePriceCentavos: wanted.basePriceCentavos,
        ...colours,
        art: wanted.art,
        coffeeRatio: wanted.coffeeRatio,
        icedOnly: wanted.icedOnly,
        isSoldOut: wanted.isSoldOut,
        stockQuantity: wanted.stockQuantity,
        isActive: wanted.isActive,
        // A moved or restored item goes to the end of the group it is now in.
        ...(changesGroup || becomesActive ? { position: await endOfGroup(tx, wanted.groupId) } : {}),
        updatedAt: nextVersion(row.updatedAt, now),
      })
      .where(eq(menuItems.id, id));
    if (patch.options !== undefined) await replaceOptions(tx, id, patch.options);

    const saved = await loadItem(tx, id);
    if (!saved) throw notFound();

    // Archiving or restoring on its own gets its own words in the log.
    const onlyActiveChanged = Object.keys(diff.after).length === 1 && 'isActive' in diff.after;
    const action = onlyActiveChanged ? (wanted.isActive ? 'restore' : 'archive') : 'update';
    await writeAudit(tx, { staffId: actorId, entity: 'menu_item', entityId: id, action, before: diff.before, after: diff.after });
    return saved;
  });
}

/**
 * Moves an active item one place up or down inside its group. Positions are renumbered 0, 1, 2… first, so gaps and
 * duplicates left by archiving never make a move do nothing. The moved items' versions are left alone: their order
 * is not part of the edit form, so an open form is not made stale by a reorder.
 */
export async function moveMenuItem(db: Database, actorId: number, id: string, direction: 'up' | 'down'): Promise<AdminMenuItem[]> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(menuItems).where(eq(menuItems.id, id)).for('update');
    if (!row) throw notFound();
    if (!row.isActive) throw new HttpError(400, 'VALIDATION', 'Restore this item before moving it.');

    const siblings = await tx
      .select({ id: menuItems.id, position: menuItems.position })
      .from(menuItems)
      .where(and(eq(menuItems.groupId, row.groupId), eq(menuItems.isActive, true)))
      .orderBy(asc(menuItems.position), asc(menuItems.id))
      .for('update');

    const order = siblings.map((sibling) => sibling.id);
    const index = order.indexOf(id);
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target >= 0 && target < order.length) [order[index], order[target]] = [order[target]!, order[index]!];

    for (const [position, itemId] of order.entries()) {
      const was = siblings.find((sibling) => sibling.id === itemId)?.position;
      if (was !== position) await tx.update(menuItems).set({ position }).where(eq(menuItems.id, itemId));
    }

    const movedTo = order.indexOf(id);
    if (movedTo !== index) {
      await writeAudit(tx, { staffId: actorId, entity: 'menu_item', entityId: id, action: 'move', before: { place: index + 1 }, after: { place: movedTo + 1 } });
    }
    return loadItems(tx, row.groupId);
  });
}
