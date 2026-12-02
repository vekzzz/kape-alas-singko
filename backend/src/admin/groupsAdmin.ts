import {
  adminMenuGroupCreateRequestSchema,
  adminMenuGroupPatchRequestSchema,
  type AdminMenuGroup,
  type AdminMenuGroupCreateRequest,
  type AdminMenuGroupPatchRequest,
  type MenuOrder,
} from '@kape/contract';
import { and, asc, eq, like, max } from 'drizzle-orm';
import { changedFields, writeAudit } from '../audit/writeAudit.js';
import type { Database, Executor } from '../db/client.js';
import { menuGroups, menuItems } from '../db/schema.js';
import { nextVersion, sameVersion } from '../db/version.js';
import { HttpError } from '../http.js';
import { slugify, uniqueSlug } from './slug.js';

const UNIQUE_VIOLATION = '23505';

type GroupRow = typeof menuGroups.$inferSelect;

const notFound = () => new HttpError(404, 'NOT_FOUND', 'We could not find that menu group.');

export function toAdminGroup(row: GroupRow): AdminMenuGroup {
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    morningPosition: row.morningPosition,
    afternoonPosition: row.afternoonPosition,
    isActive: row.isActive,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const positionColumn = (list: MenuOrder) => (list === 'morning' ? menuGroups.morningPosition : menuGroups.afternoonPosition);
const positionKey = (list: MenuOrder) => (list === 'morning' ? 'morningPosition' : 'afternoonPosition');

/** Every group, active ones first in morning order, then archived ones. */
export async function loadAdminGroups(tx: Executor): Promise<AdminMenuGroup[]> {
  const rows = await tx.select().from(menuGroups).orderBy(asc(menuGroups.morningPosition), asc(menuGroups.id));
  return [...rows.filter((row) => row.isActive), ...rows.filter((row) => !row.isActive)].map(toAdminGroup);
}

/** One past the last place among the active groups in an order, so a new or restored group goes at the end. */
async function endOf(tx: Executor, list: MenuOrder): Promise<number> {
  const [row] = await tx.select({ last: max(positionColumn(list)) }).from(menuGroups).where(eq(menuGroups.isActive, true));
  return row?.last === null || row?.last === undefined ? 0 : row.last + 1;
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === UNIQUE_VIOLATION;
}

/** Adds a group at the end of both the morning and the afternoon order. Its id is made from its name. */
export async function createMenuGroup(db: Database, actorId: number, input: AdminMenuGroupCreateRequest, now: Date): Promise<AdminMenuGroup> {
  const { name, tagline } = adminMenuGroupCreateRequestSchema.parse(input);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        const taken = await tx.select({ id: menuGroups.id }).from(menuGroups).where(like(menuGroups.id, `${slugify(name)}%`));
        const id = uniqueSlug(slugify(name), new Set(taken.map((row) => row.id)));
        const [row] = await tx
          .insert(menuGroups)
          .values({ id, name, tagline, morningPosition: await endOf(tx, 'morning'), afternoonPosition: await endOf(tx, 'afternoon'), updatedAt: now })
          .returning();
        if (!row) throw new Error('The new menu group was not found');
        await writeAudit(tx, { staffId: actorId, entity: 'menu_group', entityId: id, action: 'create', after: { name, tagline, isActive: true } });
        return toAdminGroup(row);
      });
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === 2) throw error;
    }
  }
  throw new Error('unreachable');
}

/**
 * Edits a group. The caller sends the `updatedAt` it loaded; if the group has moved on nothing is saved and the answer
 * carries the group as it is now. A group can only be archived when it has no active items; restoring puts it at the
 * end of both orders.
 */
export async function updateMenuGroup(db: Database, actorId: number, id: string, request: AdminMenuGroupPatchRequest, now: Date): Promise<AdminMenuGroup> {
  const patch = adminMenuGroupPatchRequestSchema.parse(request);

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(menuGroups).where(eq(menuGroups.id, id)).for('update');
    if (!current) throw notFound();
    if (!sameVersion(current.updatedAt, patch.updatedAt)) {
      throw new HttpError(409, 'EDIT_CONFLICT', 'This group was changed by someone else. Reload to see the latest.', { details: { current: toAdminGroup(current) } });
    }

    const wanted = { name: patch.name ?? current.name, tagline: patch.tagline ?? current.tagline, isActive: patch.isActive ?? current.isActive };
    const diff = changedFields({ name: current.name, tagline: current.tagline, isActive: current.isActive }, wanted);
    if (!diff) return toAdminGroup(current);

    if (current.isActive && !wanted.isActive) {
      const inGroup = await tx.select({ id: menuItems.id, name: menuItems.name }).from(menuItems).where(and(eq(menuItems.groupId, id), eq(menuItems.isActive, true))).orderBy(asc(menuItems.position));
      if (inGroup.length > 0) {
        throw new HttpError(409, 'IN_USE', `${current.name} still has ${inGroup.length} item${inGroup.length === 1 ? '' : 's'} on the menu. Archive or move them first.`, { details: { items: inGroup } });
      }
    }

    const restoring = wanted.isActive && !current.isActive;
    const [row] = await tx
      .update(menuGroups)
      .set({
        ...wanted,
        ...(restoring ? { morningPosition: await endOf(tx, 'morning'), afternoonPosition: await endOf(tx, 'afternoon') } : {}),
        updatedAt: nextVersion(current.updatedAt, now),
      })
      .where(eq(menuGroups.id, id))
      .returning();
    if (!row) throw notFound();

    const onlyActiveChanged = Object.keys(diff.after).length === 1 && 'isActive' in diff.after;
    const action = onlyActiveChanged ? (wanted.isActive ? 'restore' : 'archive') : 'update';
    await writeAudit(tx, { staffId: actorId, entity: 'menu_group', entityId: id, action, before: diff.before, after: diff.after });
    return toAdminGroup(row);
  });
}

/**
 * Moves an active group one place up or down in the morning or the afternoon order. The two orders are separate.
 * Places are renumbered 0, 1, 2… first, so gaps left by archiving never make a move do nothing. Versions are left
 * alone: an order is not part of the edit form.
 */
export async function moveMenuGroup(db: Database, actorId: number, id: string, direction: 'up' | 'down', list: MenuOrder): Promise<AdminMenuGroup[]> {
  return db.transaction(async (tx) => {
    const active = await tx.select().from(menuGroups).where(eq(menuGroups.isActive, true)).orderBy(asc(positionColumn(list)), asc(menuGroups.id)).for('update');
    const target = active.find((group) => group.id === id);
    if (!target) {
      const [exists] = await tx.select({ id: menuGroups.id }).from(menuGroups).where(eq(menuGroups.id, id));
      if (!exists) throw notFound();
      throw new HttpError(400, 'VALIDATION', 'Restore this group before moving it.');
    }

    const order = active.map((group) => group.id);
    const index = order.indexOf(id);
    const swapWith = direction === 'up' ? index - 1 : index + 1;
    if (swapWith >= 0 && swapWith < order.length) [order[index], order[swapWith]] = [order[swapWith]!, order[index]!];

    const key = positionKey(list);
    for (const [place, groupId] of order.entries()) {
      const was = active.find((group) => group.id === groupId)?.[key];
      if (was !== place) await tx.update(menuGroups).set({ [key]: place }).where(eq(menuGroups.id, groupId));
    }

    const movedTo = order.indexOf(id);
    if (movedTo !== index) {
      await writeAudit(tx, { staffId: actorId, entity: 'menu_group', entityId: id, action: 'move', before: { [`${list}Place`]: index + 1 }, after: { [`${list}Place`]: movedTo + 1 } });
    }
    return loadAdminGroups(tx);
  });
}
